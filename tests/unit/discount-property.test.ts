import { describe, it, expect } from 'vitest';
import { DiscountAllocator, DiscountableLine } from '../../src/domain/discounts/discount-allocator.js';
import { Money } from '../../src/domain/common/money.js';

describe('P1 & Quality Gate 1: Property-style Discount Allocation Invariants', () => {
  it('guarantees that distributed document discount always sums exactly across 100 pseudo-random collections', () => {
    // Run 100 randomized cases
    for (let seed = 1; seed <= 100; seed++) {
      const numLines = (seed % 15) + 1; // 1 to 15 lines
      const lines: DiscountableLine[] = [];
      let totalEligibleMinor = 0;

      for (let i = 0; i < numLines; i++) {
        // Varying prices from 10 piastres to 1000 EGP
        const priceMinor = ((seed * 37 + i * 19) % 100000) + 10;
        lines.push({
          lineId: `line-${seed}-${i}`,
          eligibleAmount: new Money(priceMinor)
        });
        totalEligibleMinor += priceMinor;
      }

      // Varying discount from 1 piastre up to totalEligibleMinor
      const discountMinor = Math.max(1, Math.floor((totalEligibleMinor * (seed % 95 + 1)) / 100));
      const docDiscount = new Money(discountMinor);

      const allocations = DiscountAllocator.allocateDocumentDiscount(lines, docDiscount);

      // Invariant 1: Sum of allocated discounts MUST exactly equal docDiscount
      const totalAllocated = allocations.reduce((sum, a) => sum.add(a.allocatedDiscount), Money.zero());
      expect(totalAllocated.minorUnits).toBe(docDiscount.minorUnits);

      // Invariant 2: No individual line discount exceeds its eligible amount
      allocations.forEach((alloc, idx) => {
        expect(alloc.allocatedDiscount.minorUnits).toBeLessThanOrEqual(lines[idx].eligibleAmount.minorUnits);
        expect(alloc.allocatedDiscount.minorUnits).toBeGreaterThanOrEqual(0);
      });
    }
  });
});
