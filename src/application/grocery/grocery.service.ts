import { GroceryModuleRepository, WeightedBarcodeFormatRow, ProductBatchRow, CreateBatchDto } from '../../infrastructure/repositories/grocery.repository.js';
import { WeightedBarcodeParser, WeightedBarcodeFormat, WeightedBarcodeResult } from '../../domain/grocery/weighted-barcode-parser.js';

export interface CreateWeightedFormatCommand {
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
}

export interface CreateBatchCommand {
  organizationId: string;
  branchId: string;
  variantId: string;
  stockMovementId: string;
  batchNumber: string;
  expiryDate?: string | null;
  receivedQuantity: number;
  unitCostScaled?: number | null;
  notes?: string | null;
  userId: string;
}

export class GroceryService {
  constructor(private readonly groceryRepo: GroceryModuleRepository) {}

  // ── Weighted Barcode Formats ──────────────────────────────────────────────

  listBarcodeFormats(organizationId: string): WeightedBarcodeFormatRow[] {
    return this.groceryRepo.listWeightedBarcodeFormats(organizationId);
  }

  createBarcodeFormat(cmd: CreateWeightedFormatCommand): WeightedBarcodeFormatRow {
    if (!cmd.prefix || cmd.prefix.trim().length === 0) {
      throw new Error('Barcode prefix is required');
    }
    return this.groceryRepo.createWeightedBarcodeFormat(cmd);
  }

  updateBarcodeFormat(id: string, params: Partial<{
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
    return this.groceryRepo.updateWeightedBarcodeFormat(id, params);
  }

  /**
   * Builds a WeightedBarcodeParser from the current organization's barcode formats.
   * Called by the POS scan handler to parse incoming barcodes before normal lookup.
   */
  buildParser(organizationId: string): WeightedBarcodeParser {
    const rows = this.groceryRepo.listWeightedBarcodeFormats(organizationId);
    const formats: WeightedBarcodeFormat[] = rows.map(r => ({
      id: r.id,
      prefix: r.prefix,
      barcodeLength: r.barcode_length,
      itemCodeStart: r.item_code_start,
      itemCodeLength: r.item_code_length,
      valueStart: r.value_start,
      valueLength: r.value_length,
      valueType: r.value_type,
      valueScale: r.value_scale
    }));
    return new WeightedBarcodeParser(formats);
  }

  /**
   * Parses a barcode string against the organization's configured formats.
   * Returns the parse result which includes the item_code for secondary lookup.
   */
  parseBarcode(organizationId: string, barcode: string): WeightedBarcodeResult {
    const parser = this.buildParser(organizationId);
    return parser.parse(barcode);
  }

  // ── Product Batches ───────────────────────────────────────────────────────

  createBatch(cmd: CreateBatchCommand): ProductBatchRow {
    if (!cmd.batchNumber.trim()) {
      throw new Error('Batch number is required');
    }
    if (cmd.receivedQuantity <= 0) {
      throw new Error('Received quantity must be positive');
    }
    // Validate expiry date format if provided
    if (cmd.expiryDate) {
      const datePattern = /^\d{4}-\d{2}-\d{2}$/;
      if (!datePattern.test(cmd.expiryDate)) {
        throw new Error('Expiry date must be in YYYY-MM-DD format');
      }
    }

    const dto: CreateBatchDto = {
      organizationId: cmd.organizationId,
      branchId: cmd.branchId,
      variantId: cmd.variantId,
      stockMovementId: cmd.stockMovementId,
      batchNumber: cmd.batchNumber.trim(),
      expiryDate: cmd.expiryDate ?? null,
      receivedQuantity: cmd.receivedQuantity,
      unitCostScaled: cmd.unitCostScaled ?? null,
      notes: cmd.notes?.trim() || null,
      createdBy: cmd.userId
    };

    return this.groceryRepo.createBatch(dto);
  }

  listBatchesByVariant(branchId: string, variantId: string, includeExhausted = false): ProductBatchRow[] {
    return this.groceryRepo.listBatchesByVariant(branchId, variantId, includeExhausted);
  }

  /**
   * Lists batches expiring within the given number of days.
   * Used for expiry alert dashboard in Admin UI.
   */
  listExpiringBatches(organizationId: string, withinDays = 30): ProductBatchRow[] {
    return this.groceryRepo.listExpiringBatches(organizationId, withinDays);
  }

  deleteBatch(batchId: string): void {
    this.groceryRepo.deleteBatch(batchId);
  }
}
