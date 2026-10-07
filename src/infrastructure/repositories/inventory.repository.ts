import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';
import { InventoryCost } from '../../domain/common/cost.js';
import { Quantity } from '../../domain/common/quantity.js';
import { WeightedAverageCostEngine, NegativeStockPolicy } from '../../domain/inventory/costing.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface StockBalanceRow {
  id: string;
  branch_id: string;
  variant_id: string;
  quantity_base: number;
  average_cost_scaled: number | null;
  updated_at: string;
}

export interface StockMovementRow {
  id: string;
  organization_id: string;
  branch_id: string;
  variant_id: string;
  movement_type: string;
  quantity_base: number;
  unit_cost_scaled: number | null;
  cost_total_scaled: number | null;
  source_type: string;
  source_id: string;
  request_id: string | null;
  created_at: string;
  created_by: string;
}

export class InventoryRepository {
  constructor(private readonly db: Database.Database) {}

  getBalance(branchId: string, variantId: string): StockBalanceRow | null {
    const row = this.db.prepare(`
      SELECT * FROM stock_balances WHERE branch_id = ? AND variant_id = ?
    `).get(branchId, variantId) as StockBalanceRow | undefined;
    return row || null;
  }

  /**
   * Records a stock movement and updates the stock_balances cache atomically within the current transaction.
   */
  recordMovement(params: {
    organizationId: string;
    branchId: string;
    variantId: string;
    movementType: 'OPENING' | 'PURCHASE' | 'SALE' | 'RETURN' | 'ADJUSTMENT' | 'DAMAGE' | 'EXPIRED';
    quantityBase: Quantity;
    unitCostScaled?: InventoryCost | null;
    costTotalScaled?: InventoryCost | null;
    sourceType: string;
    sourceId: string;
    requestId?: string | null;
    createdBy: string;
    policy?: NegativeStockPolicy;
  }): { movementId: string; newBalance: StockBalanceRow } {
    const tx = this.db.transaction(() => {
      const now = new Date().toISOString();
      const movementId = generateUuid();

      // Fetch current balance or initialize
      let currentBalance = this.getBalance(params.branchId, params.variantId);
      if (!currentBalance) {
        const balanceId = generateUuid();
        this.db.prepare(`
          INSERT INTO stock_balances (id, branch_id, variant_id, quantity_base, average_cost_scaled, updated_at)
          VALUES (?, ?, ?, 0, NULL, ?)
        `).run(balanceId, params.branchId, params.variantId, now);
        currentBalance = {
          id: balanceId,
          branch_id: params.branchId,
          variant_id: params.variantId,
          quantity_base: 0,
          average_cost_scaled: null,
          updated_at: now
        };
      }

      const currentQty = Quantity.fromScaled(currentBalance.quantity_base, params.quantityBase.scale);
      const currentAvgCost = currentBalance.average_cost_scaled !== null
        ? new InventoryCost(BigInt(currentBalance.average_cost_scaled))
        : null;

      let newQty: Quantity;
      let newAvgCost: InventoryCost | null = currentAvgCost;

      if (params.quantityBase.isPositive()) {
        // Inbound stock (OPENING, PURCHASE, RETURN, ADJUSTMENT IN)
        if (params.unitCostScaled) {
          const result = WeightedAverageCostEngine.calculateNewAverageOnReceipt(
            currentQty,
            currentAvgCost,
            params.quantityBase,
            params.unitCostScaled
          );
          newQty = result.newQuantity;
          newAvgCost = result.newAverageCost;
        } else {
          newQty = currentQty.add(params.quantityBase);
        }
      } else {
        // Outbound stock (SALE, DAMAGE, EXPIRED, ADJUSTMENT OUT)
        const absSoldQty = Quantity.fromScaled(Math.abs(params.quantityBase.scaledValue), params.quantityBase.scale);
        const result = WeightedAverageCostEngine.calculateCogsForSale(
          currentQty,
          currentAvgCost,
          absSoldQty,
          params.policy || 'BLOCK'
        );
        newQty = result.newQuantity;

        // If stock drops to zero or below, reset average cost
        if (newQty.scaledValue <= 0) {
          newAvgCost = null;
        }
      }

      // Insert append-only movement
      this.db.prepare(`
        INSERT INTO stock_movements (
          id, organization_id, branch_id, variant_id, movement_type,
          quantity_base, unit_cost_scaled, cost_total_scaled,
          source_type, source_id, request_id, created_at, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        movementId,
        params.organizationId,
        params.branchId,
        params.variantId,
        params.movementType,
        params.quantityBase.scaledValue,
        params.unitCostScaled ? Number(params.unitCostScaled.scaledUnits) : null,
        params.costTotalScaled ? Number(params.costTotalScaled.scaledUnits) : null,
        params.sourceType,
        params.sourceId,
        params.requestId || null,
        now,
        params.createdBy
      );

      // Update balance cache
      const avgCostVal = newAvgCost ? Number(newAvgCost.scaledUnits) : null;
      this.db.prepare(`
        UPDATE stock_balances
        SET quantity_base = ?, average_cost_scaled = ?, updated_at = ?
        WHERE branch_id = ? AND variant_id = ?
      `).run(newQty.scaledValue, avgCostVal, now, params.branchId, params.variantId);

      const updatedBalance: StockBalanceRow = {
        id: currentBalance.id,
        branch_id: params.branchId,
        variant_id: params.variantId,
        quantity_base: newQty.scaledValue,
        average_cost_scaled: avgCostVal,
        updated_at: now
      };

      return { movementId, newBalance: updatedBalance };
    });

    return tx.immediate();
  }

  /**
   * Rebuilds the stock_balances cache completely from stock_movements ledger.
   * docs/data-model.md Section 1.5 & Section 19.8:
   * "stock_balances is derived data and MUST be rebuildable from its ledger."
   */
  rebuildBalanceCache(branchId: string, variantId: string): StockBalanceRow {
    const movements = this.db.prepare(`
      SELECT movement_type, quantity_base, unit_cost_scaled
      FROM stock_movements
      WHERE branch_id = ? AND variant_id = ?
      ORDER BY created_at ASC
    `).all(branchId, variantId) as Array<{
      movement_type: string;
      quantity_base: number;
      unit_cost_scaled: number | null;
    }>;

    let qty = 0n;
    let avgCost: InventoryCost | null = null;

    for (const m of movements) {
      const mQty = BigInt(m.quantity_base);
      if (mQty > 0n) {
        if (m.unit_cost_scaled !== null) {
          const res = WeightedAverageCostEngine.calculateNewAverageOnReceipt(
            Quantity.fromScaled(Number(qty)),
            avgCost,
            Quantity.fromScaled(Number(mQty)),
            new InventoryCost(BigInt(m.unit_cost_scaled))
          );
          qty = BigInt(res.newQuantity.scaledValue);
          avgCost = res.newAverageCost;
        } else {
          qty += mQty;
        }
      } else {
        qty += mQty; // mQty is negative
        if (qty <= 0n) {
          avgCost = null;
        }
      }
    }

    const now = new Date().toISOString();
    const finalAvgCost = avgCost ? Number(avgCost.scaledUnits) : null;

    this.db.prepare(`
      INSERT INTO stock_balances (id, branch_id, variant_id, quantity_base, average_cost_scaled, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(branch_id, variant_id) DO UPDATE SET
        quantity_base = excluded.quantity_base,
        average_cost_scaled = excluded.average_cost_scaled,
        updated_at = excluded.updated_at
    `).run(generateUuid(), branchId, variantId, Number(qty), finalAvgCost, now);

    return this.getBalance(branchId, variantId)!;
  }

  listBalances(branchId: string): Array<StockBalanceRow & {
    variant_name: string;
    sku: string | null;
    product_name: string;
    base_unit_name: string;
    base_unit_scale: number;
  }> {
    return this.db.prepare(`
      SELECT
        sb.*,
        pv.name as variant_name,
        pv.sku as sku,
        p.name as product_name,
        u.name as base_unit_name,
        u.scale as base_unit_scale
      FROM stock_balances sb
      JOIN product_variants pv ON pv.id = sb.variant_id
      JOIN products p ON p.id = pv.product_id
      JOIN units u ON u.id = pv.base_unit_id
      WHERE sb.branch_id = ?
      ORDER BY p.name ASC, pv.name ASC
    `).all(branchId) as any[];
  }

  listMovements(branchId: string, options?: { variantId?: string; limit?: number }): StockMovementRow[] {
    let query = 'SELECT * FROM stock_movements WHERE branch_id = ?';
    const params: unknown[] = [branchId];

    if (options?.variantId) {
      query += ' AND variant_id = ?';
      params.push(options.variantId);
    }

    query += ' ORDER BY created_at DESC';

    if (options?.limit) {
      query += ' LIMIT ?';
      params.push(options.limit);
    }

    return this.db.prepare(query).all(...params) as StockMovementRow[];
  }
}
