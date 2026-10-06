import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';

// ─── Row Types ───────────────────────────────────────────────────────────────

export interface WeightedBarcodeFormatRow {
  id: string;
  organization_id: string;
  name: string;
  prefix: string;
  barcode_length: number;
  item_code_start: number;
  item_code_length: number;
  value_start: number;
  value_length: number;
  value_type: 'WEIGHT' | 'PRICE';
  value_scale: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface ProductBatchRow {
  id: string;
  organization_id: string;
  branch_id: string;
  variant_id: string;
  stock_movement_id: string;
  batch_number: string;
  expiry_date: string | null;
  received_quantity: number;
  remaining_quantity: number;
  unit_cost_scaled: number | null;
  notes: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface CreateBatchDto {
  organizationId: string;
  branchId: string;
  variantId: string;
  stockMovementId: string;
  batchNumber: string;
  expiryDate?: string | null;
  receivedQuantity: number;
  unitCostScaled?: number | null;
  notes?: string | null;
  createdBy: string;
}

export interface UpdateBatchQuantityDto {
  batchId: string;
  newRemainingQuantity: number;
}

// ─── Repository ──────────────────────────────────────────────────────────────

export class GroceryModuleRepository {
  constructor(private readonly db: Database.Database) {}

  // ── Weighted Barcode Formats ──────────────────────────────────────────────

  listWeightedBarcodeFormats(organizationId: string): WeightedBarcodeFormatRow[] {
    return this.db.prepare(`
      SELECT * FROM groc_weighted_barcode_formats
      WHERE organization_id = ? AND is_active = 1
      ORDER BY prefix ASC
    `).all(organizationId) as WeightedBarcodeFormatRow[];
  }

  getWeightedBarcodeFormatById(id: string): WeightedBarcodeFormatRow | null {
    const row = this.db.prepare(
      `SELECT * FROM groc_weighted_barcode_formats WHERE id = ?`
    ).get(id) as WeightedBarcodeFormatRow | undefined;
    return row ?? null;
  }

  createWeightedBarcodeFormat(params: {
    organizationId: string;
    name: string;
    prefix: string;
    barcodeLength?: number;
    itemCodeStart?: number;
    itemCodeLength?: number;
    valueStart?: number;
    valueLength?: number;
    valueType?: 'WEIGHT' | 'PRICE';
    valueScale?: number;
  }): WeightedBarcodeFormatRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO groc_weighted_barcode_formats
        (id, organization_id, name, prefix, barcode_length, item_code_start, item_code_length,
         value_start, value_length, value_type, value_scale, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      id,
      params.organizationId,
      params.name,
      params.prefix,
      params.barcodeLength ?? 13,
      params.itemCodeStart ?? 2,
      params.itemCodeLength ?? 5,
      params.valueStart ?? 7,
      params.valueLength ?? 5,
      params.valueType ?? 'WEIGHT',
      params.valueScale ?? 3,
      now,
      now
    );
    return this.getWeightedBarcodeFormatById(id)!;
  }

  updateWeightedBarcodeFormat(id: string, params: Partial<{
    name: string;
    prefix: string;
    barcodeLength: number;
    itemCodeStart: number;
    itemCodeLength: number;
    valueStart: number;
    valueLength: number;
    valueType: 'WEIGHT' | 'PRICE';
    valueScale: number;
    isActive: boolean;
  }>): WeightedBarcodeFormatRow {
    const now = new Date().toISOString();
    const updates: string[] = ['updated_at = ?'];
    const values: unknown[] = [now];

    if (params.name !== undefined) { updates.push('name = ?'); values.push(params.name); }
    if (params.prefix !== undefined) { updates.push('prefix = ?'); values.push(params.prefix); }
    if (params.barcodeLength !== undefined) { updates.push('barcode_length = ?'); values.push(params.barcodeLength); }
    if (params.itemCodeStart !== undefined) { updates.push('item_code_start = ?'); values.push(params.itemCodeStart); }
    if (params.itemCodeLength !== undefined) { updates.push('item_code_length = ?'); values.push(params.itemCodeLength); }
    if (params.valueStart !== undefined) { updates.push('value_start = ?'); values.push(params.valueStart); }
    if (params.valueLength !== undefined) { updates.push('value_length = ?'); values.push(params.valueLength); }
    if (params.valueType !== undefined) { updates.push('value_type = ?'); values.push(params.valueType); }
    if (params.valueScale !== undefined) { updates.push('value_scale = ?'); values.push(params.valueScale); }
    if (params.isActive !== undefined) { updates.push('is_active = ?'); values.push(params.isActive ? 1 : 0); }

    values.push(id);
    this.db.prepare(`UPDATE groc_weighted_barcode_formats SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    return this.getWeightedBarcodeFormatById(id)!;
  }

  // ── Product Batches ───────────────────────────────────────────────────────

  createBatch(dto: CreateBatchDto): ProductBatchRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO groc_product_batches
        (id, organization_id, branch_id, variant_id, stock_movement_id, batch_number,
         expiry_date, received_quantity, remaining_quantity, unit_cost_scaled, notes, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      dto.organizationId,
      dto.branchId,
      dto.variantId,
      dto.stockMovementId,
      dto.batchNumber,
      dto.expiryDate ?? null,
      dto.receivedQuantity,
      dto.receivedQuantity, // remaining = received at creation
      dto.unitCostScaled ?? null,
      dto.notes ?? null,
      dto.createdBy,
      now,
      now
    );
    return this.getBatchById(id)!;
  }

  getBatchById(id: string): ProductBatchRow | null {
    const row = this.db.prepare(
      `SELECT * FROM groc_product_batches WHERE id = ?`
    ).get(id) as ProductBatchRow | undefined;
    return row ?? null;
  }

  listBatchesByVariant(branchId: string, variantId: string, includeExhausted = false): ProductBatchRow[] {
    let query = `
      SELECT * FROM groc_product_batches
      WHERE branch_id = ? AND variant_id = ?
    `;
    const params: unknown[] = [branchId, variantId];

    if (!includeExhausted) {
      query += ` AND remaining_quantity > 0`;
    }

    query += ` ORDER BY expiry_date ASC NULLS LAST, created_at ASC`;
    return this.db.prepare(query).all(...params) as ProductBatchRow[];
  }

  listExpiringBatches(organizationId: string, withinDays: number): ProductBatchRow[] {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() + withinDays);
    const cutoff = cutoffDate.toISOString().split('T')[0]; // YYYY-MM-DD

    return this.db.prepare(`
      SELECT * FROM groc_product_batches
      WHERE organization_id = ?
        AND expiry_date IS NOT NULL
        AND expiry_date <= ?
        AND remaining_quantity > 0
      ORDER BY expiry_date ASC
    `).all(organizationId, cutoff) as ProductBatchRow[];
  }

  updateBatchRemainingQuantity(batchId: string, newRemaining: number): void {
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE groc_product_batches
      SET remaining_quantity = ?, updated_at = ?
      WHERE id = ?
    `).run(newRemaining, now, batchId);
  }

  deleteBatch(batchId: string): void {
    this.db.prepare(`DELETE FROM groc_product_batches WHERE id = ?`).run(batchId);
  }
}
