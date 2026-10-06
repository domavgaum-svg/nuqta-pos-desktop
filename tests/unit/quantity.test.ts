import { describe, it, expect } from 'vitest';
import { Quantity } from '../../src/domain/common/quantity.js';

describe('Domain: Quantity (Exact scaled integers)', () => {
  it('stores exact scaled integers without floats', () => {
    // 0.500 KG with scale 3
    const halfKg = new Quantity(500, 3);
    expect(halfKg.scaledValue).toBe(500);
    expect(halfKg.scale).toBe(3);
    expect(halfKg.toDisplayString()).toBe('0.500');
    expect(halfKg.toDecimal()).toBe(0.5);

    // 24 pieces with scale 0
    const carton = new Quantity(24, 0);
    expect(carton.scaledValue).toBe(24);
    expect(carton.toDisplayString()).toBe('24');
  });

  it('converts packaging quantity to base unit using factor_to_base and scales', () => {
    // Selling unit: Carton (scale 0), factor_to_base: 24, base unit: Piece (scale 0)
    const twoCartons = new Quantity(2, 0);
    const inPieces = twoCartons.convertToBase(24, 0);
    expect(inPieces.scaledValue).toBe(48);
    expect(inPieces.scale).toBe(0);

    // Selling unit: Piece (scale 0), factor_to_base: 1, base unit: Piece (scale 0)
    const fivePieces = new Quantity(5, 0);
    expect(fivePieces.convertToBase(1, 0).scaledValue).toBe(5);

    // Selling unit: KG (scale 3, 1.500 KG = 1500), factor_to_base: 1, base unit: Gram (scale 0)
    // 1 KG = 1000 grams. If base unit is Gram (scale 0) and selling unit is KG (scale 3),
    // 1500 with scale 3 into scale 0 with factor 1000:
    // 1500 * 1000 * 10^(0 - 3) = 1500 grams!
    const weightInKg = new Quantity(1500, 3);
    const inGrams = weightInKg.convertToBase(1000, 0);
    expect(inGrams.scaledValue).toBe(1500);
    expect(inGrams.scale).toBe(0);
  });

  it('rejects adding quantities with mismatched scales', () => {
    const a = new Quantity(500, 3);
    const b = new Quantity(1, 0);
    expect(() => a.add(b)).toThrow(/scales/i);
  });
});
