export type PrinterConnectionType = 'MOCK' | 'NETWORK' | 'SYSTEM';
export type ArabicPrintStrategy = 'RASTER' | 'TEXT';
export type PaperWidthMm = 58 | 80;

export interface PrinterConfig {
  type: PrinterConnectionType;
  networkAddress?: string;
  networkPort: number;
  paperWidthMm: PaperWidthMm;
  arabicStrategy: ArabicPrintStrategy;
  autoCut: boolean;
}

export interface CashDrawerConfig {
  enabled: boolean;
  kickPin: 0 | 1; // 0 = pin 2, 1 = pin 5
  pulseDurationMs: number;
  openOnCashSale: boolean;
}

export interface BarcodeScannerConfig {
  maxInterKeyDelayMs: number; // max ms between keystrokes to qualify as scanner (default 50ms)
  minBarcodeLength: number;   // minimum barcode length (default 4)
  prefix?: string;
  suffix?: string;
}

export interface HardwareConfiguration {
  deviceId: string;
  printer: PrinterConfig;
  drawer: CashDrawerConfig;
  scanner: BarcodeScannerConfig;
  updatedAt: string;
}

export interface PrintableReceiptItem {
  name: string;
  variant?: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export interface PrintableReceiptDocument {
  storeName: string;
  title: string;
  invoiceNumber: string;
  date: string;
  cashierName: string;
  items: PrintableReceiptItem[];
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  grandTotalMinor: number;
  payments: Array<{
    methodName: string;
    amountAppliedMinor: number;
    amountReceivedMinor?: number;
    changeGivenMinor?: number;
  }>;
  qrPayload?: string;
  footerText?: string;
}

export interface PrintResult {
  success: boolean;
  jobId: string;
  rawBytesLength: number;
  target: string;
  error?: string;
}

export interface PrinterStatus {
  online: boolean;
  paperPresent: boolean;
  drawerOpen?: boolean;
}

export interface IPrinterAdapter {
  print(document: PrintableReceiptDocument): Promise<PrintResult>;
  openCashDrawer(): Promise<boolean>;
  getStatus(): Promise<PrinterStatus>;
  getLastRawOutput?(): Buffer;
}
