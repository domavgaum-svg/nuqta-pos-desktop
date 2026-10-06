import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { EscposCommands, EscposPacketBuilder } from '../../src/infrastructure/hardware/escpos.js';
import {
  ArabicRasterRenderer,
  shapeArabicString,
  reorderBidiForRaster,
  MonochromeBitmap
} from '../../src/infrastructure/hardware/arabic-raster-renderer.js';
import { EscposPrinterAdapter } from '../../src/infrastructure/hardware/printer-adapter.js';
import { CashDrawerService } from '../../src/infrastructure/hardware/cash-drawer-service.js';
import { BarcodeScannerHandler } from '../../src/infrastructure/hardware/scanner-service.js';
import { HardwareRepository, DEFAULT_PRINTER_CONFIG, DEFAULT_DRAWER_CONFIG, DEFAULT_SCANNER_CONFIG } from '../../src/infrastructure/hardware/hardware-repository.js';
import { HardwareService } from '../../src/infrastructure/hardware/hardware-service.js';
import { AuditRepository } from '../../src/infrastructure/repositories/audit.repository.js';
import { PrintableReceiptDocument } from '../../src/infrastructure/hardware/types.js';

describe('Unit: Hardware Abstractions & Peripherals (Phase 4)', () => {
  let db: Database.Database;
  let auditRepo: AuditRepository;
  let hwRepo: HardwareRepository;

  beforeEach(() => {
    db = new Database(':memory:');
    // Create audit_logs table for testing
    db.exec(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        sequence_no INTEGER NOT NULL UNIQUE,
        organization_id TEXT NOT NULL,
        branch_id TEXT,
        device_id TEXT,
        user_id TEXT,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        before_data TEXT,
        after_data TEXT,
        reason TEXT,
        created_at TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        event_hash TEXT NOT NULL
      );
    `);
    auditRepo = new AuditRepository(db);
    hwRepo = new HardwareRepository(db);
    hwRepo.initialize();
  });

  afterEach(() => {
    db.close();
  });

  describe('1. ESC/POS Command & Packet Builder', () => {
    it('builds standard ESC/POS initialization, formatting, and cutter codes', () => {
      const packet = new EscposPacketBuilder()
        .alignCenter()
        .bold(true)
        .textLine('STORE NAME')
        .bold(false)
        .alignLeft()
        .textLine('ITEM 1')
        .cut(true)
        .build();

      expect(packet).toBeInstanceOf(Buffer);
      expect(packet.length).toBeGreaterThan(10);
      // Check for ESC @ (0x1B, 0x40)
      expect(packet[0]).toBe(0x1B);
      expect(packet[1]).toBe(0x40);
      // Check for GS V (0x1D, 0x56, 0x01)
      expect(packet.includes(Buffer.from([0x1D, 0x56, 0x01]))).toBe(true);
    });

    it('generates accurate cash drawer kick pulse ESC p', () => {
      const pulsePin2 = EscposCommands.kickCashDrawer(0, 25, 250);
      expect(pulsePin2).toEqual(Buffer.from([0x1B, 0x70, 0x00, 25, 250]));

      const pulsePin5 = EscposCommands.kickCashDrawer(1, 50, 100);
      expect(pulsePin5).toEqual(Buffer.from([0x1B, 0x70, 0x01, 50, 100]));
    });

    it('generates ESC/POS GS v 0 raster bit image header correctly', () => {
      const dummyBits = Buffer.alloc(72 * 10, 0xFF); // 72 bytes wide (576 dots), 10 rows
      const raster = EscposCommands.buildRasterBitImage(576, 10, dummyBits);

      // GS v 0 0 xL xH yL yH
      expect(raster[0]).toBe(0x1D);
      expect(raster[1]).toBe(0x76);
      expect(raster[2]).toBe(0x30);
      expect(raster[3]).toBe(0x00);
      expect(raster[4]).toBe(72); // xL = 72
      expect(raster[5]).toBe(0);  // xH = 0
      expect(raster[6]).toBe(10); // yL = 10
      expect(raster[7]).toBe(0);  // yH = 0
      expect(raster.length).toBe(8 + 720);
    });
  });

  describe('2. Arabic Raster Renderer', () => {
    it('shapes Arabic letters properly with presentation forms', () => {
      const shaped = shapeArabicString('مرحبا');
      expect(shaped).not.toBe('مرحبا'); // Replaced by contextual presentation forms
      expect(shaped.length).toBe(5);
    });

    it('reorders bidirectional strings for raster dot matrix', () => {
      const reordered = reorderBidiForRaster('فاتورة 102');
      expect(typeof reordered).toBe('string');
      expect(reordered.length).toBeGreaterThan(0);
    });

    it('renders complete receipt to 1-bit monochrome ESC/POS raster payload', () => {
      const doc: PrintableReceiptDocument = {
        storeName: 'سوبرماركت التقنية الحديثة',
        title: 'فاتورة ضريبية مبسطة',
        invoiceNumber: 'INV-2026-0099',
        date: '2026-10-06T15:30:00Z',
        cashierName: 'أحمد محمود',
        items: [
          {
            name: 'حليب المراعي 1 لتر',
            variant: 'كامل الدسم',
            quantity: 2,
            unitPriceMinor: 850,
            lineTotalMinor: 1700
          },
          {
            name: 'خبز أبيض صامولي',
            variant: 'Standard',
            quantity: 1,
            unitPriceMinor: 200,
            lineTotalMinor: 200
          }
        ],
        subtotalMinor: 1900,
        discountMinor: 100,
        taxMinor: 270,
        grandTotalMinor: 2070,
        payments: [
          {
            methodName: 'CASH',
            amountAppliedMinor: 2100,
            changeGivenMinor: 30
          }
        ],
        qrPayload: 'https://zatca.gov.sa/invoice/sample-tlv',
        footerText: 'شكراً لتعاملكم معنا'
      };

      // 80mm paper width
      const raster80 = ArabicRasterRenderer.render(doc, 80);
      expect(raster80).toBeInstanceOf(Buffer);
      // Should start with GS v 0 0 xL=72 xH=0
      expect(raster80[0]).toBe(0x1D);
      expect(raster80[1]).toBe(0x76);
      expect(raster80[2]).toBe(0x30);
      expect(raster80[4]).toBe(72); // 576 dots / 8 = 72 bytes
      expect(raster80.length).toBeGreaterThan(1000);

      // 58mm compact paper width
      const raster58 = ArabicRasterRenderer.render(doc, 58);
      expect(raster58[4]).toBe(48); // 384 dots / 8 = 48 bytes
      expect(raster58.length).toBeGreaterThan(800);
    });

    it('MonochromeBitmap correctly manipulates pixels, lines, and QR modules', () => {
      const bmp = new MonochromeBitmap(576, 200);
      expect(bmp.getPixel(10, 10)).toBe(0);

      bmp.setPixel(10, 10, 1);
      expect(bmp.getPixel(10, 10)).toBe(1);

      bmp.drawHLine(0, 50, 100, 2);
      expect(bmp.getPixel(50, 50)).toBe(1);
      expect(bmp.getPixel(50, 51)).toBe(1);

      bmp.drawQrCode('zatca-qr-payload', 288, 100, 3);
      // Top-left finder pattern center should be filled
      const buf = bmp.toEscposRaster();
      expect(buf.length).toBe(8 + 72 * 200);
    });
  });

  describe('3. Printer Adapter & Cash Drawer', () => {
    it('executes mock print and stores raw ESC/POS output', async () => {
      const adapter = new EscposPrinterAdapter(DEFAULT_PRINTER_CONFIG);
      const doc: PrintableReceiptDocument = {
        storeName: 'Test Shop',
        title: 'Tax Receipt',
        invoiceNumber: 'INV-101',
        date: '2026-10-06',
        cashierName: 'Admin',
        items: [{ name: 'Item A', quantity: 1, unitPriceMinor: 1000, lineTotalMinor: 1000 }],
        subtotalMinor: 1000,
        discountMinor: 0,
        taxMinor: 150,
        grandTotalMinor: 1150,
        payments: [{ methodName: 'CASH', amountAppliedMinor: 1150 }]
      };

      const result = await adapter.print(doc);
      expect(result.success).toBe(true);
      expect(result.rawBytesLength).toBeGreaterThan(0);
      expect(adapter.getLastRawOutput().length).toBe(result.rawBytesLength);
    });

    it('handles printer failure safely without throwing (Rule 28)', async () => {
      const adapter = new EscposPrinterAdapter(DEFAULT_PRINTER_CONFIG);
      adapter.setMockFailures(true); // Simulate printer out of paper

      const doc: PrintableReceiptDocument = {
        storeName: 'Test Shop',
        title: 'Tax Receipt',
        invoiceNumber: 'INV-102',
        date: '2026-10-06',
        cashierName: 'Admin',
        items: [],
        subtotalMinor: 0,
        discountMinor: 0,
        taxMinor: 0,
        grandTotalMinor: 0,
        payments: []
      };

      // Invariant: Must return result with success: false instead of throwing
      const result = await adapter.print(doc);
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/out of paper/i);
    });

    it('triggers cash drawer and records audit trail on manual No-Sale open', async () => {
      const adapter = new EscposPrinterAdapter(DEFAULT_PRINTER_CONFIG);
      const drawerService = new CashDrawerService(adapter, DEFAULT_DRAWER_CONFIG, auditRepo);

      const res = await drawerService.openDrawer({
        reason: 'MANUAL_NO_SALE',
        userId: 'usr_cashier_1',
        shiftId: 'sh_100',
        note: 'Customer change request'
      });

      expect(res.success).toBe(true);
      // Verify audit trail entry was recorded
      const audits = auditRepo.getAll();
      expect(audits.length).toBe(1);
      expect(audits[0].action).toBe('CASH_DRAWER_OPENED_NO_SALE');
      expect(audits[0].userId).toBe('usr_cashier_1');
    });

    it('returns clean false when cash drawer is disabled in configuration', async () => {
      const adapter = new EscposPrinterAdapter(DEFAULT_PRINTER_CONFIG);
      const drawerService = new CashDrawerService(adapter, { ...DEFAULT_DRAWER_CONFIG, enabled: false }, auditRepo);

      const res = await drawerService.openDrawer({ reason: 'TEST' });
      expect(res.success).toBe(false);
      expect(res.error).toMatch(/disabled/i);
    });
  });

  describe('4. Barcode Scanner Abstraction (Burst Detection)', () => {
    it('detects rapid hardware keystroke burst as a valid barcode scan', () => {
      const scanner = new BarcodeScannerHandler({ maxInterKeyDelayMs: 50, minBarcodeLength: 4 });
      let scannedBarcode = '';
      scanner.onScan((code) => {
        scannedBarcode = code;
      });

      // Simulate hardware scanner sending "628100123" rapidly (< 15ms apart)
      const baseTime = 1000;
      const digits = ['6', '2', '8', '1', '0', '0', '1', '2', '3'];
      for (let i = 0; i < digits.length; i++) {
        scanner.handleKeyStroke({ key: digits[i], timestampMs: baseTime + i * 12 });
      }

      // Scanner sends Enter terminator
      const finalRes = scanner.handleKeyStroke({ key: 'Enter', timestampMs: baseTime + digits.length * 12 });
      expect(finalRes.isBarcode).toBe(true);
      expect(finalRes.barcode).toBe('628100123');
      expect(scannedBarcode).toBe('628100123');
    });

    it('rejects human manual typing (> 50ms delay) from triggering scanner burst', () => {
      const scanner = new BarcodeScannerHandler({ maxInterKeyDelayMs: 50, minBarcodeLength: 4 });
      let scannedBarcode = '';
      scanner.onScan((code) => {
        scannedBarcode = code;
      });

      // Simulate human typing "1234" slowly (150ms between keys)
      const baseTime = 1000;
      scanner.handleKeyStroke({ key: '1', timestampMs: baseTime });
      scanner.handleKeyStroke({ key: '2', timestampMs: baseTime + 150 });
      scanner.handleKeyStroke({ key: '3', timestampMs: baseTime + 300 });
      scanner.handleKeyStroke({ key: '4', timestampMs: baseTime + 450 });

      const finalRes = scanner.handleKeyStroke({ key: 'Enter', timestampMs: baseTime + 600 });
      expect(finalRes.isBarcode).toBe(false);
      expect(scannedBarcode).toBe('');
    });
  });

  describe('5. Hardware Repository & Service', () => {
    it('persists and retrieves hardware configurations per device in SQLite', () => {
      const initial = hwRepo.getConfiguration('HOST-01');
      expect(initial.printer.type).toBe('MOCK');

      hwRepo.saveConfiguration({
        deviceId: 'HOST-01',
        printer: {
          type: 'NETWORK',
          networkAddress: '192.168.1.150',
          networkPort: 9100,
          paperWidthMm: 80,
          arabicStrategy: 'RASTER',
          autoCut: true
        },
        drawer: {
          enabled: true,
          kickPin: 1,
          pulseDurationMs: 60,
          openOnCashSale: true
        },
        scanner: {
          maxInterKeyDelayMs: 40,
          minBarcodeLength: 5,
          prefix: '',
          suffix: 'Enter'
        },
        updatedAt: new Date().toISOString()
      });

      const updated = hwRepo.getConfiguration('HOST-01');
      expect(updated.printer.type).toBe('NETWORK');
      expect(updated.printer.networkAddress).toBe('192.168.1.150');
      expect(updated.drawer.kickPin).toBe(1);
      expect(updated.scanner.minBarcodeLength).toBe(5);
    });

    it('HardwareService coordinates printer and cash drawer tests cleanly', async () => {
      const hwService = new HardwareService(hwRepo, auditRepo, 'HOST-01');

      const printTest = await hwService.testPrinter('Al-Amal Market');
      expect(printTest.success).toBe(true);
      expect(printTest.rawBytesLength).toBeGreaterThan(100);

      const drawerTest = await hwService.testCashDrawer();
      expect(drawerTest.success).toBe(true);
    });
  });
});
