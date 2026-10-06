import { Money } from '../common/money.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface DiscountableLine {
  lineId: string;
  eligibleAmount: Money; // gross minus existing line discount
}

export interface AllocatedDiscountResult {
  lineId: string;
  allocatedDiscount: Money;
}

export class DiscountAllocator {
  /**
   * Deterministically allocates a document-level discount across eligible lines.
   * Invariant: SUM(allocated line document discounts) === documentDiscountTotal.
   */
  static allocateDocumentDiscount(
    lines: DiscountableLine[],
    documentDiscount: Money
  ): AllocatedDiscountResult[] {
    if (lines.length === 0) {
      if (!documentDiscount.isZero()) {
        throw new AppError(
          'Cannot allocate discount on empty lines',
          ErrorCodes.VALIDATION_ERROR
        );
      }
      return [];
    }

    if (documentDiscount.isNegative()) {
      throw new AppError(
        'Document discount cannot be negative',
        ErrorCodes.VALIDATION_ERROR
      );
    }

    const totalEligible = lines.reduce(
      (sum, l) => sum.add(l.eligibleAmount),
      Money.zero()
    );

    if (documentDiscount.isGreaterThan(totalEligible)) {
      throw new AppError(
        `Document discount (${documentDiscount.minorUnits}) exceeds total eligible line amount (${totalEligible.minorUnits})`,
        ErrorCodes.VALIDATION_ERROR
      );
    }

    if (documentDiscount.isZero() || totalEligible.isZero()) {
      return lines.map((l) => ({
        lineId: l.lineId,
        allocatedDiscount: Money.zero()
      }));
    }

    // Proportional allocation with exact remainder distribution
    const weights = lines.map((l) => l.eligibleAmount.minorUnits);
    const allocated = documentDiscount.allocate(weights);

    // Verify invariant
    const sumAllocated = allocated.reduce((sum, m) => sum.add(m), Money.zero());
    if (!sumAllocated.equals(documentDiscount)) {
      throw new AppError(
        `Discount allocation invariant violated: expected ${documentDiscount.minorUnits}, got ${sumAllocated.minorUnits}`,
        ErrorCodes.SYSTEM_ERROR
      );
    }

    return lines.map((l, index) => ({
      lineId: l.lineId,
      allocatedDiscount: allocated[index]
    }));
  }
}
