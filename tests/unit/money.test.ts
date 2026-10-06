import { describe, it, expect } from 'vitest';
import { Money } from '../../src/domain/common/money.js';

describe('Domain: Money (Integer minor units)', () => {
  it('stores minor currency units as exact safe integers', () => {
    const price = new Money(15000); // 150.00 EGP
    expect(price.minorUnits).toBe(15000);
    expect(price.toEgp()).toBe(150);
    expect(price.toFormatted()).toBe('150.00 EGP');
  });

  it('rejects floating-point values during construction', () => {
    expect(() => new Money(19.99)).toThrow(/safe integer/i);
  });

  it('performs exact addition and subtraction', () => {
    const a = new Money(2550); // 25.50
    const b = new Money(1450); // 14.50
    expect(a.add(b).minorUnits).toBe(4000); // 40.00
    expect(a.subtract(b).minorUnits).toBe(1100); // 11.00
  });

  it('performs exact basis points multiplication with half-up rounding', () => {
    // 100.00 EGP with 14.00% VAT (1400 basis points) -> 14.00 EGP
    const base = new Money(10000);
    const vat = base.multiplyBasisPoints(1400);
    expect(vat.minorUnits).toBe(1400);

    // 10.55 EGP with 14.00% VAT: 1055 * 1400 = 1,477,000 / 10000 = 147.7 -> rounds to 148
    const oddBase = new Money(1055);
    expect(oddBase.multiplyBasisPoints(1400).minorUnits).toBe(148);
  });

  it('deterministically allocates money according to ratios without losing minor units', () => {
    const total = new Money(100); // 1.00 EGP split into 3 parts (33.33 each)
    const shares = total.allocate([1, 1, 1]);
    expect(shares.map((s) => s.minorUnits)).toEqual([34, 33, 33]);
    const sum = shares.reduce((acc, s) => acc.add(s), Money.zero());
    expect(sum.minorUnits).toBe(100); // Exact conservation of minor units
  });

  it('handles divideWithRemainder correctly', () => {
    const total = new Money(100);
    const { quotient, remainder } = total.divideWithRemainder(3);
    expect(quotient.minorUnits).toBe(33);
    expect(remainder.minorUnits).toBe(1);
  });

  it('compares amounts correctly', () => {
    const a = new Money(500);
    const b = new Money(600);
    expect(a.isLessThan(b)).toBe(true);
    expect(b.isGreaterThan(a)).toBe(true);
    expect(a.equals(new Money(500))).toBe(true);
  });
});
