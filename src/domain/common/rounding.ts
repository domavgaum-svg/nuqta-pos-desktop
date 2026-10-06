import { Money } from './money.js';

export type RoundingMode = 'HALF_UP';

export interface RoundingResult {
  roundedAmount: Money;
  delta: Money;
}

/**
 * Centralized Domain Rounding Engine.
 * Rules from docs/data-model.md Section 22:
 * "Rounding is centralized in one Domain function and never independently implemented in UI/report code."
 */
export class RoundingEngine {
  /**
   * Rounds a fractional value (e.g. from tax or discount calculation) to the nearest minor currency unit using half-up.
   */
  static roundHalfUp(numerator: bigint, denominator: bigint): { rounded: number; deltaMinor: number } {
    if (denominator === 0n) {
      throw new Error('Denominator cannot be zero in rounding');
    }
    const absNum = numerator < 0n ? -numerator : numerator;
    const absDen = denominator < 0n ? -denominator : denominator;

    // Half up: add half of denominator before integer division
    const half = absDen / 2n;
    const quotient = (absNum + half) / absDen;
    const signedQuotient = numerator < 0n ? -quotient : quotient;

    // Delta = quotient - (numerator / denominator) in scaled terms
    const exactScaled = (numerator * 1000n) / denominator;
    const roundedScaled = signedQuotient * 1000n;
    const deltaMinor = Number((roundedScaled - exactScaled) / 1000n);

    return {
      rounded: Number(signedQuotient),
      deltaMinor
    };
  }

  /**
   * Reconcile line totals with document total.
   */
  static reconcileDocumentTotal(calculatedTotal: Money, expectedTotal: Money): RoundingResult {
    const delta = expectedTotal.subtract(calculatedTotal);
    return {
      roundedAmount: expectedTotal,
      delta
    };
  }
}
