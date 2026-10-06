import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

/**
 * Scaled integer representation of quantities.
 * e.g., 500 grams with scale 3 = 0.500 KG.
 */
export class Quantity {
  public readonly scaledValue: number;
  public readonly scale: number;

  constructor(scaledValue: number, scale: number = 0) {
    if (!Number.isSafeInteger(scaledValue) || !Number.isInteger(scale) || scale < 0) {
      throw new AppError(
        `Invalid quantity or scale: value=${scaledValue}, scale=${scale}`,
        ErrorCodes.INVALID_NUMERIC_REPRESENTATION
      );
    }
    this.scaledValue = scaledValue;
    this.scale = scale;
  }

  static fromScaled(scaledValue: number, scale: number = 0): Quantity {
    return new Quantity(scaledValue, scale);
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

  isPositive(): boolean {
    return this.scaledValue > 0;
  }

  isZero(): boolean {
    return this.scaledValue === 0;
  }

  toDisplayString(): string {
    if (this.scale === 0) {
      return this.scaledValue.toString();
    }
    const factor = Math.pow(10, this.scale);
    const whole = Math.floor(this.scaledValue / factor);
    const fraction = (this.scaledValue % factor).toString().padStart(this.scale, '0');
    return `${whole}.${fraction}`;
  }
}
