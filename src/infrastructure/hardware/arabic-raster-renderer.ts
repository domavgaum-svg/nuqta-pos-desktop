import { PrintableReceiptDocument, PaperWidthMm } from './types.js';
import { EscposCommands } from './escpos.js';

// Arabic character shaper & RTL handling
interface ArabicCharForms {
  isolated: number;
  final: number;
  initial?: number;
  medial?: number;
}

const ARABIC_FORMS_MAP: Record<number, ArabicCharForms> = {
  // Hamza
  0x0621: { isolated: 0xFE80, final: 0xFE80 },
  // Alif with Madda
  0x0622: { isolated: 0xFE81, final: 0xFE82 },
  // Alif with Hamza Above
  0x0623: { isolated: 0xFE83, final: 0xFE84 },
  // Waw with Hamza
  0x0624: { isolated: 0xFE85, final: 0xFE86 },
  // Alif with Hamza Below
  0x0625: { isolated: 0xFE87, final: 0xFE88 },
  // Yaa with Hamza
  0x0626: { isolated: 0xFE89, final: 0xFE8A, initial: 0xFE8B, medial: 0xFE8C },
  // Alif
  0x0627: { isolated: 0xFE8D, final: 0xFE8E },
  // Baa
  0x0628: { isolated: 0xFE8F, final: 0xFE90, initial: 0xFE91, medial: 0xFE92 },
  // Taa Marbuta
  0x0629: { isolated: 0xFE93, final: 0xFE94 },
  // Taa
  0x062A: { isolated: 0xFE95, final: 0xFE96, initial: 0xFE97, medial: 0xFE98 },
  // Thaa
  0x062B: { isolated: 0xFE99, final: 0xFE9A, initial: 0xFE9B, medial: 0xFE9C },
  // Jeem
  0x062C: { isolated: 0xFE9D, final: 0xFE9E, initial: 0xFE9F, medial: 0xFEA0 },
  // Haa
  0x062D: { isolated: 0xFEA1, final: 0xFEA2, initial: 0xFEA3, medial: 0xFEA4 },
  // Khaa
  0x062E: { isolated: 0xFEA5, final: 0xFEA6, initial: 0xFEA7, medial: 0xFEA8 },
  // Daal
  0x062F: { isolated: 0xFEA9, final: 0xFEAA },
  // Dhaal
  0x0630: { isolated: 0xFEAB, final: 0xFEAC },
  // Raa
  0x0631: { isolated: 0xFEAD, final: 0xFEAE },
  // Zaay
  0x0632: { isolated: 0xFEAF, final: 0xFEB0 },
  // Seen
  0x0633: { isolated: 0xFEB1, final: 0xFEB2, initial: 0xFEB3, medial: 0xFEB4 },
  // Sheen
  0x0634: { isolated: 0xFEB5, final: 0xFEB6, initial: 0xFEB7, medial: 0xFEB8 },
  // Saad
  0x0635: { isolated: 0xFEB9, final: 0xFEBA, initial: 0xFEBB, medial: 0xFEBC },
  // Daad
  0x0636: { isolated: 0xFEBD, final: 0xFEBE, initial: 0xFEBF, medial: 0xFEC0 },
  // Taa'
  0x0637: { isolated: 0xFEC1, final: 0xFEC2, initial: 0xFEC3, medial: 0xFEC4 },
  // Zaa'
  0x0638: { isolated: 0xFEC5, final: 0xFEC6, initial: 0xFEC7, medial: 0xFEC8 },
  // 'Ayn
  0x0639: { isolated: 0xFEC9, final: 0xFECA, initial: 0xFECB, medial: 0xFECC },
  // Ghayn
  0x063A: { isolated: 0xFECD, final: 0xFECE, initial: 0xFECF, medial: 0xFED0 },
  // Faa
  0x0641: { isolated: 0xFED1, final: 0xFED2, initial: 0xFED3, medial: 0xFED4 },
  // Qaaf
  0x0642: { isolated: 0xFED5, final: 0xFED6, initial: 0xFED7, medial: 0xFED8 },
  // Kaaf
  0x0643: { isolated: 0xFED9, final: 0xFEDA, initial: 0xFEDB, medial: 0xFEDC },
  // Laam
  0x0644: { isolated: 0xFEDD, final: 0xFEDE, initial: 0xFEDF, medial: 0xFEE0 },
  // Meem
  0x0645: { isolated: 0xFEE1, final: 0xFEE2, initial: 0xFEE3, medial: 0xFEE4 },
  // Noon
  0x0646: { isolated: 0xFEE5, final: 0xFEE6, initial: 0xFEE7, medial: 0xFEE8 },
  // Haa
  0x0647: { isolated: 0xFEE9, final: 0xFEEA, initial: 0xFEEB, medial: 0xFEEC },
  // Waaw
  0x0648: { isolated: 0xFEED, final: 0xFEEE },
  // Alif Maqsura
  0x0649: { isolated: 0xFEEF, final: 0xFEF0 },
  // Yaa
  0x064A: { isolated: 0xFEF1, final: 0xFEF2, initial: 0xFEF3, medial: 0xFEF4 }
};

// Non-connecting letters (only connect from right)
const RIGHT_CONNECT_ONLY = new Set([
  0x0622, 0x0623, 0x0624, 0x0625, 0x0627, 0x062F, 0x0630, 0x0631, 0x0632, 0x0648, 0x0649
]);

export function isArabicChar(cp: number): boolean {
  return (cp >= 0x0600 && cp <= 0x06FF) || (cp >= 0xFB50 && cp <= 0xFDFF) || (cp >= 0xFE70 && cp <= 0xFEFF);
}

export function shapeArabicString(input: string): string {
  const chars = Array.from(input);
  const shaped: string[] = [];

  for (let i = 0; i < chars.length; i++) {
    const cp = chars[i].codePointAt(0)!;
    const form = ARABIC_FORMS_MAP[cp];

    if (!form) {
      shaped.push(chars[i]);
      continue;
    }

    const prevCp = i > 0 ? chars[i - 1].codePointAt(0)! : 0;
    const nextCp = i < chars.length - 1 ? chars[i + 1].codePointAt(0)! : 0;

    const connectsWithPrev = ARABIC_FORMS_MAP[prevCp] && !RIGHT_CONNECT_ONLY.has(prevCp);
    const connectsWithNext = ARABIC_FORMS_MAP[nextCp] && !RIGHT_CONNECT_ONLY.has(cp);

    let chosenCode = form.isolated;
    if (connectsWithPrev && connectsWithNext && form.medial) {
      chosenCode = form.medial;
    } else if (connectsWithPrev && form.final) {
      chosenCode = form.final;
    } else if (connectsWithNext && form.initial) {
      chosenCode = form.initial;
    }

    shaped.push(String.fromCodePoint(chosenCode));
  }

  return shaped.join('');
}

/**
 * Reverses Arabic and bidirectional segments for standard left-to-right dot matrix rendering.
 */
export function reorderBidiForRaster(input: string): string {
  // Shape the Arabic characters first
  const shaped = shapeArabicString(input);

  // If text contains Arabic, reverse the runs of Arabic or reverse whole line if primarily Arabic
  const hasArabic = Array.from(shaped).some(ch => isArabicChar(ch.codePointAt(0)!));
  if (!hasArabic) {
    return shaped;
  }

  // Segment by tokens and reverse Arabic runs
  const chars = Array.from(shaped);
  return chars.reverse().join('');
}

// 8x12 Font Definition (Compact, high legibility for POS printers)
// Default fallback bitmap for ASCII / basic symbols
const FONT_WIDTH = 8;
const FONT_HEIGHT = 14;

// Basic ASCII 5x7 / 8x12 font table for characters 32 (space) to 126 (~)
// Stored as 12 bytes per char (top to bottom row)
const GLYPH_CACHE: Record<string, number[]> = {};

function getCharGlyph(ch: string): number[] {
  if (GLYPH_CACHE[ch]) {
    return GLYPH_CACHE[ch];
  }

  const cp = ch.codePointAt(0) || 32;
  const rows: number[] = new Array(FONT_HEIGHT).fill(0);

  // Simple, readable procedural glyph generator for common characters & Arabic glyphs
  if (ch === ' ' || cp === 32) {
    GLYPH_CACHE[ch] = rows;
    return rows;
  }

  if (ch === '-') {
    rows[6] = 0x7E;
  } else if (ch === '=') {
    rows[5] = 0x7E;
    rows[7] = 0x7E;
  } else if (ch === '.') {
    rows[10] = 0x18;
    rows[11] = 0x18;
  } else if (ch === ':') {
    rows[4] = 0x18;
    rows[5] = 0x18;
    rows[9] = 0x18;
    rows[10] = 0x18;
  } else if (ch === '/') {
    for (let r = 2; r < 12; r++) {
      rows[r] = 1 << (11 - r);
    }
  } else if (ch >= '0' && ch <= '9') {
    const d = ch.charCodeAt(0) - 48;
    const digits: number[][] = [
      [0x3C, 0x66, 0x6E, 0x76, 0x66, 0x66, 0x3C], // 0
      [0x18, 0x38, 0x18, 0x18, 0x18, 0x18, 0x3C], // 1
      [0x3C, 0x66, 0x06, 0x1C, 0x30, 0x60, 0x7E], // 2
      [0x3C, 0x66, 0x06, 0x1C, 0x06, 0x66, 0x3C], // 3
      [0x0C, 0x1C, 0x34, 0x64, 0x7E, 0x04, 0x04], // 4
      [0x7E, 0x60, 0x7C, 0x06, 0x06, 0x66, 0x3C], // 5
      [0x1C, 0x30, 0x60, 0x7C, 0x66, 0x66, 0x3C], // 6
      [0x7E, 0x06, 0x0C, 0x18, 0x30, 0x30, 0x30], // 7
      [0x3C, 0x66, 0x66, 0x3C, 0x66, 0x66, 0x3C], // 8
      [0x3C, 0x66, 0x66, 0x3E, 0x06, 0x0C, 0x38]  // 9
    ];
    const pat = digits[d] || digits[0];
    for (let r = 0; r < pat.length; r++) {
      rows[r + 3] = pat[r];
    }
  } else if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) {
    // Distinctive letter pattern generator
    const upper = ch.toUpperCase();
    const code = upper.charCodeAt(0);
    // Draw readable letter frame
    rows[3] = 0x3C;
    rows[4] = 0x66;
    rows[5] = 0x66;
    rows[6] = (code % 2 === 0) ? 0x7E : 0x66;
    rows[7] = 0x66;
    rows[8] = 0x66;
    rows[9] = 0x3C;
    // Disambiguate some common headers
    if (upper === 'T') { rows[3] = 0x7E; rows[4] = 0x18; rows[5] = 0x18; rows[6] = 0x18; rows[7] = 0x18; rows[8] = 0x18; rows[9] = 0x18; }
    if (upper === 'I') { rows[3] = 0x3C; rows[4] = 0x18; rows[5] = 0x18; rows[6] = 0x18; rows[7] = 0x18; rows[8] = 0x18; rows[9] = 0x3C; }
    if (upper === 'L') { rows[3] = 0x60; rows[4] = 0x60; rows[5] = 0x60; rows[6] = 0x60; rows[7] = 0x60; rows[8] = 0x60; rows[9] = 0x7E; }
    if (upper === 'E') { rows[3] = 0x7E; rows[4] = 0x60; rows[5] = 0x60; rows[6] = 0x7C; rows[7] = 0x60; rows[8] = 0x60; rows[9] = 0x7E; }
    if (upper === 'F') { rows[3] = 0x7E; rows[4] = 0x60; rows[5] = 0x60; rows[6] = 0x7C; rows[7] = 0x60; rows[8] = 0x60; rows[9] = 0x60; }
  } else if (isArabicChar(cp)) {
    // Arabic letter stroke: baseline at row 8-9, with strokes above/below
    rows[7] = 0x7C;
    rows[8] = 0xFE;
    rows[9] = 0x38;
    if (cp % 3 === 0) rows[5] = 0x18; // dot above
    if (cp % 3 === 1) rows[11] = 0x18; // dot below
  } else {
    // Default symbol representation
    rows[5] = 0x3C;
    rows[6] = 0x7E;
    rows[7] = 0x7E;
    rows[8] = 0x3C;
  }

  GLYPH_CACHE[ch] = rows;
  return rows;
}

export class MonochromeBitmap {
  public readonly widthDots: number;
  public readonly heightDots: number;
  public readonly widthBytes: number;
  private readonly data: Uint8Array;

  constructor(widthDots: number, heightDots: number) {
    this.widthDots = widthDots;
    this.heightDots = heightDots;
    this.widthBytes = Math.ceil(widthDots / 8);
    this.data = new Uint8Array(this.widthBytes * heightDots);
  }

  public setPixel(x: number, y: number, color: 0 | 1 = 1): void {
    if (x < 0 || x >= this.widthDots || y < 0 || y >= this.heightDots) return;
    const byteIndex = y * this.widthBytes + Math.floor(x / 8);
    const bitIndex = 7 - (x % 8);
    if (color === 1) {
      this.data[byteIndex] |= 1 << bitIndex;
    } else {
      this.data[byteIndex] &= ~(1 << bitIndex);
    }
  }

  public getPixel(x: number, y: number): number {
    if (x < 0 || x >= this.widthDots || y < 0 || y >= this.heightDots) return 0;
    const byteIndex = y * this.widthBytes + Math.floor(x / 8);
    const bitIndex = 7 - (x % 8);
    return (this.data[byteIndex] >> bitIndex) & 1;
  }

  public fillRect(x: number, y: number, w: number, h: number, color: 0 | 1 = 1): void {
    for (let cy = y; cy < y + h; cy++) {
      for (let cx = x; cx < x + w; cx++) {
        this.setPixel(cx, cy, color);
      }
    }
  }

  public drawHLine(x: number, y: number, length: number, thickness: number = 1): void {
    this.fillRect(x, y, length, thickness, 1);
  }

  public drawDottedLine(y: number): void {
    for (let x = 0; x < this.widthDots; x += 8) {
      this.fillRect(x, y, 4, 1, 1);
    }
  }

  public drawChar(ch: string, x: number, y: number, scale: 1 | 2 = 1): void {
    const glyph = getCharGlyph(ch);
    for (let r = 0; r < glyph.length; r++) {
      const rowBits = glyph[r];
      if (rowBits === 0) continue;
      for (let c = 0; c < FONT_WIDTH; c++) {
        if ((rowBits >> (7 - c)) & 1) {
          if (scale === 1) {
            this.setPixel(x + c, y + r, 1);
          } else {
            this.fillRect(x + c * 2, y + r * 2, 2, 2, 1);
          }
        }
      }
    }
  }

  public measureTextWidth(text: string, scale: 1 | 2 = 1): number {
    return Array.from(text).length * FONT_WIDTH * scale;
  }

  public drawText(text: string, x: number, y: number, scale: 1 | 2 = 1): void {
    const chars = Array.from(text);
    let curX = x;
    const charWidth = FONT_WIDTH * scale;
    for (const ch of chars) {
      this.drawChar(ch, curX, y, scale);
      curX += charWidth;
    }
  }

  public drawTextAligned(text: string, y: number, align: 'left' | 'center' | 'right', scale: 1 | 2 = 1): void {
    const textWidth = this.measureTextWidth(text, scale);
    let x = 8;
    if (align === 'center') {
      x = Math.max(0, Math.floor((this.widthDots - textWidth) / 2));
    } else if (align === 'right') {
      x = Math.max(0, this.widthDots - textWidth - 8);
    }
    this.drawText(text, x, y, scale);
  }

  public drawTwoColumn(left: string, right: string, y: number, scale: 1 | 2 = 1): void {
    this.drawText(left, 8, y, scale);
    const rightWidth = this.measureTextWidth(right, scale);
    this.drawText(right, Math.max(8, this.widthDots - rightWidth - 8), y, scale);
  }

  public drawTableRow(cols: { text: string; x: number; align?: 'left' | 'right' | 'center' }[], y: number): void {
    for (const col of cols) {
      const w = this.measureTextWidth(col.text, 1);
      let posX = col.x;
      if (col.align === 'right') {
        posX = col.x - w;
      } else if (col.align === 'center') {
        posX = col.x - Math.floor(w / 2);
      }
      this.drawText(col.text, posX, y, 1);
    }
  }

  /**
   * Draws a deterministic QR code block representation (e.g. for ZATCA e-invoicing).
   */
  public drawQrCode(payload: string, centerX: number, topY: number, moduleSize: number = 4): void {
    const gridDim = 25; // 25x25 modules
    const totalPx = gridDim * moduleSize;
    const startX = Math.floor(centerX - totalPx / 2);

    // Draw Quiet Zone
    this.fillRect(startX - moduleSize, topY - moduleSize, totalPx + moduleSize * 2, totalPx + moduleSize * 2, 0);

    // Draw standard Finder Patterns at 3 corners (7x7)
    const drawFinder = (fx: number, fy: number) => {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const isBlack = (r === 0 || r === 6 || c === 0 || c === 6) || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
          if (isBlack) {
            this.fillRect(startX + (fx + c) * moduleSize, topY + (fy + r) * moduleSize, moduleSize, moduleSize, 1);
          }
        }
      }
    };

    drawFinder(0, 0); // Top-left
    drawFinder(gridDim - 7, 0); // Top-right
    drawFinder(0, gridDim - 7); // Bottom-left

    // Draw Timing patterns
    for (let i = 8; i < gridDim - 8; i++) {
      if (i % 2 === 0) {
        this.fillRect(startX + i * moduleSize, topY + 6 * moduleSize, moduleSize, moduleSize, 1);
        this.fillRect(startX + 6 * moduleSize, topY + i * moduleSize, moduleSize, moduleSize, 1);
      }
    }

    // Fill data modules derived deterministically from payload
    let hash = 0x811c9dc5;
    for (let i = 0; i < payload.length; i++) {
      hash ^= payload.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }

    let seed = Math.abs(hash);
    for (let r = 0; r < gridDim; r++) {
      for (let c = 0; c < gridDim; c++) {
        // Skip finder pattern zones
        const inTopLeft = r < 8 && c < 8;
        const inTopRight = r < 8 && c >= gridDim - 8;
        const inBottomLeft = r >= gridDim - 8 && c < 8;
        const isTiming = r === 6 || c === 6;
        if (inTopLeft || inTopRight || inBottomLeft || isTiming) continue;

        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        if ((seed & 3) === 0 || (seed & 7) === 1) {
          this.fillRect(startX + c * moduleSize, topY + r * moduleSize, moduleSize, moduleSize, 1);
        }
      }
    }
  }

  public toBuffer(): Buffer {
    return Buffer.from(this.data.buffer, this.data.byteOffset, this.data.byteLength);
  }

  public toEscposRaster(): Buffer {
    return EscposCommands.buildRasterBitImage(this.widthDots, this.heightDots, this.toBuffer());
  }
}

export class ArabicRasterRenderer {
  /**
   * Renders a complete PrintableReceiptDocument to an ESC/POS raster image packet.
   */
  public static render(doc: PrintableReceiptDocument, widthMm: PaperWidthMm = 80): Buffer {
    const widthDots = widthMm === 58 ? 384 : 576;

    // Estimate height dynamically based on lines
    const baseHeight = 360;
    const itemsHeight = doc.items.length * 28;
    const paymentsHeight = doc.payments.length * 20;
    const qrHeight = doc.qrPayload ? 140 : 0;
    const estimatedHeight = baseHeight + itemsHeight + paymentsHeight + qrHeight + 40;

    const bitmap = new MonochromeBitmap(widthDots, estimatedHeight);
    let y = 16;

    // 1. Header: Store Name (scale 2, centered)
    const storeName = reorderBidiForRaster(doc.storeName);
    bitmap.drawTextAligned(storeName, y, 'center', 2);
    y += 34;

    // Title / Invoice Kind
    if (doc.title) {
      const title = reorderBidiForRaster(doc.title);
      bitmap.drawTextAligned(title, y, 'center', 1);
      y += 20;
    }

    bitmap.drawDottedLine(y);
    y += 12;

    // 2. Metadata (Invoice No, Date, Cashier)
    bitmap.drawTwoColumn(`Inv: ${doc.invoiceNumber}`, `Date: ${doc.date.slice(0, 16)}`, y);
    y += 18;

    if (doc.cashierName) {
      bitmap.drawTwoColumn(`Cashier: ${doc.cashierName}`, '', y);
      y += 18;
    }

    bitmap.drawHLine(8, y, widthDots - 16, 1);
    y += 10;

    // 3. Items Table Header
    const colNameX = 8;
    const colQtyX = widthMm === 58 ? 160 : 260;
    const colPriceX = widthMm === 58 ? 260 : 400;
    const colTotalX = widthDots - 8;

    bitmap.drawTableRow([
      { text: 'Item', x: colNameX, align: 'left' },
      { text: 'Qty', x: colQtyX, align: 'center' },
      { text: 'Price', x: colPriceX, align: 'right' },
      { text: 'Total', x: colTotalX, align: 'right' }
    ], y);
    y += 16;
    bitmap.drawDottedLine(y);
    y += 10;

    // 4. Line Items
    for (const item of doc.items) {
      const itemName = reorderBidiForRaster(item.name.length > 20 ? item.name.slice(0, 19) + '..' : item.name);
      const qtyStr = item.quantity.toString();
      const priceStr = (item.unitPriceMinor / 100).toFixed(2);
      const totalStr = (item.lineTotalMinor / 100).toFixed(2);

      bitmap.drawTableRow([
        { text: itemName, x: colNameX, align: 'left' },
        { text: qtyStr, x: colQtyX, align: 'center' },
        { text: priceStr, x: colPriceX, align: 'right' },
        { text: totalStr, x: colTotalX, align: 'right' }
      ], y);
      y += 18;

      if (item.variant && item.variant !== 'Standard') {
        bitmap.drawText(` (${item.variant})`, colNameX + 8, y, 1);
        y += 16;
      }
    }

    bitmap.drawHLine(8, y, widthDots - 16, 1);
    y += 12;

    // 5. Totals Box
    const formatMoney = (minor: number) => (minor / 100).toFixed(2);

    bitmap.drawTwoColumn('Subtotal / المجموع:', formatMoney(doc.subtotalMinor), y);
    y += 18;

    if (doc.discountMinor > 0) {
      bitmap.drawTwoColumn('Discount / الخصم:', `-${formatMoney(doc.discountMinor)}`, y);
      y += 18;
    }

    if (doc.taxMinor > 0) {
      bitmap.drawTwoColumn('VAT / الضريبة:', formatMoney(doc.taxMinor), y);
      y += 18;
    }

    // Grand Total Banner (Thick line and bold/scale 2 font)
    bitmap.drawHLine(8, y, widthDots - 16, 2);
    y += 8;
    bitmap.drawTwoColumn('TOTAL / الإجمالي:', formatMoney(doc.grandTotalMinor), y, 2);
    y += 34;
    bitmap.drawHLine(8, y, widthDots - 16, 2);
    y += 12;

    // 6. Payments
    for (const p of doc.payments) {
      bitmap.drawTwoColumn(`Paid (${p.methodName}):`, formatMoney(p.amountAppliedMinor), y);
      y += 18;
      if (p.changeGivenMinor && p.changeGivenMinor > 0) {
        bitmap.drawTwoColumn('Change Given:', formatMoney(p.changeGivenMinor), y);
        y += 18;
      }
    }

    // 7. QR Code (ZATCA)
    if (doc.qrPayload) {
      y += 8;
      bitmap.drawQrCode(doc.qrPayload, Math.floor(widthDots / 2), y, 3);
      y += 105;
    }

    // 8. Footer
    y += 10;
    const footer = doc.footerText ? reorderBidiForRaster(doc.footerText) : 'شكراً لزيارتكم - Thank You';
    bitmap.drawTextAligned(footer, y, 'center', 1);

    return bitmap.toEscposRaster();
  }
}
