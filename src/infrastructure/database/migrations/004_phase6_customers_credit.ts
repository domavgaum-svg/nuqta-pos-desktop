import Database from 'better-sqlite3';
import { Migration } from './001_milestone0_baseline.js';

export const migration004: Migration = {
  version: 4,
  name: '004_phase6_customers_credit',
  up: (db: Database.Database): void => {
    db.exec(`
      -- ============================================================
      -- 1. CUSTOMERS & CREDIT ACCOUNTS
      -- ============================================================
      CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        name TEXT NOT NULL,
        phone TEXT,
        email TEXT,
        tax_number TEXT,
        address TEXT,
        notes TEXT,
        credit_limit INTEGER NOT NULL DEFAULT 0 CHECK(credit_limit >= 0),
        allow_credit INTEGER NOT NULL DEFAULT 1 CHECK(allow_credit IN (0, 1)),
        current_balance INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_customers_org ON customers(organization_id);
      CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
      CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);

      -- ============================================================
      -- 2. IMMUTABLE CUSTOMER LEDGER (Statement of Account)
      -- ============================================================
      CREATE TABLE IF NOT EXISTS customer_ledger (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
        entry_type TEXT NOT NULL CHECK(entry_type IN ('SALE_CHARGE', 'PAYMENT', 'RETURN_CREDIT', 'ADJUSTMENT')),
        direction TEXT NOT NULL CHECK(direction IN ('DEBIT', 'CREDIT')),
        amount INTEGER NOT NULL CHECK(amount > 0),
        balance_after INTEGER NOT NULL,
        source_type TEXT NOT NULL CHECK(source_type IN ('SALE', 'PAYMENT', 'RETURN', 'MANUAL_ADJUSTMENT')),
        source_id TEXT NOT NULL,
        notes TEXT,
        created_at TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_customer_ledger_cust_date ON customer_ledger(customer_id, created_at);

      -- Ledger Immutability Triggers
      CREATE TRIGGER IF NOT EXISTS trg_customer_ledger_no_update
      BEFORE UPDATE ON customer_ledger
      BEGIN
        SELECT RAISE(ABORT, 'Customer ledger entries are strictly append-only and cannot be updated');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_customer_ledger_no_delete
      BEFORE DELETE ON customer_ledger
      BEGIN
        SELECT RAISE(ABORT, 'Customer ledger entries are strictly append-only and cannot be deleted');
      END;

      -- ============================================================
      -- 3. CUSTOMER DEBT PAYMENTS
      -- ============================================================
      CREATE TABLE IF NOT EXISTS customer_payments (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
        shift_id TEXT REFERENCES shifts(id) ON DELETE RESTRICT,
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
        payment_method_id TEXT NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
        amount INTEGER NOT NULL CHECK(amount > 0),
        reference_number TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT
      );
      CREATE INDEX IF NOT EXISTS idx_customer_payments_customer ON customer_payments(customer_id);
      CREATE INDEX IF NOT EXISTS idx_customer_payments_shift ON customer_payments(shift_id);

      -- Seed permissions for Customers & Credit
      INSERT OR IGNORE INTO permissions (id, code, description)
      VALUES
        ('p_customer_manage', 'CUSTOMER_MANAGE', 'Manage customers and credit profiles'),
        ('p_credit_sale', 'CREDIT_SALE', 'Process credit sales on customer accounts'),
        ('p_credit_payment', 'CREDIT_PAYMENT', 'Receive customer debt payments');
    `);

    // Check if customer_id column already exists on sales table
    const tableInfo = db.prepare("PRAGMA table_info(sales)").all() as Array<{ name: string }>;
    const hasCustomerId = tableInfo.some((col) => col.name === 'customer_id');
    if (!hasCustomerId) {
      db.exec(`
        ALTER TABLE sales ADD COLUMN customer_id TEXT REFERENCES customers(id) ON DELETE RESTRICT;
        CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);
      `);
    }

    // Ensure CREDIT payment method exists if organization is present
    const creditMethod = db.prepare("SELECT id FROM payment_methods WHERE method_type = 'CREDIT'").get();
    if (!creditMethod) {
      const org = db.prepare("SELECT id FROM organizations LIMIT 1").get() as { id: string } | undefined;
      if (org) {
        const now = new Date().toISOString();
        db.prepare(`
          INSERT OR IGNORE INTO payment_methods (id, organization_id, code, name, method_type, is_active, created_at, updated_at)
          VALUES ('pm_credit', ?, 'CREDIT', 'Customer Credit Account', 'CREDIT', 1, ?, ?)
        `).run(org.id, now, now);
      }
    }
  }
};
