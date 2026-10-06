import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

/**
 * Scaled integer representation of quantities.
 * e.g., 500 with scale 3 = 0.500 KG.
 * 24 with scale 0 = 24 pieces.
 */
export class Quantity {
  public readonly scaledValue: number;
  public readonly scale: number;

  constructor(scaledValue: number, scale: number = 0) {
    if (!Number.isSafeInteger(scaledValue) || !Number.isInteger(scale) || scale < 0 || scale > 6) {
      throw new AppError(
        `Invalid quantity or scale: value=${scaledValue}, scale=${scale}`,
        ErrorCodes.INVALID_NUMERIC_REPRESENTATION
      );
    }
    this.scaledValue = Math.trunc(scaledValue);
    this.scale = scale;
  }

  static fromScaled(scaledValue: number, scale: number = 0): Quantity {
    return new Quantity(scaledValue, scale);
  }

  static fromDecimal(val: number, scale: number = 3): Quantity {
    const factor = Math.pow(10, scale);
    return new Quantity(Math.round(val * factor), scale);
  }

  static zero(scale: number = 0): Quantity {
    return new Quantity(0, scale);
  }

  /**
   * Exact conversion to base units using packaging factor_to_base and unit scales:
   * quantity_base_scaled = quantity_selling_scaled * factor_to_base * 10^(base_scale - selling_scale)
   */
  convertToBase(factorToBase: number, baseScale: number): Quantity {
    if (!Number.isInteger(factorToBase) || factorToBase <= 0) {
      throw new AppError('factor_to_base must be a positive integer', ErrorCodes.INVALID_NUMERIC_REPRESENTATION);
    }
    const scaleDiff = baseScale - this.scale;
    let baseVal = BigInt(this.scaledValue) * BigInt(factorToBase);

    if (scaleDiff > 0) {
      baseVal = baseVal * BigInt(Math.pow(10, scaleDiff));
    } else if (scaleDiff < 0) {
      const divisor = BigInt(Math.pow(10, -scaleDiff));
      baseVal = baseVal / divisor;
    }

    return new Quantity(Number(baseVal), baseScale);
  }

  add(other: Quantity): Quantity {
    if (this.scale !== other.scale) {
      throw new AppError('Cannot add quantities with different scales directly', ErrorCodes.INVALID_NUMERIC_REPRESENTATION);
    }
    return new Quantity(this.scaledValue + other.scaledValue, this.scale);
  }

  subtract(other: Quantity): Quantity {
    if (this.scale !== other.scale) {
      throw new AppError('Cannot subtract quantities with different scales directly', ErrorCodes.INVALID_NUMERIC_REPRESENTATION);
    }
    return new Quantity(this.scaledValue - other.scaledValue, this.scale);
  }

  multiply(scalar: number): Quantity {
    if (!Number.isInteger(scalar)) {
      throw new AppError('Multiplier must be an integer', ErrorCodes.INVALID_NUMERIC_REPRESENTATION);
    }
    return new Quantity(this.scaledValue * scalar, this.scale);
  }

  isPositive(): boolean {
    return this.scaledValue > 0;
  }

  isZero(): boolean {
    return this.scaledValue === 0;
  }

  isNegative(): boolean {
    return this.scaledValue < 0;
  }

  equals(other: Quantity): boolean {
    return this.scaledValue === other.scaledValue && this.scale === other.scale;
  }

  toDecimal(): number {
    return this.scaledValue / Math.pow(10, this.scale);
  }

  toDisplayString(): string {
    if (this.scale === 0) {
      return this.scaledValue.toString();
    }
    const factor = Math.pow(10, this.scale);
    const whole = Math.floor(Math.abs(this.scaledValue) / factor);
    const fraction = (Math.abs(this.scaledValue) % factor).toString().padStart(this.scale, '0');
    const sign = this.scaledValue < 0 ? '-' : '';
    return `${sign}${whole}.${fraction}`;
  }
}
