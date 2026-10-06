import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';
import { Money } from './money.js';

/**
 * Fixed cost scale according to docs/data-model.md Section 3.3:
 * COST_SCALE = 1000 cost-subunits per piastre
 * 1 piastre = 1000 cost-subunits
 * 1 EGP     = 100,000 cost-subunits
 */
export const COST_SCALE = 1000;

export class InventoryCost {
  public readonly scaledUnits: bigint;

  constructor(scaledUnits: bigint | number | null | undefined) {
    if (scaledUnits === null || scaledUnits === undefined) {
      this.scaledUnits = 0n;
    } else if (typeof scaledUnits === 'number') {
      this.scaledUnits = BigInt(Math.trunc(scaledUnits));
    } else {
      this.scaledUnits = scaledUnits;
    }
  }

  static fromScaled(scaledUnits: bigint | number | null | undefined): InventoryCost {
    return new InventoryCost(scaledUnits);
  }

  static fromPiastres(piastres: number): InventoryCost {
    if (!Number.isSafeInteger(piastres)) {
      throw new AppError('Piastres must be a safe integer', ErrorCodes.INVALID_NUMERIC_REPRESENTATION);
    }
    return new InventoryCost(BigInt(piastres) * BigInt(COST_SCALE));
  }

  static fromEgp(egp: number): InventoryCost {
    const piastres = Math.round(egp * 100);
    return InventoryCost.fromPiastres(piastres);
  }

  static zero(): InventoryCost {
    return new InventoryCost(0n);
  }

  add(other: InventoryCost): InventoryCost {
    return new InventoryCost(this.scaledUnits + other.scaledUnits);
  }

  subtract(other: InventoryCost): InventoryCost {
    return new InventoryCost(this.scaledUnits - other.scaledUnits);
  }

  multiply(scalar: bigint | number): InventoryCost {
    const s = typeof scalar === 'number' ? BigInt(Math.trunc(scalar)) : scalar;
    return new InventoryCost(this.scaledUnits * s);
  }

  /**
   * Exact integer division with truncation towards zero.
   */
  divide(divisor: bigint | number): InventoryCost {
    const d = typeof divisor === 'number' ? BigInt(Math.trunc(divisor)) : divisor;
    if (d === 0n) {
      throw new AppError('Division by zero in inventory cost', ErrorCodes.INVALID_NUMERIC_REPRESENTATION);
    }
    return new InventoryCost(this.scaledUnits / d);
  }

  toPiastres(): number {
    return Number(this.scaledUnits / BigInt(COST_SCALE));
  }

  toMoney(): Money {
    // Round to nearest piastre: (scaledUnits + 500) / 1000 for positive
    const absVal = this.scaledUnits < 0n ? -this.scaledUnits : this.scaledUnits;
    const rounded = (absVal + BigInt(COST_SCALE / 2)) / BigInt(COST_SCALE);
    const finalVal = this.scaledUnits < 0n ? -rounded : rounded;
    return new Money(Number(finalVal));
  }

  toNumber(): number {
    return Number(this.scaledUnits);
  }

  equals(other: InventoryCost): boolean {
    return this.scaledUnits === other.scaledUnits;
  }

  isZero(): boolean {
    return this.scaledUnits === 0n;
  }

  isPositive(): boolean {
    return this.scaledUnits > 0n;
  }

  isNegative(): boolean {
    return this.scaledUnits < 0n;
  }
}
