import { BarcodeScannerConfig } from './types.js';

export interface KeyStrokeEvent {
  key: string;
  timestampMs?: number;
}

export type BarcodeScannedListener = (barcode: string) => void;

export class BarcodeScannerHandler {
  private buffer: string = '';
  private lastKeyTimeMs: number = 0;
  private keyTimes: number[] = [];
  private listeners: Set<BarcodeScannedListener> = new Set();
  private config: BarcodeScannerConfig;

  constructor(config?: Partial<BarcodeScannerConfig>) {
    this.config = {
      maxInterKeyDelayMs: config?.maxInterKeyDelayMs ?? 50,
      minBarcodeLength: config?.minBarcodeLength ?? 4,
      prefix: config?.prefix,
      suffix: config?.suffix ?? 'Enter'
    };
  }

  public updateConfig(newConfig: Partial<BarcodeScannerConfig>): void {
    this.config = { ...this.config, ...newConfig };
  }

  public getConfig(): BarcodeScannerConfig {
    return { ...this.config };
  }

  public onScan(listener: BarcodeScannedListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Processes a single key stroke event.
   * Returns true if the key stroke was consumed as part of a scanner burst or barcode scan.
   */
  public handleKeyStroke(event: KeyStrokeEvent): { isBarcode: boolean; barcode?: string; consumed: boolean } {
    const now = event.timestampMs ?? Date.now();
    const key = event.key;

    // Check suffix (usually Enter)
    const isTerminator = key === 'Enter' || key === '\n' || key === this.config.suffix;

    if (isTerminator) {
      if (this.buffer.length >= this.config.minBarcodeLength && this.isHardwareBurst()) {
        let finalBarcode = this.buffer;
        if (this.config.prefix && finalBarcode.startsWith(this.config.prefix)) {
          finalBarcode = finalBarcode.slice(this.config.prefix.length);
        }

        const barcode = finalBarcode;
        this.reset();
        this.emitScan(barcode);
        return { isBarcode: true, barcode, consumed: true };
      }

      // Terminator without valid burst: reset
      this.reset();
      return { isBarcode: false, consumed: false };
    }

    // Ignore non-printable control keys (Shift, Ctrl, Alt, Meta)
    if (key.length > 1) {
      return { isBarcode: false, consumed: false };
    }

    // Check time elapsed since previous keystroke
    if (this.buffer.length > 0) {
      const delay = now - this.lastKeyTimeMs;
      if (delay > this.config.maxInterKeyDelayMs) {
        // Delay exceeded: this was manual typing, reset buffer
        this.reset();
      }
    }

    this.buffer += key;
    this.keyTimes.push(now);
    this.lastKeyTimeMs = now;

    return { isBarcode: false, consumed: this.buffer.length > 2 };
  }

  /**
   * Attaches global DOM keydown listener in browser environment.
   */
  public attachDomListener(target: Window | Document | HTMLElement = typeof window !== 'undefined' ? window : ({} as any)): () => void {
    if (!target || typeof (target as any).addEventListener !== 'function') {
      return () => {};
    }

    const handler = (e: any) => {
      // Don't intercept if user is typing in regular text inputs unless it's a very fast burst
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      const isInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');

      const result = this.handleKeyStroke({
        key: e.key,
        timestampMs: e.timeStamp ? performance.now() : Date.now()
      });

      if (result.isBarcode && isInput) {
        // Prevent default submit or form action on scanner Enter
        if (typeof e.preventDefault === 'function') {
          e.preventDefault();
        }
      }
    };

    (target as any).addEventListener('keydown', handler);
    return () => {
      (target as any).removeEventListener('keydown', handler);
    };
  }

  private isHardwareBurst(): boolean {
    if (this.keyTimes.length < this.config.minBarcodeLength) {
      return false;
    }

    // Calculate maximum and average inter-key delay
    let totalDelay = 0;
    let maxDelay = 0;
    for (let i = 1; i < this.keyTimes.length; i++) {
      const delay = this.keyTimes[i] - this.keyTimes[i - 1];
      totalDelay += delay;
      if (delay > maxDelay) {
        maxDelay = delay;
      }
    }

    const avgDelay = totalDelay / (this.keyTimes.length - 1);
    // Standard hardware barcode scanners fire characters < 30ms apart
    return maxDelay <= this.config.maxInterKeyDelayMs && avgDelay <= this.config.maxInterKeyDelayMs;
  }

  private reset(): void {
    this.buffer = '';
    this.keyTimes = [];
    this.lastKeyTimeMs = 0;
  }

  private emitScan(barcode: string): void {
    for (const listener of this.listeners) {
      try {
        listener(barcode);
      } catch (err) {
        // Prevent listener errors from breaking scanner handler
      }
    }
  }
}
