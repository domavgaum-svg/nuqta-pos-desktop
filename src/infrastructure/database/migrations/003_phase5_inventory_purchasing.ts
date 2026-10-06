import Database from 'better-sqlite3';
import { Migration } from './001_milestone0_baseline.js';

export const migration003: Migration = {
  version: 3,
  name: '003_phase5_inventory_purchasing',
  up: (db: Database.Database): void => {
    db.exec(`
      -- ============================================================
      -- 1. SUPPLIERS
      -- ============================================================
      CREATE TABLE IF NOT EXISTS suppliers (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        name TEXT NOT NULL,
        contact_name TEXT,
        phone TEXT,
        email TEXT,
        tax_number TEXT,
        address TEXT,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_suppliers_org ON suppliers(organization_id);

      -- ============================================================
      -- 2. PURCHASING & RECEIVING
      -- ============================================================
      CREATE TABLE IF NOT EXISTS purchases (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
        purchase_number TEXT NOT NULL,
        supplier_invoice_number TEXT,
        status TEXT NOT NULL CHECK(status IN ('DRAFT', 'ORDERED', 'RECEIVED', 'CANCELLED')) DEFAULT 'DRAFT',
        subtotal INTEGER NOT NULL DEFAULT 0 CHECK(subtotal >= 0),
        tax_total INTEGER NOT NULL DEFAULT 0 CHECK(tax_total >= 0),
        grand_total INTEGER NOT NULL DEFAULT 0 CHECK(grand_total >= 0),
        notes TEXT,
        ordered_at TEXT,
        received_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        received_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
        UNIQUE(organization_id, purchase_number)
      );
      CREATE INDEX IF NOT EXISTS idx_purchases_branch ON purchases(branch_id);
      CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases(supplier_id);
      CREATE INDEX IF NOT EXISTS idx_purchases_status ON purchases(status);

      CREATE TABLE IF NOT EXISTS purchase_items (
        id TEXT PRIMARY KEY,
        purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
        variant_id TEXT NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
        packaging_id TEXT REFERENCES variant_packagings(id) ON DELETE SET NULL,
        quantity_ordered INTEGER NOT NULL CHECK(quantity_ordered > 0),
        quantity_received INTEGER NOT NULL DEFAULT 0 CHECK(quantity_received >= 0),
        unit_cost_minor INTEGER NOT NULL CHECK(unit_cost_minor >= 0),
        total_cost_minor INTEGER NOT NULL CHECK(total_cost_minor >= 0),
        tax_rate_basis_points INTEGER NOT NULL DEFAULT 0 CHECK(tax_rate_basis_points >= 0),
        tax_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK(tax_amount_minor >= 0),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items(purchase_id);
      CREATE INDEX IF NOT EXISTS idx_purchase_items_variant ON purchase_items(variant_id);

      -- ============================================================
      -- 3. STOCK ADJUSTMENTS
      -- ============================================================
      CREATE TABLE IF NOT EXISTS stock_adjustments (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        adjustment_number TEXT NOT NULL,
        reason TEXT NOT NULL CHECK(reason IN ('DAMAGED_GOODS', 'EXPIRY', 'INVENTORY_RECONCILIATION', 'MANUAL_CORRECTION', 'OTHER')),
        status TEXT NOT NULL CHECK(status IN ('DRAFT', 'POSTED', 'CANCELLED')) DEFAULT 'DRAFT',
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        posted_at TEXT,
        posted_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
        UNIQUE(organization_id, adjustment_number)
      );
      CREATE INDEX IF NOT EXISTS idx_stock_adjustments_branch ON stock_adjustments(branch_id);

      CREATE TABLE IF NOT EXISTS stock_adjustment_items (
        id TEXT PRIMARY KEY,
        adjustment_id TEXT NOT NULL REFERENCES stock_adjustments(id) ON DELETE CASCADE,
        variant_id TEXT NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
        quantity_delta_base INTEGER NOT NULL,
        unit_cost_scaled INTEGER,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_stock_adjustment_items_adj ON stock_adjustment_items(adjustment_id);

      -- ============================================================
      -- 4. STOCK COUNTS (PERIODIC AUDITS & RECONCILIATION)
      -- ============================================================
      CREATE TABLE IF NOT EXISTS stock_counts (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        count_number TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('IN_PROGRESS', 'COMPLETED', 'RECONCILED', 'CANCELLED')) DEFAULT 'IN_PROGRESS',
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        reconciled_at TEXT,
        reconciled_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
        UNIQUE(organization_id, count_number)
      );
      CREATE INDEX IF NOT EXISTS idx_stock_counts_branch ON stock_counts(branch_id);

      CREATE TABLE IF NOT EXISTS stock_count_items (
        id TEXT PRIMARY KEY,
        stock_count_id TEXT NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
        variant_id TEXT NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
        expected_quantity_base INTEGER NOT NULL,
        counted_quantity_base INTEGER NOT NULL,
        discrepancy_base INTEGER NOT NULL,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(stock_count_id, variant_id)
      );
      CREATE INDEX IF NOT EXISTS idx_stock_count_items_count ON stock_count_items(stock_count_id);
    `);
  }
};
