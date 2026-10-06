import { describe, it, expect } from 'vitest';
import { WeightedAverageCostEngine } from '../../src/domain/inventory/costing.js';
import { InventoryCost } from '../../src/domain/common/cost.js';
import { Quantity } from '../../src/domain/common/quantity.js';

describe('Domain: WeightedAverageCostEngine (Moving average cost and stock policies)', () => {
  it('sets initial average cost on first inventory receipt', () => {
    const currentQty = Quantity.zero(0);
    const recvQty = new Quantity(10, 0); // 10 units
    const recvCost = InventoryCost.fromEgp(20); // 20.00 EGP per unit

    const result = WeightedAverageCostEngine.calculateNewAverageOnReceipt(
      currentQty,
      null,
      recvQty,
      recvCost
    );

    expect(result.newQuantity.scaledValue).toBe(10);
    expect(result.newAverageCost.toPiastres()).toBe(2000); // 20.00 EGP = 2000 piastres
  });

  it('updates moving average cost upon receiving items at different costs', () => {
    // Current: 10 units @ 20.00 EGP (2000 piastres) -> total 200.00 EGP
    // Receive: 20 units @ 50.00 EGP (5000 piastres) -> total 1000.00 EGP
    // New total: 30 units, total value: 1200.00 EGP -> new average = 40.00 EGP (4000 piastres)
    const currentQty = new Quantity(10, 0);
    const currentAvg = InventoryCost.fromPiastres(2000);
    const recvQty = new Quantity(20, 0);
    const recvCost = InventoryCost.fromPiastres(5000);

    const result = WeightedAverageCostEngine.calculateNewAverageOnReceipt(
      currentQty,
      currentAvg,
      recvQty,
      recvCost
    );

    expect(result.newQuantity.scaledValue).toBe(30);
    expect(result.newAverageCost.toPiastres()).toBe(4000); // exactly 40.00 EGP
  });

  it('assigns historical COGS during sale and checks BLOCK negative stock policy', () => {
    const currentQty = new Quantity(5, 0);
    const currentAvg = InventoryCost.fromPiastres(4000);

    // Selling 2 units
    const soldQty = new Quantity(2, 0);
    const saleResult = WeightedAverageCostEngine.calculateCogsForSale(
      currentQty,
      currentAvg,
      soldQty,
      'BLOCK'
    );

    expect(saleResult.newQuantity.scaledValue).toBe(3);
    expect(saleResult.cogsUnitCost.toPiastres()).toBe(4000);
    expect(saleResult.cogsTotal.toPiastres()).toBe(8000); // 2 * 4000 = 8000 piastres = 80.00 EGP

    // Selling 4 units when only 3 remain with BLOCK policy -> should throw
    expect(() =>
      WeightedAverageCostEngine.calculateCogsForSale(
        saleResult.newQuantity,
        currentAvg,
        new Quantity(4, 0),
        'BLOCK'
      )
    ).toThrow(/insufficient stock/i);
  });

  it('reverses original COGS on return and updates moving average cost', () => {
    // Current stock: 5 units @ 45.00 EGP
    // Return: 2 units originally sold @ 20.00 EGP COGS
    // Reversal should bring back those 2 units with original 20.00 EGP cost
    const currentQty = new Quantity(5, 0);
    const currentAvg = InventoryCost.fromPiastres(4500);
    const returnQty = new Quantity(2, 0);
    const origCogs = InventoryCost.fromPiastres(2000);

    const result = WeightedAverageCostEngine.calculateReturnCostReversal(
      currentQty,
      currentAvg,
      returnQty,
      origCogs
    );

    expect(result.newQuantity.scaledValue).toBe(7);
    expect(result.reversalCogsTotal.toPiastres()).toBe(4000); // 2 * 2000 = 4000 piastres
    // Combined: (5 * 4500 + 2 * 2000) / 7 = (22500 + 4000) / 7 = 26500 / 7 = 3785.71...
    // Scaled arithmetic checks out
    expect(result.newAverageCost.toPiastres()).toBe(3785);
  });
});
