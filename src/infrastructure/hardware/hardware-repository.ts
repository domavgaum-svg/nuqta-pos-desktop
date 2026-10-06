import Database from 'better-sqlite3';
import { HardwareConfiguration, PrinterConfig, CashDrawerConfig, BarcodeScannerConfig } from './types.js';

export const DEFAULT_PRINTER_CONFIG: PrinterConfig = {
  type: 'MOCK',
  networkAddress: '192.168.1.200',
  networkPort: 9100,
  paperWidthMm: 80,
  arabicStrategy: 'RASTER',
  autoCut: true
};

export const DEFAULT_DRAWER_CONFIG: CashDrawerConfig = {
  enabled: true,
  kickPin: 0,
  pulseDurationMs: 50,
  openOnCashSale: true
};

export const DEFAULT_SCANNER_CONFIG: BarcodeScannerConfig = {
  maxInterKeyDelayMs: 50,
  minBarcodeLength: 4,
  prefix: '',
  suffix: 'Enter'
};

export class HardwareRepository {
  constructor(private readonly db: Database.Database) {}

  public initialize(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS hardware_configurations (
        device_id TEXT PRIMARY KEY,
        printer_type TEXT NOT NULL DEFAULT 'MOCK',
        printer_address TEXT,
        printer_port INTEGER NOT NULL DEFAULT 9100,
        paper_width INTEGER NOT NULL DEFAULT 80,
        arabic_strategy TEXT NOT NULL DEFAULT 'RASTER',
        auto_cut INTEGER NOT NULL DEFAULT 1,
        drawer_enabled INTEGER NOT NULL DEFAULT 1,
        drawer_pin INTEGER NOT NULL DEFAULT 0,
        drawer_pulse_ms INTEGER NOT NULL DEFAULT 50,
        drawer_open_on_cash INTEGER NOT NULL DEFAULT 1,
        scanner_max_delay_ms INTEGER NOT NULL DEFAULT 50,
        scanner_min_length INTEGER NOT NULL DEFAULT 4,
        scanner_prefix TEXT,
        scanner_suffix TEXT DEFAULT 'Enter',
        updated_at TEXT NOT NULL
      );
    `);
  }

  public getConfiguration(deviceId: string = 'dev_main'): HardwareConfiguration {
    const row = this.db.prepare(`
      SELECT * FROM hardware_configurations WHERE device_id = ?
    `).get(deviceId) as any;

    if (!row) {
      return {
        deviceId,
        printer: { ...DEFAULT_PRINTER_CONFIG },
        drawer: { ...DEFAULT_DRAWER_CONFIG },
        scanner: { ...DEFAULT_SCANNER_CONFIG },
        updatedAt: new Date().toISOString()
      };
    }

    return {
      deviceId: row.device_id,
      printer: {
        type: row.printer_type as any,
        networkAddress: row.printer_address || undefined,
        networkPort: row.printer_port,
        paperWidthMm: row.paper_width as any,
        arabicStrategy: row.arabic_strategy as any,
        autoCut: Boolean(row.auto_cut)
      },
      drawer: {
        enabled: Boolean(row.drawer_enabled),
        kickPin: row.drawer_pin as any,
        pulseDurationMs: row.drawer_pulse_ms,
        openOnCashSale: Boolean(row.drawer_open_on_cash)
      },
      scanner: {
        maxInterKeyDelayMs: row.scanner_max_delay_ms,
        minBarcodeLength: row.scanner_min_length,
        prefix: row.scanner_prefix || undefined,
        suffix: row.scanner_suffix || 'Enter'
      },
      updatedAt: row.updated_at
    };
  }

  public saveConfiguration(config: HardwareConfiguration): void {
    const stmt = this.db.prepare(`
      INSERT INTO hardware_configurations (
        device_id,
        printer_type,
        printer_address,
        printer_port,
        paper_width,
        arabic_strategy,
        auto_cut,
        drawer_enabled,
        drawer_pin,
        drawer_pulse_ms,
        drawer_open_on_cash,
        scanner_max_delay_ms,
        scanner_min_length,
        scanner_prefix,
        scanner_suffix,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(device_id) DO UPDATE SET
        printer_type = excluded.printer_type,
        printer_address = excluded.printer_address,
        printer_port = excluded.printer_port,
        paper_width = excluded.paper_width,
        arabic_strategy = excluded.arabic_strategy,
        auto_cut = excluded.auto_cut,
        drawer_enabled = excluded.drawer_enabled,
        drawer_pin = excluded.drawer_pin,
        drawer_pulse_ms = excluded.drawer_pulse_ms,
        drawer_open_on_cash = excluded.drawer_open_on_cash,
        scanner_max_delay_ms = excluded.scanner_max_delay_ms,
        scanner_min_length = excluded.scanner_min_length,
        scanner_prefix = excluded.scanner_prefix,
        scanner_suffix = excluded.scanner_suffix,
        updated_at = excluded.updated_at
    `);

    stmt.run(
      config.deviceId,
      config.printer.type,
      config.printer.networkAddress || null,
      config.printer.networkPort,
      config.printer.paperWidthMm,
      config.printer.arabicStrategy,
      config.printer.autoCut ? 1 : 0,
      config.drawer.enabled ? 1 : 0,
      config.drawer.kickPin,
      config.drawer.pulseDurationMs,
      config.drawer.openOnCashSale ? 1 : 0,
      config.scanner.maxInterKeyDelayMs,
      config.scanner.minBarcodeLength,
      config.scanner.prefix || null,
      config.scanner.suffix || 'Enter',
      config.updatedAt || new Date().toISOString()
    );
  }
}
