import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

/**
 * Money representation in minor currency units (e.g., piastres).
 * Floating-point representation is strictly prohibited.
 */
export class Money {
  public readonly minorUnits: number;

  constructor(minorUnits: number) {
    if (!Number.isSafeInteger(minorUnits)) {
      throw new AppError(
        `Invalid money value: ${minorUnits}. Money MUST be a safe integer in minor units.`,
        ErrorCodes.INVALID_NUMERIC_REPRESENTATION
      );
    }
    this.minorUnits = minorUnits;
  }

  static fromMinor(minorUnits: number): Money {
    return new Money(minorUnits);
  }

  static zero(): Money {
    return new Money(0);
  }

  add(other: Money): Money {
    return new Money(this.minorUnits + other.minorUnits);
  }

  subtract(other: Money): Money {
    return new Money(this.minorUnits - other.minorUnits);
  }

  multiply(scalar: number): Money {
    if (!Number.isInteger(scalar)) {
      throw new AppError('Multiplier must be an integer', ErrorCodes.INVALID_NUMERIC_REPRESENTATION);
    }
    return new Money(this.minorUnits * scalar);
  }

  equals(other: Money): boolean {
    return this.minorUnits === other.minorUnits;
  }

  isPositive(): boolean {
    return this.minorUnits > 0;
  }

  isNegative(): boolean {
    return this.minorUnits < 0;
  }

  isZero(): boolean {
    return this.minorUnits === 0;
  }

  /**
   * Formatted string for UI presentation only. Domain calculations never use this.
   */
  toFormatted(currencySymbol = 'EGP'): string {
    const major = Math.floor(Math.abs(this.minorUnits) / 100);
    const minor = Math.abs(this.minorUnits) % 100;
    const sign = this.minorUnits < 0 ? '-' : '';
    return `${sign}${major}.${minor.toString().padStart(2, '0')} ${currencySymbol}`;
  }
}
