import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';
import { Money } from '../../domain/common/money.js';
import { Quantity } from '../../domain/common/quantity.js';
import { CalculatedSaleDocument, CalculatedSaleLine } from '../../domain/sales/sale-types.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface SaleRow {
  id: string;
  organization_id: string;
  branch_id: string;
  device_id: string;
  user_id: string;
  shift_id: string | null;
  request_id: string;
  document_number: string | null;
  sale_type: 'SALE' | 'RETURN';
  original_sale_id: string | null;
  customer_id?: string | null;
  status: 'DRAFT' | 'HELD' | 'CLOSED' | 'VOIDED';
  subtotal: number;
  discount_total: number;
  tax_total: number;
  grand_total: number;
  rounding_mode: string;
  rounding_delta: number;
  business_date: string;
  receipt_profile_snapshot: string;
  created_at: string;
  closed_at: string | null;
  voided_at: string | null;
  created_by: string;
}

export interface SaleItemRow {
  id: string;
  sale_id: string;
  line_number: number;
  variant_id: string;
  packaging_id: string;
  original_sale_item_id: string | null;
  product_name_snapshot: string;
  variant_name_snapshot: string;
  sku_snapshot: string | null;
  barcode_snapshot: string | null;
  unit_id_snapshot: string;
  unit_name_snapshot: string;
  quantity: number;
  quantity_in_base_units: number;
  unit_price: number;
  gross_line_amount: number;
  discount_amount: number;
  taxable_amount: number;
  tax_total: number;
  line_total: number;
  cogs_unit_cost_scaled: number | null;
  cogs_total_scaled: number | null;
  created_at: string;
}

export interface PaymentRow {
  id: string;
  sale_id: string;
  payment_method_id: string;
  direction: 'IN' | 'OUT';
  amount_applied: number;
  amount_received: number | null;
  change_given: number | null;
  net_cash_to_drawer: number;
  reference_number: string | null;
  last_four: string | null;
  created_at: string;
  created_by: string;
}

export interface SaleWithDetails {
  sale: SaleRow;
  items: SaleItemRow[];
  payments: PaymentRow[];
}

export class SaleRepository {
  constructor(private readonly db: Database.Database) {}

  getSaleById(id: string): SaleRow | null {
    const row = this.db.prepare(`SELECT * FROM sales WHERE id = ?`).get(id) as SaleRow | undefined;
    return row || null;
  }

  getSaleWithDetails(id: string): SaleWithDetails | null {
    const sale = this.getSaleById(id);
    if (!sale) return null;

    const items = this.db.prepare(`
      SELECT * FROM sale_items WHERE sale_id = ? ORDER BY line_number ASC
    `).all(id) as SaleItemRow[];

    const payments = this.db.prepare(`
      SELECT * FROM payments WHERE sale_id = ?
    `).all(id) as PaymentRow[];

    return { sale, items, payments };
  }

  /**
   * Calculates the remaining returnable quantity for each line item of an original sale.
   * docs/data-model.md Section 19.7:
   * "Returned quantity cannot exceed sold quantity minus cumulative previous returns."
   */
  getRemainingReturnableQuantities(originalSaleId: string): Map<string, number> {
    const items = this.db.prepare(`
      SELECT id, quantity FROM sale_items WHERE sale_id = ?
    `).all(originalSaleId) as Array<{ id: string; quantity: number }>;

    const remainingMap = new Map<string, number>();

    for (const item of items) {
      // Find all returns that referenced this item
      const returnedRow = this.db.prepare(`
        SELECT COALESCE(SUM(si.quantity), 0) as totalReturned
        FROM sale_items si
        JOIN sales s ON si.sale_id = s.id
        WHERE si.original_sale_item_id = ? AND s.status = 'CLOSED' AND s.sale_type = 'RETURN'
      `).get(item.id) as { totalReturned: number };

      const remaining = item.quantity - returnedRow.totalReturned;
      remainingMap.set(item.id, Math.max(0, remaining));
    }

    return remainingMap;
  }

  /**
   * Checks whether any closed returns exist for the given sale.
   */
  hasReturns(saleId: string): boolean {
    const row = this.db.prepare(`
      SELECT 1 FROM sales WHERE original_sale_id = ? AND status = 'CLOSED' AND sale_type = 'RETURN' LIMIT 1
    `).get(saleId);
    return !!row;
  }

  /**
   * Persists a closed sale and all related items, taxes, and payments.
   */
  insertClosedSale(params: {
    id: string;
    organizationId: string;
    branchId: string;
    deviceId: string;
    userId: string;
    shiftId: string | null;
    requestId: string;
    documentNumber: string;
    saleType: 'SALE' | 'RETURN';
    originalSaleId?: string | null;
    customerId?: string | null;
    calculation: CalculatedSaleDocument;
    businessDate: string;
    receiptProfileSnapshot: unknown;
    payments: Array<{
      paymentMethodId: string;
      direction: 'IN' | 'OUT';
      amountApplied: Money;
      amountReceived?: Money | null;
      changeGiven?: Money | null;
      netCashToDrawer: Money;
      referenceNumber?: string | null;
      lastFour?: string | null;
    }>;
    cogsAssignments: Map<string, { unitCostScaled: number; totalCostScaled: number }>;
  }): SaleWithDetails {
    const now = new Date().toISOString();
    const receiptProfileStr = JSON.stringify(params.receiptProfileSnapshot);

    this.db.prepare(`
      INSERT INTO sales (
        id, organization_id, branch_id, device_id, user_id, shift_id,
        request_id, document_number, sale_type, original_sale_id, customer_id, status,
        subtotal, discount_total, tax_total, grand_total,
        rounding_mode, rounding_delta, business_date, receipt_profile_snapshot,
        created_at, closed_at, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CLOSED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      params.id,
      params.organizationId,
      params.branchId,
      params.deviceId,
      params.userId,
      params.shiftId,
      params.requestId,
      params.documentNumber,
      params.saleType,
      params.originalSaleId || null,
      params.customerId || null,
      params.calculation.subtotal.minorUnits,
      params.calculation.discountTotal.minorUnits,
      params.calculation.taxTotal.minorUnits,
      params.calculation.grandTotal.minorUnits,
      params.calculation.roundingMode,
      params.calculation.roundingDelta.minorUnits,
      params.businessDate,
      receiptProfileStr,
      now,
      now,
      params.userId
    );

    // Insert sale items and taxes
    let lineIdx = 1;
    for (const line of params.calculation.lines) {
      const saleItemId = line.lineId;
      const cogs = params.cogsAssignments.get(line.lineId);

      this.db.prepare(`
        INSERT INTO sale_items (
          id, sale_id, line_number, variant_id, packaging_id, original_sale_item_id,
          product_name_snapshot, variant_name_snapshot, sku_snapshot, barcode_snapshot,
          unit_id_snapshot, unit_name_snapshot, quantity, quantity_in_base_units,
          unit_price, gross_line_amount, discount_amount, taxable_amount,
          tax_total, line_total, cogs_unit_cost_scaled, cogs_total_scaled, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        saleItemId,
        params.id,
        lineIdx++,
        line.variantId,
        line.packagingId,
        line.originalSaleItemId || null,
        line.productName,
        line.variantName,
        line.sku || null,
        line.barcode || null,
        line.unitId,
        line.unitName,
        line.quantitySelling.scaledValue,
        line.quantityBase.scaledValue,
        line.unitPrice.minorUnits,
        line.grossLineAmount.minorUnits,
        line.totalDiscount.minorUnits,
        line.taxableAmount.minorUnits,
        line.taxTotal.minorUnits,
        line.lineTotal.minorUnits,
        cogs?.unitCostScaled || null,
        cogs?.totalCostScaled || null,
        now
      );

      // Insert item taxes
      for (const tax of line.taxes) {
        this.db.prepare(`
          INSERT INTO sale_item_taxes (
            id, sale_item_id, tax_component_id, tax_code_snapshot, tax_name_snapshot,
            rate_basis_points, calculation_order, taxable_base_rule, is_inclusive,
            tax_base, tax_amount, rounding_delta
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          generateUuid(),
          saleItemId,
          tax.taxComponentId,
          tax.taxCodeSnapshot,
          tax.taxNameSnapshot,
          tax.rateBasisPoints,
          tax.calculationOrder,
          tax.taxableBaseRule,
          tax.isInclusive ? 1 : 0,
          tax.taxBase.minorUnits,
          tax.taxAmount.minorUnits,
          tax.roundingDelta.minorUnits
        );
      }
    }

    // Insert payments
    for (const p of params.payments) {
      this.db.prepare(`
        INSERT INTO payments (
          id, sale_id, payment_method_id, direction, amount_applied,
          amount_received, change_given, net_cash_to_drawer, reference_number,
          last_four, created_at, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        generateUuid(),
        params.id,
        p.paymentMethodId,
        p.direction,
        p.amountApplied.minorUnits,
        p.amountReceived?.minorUnits || null,
        p.changeGiven?.minorUnits || null,
        p.netCashToDrawer.minorUnits,
        p.referenceNumber || null,
        p.lastFour || null,
        now,
        params.userId
      );
    }

    return this.getSaleWithDetails(params.id)!;
  }

  voidSale(saleId: string, voidedAt: string): void {
    this.db.prepare(`
      UPDATE sales
      SET status = 'VOIDED', voided_at = ?
      WHERE id = ? AND status = 'CLOSED'
    `).run(voidedAt, saleId);
  }

  holdSale(params: {
    id: string;
    organizationId: string;
    branchId: string;
    deviceId: string;
    userId: string;
    label: string;
    subtotalMinor: number;
    grandTotalMinor: number;
    itemsJson: string;
  }): void {
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO sales (
        id, organization_id, branch_id, device_id, user_id,
        request_id, sale_type, status, subtotal, discount_total, tax_total, grand_total,
        rounding_mode, rounding_delta, business_date, receipt_profile_snapshot, created_at, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, 'SALE', 'HELD', ?, 0, 0, ?, 'HALF_UP', 0, date('now'), ?, ?, ?)
    `).run(
      params.id,
      params.organizationId,
      params.branchId,
      params.deviceId,
      params.userId,
      params.id,
      params.subtotalMinor,
      params.grandTotalMinor,
      JSON.stringify({ label: params.label, items: JSON.parse(params.itemsJson) }),
      now,
      params.userId
    );
  }

  listHeldSales(deviceId?: string): Array<{
    id: string;
    label: string;
    subtotal: number;
    grandTotal: number;
    createdAt: string;
    items: unknown[];
  }> {
    let query = `SELECT id, grand_total, subtotal, receipt_profile_snapshot, created_at FROM sales WHERE status = 'HELD'`;
    const sqlParams: unknown[] = [];
    if (deviceId) {
      query += ` AND device_id = ?`;
      sqlParams.push(deviceId);
    }
    query += ` ORDER BY created_at DESC`;

    const rows = this.db.prepare(query).all(...sqlParams) as Array<{
      id: string;
      grand_total: number;
      subtotal: number;
      receipt_profile_snapshot: string;
      created_at: string;
    }>;

    return rows.map((r) => {
      let parsed: { label?: string; items?: unknown[] } = {};
      try {
        parsed = JSON.parse(r.receipt_profile_snapshot);
      } catch {
        // Fallback
      }
      return {
        id: r.id,
        label: parsed.label || 'Held Ticket',
        subtotal: r.subtotal,
        grandTotal: r.grand_total,
        createdAt: r.created_at,
        items: parsed.items || []
      };
    });
  }

  getHeldSale(id: string): {
    id: string;
    label: string;
    subtotal: number;
    grandTotal: number;
    createdAt: string;
    items: unknown[];
  } | null {
    const row = this.db.prepare(`
      SELECT id, grand_total, subtotal, receipt_profile_snapshot, created_at
      FROM sales WHERE id = ? AND status = 'HELD'
    `).get(id) as {
      id: string;
      grand_total: number;
      subtotal: number;
      receipt_profile_snapshot: string;
      created_at: string;
    } | undefined;

    if (!row) return null;

    let parsed: { label?: string; items?: unknown[] } = {};
    try {
      parsed = JSON.parse(row.receipt_profile_snapshot);
    } catch {
      // Fallback
    }
    return {
      id: row.id,
      label: parsed.label || 'Held Ticket',
      subtotal: row.subtotal,
      grandTotal: row.grand_total,
      createdAt: row.created_at,
      items: parsed.items || []
    };
  }

  deleteHeldSale(id: string): boolean {
    const res = this.db.prepare(`DELETE FROM sales WHERE id = ? AND status = 'HELD'`).run(id);
    return res.changes > 0;
  }

  listRecentClosedSales(branchId?: string, limit = 50): SaleRow[] {
    let query = `SELECT * FROM sales WHERE status = 'CLOSED'`;
    const sqlParams: unknown[] = [];
    if (branchId) {
      query += ` AND branch_id = ?`;
      sqlParams.push(branchId);
    }
    query += ` ORDER BY closed_at DESC LIMIT ?`;
    sqlParams.push(limit);
    return this.db.prepare(query).all(...sqlParams) as SaleRow[];
  }
}
