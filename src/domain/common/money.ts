import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

/**
 * Money representation in integer minor currency units (e.g., piastres).
 * Floating-point representation is strictly prohibited in persistence and domain arithmetic.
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
    this.minorUnits = Math.trunc(minorUnits);
  }

  static fromMinor(minorUnits: number): Money {
    return new Money(minorUnits);
  }

  static fromEgp(egp: number): Money {
    return new Money(Math.round(egp * 100));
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

  /**
   * Multiply by basis points (e.g. 1400 = 14%) and divide by 10,000 using half-up rounding.
   */
  multiplyBasisPoints(basisPoints: number): Money {
    if (!Number.isInteger(basisPoints)) {
      throw new AppError('Basis points must be an integer', ErrorCodes.INVALID_NUMERIC_REPRESENTATION);
    }
    const product = BigInt(this.minorUnits) * BigInt(basisPoints);
    const absProduct = product < 0n ? -product : product;
    // half-up: add 5000 before dividing by 10000
    const rounded = (absProduct + 5000n) / 10000n;
    const finalVal = product < 0n ? -rounded : rounded;
    return new Money(Number(finalVal));
  }

  /**
   * Divide with integer quotient and remainder.
   */
  divideWithRemainder(divisor: number): { quotient: Money; remainder: Money } {
    if (divisor === 0) {
      throw new AppError('Division by zero', ErrorCodes.INVALID_NUMERIC_REPRESENTATION);
    }
    const q = Math.trunc(this.minorUnits / divisor);
    const r = this.minorUnits % divisor;
    return {
      quotient: new Money(q),
      remainder: new Money(r)
    };
  }

  /**
   * Allocate money according to integer ratios/weights without losing a single minor unit.
   * If total ratio is 0, splits equally or returns zeroes.
   */
  allocate(weights: number[]): Money[] {
    if (weights.length === 0) return [];
    if (weights.some((w) => w < 0)) {
      throw new AppError('Negative weights are not allowed in allocation', ErrorCodes.INVALID_NUMERIC_REPRESENTATION);
    }

    const totalWeight = weights.reduce((acc, w) => acc + w, 0);
    if (totalWeight === 0) {
      // Return zero for all
      return weights.map(() => Money.zero());
    }

    const totalMinor = this.minorUnits;
    const results: number[] = new Array(weights.length).fill(0);
    let remainder = totalMinor;

    for (let i = 0; i < weights.length; i++) {
      const share = Math.trunc((totalMinor * weights[i]) / totalWeight);
      results[i] = share;
      remainder -= share;
    }

    // Distribute remainder 1 unit at a time to weights with largest fractional parts / first lines
    // To be strictly deterministic: distribute remainder to first non-zero weight lines
    let idx = 0;
    while (remainder > 0 && idx < weights.length) {
      if (weights[idx] > 0) {
        results[idx] += 1;
        remainder -= 1;
      }
      idx++;
      if (idx >= weights.length && remainder > 0) {
        idx = 0; // wrap around if remainder exceeds count of eligible lines
      }
    }

    while (remainder < 0 && idx < weights.length) {
      if (weights[idx] > 0) {
        results[idx] -= 1;
        remainder += 1;
      }
      idx++;
      if (idx >= weights.length && remainder < 0) {
        idx = 0;
      }
    }

    return results.map((units) => new Money(units));
  }

  abs(): Money {
    return new Money(Math.abs(this.minorUnits));
  }

  negate(): Money {
    return new Money(-this.minorUnits);
  }

  equals(other: Money): boolean {
    return this.minorUnits === other.minorUnits;
  }

  compareTo(other: Money): number {
    return this.minorUnits - other.minorUnits;
  }

  isGreaterThan(other: Money): boolean {
    return this.minorUnits > other.minorUnits;
  }

  isGreaterThanOrEqual(other: Money): boolean {
    return this.minorUnits >= other.minorUnits;
  }

  isLessThan(other: Money): boolean {
    return this.minorUnits < other.minorUnits;
  }

  isLessThanOrEqual(other: Money): boolean {
    return this.minorUnits <= other.minorUnits;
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

  toEgp(): number {
    return this.minorUnits / 100;
  }

  toFormatted(currencySymbol = 'EGP'): string {
    const major = Math.floor(Math.abs(this.minorUnits) / 100);
    const minor = Math.abs(this.minorUnits) % 100;
    const sign = this.minorUnits < 0 ? '-' : '';
    return `${sign}${major}.${minor.toString().padStart(2, '0')} ${currencySymbol}`;
  }
}
