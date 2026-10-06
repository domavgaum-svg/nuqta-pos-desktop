import net from 'node:net';
import {
  IPrinterAdapter,
  PrinterConfig,
  PrintableReceiptDocument,
  PrintResult,
  PrinterStatus
} from './types.js';
import { EscposCommands, EscposPacketBuilder } from './escpos.js';
import { ArabicRasterRenderer } from './arabic-raster-renderer.js';
import { generateUuid } from '../../domain/common/id.js';

export class EscposPrinterAdapter implements IPrinterAdapter {
  private lastRawOutput: Buffer = Buffer.alloc(0);
  private mockFailNextPrint: boolean = false;
  private mockFailDrawer: boolean = false;

  constructor(private config: PrinterConfig) {}

  public updateConfig(newConfig: PrinterConfig): void {
    this.config = { ...newConfig };
  }

  public getConfig(): PrinterConfig {
    return { ...this.config };
  }

  public setMockFailures(failPrint: boolean, failDrawer: boolean = false): void {
    this.mockFailNextPrint = failPrint;
    this.mockFailDrawer = failDrawer;
  }

  public getLastRawOutput(): Buffer {
    return this.lastRawOutput;
  }

  public async getStatus(): Promise<PrinterStatus> {
    if (this.config.type === 'MOCK') {
      return {
        online: !this.mockFailNextPrint,
        paperPresent: true,
        drawerOpen: false
      };
    }

    if (this.config.type === 'NETWORK') {
      const isReachable = await this.pingNetworkPrinter();
      return {
        online: isReachable,
        paperPresent: isReachable
      };
    }

    return {
      online: true,
      paperPresent: true
    };
  }

  public async print(document: PrintableReceiptDocument): Promise<PrintResult> {
    const jobId = generateUuid();
    const target = this.config.type === 'NETWORK'
      ? `${this.config.networkAddress || '127.0.0.1'}:${this.config.networkPort || 9100}`
      : this.config.type;

    try {
      // 1. Build ESC/POS Packet
      const packetBuilder = new EscposPacketBuilder();

      if (this.config.arabicStrategy === 'RASTER') {
        // Render whole document including Arabic, headers, items, and QR into 1-bit raster
        const rasterData = ArabicRasterRenderer.render(document, this.config.paperWidthMm);
        packetBuilder.raw(rasterData);
      } else {
        // Plain text fallback
        packetBuilder
          .alignCenter()
          .doubleSize()
          .textLine(document.storeName)
          .normalSize()
          .textLine(document.title)
          .alignLeft()
          .textLine(`Inv: ${document.invoiceNumber}`)
          .textLine(`Date: ${document.date}`)
          .feed(1);

        for (const it of document.items) {
          const price = (it.unitPriceMinor / 100).toFixed(2);
          const total = (it.lineTotalMinor / 100).toFixed(2);
          packetBuilder.textLine(`${it.name} x${it.quantity} @${price} = ${total}`);
        }

        const totalFormatted = (document.grandTotalMinor / 100).toFixed(2);
        packetBuilder
          .feed(1)
          .alignRight()
          .bold(true)
          .textLine(`TOTAL: ${totalFormatted}`)
          .bold(false);
      }

      // Feed lines and cut paper if configured
      packetBuilder.feed(3);
      if (this.config.autoCut) {
        packetBuilder.cut(true);
      }

      const rawBytes = packetBuilder.build();
      this.lastRawOutput = rawBytes;

      // 2. Transmit to printer device
      if (this.config.type === 'MOCK') {
        if (this.mockFailNextPrint) {
          return {
            success: false,
            jobId,
            rawBytesLength: rawBytes.length,
            target,
            error: 'Simulated hardware failure: printer out of paper or disconnected'
          };
        }
        return {
          success: true,
          jobId,
          rawBytesLength: rawBytes.length,
          target
        };
      }

      if (this.config.type === 'NETWORK') {
        await this.sendToNetwork(rawBytes);
        return {
          success: true,
          jobId,
          rawBytesLength: rawBytes.length,
          target
        };
      }

      // SYSTEM / OS spooler fallback
      return {
        success: true,
        jobId,
        rawBytesLength: rawBytes.length,
        target: 'SYSTEM_SPOOLER'
      };
    } catch (err) {
      const errorMsg = (err as Error).message || 'Printer transmission error';
      return {
        success: false,
        jobId,
        rawBytesLength: this.lastRawOutput.length,
        target,
        error: errorMsg
      };
    }
  }

  public async openCashDrawer(): Promise<boolean> {
    if (this.config.type === 'MOCK') {
      if (this.mockFailDrawer) return false;
      this.lastRawOutput = EscposCommands.kickCashDrawer(0);
      return true;
    }

    try {
      const pulseBuffer = EscposCommands.kickCashDrawer(0);
      this.lastRawOutput = pulseBuffer;

      if (this.config.type === 'NETWORK') {
        await this.sendToNetwork(pulseBuffer);
      }
      return true;
    } catch {
      return false;
    }
  }

  private async pingNetworkPrinter(timeoutMs: number = 1000): Promise<boolean> {
    const host = this.config.networkAddress || '127.0.0.1';
    const port = this.config.networkPort || 9100;

    return new Promise<boolean>((resolve) => {
      const socket = new net.Socket();
      let resolved = false;

      const finish = (result: boolean) => {
        if (!resolved) {
          resolved = true;
          socket.destroy();
          resolve(result);
        }
      };

      socket.setTimeout(timeoutMs);
      socket.on('connect', () => finish(true));
      socket.on('timeout', () => finish(false));
      socket.on('error', () => finish(false));

      socket.connect(port, host);
    });
  }

  private async sendToNetwork(data: Buffer, timeoutMs: number = 3000): Promise<void> {
    const host = this.config.networkAddress || '127.0.0.1';
    const port = this.config.networkPort || 9100;

    return new Promise<void>((resolve, reject) => {
      const socket = new net.Socket();
      let finished = false;

      const cleanup = (err?: Error) => {
        if (!finished) {
          finished = true;
          socket.destroy();
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        }
      };

      socket.setTimeout(timeoutMs);
      socket.on('timeout', () => cleanup(new Error(`Printer network timeout (${host}:${port})`)));
      socket.on('error', (err) => cleanup(err));

      socket.connect(port, host, () => {
        socket.write(data, (writeErr) => {
          if (writeErr) {
            cleanup(writeErr);
          } else {
            socket.end(() => cleanup());
          }
        });
      });
    });
  }
}
