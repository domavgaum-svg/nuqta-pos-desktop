import Database from 'better-sqlite3';
import { PurchasingRepository, PurchaseWithItems } from '../../infrastructure/repositories/purchasing.repository.js';
import { InventoryRepository } from '../../infrastructure/repositories/inventory.repository.js';
import { generateUuid } from '../../domain/common/id.js';
import { Quantity } from '../../domain/common/quantity.js';
import { InventoryCost } from '../../domain/common/cost.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface CreatePurchaseItemDto {
  variantId: string;
  packagingId?: string;
  quantityOrdered: number;
  unitCostMinor: number;
  taxRateBasisPoints?: number;
}

export interface CreatePurchaseDto {
  organizationId: string;
  branchId: string;
  supplierId: string;
  supplierInvoiceNumber?: string;
  notes?: string;
  createdBy: string;
  items: CreatePurchaseItemDto[];
}

export interface ReceivePurchaseDto {
  purchaseId: string;
  receivedBy: string;
  items?: Array<{
    variantId: string;
    quantityReceived: number;
    unitCostMinor?: number;
  }>;
}

export class PurchasingService {
  constructor(
    private readonly db: Database.Database,
    private readonly purchasingRepo: PurchasingRepository,
    private readonly inventoryRepo: InventoryRepository
  ) {}

  createPurchase(dto: CreatePurchaseDto): PurchaseWithItems {
    if (!dto.items || dto.items.length === 0) {
      throw new AppError('Purchase order must contain at least one item', ErrorCodes.VALIDATION_ERROR, 400);
    }

    const now = new Date().toISOString();
    const purchaseId = generateUuid();
    const datePrefix = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const purchaseNumber = `PO-${datePrefix}-${purchaseId.slice(0, 6).toUpperCase()}`;

    let subtotal = 0;
    let taxTotal = 0;

    const purchaseItems = dto.items.map(item => {
      if (item.quantityOrdered <= 0) {
        throw new AppError('Quantity ordered must be greater than zero', ErrorCodes.VALIDATION_ERROR, 400);
      }
      if (item.unitCostMinor < 0) {
        throw new AppError('Unit cost cannot be negative', ErrorCodes.VALIDATION_ERROR, 400);
      }

      const totalCost = item.quantityOrdered * item.unitCostMinor;
      const taxRate = item.taxRateBasisPoints || 0;
      const taxAmount = Math.round((totalCost * taxRate) / 10000);

      subtotal += totalCost;
      taxTotal += taxAmount;

      return {
        id: generateUuid(),
        purchase_id: purchaseId,
        variant_id: item.variantId,
        packaging_id: item.packagingId || null,
        quantity_ordered: item.quantityOrdered,
        quantity_received: 0,
        unit_cost_minor: item.unitCostMinor,
        total_cost_minor: totalCost,
        tax_rate_basis_points: taxRate,
        tax_amount_minor: taxAmount,
        created_at: now
      };
    });

    const grandTotal = subtotal + taxTotal;

    this.purchasingRepo.createPurchase(
      {
        id: purchaseId,
        organization_id: dto.organizationId,
        branch_id: dto.branchId,
        supplier_id: dto.supplierId,
        purchase_number: purchaseNumber,
        supplier_invoice_number: dto.supplierInvoiceNumber || null,
        status: 'ORDERED',
        subtotal,
        tax_total: taxTotal,
        grand_total: grandTotal,
        notes: dto.notes || null,
        ordered_at: now,
        received_at: null,
        created_at: now,
        updated_at: now,
        created_by: dto.createdBy,
        received_by: null
      },
      purchaseItems
    );

    const created = this.purchasingRepo.getPurchaseById(purchaseId);
    if (!created) {
      throw new AppError('Failed to retrieve created purchase order', ErrorCodes.INTERNAL_ERROR, 500);
    }
    return created;
  }

  receivePurchase(dto: ReceivePurchaseDto): PurchaseWithItems {
    const existing = this.purchasingRepo.getPurchaseById(dto.purchaseId);
    if (!existing) {
      throw new AppError(`Purchase order not found: ${dto.purchaseId}`, ErrorCodes.NOT_FOUND, 404);
    }

    if (existing.purchase.status === 'RECEIVED') {
      throw new AppError('Purchase order has already been received', ErrorCodes.CONFLICT, 409);
    }
    if (existing.purchase.status === 'CANCELLED') {
      throw new AppError('Cannot receive a cancelled purchase order', ErrorCodes.CONFLICT, 409);
    }

    const now = new Date().toISOString();

    const receiveTx = this.db.transaction(() => {
      for (const item of existing.items) {
        // Find override or default to ordered quantity
        const override = dto.items?.find(i => i.variantId === item.variant_id);
        const qtyReceived = override !== undefined ? override.quantityReceived : item.quantity_ordered;
        const unitCostMinor = override?.unitCostMinor !== undefined ? override.unitCostMinor : item.unit_cost_minor;

        if (qtyReceived <= 0) {
          continue; // Nothing received for this line
        }

        // Fetch variant to determine base unit scale
        const variantRow = this.db.prepare(`
          SELECT pv.id, u.scale
          FROM product_variants pv
          JOIN units u ON u.id = pv.base_unit_id
          WHERE pv.id = ?
        `).get(item.variant_id) as { id: string; scale: number } | undefined;

        const scale = variantRow ? variantRow.scale : 0;
        const quantityBase = Quantity.fromScaled(qtyReceived, scale);

        // Convert minor currency units (piastres) to inventory cost subunits (x1000)
        // 1 piastre = 1000 cost-subunits
        const unitCostScaled = new InventoryCost(BigInt(unitCostMinor) * 1000n);
        const costTotalScaled = unitCostScaled.multiply(BigInt(qtyReceived));

        // Invariant: MUST use existing stock_movements ledger and stock_balances cache
        this.inventoryRepo.recordMovement({
          organizationId: existing.purchase.organization_id,
          branchId: existing.purchase.branch_id,
          variantId: item.variant_id,
          movementType: 'PURCHASE',
          quantityBase,
          unitCostScaled,
          costTotalScaled,
          sourceType: 'PURCHASE_ORDER',
          sourceId: existing.purchase.id,
          createdBy: dto.receivedBy
        });

        this.purchasingRepo.updateReceivedQuantity(item.id, qtyReceived);
      }

      this.purchasingRepo.updateStatus(existing.purchase.id, 'RECEIVED', {
        received_at: now,
        received_by: dto.receivedBy
      });
    });

    receiveTx.immediate();

    const updated = this.purchasingRepo.getPurchaseById(dto.purchaseId);
    if (!updated) {
      throw new AppError('Failed to fetch updated purchase order', ErrorCodes.INTERNAL_ERROR, 500);
    }
    return updated;
  }

  cancelPurchase(purchaseId: string): void {
    const existing = this.purchasingRepo.getPurchaseById(purchaseId);
    if (!existing) {
      throw new AppError(`Purchase order not found: ${purchaseId}`, ErrorCodes.NOT_FOUND, 404);
    }
    if (existing.purchase.status === 'RECEIVED') {
      throw new AppError('Cannot cancel an already received purchase order', ErrorCodes.CONFLICT, 409);
    }
    this.purchasingRepo.updateStatus(purchaseId, 'CANCELLED');
  }

  getPurchaseById(purchaseId: string): PurchaseWithItems | null {
    return this.purchasingRepo.getPurchaseById(purchaseId);
  }

  listPurchases(branchId: string, status?: string): PurchaseWithItems[] {
    return this.purchasingRepo.listPurchases(branchId, status);
  }
}
