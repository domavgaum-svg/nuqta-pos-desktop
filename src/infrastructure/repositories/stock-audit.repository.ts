import Database from 'better-sqlite3';

export interface StockAdjustmentRow {
  id: string;
  organization_id: string;
  branch_id: string;
  adjustment_number: string;
  reason: 'DAMAGED_GOODS' | 'EXPIRY' | 'INVENTORY_RECONCILIATION' | 'MANUAL_CORRECTION' | 'OTHER';
  status: 'DRAFT' | 'POSTED' | 'CANCELLED';
  notes: string | null;
  created_at: string;
  updated_at: string;
  created_by: string;
  posted_at: string | null;
  posted_by: string | null;
}

export interface StockAdjustmentItemRow {
  id: string;
  adjustment_id: string;
  variant_id: string;
  quantity_delta_base: number;
  unit_cost_scaled: number | null;
  created_at: string;
  variant_name?: string;
  sku?: string;
}

export interface StockAdjustmentWithItems {
  adjustment: StockAdjustmentRow;
  items: StockAdjustmentItemRow[];
}

export interface StockCountRow {
  id: string;
  organization_id: string;
  branch_id: string;
  count_number: string;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'RECONCILED' | 'CANCELLED';
  notes: string | null;
  created_at: string;
  updated_at: string;
  created_by: string;
  reconciled_at: string | null;
  reconciled_by: string | null;
}

export interface StockCountItemRow {
  id: string;
  stock_count_id: string;
  variant_id: string;
  expected_quantity_base: number;
  counted_quantity_base: number;
  discrepancy_base: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
  variant_name?: string;
  sku?: string;
}

export interface StockCountWithItems {
  count: StockCountRow;
  items: StockCountItemRow[];
}

export class StockAuditRepository {
  constructor(private readonly db: Database.Database) {}

  createAdjustment(adjustment: StockAdjustmentRow, items: StockAdjustmentItemRow[]): void {
    const tx = this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO stock_adjustments (
          id, organization_id, branch_id, adjustment_number, reason,
          status, notes, created_at, updated_at, created_by, posted_at, posted_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        adjustment.id,
        adjustment.organization_id,
        adjustment.branch_id,
        adjustment.adjustment_number,
        adjustment.reason,
        adjustment.status,
        adjustment.notes,
        adjustment.created_at,
        adjustment.updated_at,
        adjustment.created_by,
        adjustment.posted_at,
        adjustment.posted_by
      );

      const insertItem = this.db.prepare(`
        INSERT INTO stock_adjustment_items (
          id, adjustment_id, variant_id, quantity_delta_base, unit_cost_scaled, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `);

      for (const item of items) {
        insertItem.run(
          item.id,
          item.adjustment_id,
          item.variant_id,
          item.quantity_delta_base,
          item.unit_cost_scaled,
          item.created_at
        );
      }
    });

    tx.immediate();
  }

  getAdjustmentById(id: string): StockAdjustmentWithItems | null {
    const adjustment = this.db.prepare(`
      SELECT * FROM stock_adjustments WHERE id = ?
    `).get(id) as StockAdjustmentRow | undefined;

    if (!adjustment) {
      return null;
    }

    const items = this.db.prepare(`
      SELECT ai.*, pv.name as variant_name, pv.sku
      FROM stock_adjustment_items ai
      JOIN product_variants pv ON pv.id = ai.variant_id
      WHERE ai.adjustment_id = ?
    `).all(id) as StockAdjustmentItemRow[];

    return { adjustment, items };
  }

  listAdjustments(branchId: string): StockAdjustmentWithItems[] {
    const rows = this.db.prepare(`
      SELECT * FROM stock_adjustments WHERE branch_id = ? ORDER BY created_at DESC
    `).all(branchId) as StockAdjustmentRow[];

    return rows.map(adjustment => {
      const items = this.db.prepare(`
        SELECT ai.*, pv.name as variant_name, pv.sku
        FROM stock_adjustment_items ai
        JOIN product_variants pv ON pv.id = ai.variant_id
        WHERE ai.adjustment_id = ?
      `).all(adjustment.id) as StockAdjustmentItemRow[];

      return { adjustment, items };
    });
  }

  updateAdjustmentStatus(id: string, status: StockAdjustmentRow['status'], extra?: { posted_at?: string; posted_by?: string }): void {
    const now = new Date().toISOString();
    const fields = ['status = ?', 'updated_at = ?'];
    const values: unknown[] = [status, now];

    if (extra?.posted_at !== undefined) {
      fields.push('posted_at = ?');
      values.push(extra.posted_at);
    }
    if (extra?.posted_by !== undefined) {
      fields.push('posted_by = ?');
      values.push(extra.posted_by);
    }

    values.push(id);

    this.db.prepare(`
      UPDATE stock_adjustments
      SET ${fields.join(', ')}
      WHERE id = ?
    `).run(...values);
  }

  createStockCount(count: StockCountRow, items: StockCountItemRow[]): void {
    const tx = this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO stock_counts (
          id, organization_id, branch_id, count_number,
          status, notes, created_at, updated_at, created_by, reconciled_at, reconciled_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        count.id,
        count.organization_id,
        count.branch_id,
        count.count_number,
        count.status,
        count.notes,
        count.created_at,
        count.updated_at,
        count.created_by,
        count.reconciled_at,
        count.reconciled_by
      );

      const insertItem = this.db.prepare(`
        INSERT INTO stock_count_items (
          id, stock_count_id, variant_id, expected_quantity_base,
          counted_quantity_base, discrepancy_base, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const item of items) {
        insertItem.run(
          item.id,
          item.stock_count_id,
          item.variant_id,
          item.expected_quantity_base,
          item.counted_quantity_base,
          item.discrepancy_base,
          item.notes,
          item.created_at,
          item.updated_at
        );
      }
    });

    tx.immediate();
  }

  getStockCountById(id: string): StockCountWithItems | null {
    const count = this.db.prepare(`
      SELECT * FROM stock_counts WHERE id = ?
    `).get(id) as StockCountRow | undefined;

    if (!count) {
      return null;
    }

    const items = this.db.prepare(`
      SELECT ci.*, pv.name as variant_name, pv.sku
      FROM stock_count_items ci
      JOIN product_variants pv ON pv.id = ci.variant_id
      WHERE ci.stock_count_id = ?
      ORDER BY pv.name ASC
    `).all(id) as StockCountItemRow[];

    return { count, items };
  }

  listStockCounts(branchId: string): StockCountWithItems[] {
    const rows = this.db.prepare(`
      SELECT * FROM stock_counts WHERE branch_id = ? ORDER BY created_at DESC
    `).all(branchId) as StockCountRow[];

    return rows.map(count => {
      const items = this.db.prepare(`
        SELECT ci.*, pv.name as variant_name, pv.sku
        FROM stock_count_items ci
        JOIN product_variants pv ON pv.id = ci.variant_id
        WHERE ci.stock_count_id = ?
        ORDER BY pv.name ASC
      `).all(count.id) as StockCountItemRow[];

      return { count, items };
    });
  }

  updateStockCountItem(stockCountId: string, variantId: string, countedQty: number, notes?: string): void {
    const now = new Date().toISOString();
    const existing = this.db.prepare(`
      SELECT expected_quantity_base FROM stock_count_items
      WHERE stock_count_id = ? AND variant_id = ?
    `).get(stockCountId, variantId) as { expected_quantity_base: number } | undefined;

    if (!existing) {
      throw new Error(`Item ${variantId} not found in stock count ${stockCountId}`);
    }

    const discrepancy = countedQty - existing.expected_quantity_base;

    this.db.prepare(`
      UPDATE stock_count_items
      SET counted_quantity_base = ?, discrepancy_base = ?, notes = ?, updated_at = ?
      WHERE stock_count_id = ? AND variant_id = ?
    `).run(countedQty, discrepancy, notes || null, now, stockCountId, variantId);

    this.db.prepare(`
      UPDATE stock_counts SET updated_at = ? WHERE id = ?
    `).run(now, stockCountId);
  }

  updateStockCountStatus(id: string, status: StockCountRow['status'], extra?: { reconciled_at?: string; reconciled_by?: string }): void {
    const now = new Date().toISOString();
    const fields = ['status = ?', 'updated_at = ?'];
    const values: unknown[] = [status, now];

    if (extra?.reconciled_at !== undefined) {
      fields.push('reconciled_at = ?');
      values.push(extra.reconciled_at);
    }
    if (extra?.reconciled_by !== undefined) {
      fields.push('reconciled_by = ?');
      values.push(extra.reconciled_by);
    }

    values.push(id);

    this.db.prepare(`
      UPDATE stock_counts
      SET ${fields.join(', ')}
      WHERE id = ?
    `).run(...values);
  }
}
