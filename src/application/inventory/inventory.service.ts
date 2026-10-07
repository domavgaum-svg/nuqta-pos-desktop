import Database from 'better-sqlite3';
import { InventoryRepository, StockBalanceRow, StockMovementRow } from '../../infrastructure/repositories/inventory.repository.js';
import { StockAuditRepository, StockAdjustmentWithItems, StockCountWithItems } from '../../infrastructure/repositories/stock-audit.repository.js';
import { InventoryCost } from '../../domain/common/cost.js';
import { Quantity } from '../../domain/common/quantity.js';
import { generateUuid } from '../../domain/common/id.js';
import { NegativeStockPolicy } from '../../domain/inventory/costing.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface CreateAdjustmentDto {
  organizationId: string;
  branchId: string;
  reason: 'DAMAGED_GOODS' | 'EXPIRY' | 'INVENTORY_RECONCILIATION' | 'MANUAL_CORRECTION' | 'OTHER';
  notes?: string;
  createdBy: string;
  items: Array<{
    variantId: string;
    quantityDeltaBase: number; // positive = increase, negative = decrease
    unitCostMinor?: number;
  }>;
}

export interface StartStockCountDto {
  organizationId: string;
  branchId: string;
  notes?: string;
  createdBy: string;
  variantIds?: string[];
}

export class InventoryService {
  constructor(
    private readonly inventoryRepo: InventoryRepository,
    private readonly auditRepo?: StockAuditRepository,
    private readonly db?: Database.Database
  ) {}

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

  listBalances(branchId: string) {
    return this.inventoryRepo.listBalances(branchId);
  }

  listMovements(branchId: string, options?: { variantId?: string; limit?: number }): StockMovementRow[] {
    return this.inventoryRepo.listMovements(branchId, options);
  }

  rebuildBalanceCache(branchId: string, variantId: string): StockBalanceRow {
    return this.inventoryRepo.rebuildBalanceCache(branchId, variantId);
  }

  createStockAdjustment(dto: CreateAdjustmentDto): StockAdjustmentWithItems {
    if (!this.auditRepo) {
      throw new AppError('StockAuditRepository not provided to InventoryService', ErrorCodes.INTERNAL_ERROR, 500);
    }
    if (!dto.items || dto.items.length === 0) {
      throw new AppError('Stock adjustment must contain at least one item', ErrorCodes.VALIDATION_ERROR, 400);
    }

    const now = new Date().toISOString();
    const adjustmentId = generateUuid();
    const datePrefix = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const adjustmentNumber = `ADJ-${datePrefix}-${adjustmentId.slice(0, 6).toUpperCase()}`;

    const items = dto.items.map(item => {
      if (item.quantityDeltaBase === 0) {
        throw new AppError('Adjustment quantity delta cannot be zero', ErrorCodes.VALIDATION_ERROR, 400);
      }

      const unitCostScaled = item.unitCostMinor !== undefined
        ? Number(BigInt(item.unitCostMinor) * 1000n)
        : null;

      return {
        id: generateUuid(),
        adjustment_id: adjustmentId,
        variant_id: item.variantId,
        quantity_delta_base: item.quantityDeltaBase,
        unit_cost_scaled: unitCostScaled,
        created_at: now
      };
    });

    const runner = () => {
      this.auditRepo!.createAdjustment(
        {
          id: adjustmentId,
          organization_id: dto.organizationId,
          branch_id: dto.branchId,
          adjustment_number: adjustmentNumber,
          reason: dto.reason,
          status: 'POSTED',
          notes: dto.notes || null,
          created_at: now,
          updated_at: now,
          created_by: dto.createdBy,
          posted_at: now,
          posted_by: dto.createdBy
        },
        items
      );

      // Record each item in stock_movements ledger to update stock_balances
      for (const item of dto.items) {
        // Fetch scale from unit
        let scale = 0;
        if (this.db) {
          const v = this.db.prepare(`
            SELECT u.scale FROM product_variants pv JOIN units u ON u.id = pv.base_unit_id WHERE pv.id = ?
          `).get(item.variantId) as { scale: number } | undefined;
          if (v) scale = v.scale;
        }

        const quantityBase = Quantity.fromScaled(item.quantityDeltaBase, scale);
        const unitCostScaled = item.unitCostMinor !== undefined
          ? new InventoryCost(BigInt(item.unitCostMinor) * 1000n)
          : null;

        this.inventoryRepo.recordMovement({
          organizationId: dto.organizationId,
          branchId: dto.branchId,
          variantId: item.variantId,
          movementType: 'ADJUSTMENT',
          quantityBase,
          unitCostScaled,
          sourceType: 'STOCK_ADJUSTMENT',
          sourceId: adjustmentId,
          createdBy: dto.createdBy,
          policy: 'ALLOW'
        });
      }
    };

    if (this.db) {
      this.db.transaction(runner).immediate();
    } else {
      runner();
    }

    const created = this.auditRepo.getAdjustmentById(adjustmentId);
    if (!created) {
      throw new AppError('Failed to fetch created adjustment', ErrorCodes.INTERNAL_ERROR, 500);
    }
    return created;
  }

  listAdjustments(branchId: string): StockAdjustmentWithItems[] {
    if (!this.auditRepo) return [];
    return this.auditRepo.listAdjustments(branchId);
  }

  startStockCount(dto: StartStockCountDto): StockCountWithItems {
    if (!this.auditRepo) {
      throw new AppError('StockAuditRepository not provided to InventoryService', ErrorCodes.INTERNAL_ERROR, 500);
    }

    const now = new Date().toISOString();
    const countId = generateUuid();
    const datePrefix = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const countNumber = `CNT-${datePrefix}-${countId.slice(0, 6).toUpperCase()}`;

    // Get current balances
    let itemsToCount: Array<{ variantId: string; expectedQty: number }> = [];

    if (this.db) {
      let query = `
        SELECT pv.id as variant_id, COALESCE(sb.quantity_base, 0) as expected_qty
        FROM product_variants pv
        JOIN products p ON p.id = pv.product_id
        LEFT JOIN stock_balances sb ON sb.variant_id = pv.id AND sb.branch_id = ?
        WHERE p.organization_id = ? AND pv.is_active = 1
      `;
      const params: unknown[] = [dto.branchId, dto.organizationId];

      if (dto.variantIds && dto.variantIds.length > 0) {
        query += ` AND pv.id IN (${dto.variantIds.map(() => '?').join(',')})`;
        params.push(...dto.variantIds);
      }

      const rows = this.db.prepare(query).all(...params) as Array<{ variant_id: string; expected_qty: number }>;
      itemsToCount = rows.map(r => ({ variantId: r.variant_id, expectedQty: r.expected_qty }));
    }

    const countItems = itemsToCount.map(item => ({
      id: generateUuid(),
      stock_count_id: countId,
      variant_id: item.variantId,
      expected_quantity_base: item.expectedQty,
      counted_quantity_base: item.expectedQty, // default to expected until counted
      discrepancy_base: 0,
      notes: null,
      created_at: now,
      updated_at: now
    }));

    this.auditRepo.createStockCount(
      {
        id: countId,
        organization_id: dto.organizationId,
        branch_id: dto.branchId,
        count_number: countNumber,
        status: 'IN_PROGRESS',
        notes: dto.notes || null,
        created_at: now,
        updated_at: now,
        created_by: dto.createdBy,
        reconciled_at: null,
        reconciled_by: null
      },
      countItems
    );

    const created = this.auditRepo.getStockCountById(countId);
    if (!created) {
      throw new AppError('Failed to fetch created stock count', ErrorCodes.INTERNAL_ERROR, 500);
    }
    return created;
  }

  recordCountedItem(stockCountId: string, variantId: string, countedQty: number, notes?: string): void {
    if (!this.auditRepo) {
      throw new AppError('StockAuditRepository not provided to InventoryService', ErrorCodes.INTERNAL_ERROR, 500);
    }
    this.auditRepo.updateStockCountItem(stockCountId, variantId, countedQty, notes);
  }

  reconcileStockCount(params: { stockCountId: string; reconciledBy: string }): StockCountWithItems {
    if (!this.auditRepo) {
      throw new AppError('StockAuditRepository not provided to InventoryService', ErrorCodes.INTERNAL_ERROR, 500);
    }

    const count = this.auditRepo.getStockCountById(params.stockCountId);
    if (!count) {
      throw new AppError(`Stock count not found: ${params.stockCountId}`, ErrorCodes.NOT_FOUND, 404);
    }

    if (count.count.status === 'RECONCILED') {
      throw new AppError('Stock count has already been reconciled', ErrorCodes.CONFLICT, 409);
    }
    if (count.count.status === 'CANCELLED') {
      throw new AppError('Cannot reconcile a cancelled stock count', ErrorCodes.CONFLICT, 409);
    }

    const now = new Date().toISOString();

    const runner = () => {
      for (const item of count.items) {
        if (item.discrepancy_base !== 0) {
          // Fetch unit scale and current avg cost
          let scale = 0;
          let currentAvgCost: InventoryCost | null = null;

          if (this.db) {
            const row = this.db.prepare(`
              SELECT u.scale, sb.average_cost_scaled
              FROM product_variants pv
              JOIN units u ON u.id = pv.base_unit_id
              LEFT JOIN stock_balances sb ON sb.variant_id = pv.id AND sb.branch_id = ?
              WHERE pv.id = ?
            `).get(count.count.branch_id, item.variant_id) as { scale: number; average_cost_scaled: number | null } | undefined;

            if (row) {
              scale = row.scale;
              if (row.average_cost_scaled !== null) {
                currentAvgCost = new InventoryCost(BigInt(row.average_cost_scaled));
              }
            }
          }

          const quantityBase = Quantity.fromScaled(item.discrepancy_base, scale);

          // Apply adjustment via existing stock_movements ledger and stock_balances cache
          this.inventoryRepo.recordMovement({
            organizationId: count.count.organization_id,
            branchId: count.count.branch_id,
            variantId: item.variant_id,
            movementType: 'ADJUSTMENT',
            quantityBase,
            unitCostScaled: currentAvgCost,
            sourceType: 'STOCK_COUNT_RECONCILIATION',
            sourceId: count.count.id,
            createdBy: params.reconciledBy,
            policy: 'ALLOW'
          });
        }
      }

      this.auditRepo!.updateStockCountStatus(params.stockCountId, 'RECONCILED', {
        reconciled_at: now,
        reconciled_by: params.reconciledBy
      });
    };

    if (this.db) {
      this.db.transaction(runner).immediate();
    } else {
      runner();
    }

    const updated = this.auditRepo.getStockCountById(params.stockCountId);
    if (!updated) {
      throw new AppError('Failed to fetch reconciled stock count', ErrorCodes.INTERNAL_ERROR, 500);
    }
    return updated;
  }

  getStockCountById(countId: string): StockCountWithItems | null {
    if (!this.auditRepo) return null;
    return this.auditRepo.getStockCountById(countId);
  }

  listStockCounts(branchId: string): StockCountWithItems[] {
    if (!this.auditRepo) return [];
    return this.auditRepo.listStockCounts(branchId);
  }
}
