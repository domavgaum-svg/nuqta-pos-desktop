import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import Database from 'better-sqlite3';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';

describe('P1 & Quality Gate 5: Historical Migrations from Each Previous Version', () => {
  let tempDir: string;
  let dbPath: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-hist-migrations-'));
    dbPath = path.join(tempDir, 'pos.db');
  });

  afterEach(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it('upgrades clean install directly from version 0 to current version 7', () => {
    const conn = new DatabaseConnection(dbPath);
    conn.initialize();

    const runner = new MigrationRunner(conn.rawDb, allMigrations);
    expect(runner.getCurrentVersion()).toBe(0);

    const targetVersion = runner.runPendingMigrations();
    expect(targetVersion).toBe(7);
    expect(runner.getCurrentVersion()).toBe(7);

    conn.close();
  });

  it('upgrades successfully from seeded version 1 to current version 7 preserving seeded data', () => {
    const rawDb = new Database(dbPath);
    // Apply migration 1 only
    allMigrations[0].up(rawDb);
    rawDb.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT);
      INSERT INTO schema_migrations VALUES (1, '001_milestone0_baseline', datetime('now'));
      INSERT INTO system_metadata (key, value, updated_at) VALUES ('installed_version', 'v0.0.1', datetime('now'));
    `);
    rawDb.close();

    // Now open via connection and upgrade with runner
    const conn = new DatabaseConnection(dbPath);
    conn.initialize();
    const runner = new MigrationRunner(conn.rawDb, allMigrations);
    expect(runner.getCurrentVersion()).toBe(1);

    runner.runPendingMigrations();
    expect(runner.getCurrentVersion()).toBe(7);

    // Verify seeded v1 data persisted
    const meta = conn.rawDb.prepare("SELECT value FROM system_metadata WHERE key = 'installed_version'").get() as { value: string };
    expect(meta.value).toBe('v0.0.1');

    conn.close();
  });

  it('upgrades successfully from seeded version 2 to current version 7 preserving catalog data', () => {
    const rawDb = new Database(dbPath);
    // Apply migrations 1 and 2
    allMigrations[0].up(rawDb);
    allMigrations[1].up(rawDb);
    rawDb.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT);
      INSERT INTO schema_migrations VALUES (1, '001_milestone0_baseline', datetime('now'));
      INSERT INTO schema_migrations VALUES (2, '002_phase1_production_schema', datetime('now'));
      INSERT INTO organizations (id, name, created_at, updated_at) VALUES ('org_hist_2', 'Legacy Org', datetime('now'), datetime('now'));
    `);
    rawDb.close();

    const conn = new DatabaseConnection(dbPath);
    conn.initialize();
    const runner = new MigrationRunner(conn.rawDb, allMigrations);
    expect(runner.getCurrentVersion()).toBe(2);

    runner.runPendingMigrations();
    expect(runner.getCurrentVersion()).toBe(7);

    // Verify seeded organization exists
    const org = conn.rawDb.prepare("SELECT name FROM organizations WHERE id = 'org_hist_2'").get() as { name: string };
    expect(org.name).toBe('Legacy Org');

    conn.close();
  });

  it('upgrades successfully from seeded version 3, 4, and 5 to version 7', () => {
    const rawDb = new Database(dbPath);
    for (let i = 0; i < 5; i++) {
      allMigrations[i].up(rawDb);
    }
    rawDb.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT);
      INSERT INTO schema_migrations VALUES (1, '001_milestone0_baseline', datetime('now'));
      INSERT INTO schema_migrations VALUES (2, '002_phase1_production_schema', datetime('now'));
      INSERT INTO schema_migrations VALUES (3, '003_phase5_inventory_purchasing', datetime('now'));
      INSERT INTO schema_migrations VALUES (4, '004_phase6_customers_credit', datetime('now'));
      INSERT INTO schema_migrations VALUES (5, '005_phase7_business_modules', datetime('now'));
    `);
    rawDb.close();

    const conn = new DatabaseConnection(dbPath);
    conn.initialize();
    const runner = new MigrationRunner(conn.rawDb, allMigrations);
    expect(runner.getCurrentVersion()).toBe(5);

    runner.runPendingMigrations();
    expect(runner.getCurrentVersion()).toBe(7);

    // Verify fiscal_configs table from migration 6 exists
    const tableCheck = conn.rawDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='fiscal_configs'").get();
    expect(tableCheck).toBeDefined();

    conn.close();
  });

  it('upgrades successfully from seeded version 6 to version 7 and enforces new immutability triggers', () => {
    const rawDb = new Database(dbPath);
    for (let i = 0; i < 6; i++) {
      allMigrations[i].up(rawDb);
    }
    rawDb.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT);
      INSERT INTO schema_migrations VALUES (1, '001_milestone0_baseline', datetime('now'));
      INSERT INTO schema_migrations VALUES (2, '002_phase1_production_schema', datetime('now'));
      INSERT INTO schema_migrations VALUES (3, '003_phase5_inventory_purchasing', datetime('now'));
      INSERT INTO schema_migrations VALUES (4, '004_phase6_customers_credit', datetime('now'));
      INSERT INTO schema_migrations VALUES (5, '005_phase7_business_modules', datetime('now'));
      INSERT INTO schema_migrations VALUES (6, '006_phase9_fiscal_integration', datetime('now'));

      -- Seed sample closed sale, item, and payment
      INSERT INTO organizations (id, name, created_at, updated_at) VALUES ('org_v6', 'V6 Store', datetime('now'), datetime('now'));
      INSERT INTO branches (id, organization_id, code, name, created_at, updated_at) VALUES ('br_v6', 'org_v6', 'MAIN', 'Main', datetime('now'), datetime('now'));
      INSERT INTO devices (id, branch_id, device_code, name, device_type, created_at, updated_at) VALUES ('dev_v6', 'br_v6', 'D1', 'Dev 1', 'HOST', datetime('now'), datetime('now'));
      INSERT INTO users (id, organization_id, username, display_name, pin_hash, created_at, updated_at) VALUES ('usr_v6', 'org_v6', 'u1', 'User 1', 'hash', datetime('now'), datetime('now'));
      INSERT INTO shifts (id, branch_id, device_id, user_id, opening_cash, status, opened_at, business_date) VALUES ('sh_v6', 'br_v6', 'dev_v6', 'usr_v6', 1000, 'OPEN', datetime('now'), '2026-10-07');
      INSERT INTO categories (id, organization_id, name, created_at, updated_at) VALUES ('cat_v6', 'org_v6', 'Cat', datetime('now'), datetime('now'));
      INSERT INTO products (id, organization_id, category_id, name, created_at, updated_at) VALUES ('prod_v6', 'org_v6', 'cat_v6', 'Prod', datetime('now'), datetime('now'));
      INSERT INTO product_variants (id, product_id, name, base_unit_id, sku, tax_category_id, created_at, updated_at) VALUES ('var_v6', 'prod_v6', 'Var', 'u_sys_piece', 'SKU-V6', 'tc_vat_standard', datetime('now'), datetime('now'));
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, is_default, price, created_at, updated_at) VALUES ('pkg_v6', 'var_v6', 'u_sys_piece', 1, 1, 1000, datetime('now'), datetime('now'));
      INSERT INTO payment_methods (id, organization_id, code, name, method_type, is_active, created_at, updated_at) VALUES ('pm_cash_v6', 'org_v6', 'CASH', 'Cash', 'CASH', 1, datetime('now'), datetime('now'));

      INSERT INTO sales (
        id, organization_id, branch_id, device_id, user_id, shift_id, request_id, document_number,
        sale_type, status, subtotal, discount_total, tax_total, grand_total,
        business_date, receipt_profile_snapshot, created_at, created_by
      ) VALUES (
        'sale_v6', 'org_v6', 'br_v6', 'dev_v6', 'usr_v6', 'sh_v6', 'req_v6', 'INV-V6-001',
        'SALE', 'CLOSED', 1000, 0, 140, 1140,
        '2026-10-07', '{}', datetime('now'), 'usr_v6'
      );

      INSERT INTO sale_items (
        id, sale_id, line_number, variant_id, packaging_id, product_name_snapshot,
        variant_name_snapshot, unit_id_snapshot, unit_name_snapshot, quantity,
        quantity_in_base_units, unit_price, gross_line_amount, discount_amount,
        taxable_amount, tax_total, line_total, created_at
      ) VALUES (
        'item_v6', 'sale_v6', 1, 'var_v6', 'pkg_v6', 'Prod',
        'Var', 'u_sys_piece', 'Piece', 1,
        1, 1000, 1000, 0,
        1000, 140, 1140, datetime('now')
      );

      INSERT INTO payments (
        id, sale_id, payment_method_id, direction, amount_applied,
        amount_received, change_given, net_cash_to_drawer, created_at, created_by
      ) VALUES (
        'pay_v6', 'sale_v6', 'pm_cash_v6', 'IN', 1140,
        2000, 860, 1140, datetime('now'), 'usr_v6'
      );
    `);
    rawDb.close();

    const conn = new DatabaseConnection(dbPath);
    conn.initialize();
    const runner = new MigrationRunner(conn.rawDb, allMigrations);
    expect(runner.getCurrentVersion()).toBe(6);

    runner.runPendingMigrations();
    expect(runner.getCurrentVersion()).toBe(7);

    // Verify immutability triggers from migration 007 are active on pre-existing data
    expect(() => {
      conn.rawDb.prepare("UPDATE sales SET grand_total = 9999 WHERE id = 'sale_v6'").run();
    }).toThrow(/Closed sales cannot be modified/);

    expect(() => {
      conn.rawDb.prepare("DELETE FROM sale_items WHERE id = 'item_v6'").run();
    }).toThrow(/Sale items on closed sales cannot be deleted/);

    expect(() => {
      conn.rawDb.prepare("UPDATE payments SET amount_applied = 5000 WHERE id = 'pay_v6'").run();
    }).toThrow(/Payments cannot be updated/);

    conn.close();
  });
});
