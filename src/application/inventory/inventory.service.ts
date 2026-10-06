import { InventoryRepository, StockBalanceRow } from '../../infrastructure/repositories/inventory.repository.js';
import { InventoryCost } from '../../domain/common/cost.js';
import { Quantity } from '../../domain/common/quantity.js';
import { NegativeStockPolicy } from '../../domain/inventory/costing.js';

export class InventoryService {
  constructor(private readonly inventoryRepo: InventoryRepository) {}

  recordOpeningStock(params: {
    organizationId: string;
    branchId: string;
    variantId: string;
    quantityBase: Quantity;
    unitCostScaled: InventoryCost;
    createdBy: string;
  }) {
    const costTotalScaled = params.unitCostScaled.multiply(BigInt(params.quantityBase.scaledValue));
    return this.inventoryRepo.recordMovement({
      organizationId: params.organizationId,
      branchId: params.branchId,
      variantId: params.variantId,
      movementType: 'OPENING',
      quantityBase: params.quantityBase,
      unitCostScaled: params.unitCostScaled,
      costTotalScaled,
      sourceType: 'OPENING_STOCK',
      sourceId: params.variantId,
      createdBy: params.createdBy
    });
  }

  adjustStock(params: {
    organizationId: string;
    branchId: string;
    variantId: string;
    quantityBase: Quantity; // positive for addition, negative for deduction
    reason: string;
    createdBy: string;
    policy?: NegativeStockPolicy;
  }) {
    return this.inventoryRepo.recordMovement({
      organizationId: params.organizationId,
      branchId: params.branchId,
      variantId: params.variantId,
      movementType: 'ADJUSTMENT',
      quantityBase: params.quantityBase,
      sourceType: 'MANUAL_ADJUSTMENT',
      sourceId: params.variantId,
      createdBy: params.createdBy,
      policy: params.policy
    });
  }

  getBalance(branchId: string, variantId: string): StockBalanceRow | null {
    return this.inventoryRepo.getBalance(branchId, variantId);
  }

  rebuildBalanceCache(branchId: string, variantId: string): StockBalanceRow {
    return this.inventoryRepo.rebuildBalanceCache(branchId, variantId);
  }
}
