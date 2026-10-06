export class EscposCommands {
  // 1. Initialization
  static readonly INIT = Buffer.from([0x1B, 0x40]); // ESC @

  // 2. Alignment
  static readonly ALIGN_LEFT = Buffer.from([0x1B, 0x61, 0x00]); // ESC a 0
  static readonly ALIGN_CENTER = Buffer.from([0x1B, 0x61, 0x01]); // ESC a 1
  static readonly ALIGN_RIGHT = Buffer.from([0x1B, 0x61, 0x02]); // ESC a 2

  // 3. Text Formatting
  static readonly BOLD_ON = Buffer.from([0x1B, 0x45, 0x01]); // ESC E 1
  static readonly BOLD_OFF = Buffer.from([0x1B, 0x45, 0x00]); // ESC E 0
  static readonly DOUBLE_SIZE = Buffer.from([0x1D, 0x21, 0x11]); // GS ! 0x11 (2x width & height)
  static readonly NORMAL_SIZE = Buffer.from([0x1D, 0x21, 0x00]); // GS ! 0x00

  // 4. Feeds & Cuts
  static readonly LINE_FEED = Buffer.from([0x0A]);
  static feedLines(n: number): Buffer {
    return Buffer.from([0x1B, 0x64, Math.max(1, Math.min(255, n))]); // ESC d n
  }

  static cutPaper(partial: boolean = true): Buffer {
    // GS V 1 (partial cut) or GS V 0 (full cut)
    return Buffer.from([0x1D, 0x56, partial ? 0x01 : 0x00]);
  }

  // 5. Cash Drawer Kick Pulse
  static kickCashDrawer(pin: 0 | 1 = 0, onTime: number = 25, offTime: number = 250): Buffer {
    // ESC p m t1 t2
    // m = 0 (pin 2), m = 1 (pin 5)
    // pulse ON time = onTime * 2ms
    // pulse OFF time = offTime * 2ms
    return Buffer.from([
      0x1B,
      0x70,
      pin === 1 ? 0x01 : 0x00,
      Math.min(255, Math.max(1, onTime)),
      Math.min(255, Math.max(1, offTime))
    ]);
  }

  // 6. 1-bit Monochrome Raster Bit Image (GS v 0)
  // Standard ESC/POS bitmap command: GS v 0 m xL xH yL yH d1...dk
  static buildRasterBitImage(widthDots: number, heightDots: number, bitmapData: Buffer): Buffer {
    const widthBytes = Math.ceil(widthDots / 8);
    const xL = widthBytes % 256;
    const xH = Math.floor(widthBytes / 256);
    const yL = heightDots % 256;
    const yH = Math.floor(heightDots / 256);

    const header = Buffer.from([
      0x1D, 0x76, 0x30, 0x00, // GS v 0 0 (normal density)
      xL, xH,
      yL, yH
    ]);

    return Buffer.concat([header, bitmapData]);
  }
}

export class EscposPacketBuilder {
  private chunks: Buffer[] = [];

  constructor() {
    this.chunks.push(EscposCommands.INIT);
  }

  alignLeft(): this {
    this.chunks.push(EscposCommands.ALIGN_LEFT);
    return this;
  }

  alignCenter(): this {
    this.chunks.push(EscposCommands.ALIGN_CENTER);
    return this;
  }

  alignRight(): this {
    this.chunks.push(EscposCommands.ALIGN_RIGHT);
    return this;
  }

  bold(enable: boolean = true): this {
    this.chunks.push(enable ? EscposCommands.BOLD_ON : EscposCommands.BOLD_OFF);
    return this;
  }

  doubleSize(): this {
    this.chunks.push(EscposCommands.DOUBLE_SIZE);
    return this;
  }

  normalSize(): this {
    this.chunks.push(EscposCommands.NORMAL_SIZE);
    return this;
  }

  text(str: string): this {
    this.chunks.push(Buffer.from(str, 'utf-8'));
    return this;
  }

  textLine(str: string): this {
    this.chunks.push(Buffer.from(str + '\n', 'utf-8'));
    return this;
  }

  feed(n: number = 1): this {
    this.chunks.push(EscposCommands.feedLines(n));
    return this;
  }

  rasterImage(widthDots: number, heightDots: number, bitmapBuffer: Buffer): this {
    this.chunks.push(EscposCommands.buildRasterBitImage(widthDots, heightDots, bitmapBuffer));
    return this;
  }

  cut(partial: boolean = true): this {
    this.chunks.push(EscposCommands.cutPaper(partial));
    return this;
  }

  kickDrawer(pin: 0 | 1 = 0): this {
    this.chunks.push(EscposCommands.kickCashDrawer(pin));
    return this;
  }

  raw(buffer: Buffer): this {
    this.chunks.push(buffer);
    return this;
  }

  build(): Buffer {
    return Buffer.concat(this.chunks);
  }
}
