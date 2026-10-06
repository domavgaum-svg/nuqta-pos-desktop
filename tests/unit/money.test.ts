import { describe, it, expect } from 'vitest';
import { Money } from '../../src/domain/common/money.js';
import { AppError } from '../../src/core/errors/app-error.js';

describe('Domain: Money (Integer minor units)', () => {
  it('creates money from minor currency units', () => {
    const price = Money.fromMinor(2500); // 25.00 EGP
    expect(price.minorUnits).toBe(2500);
    expect(price.toFormatted()).toBe('25.00 EGP');
  });

  it('rejects floating-point values', () => {
    expect(() => Money.fromMinor(25.5)).toThrow(AppError);
    expect(() => Money.fromMinor(NaN)).toThrow(AppError);
    expect(() => Money.fromMinor(Infinity)).toThrow(AppError);
  });

  it('performs exact integer arithmetic', () => {
    const a = Money.fromMinor(1550); // 15.50 EGP
    const b = Money.fromMinor(450);  // 4.50 EGP
    const sum = a.add(b);
    expect(sum.minorUnits).toBe(2000); // 20.00 EGP

    const diff = a.subtract(b);
    expect(diff.minorUnits).toBe(1100); // 11.00 EGP

    const multiplied = b.multiply(3);
    expect(multiplied.minorUnits).toBe(1350); // 13.50 EGP
  });

  it('rejects non-integer multipliers', () => {
    const a = Money.fromMinor(100);
    expect(() => a.multiply(1.5)).toThrow(AppError);
  });
});
