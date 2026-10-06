import Database from 'better-sqlite3';
import { Migration } from './001_milestone0_baseline.js';

export const migration002: Migration = {
  version: 2,
  name: '002_phase1_production_schema',
  up: (db: Database.Database) => {
    db.exec(`
      -- ============================================================
      -- 1. ORGANIZATION & BRANCH CONTEXT
      -- ============================================================
      CREATE TABLE IF NOT EXISTS organizations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        legal_name TEXT,
        tax_number TEXT,
        phone TEXT,
        email TEXT,
        address TEXT,
        currency_code TEXT NOT NULL DEFAULT 'EGP',
        timezone TEXT NOT NULL DEFAULT 'Africa/Cairo',
        business_day_start_time TEXT NOT NULL DEFAULT '00:00:00',
        fiscal_mode TEXT NOT NULL CHECK(fiscal_mode IN ('OFF', 'E_RECEIPT', 'E_INVOICE')) DEFAULT 'OFF',
        status TEXT NOT NULL CHECK(status IN ('ACTIVE', 'INACTIVE')) DEFAULT 'ACTIVE',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS branches (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        address TEXT,
        phone TEXT,
        status TEXT NOT NULL CHECK(status IN ('ACTIVE', 'INACTIVE')) DEFAULT 'ACTIVE',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(organization_id, code)
      );

      CREATE TABLE IF NOT EXISTS organization_modules (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        module_code TEXT NOT NULL,
        version TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
        enabled_at TEXT,
        disabled_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(organization_id, module_code)
      );

      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        device_code TEXT NOT NULL,
        name TEXT NOT NULL,
        device_type TEXT NOT NULL CHECK(device_type IN ('HOST', 'POS', 'ADMIN', 'KITCHEN')),
        status TEXT NOT NULL CHECK(status IN ('ACTIVE', 'REVOKED', 'DISABLED')) DEFAULT 'ACTIVE',
        paired_at TEXT,
        last_seen_at TEXT,
        last_seen_app_version TEXT,
        last_seen_protocol_version TEXT,
        token_hash TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(branch_id, device_code)
      );

      CREATE TABLE IF NOT EXISTS pairing_codes (
        code TEXT PRIMARY KEY,
        branch_id TEXT REFERENCES branches(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        is_used INTEGER NOT NULL DEFAULT 0 CHECK(is_used IN (0, 1))
      );

      -- ============================================================
      -- 2. USERS, ROLES, PERMISSIONS, SESSIONS
      -- ============================================================
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        username TEXT NOT NULL,
        display_name TEXT NOT NULL,
        pin_hash TEXT,
        status TEXT NOT NULL CHECK(status IN ('ACTIVE', 'DISABLED')) DEFAULT 'ACTIVE',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(organization_id, username)
      );

      CREATE TABLE IF NOT EXISTS roles (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(organization_id, name)
      );

      CREATE TABLE IF NOT EXISTS permissions (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_roles (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        PRIMARY KEY (user_id, role_id)
      );

      CREATE TABLE IF NOT EXISTS role_permissions (
        role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
        PRIMARY KEY (role_id, permission_id)
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
        session_token_hash TEXT NOT NULL,
        started_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        revoked_at TEXT,
        status TEXT NOT NULL CHECK(status IN ('ACTIVE', 'LOCKED', 'EXPIRED', 'REVOKED', 'LOGGED_OUT')) DEFAULT 'ACTIVE'
      );

      -- ============================================================
      -- 3. UNITS AND PRODUCT CATALOG
      -- ============================================================
      CREATE TABLE IF NOT EXISTS units (
        id TEXT PRIMARY KEY,
        organization_id TEXT REFERENCES organizations(id) ON DELETE RESTRICT,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        symbol TEXT NOT NULL,
        dimension TEXT NOT NULL CHECK(dimension IN ('COUNT', 'MASS', 'VOLUME', 'LENGTH', 'AREA')),
        scale INTEGER NOT NULL DEFAULT 0 CHECK(scale >= 0 AND scale <= 6),
        is_system INTEGER NOT NULL DEFAULT 0 CHECK(is_system IN (0, 1)),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
        UNIQUE(code)
      );

      CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        parent_id TEXT REFERENCES categories(id) ON DELETE RESTRICT,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        description TEXT,
        brand TEXT,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tax_categories (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(organization_id, code)
      );

      CREATE TABLE IF NOT EXISTS tax_components (
        id TEXT PRIMARY KEY,
        tax_category_id TEXT NOT NULL REFERENCES tax_categories(id) ON DELETE RESTRICT,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        rate_basis_points INTEGER NOT NULL CHECK(rate_basis_points >= 0),
        calculation_order INTEGER NOT NULL DEFAULT 1,
        taxable_base_rule TEXT NOT NULL CHECK(taxable_base_rule IN ('LINE_BASE', 'LINE_BASE_PLUS_PREVIOUS_TAXES')) DEFAULT 'LINE_BASE',
        is_inclusive INTEGER NOT NULL DEFAULT 0 CHECK(is_inclusive IN (0, 1)),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
        UNIQUE(tax_category_id, code)
      );

      CREATE TABLE IF NOT EXISTS product_variants (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        name TEXT NOT NULL,
        sku TEXT,
        base_unit_id TEXT NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
        tax_category_id TEXT REFERENCES tax_categories(id) ON DELETE SET NULL,
        fiscal_item_code TEXT,
        fiscal_gpc_code TEXT,
        negative_stock_policy TEXT NOT NULL CHECK(negative_stock_policy IN ('BLOCK', 'WARN', 'ALLOW')) DEFAULT 'BLOCK',
        track_stock INTEGER NOT NULL DEFAULT 1 CHECK(track_stock IN (0, 1)),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS variant_packagings (
        id TEXT PRIMARY KEY,
        variant_id TEXT NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
        unit_id TEXT NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
        factor_to_base INTEGER NOT NULL CHECK(factor_to_base > 0),
        barcode TEXT,
        price INTEGER NOT NULL CHECK(price >= 0),
        fiscal_unit_code TEXT,
        is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0, 1)),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_variant_packagings_barcode ON variant_packagings(barcode) WHERE barcode IS NOT NULL;

      -- ============================================================
      -- 4. PAYMENTS & DOCUMENT SEQUENCES
      -- ============================================================
      CREATE TABLE IF NOT EXISTS payment_methods (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        method_type TEXT NOT NULL CHECK(method_type IN ('CASH', 'CARD', 'WALLET', 'BANK', 'CREDIT', 'OTHER')),
        is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(organization_id, code)
      );

      CREATE TABLE IF NOT EXISTS document_sequences (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        document_type TEXT NOT NULL,
        prefix TEXT,
        current_number INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(branch_id, document_type)
      );

      -- ============================================================
      -- 5. SHIFTS & CASH LEDGER
      -- ============================================================
      CREATE TABLE IF NOT EXISTS shifts (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        opening_cash INTEGER NOT NULL CHECK(opening_cash >= 0),
        status TEXT NOT NULL CHECK(status IN ('OPEN', 'CLOSED')) DEFAULT 'OPEN',
        opened_at TEXT NOT NULL,
        business_date TEXT NOT NULL,
        expected_cash INTEGER,
        actual_cash INTEGER,
        difference INTEGER,
        closed_at TEXT,
        closed_by TEXT REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS cash_movements (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
        shift_id TEXT NOT NULL REFERENCES shifts(id) ON DELETE RESTRICT,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        movement_type TEXT NOT NULL CHECK(movement_type IN ('OPENING_FLOAT', 'SALE', 'REFUND', 'CASH_IN', 'CASH_OUT', 'EXPENSE', 'ADJUSTMENT')),
        amount INTEGER NOT NULL,
        source_type TEXT,
        source_id TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT
      );

      -- ============================================================
      -- 6. SALES, SALE ITEMS, AND ITEM TAXES
      -- ============================================================
      CREATE TABLE IF NOT EXISTS sales (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        shift_id TEXT REFERENCES shifts(id) ON DELETE RESTRICT,
        request_id TEXT NOT NULL UNIQUE,
        document_number TEXT,
        sale_type TEXT NOT NULL CHECK(sale_type IN ('SALE', 'RETURN')) DEFAULT 'SALE',
        original_sale_id TEXT REFERENCES sales(id) ON DELETE RESTRICT,
        status TEXT NOT NULL CHECK(status IN ('DRAFT', 'HELD', 'CLOSED', 'VOIDED')) DEFAULT 'DRAFT',
        subtotal INTEGER NOT NULL DEFAULT 0,
        discount_total INTEGER NOT NULL DEFAULT 0,
        tax_total INTEGER NOT NULL DEFAULT 0,
        grand_total INTEGER NOT NULL DEFAULT 0,
        rounding_mode TEXT NOT NULL DEFAULT 'HALF_UP',
        rounding_delta INTEGER NOT NULL DEFAULT 0,
        business_date TEXT NOT NULL,
        receipt_profile_snapshot TEXT NOT NULL,
        created_at TEXT NOT NULL,
        closed_at TEXT,
        voided_at TEXT,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_branch_doc_num ON sales(branch_id, document_number) WHERE document_number IS NOT NULL;

      CREATE TABLE IF NOT EXISTS sale_items (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
        line_number INTEGER NOT NULL,
        variant_id TEXT NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
        packaging_id TEXT NOT NULL REFERENCES variant_packagings(id) ON DELETE RESTRICT,
        original_sale_item_id TEXT REFERENCES sale_items(id) ON DELETE RESTRICT,
        product_name_snapshot TEXT NOT NULL,
        variant_name_snapshot TEXT NOT NULL,
        sku_snapshot TEXT,
        barcode_snapshot TEXT,
        unit_id_snapshot TEXT NOT NULL,
        unit_name_snapshot TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK(quantity > 0),
        quantity_in_base_units INTEGER NOT NULL CHECK(quantity_in_base_units > 0),
        unit_price INTEGER NOT NULL CHECK(unit_price >= 0),
        gross_line_amount INTEGER NOT NULL CHECK(gross_line_amount >= 0),
        discount_amount INTEGER NOT NULL DEFAULT 0 CHECK(discount_amount >= 0),
        taxable_amount INTEGER NOT NULL CHECK(taxable_amount >= 0),
        tax_total INTEGER NOT NULL DEFAULT 0 CHECK(tax_total >= 0),
        line_total INTEGER NOT NULL CHECK(line_total >= 0),
        cogs_unit_cost_scaled INTEGER,
        cogs_total_scaled INTEGER,
        created_at TEXT NOT NULL,
        UNIQUE(sale_id, line_number)
      );

      CREATE TABLE IF NOT EXISTS sale_item_taxes (
        id TEXT PRIMARY KEY,
        sale_item_id TEXT NOT NULL REFERENCES sale_items(id) ON DELETE RESTRICT,
        tax_component_id TEXT REFERENCES tax_components(id) ON DELETE SET NULL,
        tax_code_snapshot TEXT NOT NULL,
        tax_name_snapshot TEXT NOT NULL,
        rate_basis_points INTEGER NOT NULL CHECK(rate_basis_points >= 0),
        calculation_order INTEGER NOT NULL DEFAULT 1,
        taxable_base_rule TEXT NOT NULL,
        is_inclusive INTEGER NOT NULL CHECK(is_inclusive IN (0, 1)),
        tax_base INTEGER NOT NULL,
        tax_amount INTEGER NOT NULL,
        rounding_delta INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
        payment_method_id TEXT NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
        direction TEXT NOT NULL CHECK(direction IN ('IN', 'OUT')),
        amount_applied INTEGER NOT NULL CHECK(amount_applied >= 0),
        amount_received INTEGER,
        change_given INTEGER,
        net_cash_to_drawer INTEGER NOT NULL,
        reference_number TEXT,
        last_four TEXT,
        created_at TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT
      );

      -- ============================================================
      -- 7. INVENTORY LEDGER & BALANCE CACHE
      -- ============================================================
      CREATE TABLE IF NOT EXISTS stock_movements (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        variant_id TEXT NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
        movement_type TEXT NOT NULL CHECK(movement_type IN ('OPENING', 'PURCHASE', 'SALE', 'RETURN', 'ADJUSTMENT', 'TRANSFER_IN', 'TRANSFER_OUT', 'DAMAGE', 'EXPIRED')),
        quantity_base INTEGER NOT NULL,
        unit_cost_scaled INTEGER,
        cost_total_scaled INTEGER,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        request_id TEXT,
        created_at TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT
      );

      CREATE TABLE IF NOT EXISTS stock_balances (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        variant_id TEXT NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
        quantity_base INTEGER NOT NULL DEFAULT 0,
        average_cost_scaled INTEGER,
        updated_at TEXT NOT NULL,
        UNIQUE(branch_id, variant_id)
      );

      -- ============================================================
      -- 8. FISCAL DOMAIN
      -- ============================================================
      CREATE TABLE IF NOT EXISTS fiscal_documents (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
        channel TEXT NOT NULL CHECK(channel IN ('E_RECEIPT', 'E_INVOICE')),
        document_kind TEXT NOT NULL CHECK(document_kind IN ('SALE', 'CREDIT_NOTE', 'DEBIT_NOTE')),
        original_fiscal_document_id TEXT REFERENCES fiscal_documents(id) ON DELETE RESTRICT,
        status TEXT NOT NULL CHECK(status IN ('DRAFT', 'PENDING', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'CANCELLED')) DEFAULT 'DRAFT',
        internal_uuid TEXT NOT NULL UNIQUE,
        external_uuid TEXT,
        authority_document_number TEXT,
        seller_snapshot TEXT NOT NULL,
        buyer_snapshot TEXT NOT NULL,
        subtotal INTEGER NOT NULL,
        discount_total INTEGER NOT NULL,
        tax_total INTEGER NOT NULL,
        grand_total INTEGER NOT NULL,
        rounding_mode TEXT NOT NULL,
        rounding_delta INTEGER NOT NULL DEFAULT 0,
        payload_version TEXT,
        payload_json TEXT,
        payload_hash TEXT,
        issued_at TEXT NOT NULL,
        submitted_at TEXT,
        accepted_at TEXT,
        rejected_at TEXT,
        rejection_reason TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS fiscal_document_items (
        id TEXT PRIMARY KEY,
        fiscal_document_id TEXT NOT NULL REFERENCES fiscal_documents(id) ON DELETE RESTRICT,
        sale_item_id TEXT NOT NULL REFERENCES sale_items(id) ON DELETE RESTRICT,
        line_number INTEGER NOT NULL,
        product_code_snapshot TEXT,
        product_name_snapshot TEXT NOT NULL,
        unit_code_snapshot TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        unit_price INTEGER NOT NULL,
        discount_amount INTEGER NOT NULL,
        net_amount INTEGER NOT NULL,
        tax_amount INTEGER NOT NULL,
        gross_amount INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS fiscal_document_item_taxes (
        id TEXT PRIMARY KEY,
        fiscal_document_item_id TEXT NOT NULL REFERENCES fiscal_document_items(id) ON DELETE RESTRICT,
        tax_code_snapshot TEXT NOT NULL,
        tax_name_snapshot TEXT NOT NULL,
        rate_basis_points INTEGER NOT NULL,
        tax_base INTEGER NOT NULL,
        tax_amount INTEGER NOT NULL,
        calculation_order INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS fiscal_submissions (
        id TEXT PRIMARY KEY,
        fiscal_document_id TEXT NOT NULL REFERENCES fiscal_documents(id) ON DELETE RESTRICT,
        attempt_number INTEGER NOT NULL CHECK(attempt_number >= 1),
        status TEXT NOT NULL CHECK(status IN ('PENDING', 'SENT', 'SUCCEEDED', 'FAILED')),
        payload_hash TEXT NOT NULL,
        submitted_at TEXT,
        response_at TEXT,
        transport_status_code INTEGER,
        retry_after_seconds INTEGER,
        external_reference TEXT,
        error_code TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        next_attempt_at TEXT,
        UNIQUE(fiscal_document_id, attempt_number)
      );

      -- ============================================================
      -- 9. IDEMPOTENCY, OUTBOX & AUDIT
      -- ============================================================
      CREATE TABLE IF NOT EXISTS idempotency_records (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL UNIQUE,
        device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
        session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
        command_name TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        result_status TEXT NOT NULL,
        result_reference_type TEXT,
        result_reference_id TEXT,
        result_payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS outbox_events (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        aggregate_type TEXT NOT NULL,
        aggregate_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED')) DEFAULT 'PENDING',
        attempt_count INTEGER NOT NULL DEFAULT 0,
        available_at TEXT NOT NULL,
        last_error TEXT,
        created_at TEXT NOT NULL,
        processed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        sequence_no INTEGER NOT NULL UNIQUE,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        branch_id TEXT REFERENCES branches(id) ON DELETE RESTRICT,
        device_id TEXT REFERENCES devices(id) ON DELETE RESTRICT,
        user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        before_data TEXT,
        after_data TEXT,
        reason TEXT,
        created_at TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        event_hash TEXT NOT NULL
      );

      -- ============================================================
      -- 10. INDEXES (Section 31)
      -- ============================================================
      CREATE INDEX IF NOT EXISTS idx_products_org_active ON products(organization_id, is_active, name);
      CREATE INDEX IF NOT EXISTS idx_variants_sku ON product_variants(sku);
      CREATE INDEX IF NOT EXISTS idx_sales_branch_date ON sales(branch_id, business_date);
      CREATE INDEX IF NOT EXISTS idx_sales_branch_device_shift ON sales(branch_id, device_id, shift_id);
      CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
      CREATE INDEX IF NOT EXISTS idx_sale_item_taxes_item ON sale_item_taxes(sale_item_id);
      CREATE INDEX IF NOT EXISTS idx_payments_sale ON payments(sale_id);
      CREATE INDEX IF NOT EXISTS idx_stock_movements_query ON stock_movements(branch_id, variant_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_stock_balances_lookup ON stock_balances(branch_id, variant_id);
      CREATE INDEX IF NOT EXISTS idx_cash_movements_shift ON cash_movements(shift_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_fiscal_documents_sale ON fiscal_documents(sale_id);
      CREATE INDEX IF NOT EXISTS idx_fiscal_documents_status ON fiscal_documents(status);
      CREATE INDEX IF NOT EXISTS idx_outbox_events_status ON outbox_events(status, available_at);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_seq ON audit_logs(sequence_no);

      -- ============================================================
      -- 11. IMMUTABILITY TRIGGERS
      -- ============================================================
      CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
      BEFORE UPDATE ON audit_logs
      BEGIN
        SELECT RAISE(ABORT, 'Audit log entries are strictly append-only and cannot be updated');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
      BEFORE DELETE ON audit_logs
      BEGIN
        SELECT RAISE(ABORT, 'Audit log entries are strictly append-only and cannot be deleted');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_stock_movements_no_update
      BEFORE UPDATE ON stock_movements
      BEGIN
        SELECT RAISE(ABORT, 'Stock movements are strictly append-only and cannot be updated');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_stock_movements_no_delete
      BEFORE DELETE ON stock_movements
      BEGIN
        SELECT RAISE(ABORT, 'Stock movements are strictly append-only and cannot be deleted');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_cash_movements_no_update
      BEFORE UPDATE ON cash_movements
      BEGIN
        SELECT RAISE(ABORT, 'Cash movements are strictly append-only and cannot be updated');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_cash_movements_no_delete
      BEFORE DELETE ON cash_movements
      BEGIN
        SELECT RAISE(ABORT, 'Cash movements are strictly append-only and cannot be deleted');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_closed_sales_no_delete
      BEFORE DELETE ON sales
      FOR EACH ROW
      WHEN OLD.status IN ('CLOSED', 'VOIDED')
      BEGIN
        SELECT RAISE(ABORT, 'Closed or voided sales cannot be deleted');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_closed_sales_no_update
      BEFORE UPDATE ON sales
      FOR EACH ROW
      WHEN OLD.status IN ('CLOSED', 'VOIDED') AND (
        OLD.subtotal != NEW.subtotal OR
        OLD.discount_total != NEW.discount_total OR
        OLD.tax_total != NEW.tax_total OR
        OLD.grand_total != NEW.grand_total OR
        OLD.document_number != NEW.document_number OR
        OLD.business_date != NEW.business_date OR
        OLD.branch_id != NEW.branch_id OR
        (OLD.status = 'VOIDED' AND NEW.status != 'VOIDED')
      )
      BEGIN
        SELECT RAISE(ABORT, 'Closed sales cannot be modified; monetary totals and document numbers are immutable');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_closed_sale_items_no_update
      BEFORE UPDATE ON sale_items
      FOR EACH ROW
      WHEN (SELECT status FROM sales WHERE id = OLD.sale_id) IN ('CLOSED', 'VOIDED')
      BEGIN
        SELECT RAISE(ABORT, 'Sale items on closed sales cannot be updated');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_closed_sale_items_no_delete
      BEFORE DELETE ON sale_items
      FOR EACH ROW
      WHEN (SELECT status FROM sales WHERE id = OLD.sale_id) IN ('CLOSED', 'VOIDED')
      BEGIN
        SELECT RAISE(ABORT, 'Sale items on closed sales cannot be deleted');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_payments_no_update
      BEFORE UPDATE ON payments
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'Payments cannot be updated; financial ledger is immutable');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_payments_no_delete
      BEFORE DELETE ON payments
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'Payments cannot be deleted; financial ledger is immutable');
      END;

      -- ============================================================
      -- 12. SEED SYSTEM UNITS & PERMISSIONS
      -- ============================================================
      INSERT OR IGNORE INTO units (id, organization_id, code, name, symbol, dimension, scale, is_system, is_active)
      VALUES
        ('u_sys_piece', NULL, 'PIECE', 'Piece', 'pcs', 'COUNT', 0, 1, 1),
        ('u_sys_gram', NULL, 'GRAM', 'Gram', 'g', 'MASS', 0, 1, 1),
        ('u_sys_kg', NULL, 'KILOGRAM', 'Kilogram', 'kg', 'MASS', 3, 1, 1),
        ('u_sys_ml', NULL, 'MILLILITER', 'Milliliter', 'ml', 'VOLUME', 0, 1, 1),
        ('u_sys_liter', NULL, 'LITER', 'Liter', 'l', 'VOLUME', 3, 1, 1),
        ('u_sys_meter', NULL, 'METER', 'Meter', 'm', 'LENGTH', 3, 1, 1);

      INSERT OR IGNORE INTO permissions (id, code, description)
      VALUES
        ('p_sale_create', 'SALE_CREATE', 'Create and process sales'),
        ('p_sale_discount', 'SALE_DISCOUNT', 'Apply discounts to sales'),
        ('p_sale_void', 'SALE_VOID', 'Void sales in current shift'),
        ('p_sale_return', 'SALE_RETURN', 'Process returns against previous sales'),
        ('p_shift_open', 'SHIFT_OPEN', 'Open register shifts'),
        ('p_shift_close', 'SHIFT_CLOSE', 'Close register shifts and reconcile cash'),
        ('p_cash_in', 'CASH_IN', 'Perform manual cash-in'),
        ('p_cash_out', 'CASH_OUT', 'Perform manual cash-out'),
        ('p_product_create', 'PRODUCT_CREATE', 'Create products in catalog'),
        ('p_product_edit', 'PRODUCT_EDIT', 'Modify existing catalog items'),
        ('p_inventory_adjust', 'INVENTORY_ADJUST', 'Perform stock adjustments'),
        ('p_report_view', 'REPORT_VIEW', 'View operational reports'),
        ('p_profit_view', 'PROFIT_VIEW', 'View cost and gross profit reports'),
        ('p_user_manage', 'USER_MANAGE', 'Manage users and roles'),
        ('p_settings_manage', 'SETTINGS_MANAGE', 'Manage organization and system settings');
    `);
  }
};
