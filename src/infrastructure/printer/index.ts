// Hardware adapter placeholder for Printer (Milestone 0)
// In Milestone 0, peripheral ownership is station-local per Architecture Section 24.
export interface PrinterAdapter {
  print(job: unknown): Promise<void>;
}
