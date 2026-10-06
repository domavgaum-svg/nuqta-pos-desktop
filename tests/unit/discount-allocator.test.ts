import { describe, it, expect } from 'vitest';
import { DiscountAllocator, DiscountableLine } from '../../src/domain/discounts/discount-allocator.js';
import { Money } from '../../src/domain/common/money.js';

describe('Domain: DiscountAllocator (Deterministic proportional distribution)', () => {
  it('allocates document discount proportionally across multiple lines', () => {
    const lines: DiscountableLine[] = [
      { lineId: 'line-1', eligibleAmount: new Money(10000) }, // 100.00
      { lineId: 'line-2', eligibleAmount: new Money(20000) }  // 200.00
    ];
    // Total eligible = 300.00, discount = 30.00
    const docDiscount = new Money(3000);
    const result = DiscountAllocator.allocateDocumentDiscount(lines, docDiscount);

    expect(result[0].allocatedDiscount.minorUnits).toBe(1000); // 10.00
    expect(result[1].allocatedDiscount.minorUnits).toBe(2000); // 20.00
    const sum = result.reduce((acc, r) => acc.add(r.allocatedDiscount), Money.zero());
    expect(sum.minorUnits).toBe(3000);
  });

  it('handles minor unit remainder deterministically without creating or losing money', () => {
    // 3 equal lines of 10.00 EGP (1000 minor each)
    const lines: DiscountableLine[] = [
      { lineId: 'line-1', eligibleAmount: new Money(1000) },
      { lineId: 'line-2', eligibleAmount: new Money(1000) },
      { lineId: 'line-3', eligibleAmount: new Money(1000) }
    ];
    // Discount of 1.00 EGP (100 minor) -> 100 / 3 = 33.333...
    const docDiscount = new Money(100);
    const result = DiscountAllocator.allocateDocumentDiscount(lines, docDiscount);

    const allocations = result.map((r) => r.allocatedDiscount.minorUnits);
    expect(allocations).toEqual([34, 33, 33]);
    const sum = result.reduce((acc, r) => acc.add(r.allocatedDiscount), Money.zero());
    expect(sum.minorUnits).toBe(100);
  });

  it('handles zero-value and fully discounted lines', () => {
    const lines: DiscountableLine[] = [
      { lineId: 'line-zero', eligibleAmount: new Money(0) },
      { lineId: 'line-active', eligibleAmount: new Money(5000) }
    ];
    const docDiscount = new Money(1000);
    const result = DiscountAllocator.allocateDocumentDiscount(lines, docDiscount);

    expect(result[0].allocatedDiscount.minorUnits).toBe(0);
    expect(result[1].allocatedDiscount.minorUnits).toBe(1000);
  });

  it('rejects document discount exceeding total eligible lines', () => {
    const lines: DiscountableLine[] = [
      { lineId: 'line-1', eligibleAmount: new Money(5000) }
    ];
    const excessDiscount = new Money(6000);
    expect(() => DiscountAllocator.allocateDocumentDiscount(lines, excessDiscount)).toThrow(/exceeds/i);
  });
});
