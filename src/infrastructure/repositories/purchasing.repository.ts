import Database from 'better-sqlite3';

export interface PurchaseRow {
  id: string;
  organization_id: string;
  branch_id: string;
  supplier_id: string;
  purchase_number: string;
  supplier_invoice_number: string | null;
  status: 'DRAFT' | 'ORDERED' | 'RECEIVED' | 'CANCELLED';
  subtotal: number;
  tax_total: number;
  grand_total: number;
  notes: string | null;
  ordered_at: string | null;
  received_at: string | null;
  created_at: string;
  updated_at: string;
  created_by: string;
  received_by: string | null;
}

export interface PurchaseItemRow {
  id: string;
  purchase_id: string;
  variant_id: string;
  packaging_id: string | null;
  quantity_ordered: number;
  quantity_received: number;
  unit_cost_minor: number;
  total_cost_minor: number;
  tax_rate_basis_points: number;
  tax_amount_minor: number;
  created_at: string;
  variant_name?: string;
  sku?: string;
}

export interface PurchaseWithItems {
  purchase: PurchaseRow;
  items: PurchaseItemRow[];
  supplierName?: string;
}

export class PurchasingRepository {
  constructor(private readonly db: Database.Database) {}

  createPurchase(purchase: PurchaseRow, items: PurchaseItemRow[]): void {
    const tx = this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO purchases (
          id, organization_id, branch_id, supplier_id, purchase_number, supplier_invoice_number,
          status, subtotal, tax_total, grand_total, notes, ordered_at, received_at,
          created_at, updated_at, created_by, received_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        purchase.id,
        purchase.organization_id,
        purchase.branch_id,
        purchase.supplier_id,
        purchase.purchase_number,
        purchase.supplier_invoice_number,
        purchase.status,
        purchase.subtotal,
        purchase.tax_total,
        purchase.grand_total,
        purchase.notes,
        purchase.ordered_at,
        purchase.received_at,
        purchase.created_at,
        purchase.updated_at,
        purchase.created_by,
        purchase.received_by
      );

      const insertItem = this.db.prepare(`
        INSERT INTO purchase_items (
          id, purchase_id, variant_id, packaging_id, quantity_ordered, quantity_received,
          unit_cost_minor, total_cost_minor, tax_rate_basis_points, tax_amount_minor, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const item of items) {
        insertItem.run(
          item.id,
          item.purchase_id,
          item.variant_id,
          item.packaging_id,
          item.quantity_ordered,
          item.quantity_received,
          item.unit_cost_minor,
          item.total_cost_minor,
          item.tax_rate_basis_points,
          item.tax_amount_minor,
          item.created_at
        );
      }
    });

    tx.immediate();
  }

  getPurchaseById(id: string): PurchaseWithItems | null {
    const purchase = this.db.prepare(`
      SELECT p.*, s.name as supplier_name
      FROM purchases p
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.id = ?
    `).get(id) as (PurchaseRow & { supplier_name: string | null }) | undefined;

    if (!purchase) {
      return null;
    }

    const items = this.db.prepare(`
      SELECT pi.*, pv.name as variant_name, pv.sku
      FROM purchase_items pi
      JOIN product_variants pv ON pv.id = pi.variant_id
      WHERE pi.purchase_id = ?
      ORDER BY pi.rowid ASC
    `).all(id) as PurchaseItemRow[];

    const { supplier_name, ...pRow } = purchase;
    return {
      purchase: pRow,
      items,
      supplierName: supplier_name || undefined
    };
  }

  listPurchases(branchId: string, status?: string): PurchaseWithItems[] {
    let query = `
      SELECT p.*, s.name as supplier_name
      FROM purchases p
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.branch_id = ?
    `;
    const params: unknown[] = [branchId];

    if (status) {
      query += ' AND p.status = ?';
      params.push(status);
    }

    query += ' ORDER BY p.created_at DESC';

    const rows = this.db.prepare(query).all(...params) as (PurchaseRow & { supplier_name: string | null })[];

    return rows.map(r => {
      const items = this.db.prepare(`
        SELECT pi.*, pv.name as variant_name, pv.sku
        FROM purchase_items pi
        JOIN product_variants pv ON pv.id = pi.variant_id
        WHERE pi.purchase_id = ?
        ORDER BY pi.rowid ASC
      `).all(r.id) as PurchaseItemRow[];

      const { supplier_name, ...pRow } = r;
      return {
        purchase: pRow,
        items,
        supplierName: supplier_name || undefined
      };
    });
  }

  updateStatus(id: string, status: PurchaseRow['status'], extra?: { received_at?: string; received_by?: string; ordered_at?: string }): void {
    const now = new Date().toISOString();
    const fields = ['status = ?', 'updated_at = ?'];
    const values: unknown[] = [status, now];

    if (extra?.received_at !== undefined) {
      fields.push('received_at = ?');
      values.push(extra.received_at);
    }
    if (extra?.received_by !== undefined) {
      fields.push('received_by = ?');
      values.push(extra.received_by);
    }
    if (extra?.ordered_at !== undefined) {
      fields.push('ordered_at = ?');
      values.push(extra.ordered_at);
    }

    values.push(id);

    this.db.prepare(`
      UPDATE purchases
      SET ${fields.join(', ')}
      WHERE id = ?
    `).run(...values);
  }

  updateReceivedQuantity(itemId: string, quantityReceived: number): void {
    this.db.prepare(`
      UPDATE purchase_items
      SET quantity_received = ?
      WHERE id = ?
    `).run(quantityReceived, itemId);
  }
}
