import { HardwareRepository } from './hardware-repository.js';
import { EscposPrinterAdapter } from './printer-adapter.js';
import { CashDrawerService, OpenDrawerOptions } from './cash-drawer-service.js';
import { BarcodeScannerHandler } from './scanner-service.js';
import { HardwareConfiguration, PrintableReceiptDocument, PrintResult, PrinterStatus } from './types.js';
import { AuditRepository } from '../repositories/audit.repository.js';
import { getLogger } from '../../core/logging/logger.js';

export class HardwareService {
  private readonly logger = getLogger();
  private printerAdapter: EscposPrinterAdapter;
  private cashDrawerService: CashDrawerService;
  private scannerHandler: BarcodeScannerHandler;

  constructor(
    private readonly repo: HardwareRepository,
    private readonly auditRepo?: AuditRepository,
    deviceId: string = 'dev_main'
  ) {
    const config = this.repo.getConfiguration(deviceId);
    this.printerAdapter = new EscposPrinterAdapter(config.printer);
    this.cashDrawerService = new CashDrawerService(this.printerAdapter, config.drawer, this.auditRepo);
    this.scannerHandler = new BarcodeScannerHandler(config.scanner);
  }

  public getConfiguration(deviceId: string = 'dev_main'): HardwareConfiguration {
    return this.repo.getConfiguration(deviceId);
  }

  public saveConfiguration(config: HardwareConfiguration): void {
    config.updatedAt = new Date().toISOString();
    this.repo.saveConfiguration(config);

    // Live-update running hardware components
    this.printerAdapter.updateConfig(config.printer);
    this.cashDrawerService.updateConfig(config.drawer);
    this.cashDrawerService.setPrinterAdapter(this.printerAdapter);
    this.scannerHandler.updateConfig(config.scanner);

    this.logger.info({ deviceId: config.deviceId, printerType: config.printer.type }, 'Hardware configuration updated');
  }

  public getPrinterAdapter(): EscposPrinterAdapter {
    return this.printerAdapter;
  }

  public getCashDrawerService(): CashDrawerService {
    return this.cashDrawerService;
  }

  public getScannerHandler(): BarcodeScannerHandler {
    return this.scannerHandler;
  }

  public async getPrinterStatus(): Promise<PrinterStatus> {
    return this.printerAdapter.getStatus();
  }

  public async printReceipt(document: PrintableReceiptDocument): Promise<PrintResult> {
    try {
      const result = await this.printerAdapter.print(document);
      return result;
    } catch (err) {
      // Invariant: Hardware failures must never throw unhandled exceptions (Rule 28)
      const errorMsg = (err as Error).message || 'Printer execution error';
      this.logger.error({ err }, 'Non-fatal print error');
      return {
        success: false,
        jobId: 'err',
        rawBytesLength: 0,
        target: this.printerAdapter.getConfig().type,
        error: errorMsg
      };
    }
  }

  public async openCashDrawer(options: OpenDrawerOptions): Promise<{ success: boolean; error?: string }> {
    return this.cashDrawerService.openDrawer(options);
  }

  public async testPrinter(storeName: string = 'POS Main Store'): Promise<PrintResult> {
    const testDoc: PrintableReceiptDocument = {
      storeName,
      title: 'إيصال اختبار الطابعة / PRINTER TEST',
      invoiceNumber: 'TEST-0001',
      date: new Date().toISOString(),
      cashierName: 'Admin Hardware Test',
      items: [
        {
          name: 'اختبار الطباعة الحرارية',
          variant: 'Standard',
          quantity: 1,
          unitPriceMinor: 1000,
          lineTotalMinor: 1000
        },
        {
          name: 'ESC/POS Hardware Test',
          variant: '80mm/58mm',
          quantity: 2,
          unitPriceMinor: 500,
          lineTotalMinor: 1000
        }
      ],
      subtotalMinor: 2000,
      discountMinor: 0,
      taxMinor: 300,
      grandTotalMinor: 2300,
      payments: [
        {
          methodName: 'CASH',
          amountAppliedMinor: 2300
        }
      ],
      qrPayload: 'https://zatca.gov.sa/test-invoice-hardware-verification-receipt',
      footerText: 'تم اختبار الطابعة بنجاح - Test Completed Successfully'
    };

    return this.printReceipt(testDoc);
  }

  public async testCashDrawer(): Promise<{ success: boolean; error?: string }> {
    return this.openCashDrawer({
      reason: 'TEST',
      note: 'Admin hardware test screen kick'
    });
  }
}
