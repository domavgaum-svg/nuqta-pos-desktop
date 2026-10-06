// Hardware adapter placeholder for Barcode Scanner (Milestone 0)
export interface ScannerAdapter {
  onScan(callback: (barcode: string) => void): void;
}
