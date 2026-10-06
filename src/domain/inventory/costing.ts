import { InventoryCost } from '../common/cost.js';
import { Quantity } from '../common/quantity.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export type NegativeStockPolicy = 'BLOCK' | 'WARN' | 'ALLOW';

export class WeightedAverageCostEngine {
  /**
   * Calculates new weighted average cost upon receiving cost-bearing inventory.
   * docs/data-model.md Section 12.1:
   * new_average_cost = (old_quantity * old_average_cost + received_quantity * received_unit_cost) / (old_quantity + received_quantity)
   */
  static calculateNewAverageOnReceipt(
    currentQuantityBase: Quantity,
    currentAverageCost: InventoryCost | null,
    receivedQuantityBase: Quantity,
    receivedUnitCost: InventoryCost
  ): { newQuantity: Quantity; newAverageCost: InventoryCost } {
    if (!receivedQuantityBase.isPositive()) {
      throw new AppError('Received quantity must be positive', ErrorCodes.VALIDATION_ERROR);
    }

    const currentQtyVal = BigInt(currentQuantityBase.scaledValue);
    const recvQtyVal = BigInt(receivedQuantityBase.scaledValue);
    const newQtyVal = currentQtyVal + recvQtyVal;

    if (currentQtyVal <= 0n || !currentAverageCost) {
      // First receipt or replenishing from 0/negative: new average is received unit cost
      return {
        newQuantity: Quantity.fromScaled(Number(newQtyVal), currentQuantityBase.scale),
        newAverageCost: receivedUnitCost
      };
    }

    const currentTotalCost = currentQtyVal * currentAverageCost.scaledUnits;
    const receivedTotalCost = recvQtyVal * receivedUnitCost.scaledUnits;
    const combinedTotal = currentTotalCost + receivedTotalCost;

    const newAvgScaled = combinedTotal / newQtyVal;

    return {
      newQuantity: Quantity.fromScaled(Number(newQtyVal), currentQuantityBase.scale),
      newAverageCost: new InventoryCost(newAvgScaled)
    };
  }

  /**
   * Calculates COGS for a sale and checks negative stock policy.
   * docs/data-model.md Section 12.2
   */
  static calculateCogsForSale(
    currentQuantityBase: Quantity,
    currentAverageCost: InventoryCost | null,
    soldQuantityBase: Quantity,
    policy: NegativeStockPolicy = 'BLOCK'
  ): {
    newQuantity: Quantity;
    cogsUnitCost: InventoryCost;
    cogsTotal: InventoryCost;
  } {
    if (!soldQuantityBase.isPositive()) {
      throw new AppError('Sold quantity must be positive', ErrorCodes.VALIDATION_ERROR);
    }

    if (currentQuantityBase.scaledValue < soldQuantityBase.scaledValue) {
      if (policy === 'BLOCK') {
        throw new AppError(
          `Insufficient stock. Available: ${currentQuantityBase.toDisplayString()}, Required: ${soldQuantityBase.toDisplayString()}`,
          ErrorCodes.INSUFFICIENT_STOCK
        );
      }
    }

    const cogsUnitCost = currentAverageCost || InventoryCost.zero();
    const cogsTotal = cogsUnitCost.multiply(BigInt(soldQuantityBase.scaledValue));
    const newQty = currentQuantityBase.subtract(soldQuantityBase);

    return {
      newQuantity: newQty,
      cogsUnitCost,
      cogsTotal
    };
  }

  /**
   * Calculates COGS reversal for a return.
   * docs/data-model.md Section 12.3:
   * "The returned units reverse the COGS originally assigned to those units."
   */
  static calculateReturnCostReversal(
    currentQuantityBase: Quantity,
    currentAverageCost: InventoryCost | null,
    returnedQuantityBase: Quantity,
    originalCogsUnitCost: InventoryCost
  ): {
    newQuantity: Quantity;
    reversalCogsTotal: InventoryCost;
    newAverageCost: InventoryCost;
  } {
    if (!returnedQuantityBase.isPositive()) {
      throw new AppError('Returned quantity must be positive', ErrorCodes.VALIDATION_ERROR);
    }

    const reversalCogsTotal = originalCogsUnitCost.multiply(BigInt(returnedQuantityBase.scaledValue));

    // Update average cost upon restocking returned units
    const { newQuantity, newAverageCost } = WeightedAverageCostEngine.calculateNewAverageOnReceipt(
      currentQuantityBase,
      currentAverageCost,
      returnedQuantityBase,
      originalCogsUnitCost
    );

    return {
      newQuantity,
      reversalCogsTotal,
      newAverageCost
    };
  }
}
