import { describe, it, expect } from 'vitest';
import { InventoryCost, COST_SCALE } from '../../src/domain/common/cost.js';

describe('Domain: InventoryCost (1000 cost-subunits per piastre)', () => {
  it('correctly uses COST_SCALE = 1000', () => {
    expect(COST_SCALE).toBe(1000);
    // 1 piastre = 1000 cost-subunits
    const onePiastre = InventoryCost.fromPiastres(1);
    expect(onePiastre.scaledUnits).toBe(1000n);
    expect(onePiastre.toPiastres()).toBe(1);

    // 1 EGP = 100,000 cost-subunits
    const oneEgp = InventoryCost.fromEgp(1);
    expect(oneEgp.scaledUnits).toBe(100000n);
  });

  it('preserves sub-piastre precision for small unit costs', () => {
    // 0.25 piastre per gram = 250 cost-subunits
    const subPiastreCost = new InventoryCost(250n);
    expect(subPiastreCost.toPiastres()).toBe(0); // 0 piastres integer
    // But 1000 grams = 250 * 1000 = 250,000 cost-subunits = 250 piastres = 2.50 EGP!
    const totalCost = subPiastreCost.multiply(1000n);
    expect(totalCost.toPiastres()).toBe(250);
    expect(totalCost.toMoney().minorUnits).toBe(250);
  });

  it('performs exact addition, subtraction, and multiplication', () => {
    const a = new InventoryCost(5000n);
    const b = new InventoryCost(2500n);
    expect(a.add(b).scaledUnits).toBe(7500n);
    expect(a.subtract(b).scaledUnits).toBe(2500n);
    expect(a.multiply(3).scaledUnits).toBe(15000n);
    expect(a.divide(2).scaledUnits).toBe(2500n);
  });
});
