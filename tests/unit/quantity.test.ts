import { describe, it, expect } from 'vitest';
import { Quantity } from '../../src/domain/common/quantity.js';
import { AppError } from '../../src/core/errors/app-error.js';

describe('Domain: Quantity (Exact scaled integers)', () => {
  it('creates scaled quantity', () => {
    // 0.500 KG with scale 3 = 500
    const qty = Quantity.fromScaled(500, 3);
    expect(qty.scaledValue).toBe(500);
    expect(qty.scale).toBe(3);
    expect(qty.toDisplayString()).toBe('0.500');
  });

  it('rejects floating-point scaled values', () => {
    expect(() => Quantity.fromScaled(500.5, 3)).toThrow(AppError);
  });

  it('adds and subtracts quantities with same scale', () => {
    const q1 = Quantity.fromScaled(500, 3);
    const q2 = Quantity.fromScaled(250, 3);
    expect(q1.add(q2).scaledValue).toBe(750);
    expect(q1.subtract(q2).scaledValue).toBe(250);
  });

  it('rejects adding quantities with mismatched scale', () => {
    const q1 = Quantity.fromScaled(500, 3);
    const q2 = Quantity.fromScaled(500, 0);
    expect(() => q1.add(q2)).toThrow(AppError);
  });
});
