/**
 * WeightedBarcodeParser — Domain Service
 *
 * Pure domain logic for parsing weighted/price-embedded EAN-13 barcodes.
 * Lives in the Domain layer per architecture §6 — no infrastructure dependencies.
 *
 * Standard weighted barcode formats encode either a weight or a price
 * directly in the barcode digits. This parser applies configurable format
 * rules loaded from groc_weighted_barcode_formats to extract:
 *   - The item_code (matches against product_variant or packaging)
 *   - The embedded value (weight in scaled grams, or price in minor units)
 *
 * Example EAN-13 Egyptian grocery barcode:
 *   2 1 1 2 3 4 5 0 0 2 5 0 3
 *   │ │ └─────────┘ └───────┘ │
 *   │ │  item_code   weight    check
 *   └─┘
 *   prefix "21"
 *
 * Barcode: "2112345002503"
 *   prefix = "21"
 *   item_code = "12345"
 *   raw_value = "00250"  (= 250 grams, scale=3 → 0.250 kg)
 */

export interface WeightedBarcodeFormat {
  id: string;
  prefix: string;           // e.g., "21"
  barcodeLength: number;    // typically 13
  itemCodeStart: number;    // 0-indexed start of item code
  itemCodeLength: number;   // length of item code field
  valueStart: number;       // 0-indexed start of embedded value
  valueLength: number;      // length of embedded value
  valueType: 'WEIGHT' | 'PRICE'; // what the value represents
  valueScale: number;       // decimal places: scale=3 means raw/1000 = value
}

export interface WeightedBarcodeParseResult {
  isWeighted: true;
  format: WeightedBarcodeFormat;
  itemCode: string;
  rawValue: number;           // integer as encoded in barcode
  /** For WEIGHT barcodes: quantity in scaled base units (grams × 10^scale) */
  weightGrams?: number;       // e.g. 250 (grams when scale=3 and raw=00250)
  /** For PRICE barcodes: price override in minor currency units */
  priceMinor?: number;        // e.g. 2500 (piastres)
}

export interface WeightedBarcodeMissResult {
  isWeighted: false;
}

export type WeightedBarcodeResult = WeightedBarcodeParseResult | WeightedBarcodeMissResult;

export class WeightedBarcodeParser {
  private readonly formats: WeightedBarcodeFormat[];

  constructor(formats: WeightedBarcodeFormat[]) {
    this.formats = formats.filter(f => f.prefix.length > 0 && f.barcodeLength > 0);
  }

  /**
   * Attempts to parse a scanned barcode string against known weighted barcode formats.
   * Returns a parse result if the barcode matches any configured format, otherwise
   * returns { isWeighted: false } indicating it is a normal barcode.
   *
   * This method MUST be called before normal barcode lookup in the POS scan flow.
   */
  parse(barcode: string): WeightedBarcodeResult {
    const trimmed = barcode.trim();

    for (const format of this.formats) {
      if (trimmed.length !== format.barcodeLength) continue;
      if (!trimmed.startsWith(format.prefix)) continue;

      const itemCode = trimmed.substring(format.itemCodeStart, format.itemCodeStart + format.itemCodeLength);
      const rawValueStr = trimmed.substring(format.valueStart, format.valueStart + format.valueLength);
      if (!/^\d+$/.test(rawValueStr)) continue;
      const rawValue = parseInt(rawValueStr, 10);

      if (isNaN(rawValue)) continue;

      const result: WeightedBarcodeParseResult = {
        isWeighted: true,
        format,
        itemCode,
        rawValue
      };

      if (format.valueType === 'WEIGHT') {
        // rawValue is weight in grams (with decimal encoded), no further conversion needed
        // Example: raw=00250, scale=3 → 250 grams
        result.weightGrams = rawValue;
      } else {
        // PRICE type: rawValue is in minor units (piastres)
        // Example: raw=02500, scale=2 → 25.00 EGP = 2500 piastres
        result.priceMinor = rawValue;
      }

      return result;
    }

    return { isWeighted: false };
  }

  /**
   * Checks if a barcode prefix matches any known weighted format without full parsing.
   * Used for quick detection before a full parse.
   */
  isWeightedBarcodePrefix(barcode: string): boolean {
    const trimmed = barcode.trim();
    return this.formats.some(f =>
      trimmed.length === f.barcodeLength && trimmed.startsWith(f.prefix)
    );
  }
}
