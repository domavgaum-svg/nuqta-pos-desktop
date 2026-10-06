import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { generateUuid } from '../../src/domain/common/id.js';

describe('P0 & Quality Gate 4: Database Immutability Triggers', () => {
  let tempDir: string;
  let dbPath: string;
  let dbConn: DatabaseConnection;
  let db: Database.Database;

  const orgId = generateUuid();
  const branchId = generateUuid();
  const userId = generateUuid();
  const deviceId = generateUuid();
  const shiftId = generateUuid();
  const saleId = generateUuid();
  const saleItemId = generateUuid();
  const paymentId = generateUuid();
  const paymentMethodId = generateUuid();

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-immutability-test-'));
    dbPath = path.join(tempDir, 'pos.db');
    dbConn = new DatabaseConnection(dbPath);
    dbConn.initialize();
    db = dbConn.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();

    const now = new Date().toISOString();

    // Seed Organization, Branch, User, Device, Shift, Payment Method
    db.prepare(`
      INSERT INTO organizations (id, name, created_at, updated_at)
      VALUES (?, 'Immutability Org', ?, ?)
    `).run(orgId, now, now);

    db.prepare(`
      INSERT INTO branches (id, organization_id, code, name, created_at, updated_at)
      VALUES (?, ?, 'MAIN', 'Main', ?, ?)
    `).run(branchId, orgId, now, now);

    db.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, created_at, updated_at)
      VALUES (?, ?, 'cashier1', 'Cashier', ?, ?)
    `).run(userId, orgId, now, now);

    db.prepare(`
      INSERT INTO devices (id, branch_id, device_code, name, device_type, status, created_at, updated_at)
      VALUES (?, ?, 'POS-01', 'Register 1', 'POS', 'ACTIVE', ?, ?)
    `).run(deviceId, branchId, now, now);

    db.prepare(`
      INSERT INTO shifts (id, branch_id, device_id, user_id, opening_cash, status, opened_at, business_date)
      VALUES (?, ?, ?, ?, 10000, 'OPEN', ?, '2026-10-07')
    `).run(shiftId, branchId, deviceId, userId, now);

    db.prepare(`
      INSERT INTO payment_methods (id, organization_id, code, name, method_type, created_at, updated_at)
      VALUES (?, ?, 'CASH', 'Cash', 'CASH', ?, ?)
    `).run(paymentMethodId, orgId, now, now);

    // Seed product, variant, packaging for FK satisfaction
    db.prepare(`
      INSERT INTO products (id, organization_id, name, created_at, updated_at)
      VALUES ('prod_1', ?, 'Product 1', ?, ?)
    `).run(orgId, now, now);

    db.prepare(`
      INSERT INTO product_variants (id, product_id, name, base_unit_id, created_at, updated_at)
      VALUES ('var_1', 'prod_1', 'Variant 1', 'u_sys_piece', ?, ?)
    `).run(now, now);

    db.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, price, created_at, updated_at)
      VALUES ('pkg_1', 'var_1', 'u_sys_piece', 1, 1000, ?, ?)
    `).run(now, now);

    // Seed a Closed Sale
    db.prepare(`
      INSERT INTO sales (
        id, organization_id, branch_id, device_id, user_id, shift_id, request_id,
        document_number, sale_type, status, subtotal, discount_total, tax_total,
        grand_total, business_date, receipt_profile_snapshot, created_at, closed_at, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'INV-000001', 'SALE', 'CLOSED', 1000, 0, 140, 1140, '2026-10-07', '{}', ?, ?, ?)
    `).run(saleId, orgId, branchId, deviceId, userId, shiftId, generateUuid(), now, now, userId);


    // Seed a Sale Item on the closed sale
    db.prepare(`
      INSERT INTO sale_items (
        id, sale_id, line_number, variant_id, packaging_id, product_name_snapshot,
        variant_name_snapshot, unit_id_snapshot, unit_name_snapshot, quantity,
        quantity_in_base_units, unit_price, gross_line_amount, taxable_amount, tax_total, line_total, created_at
      ) VALUES (?, ?, 1, 'var_1', 'pkg_1', 'Product 1', 'Variant 1', 'u_sys_piece', 'Piece', 1, 1, 1000, 1000, 1000, 140, 1140, ?)
    `).run(saleItemId, saleId, now);


    // Seed a Payment on the closed sale
    db.prepare(`
      INSERT INTO payments (
        id, sale_id, payment_method_id, direction, amount_applied, amount_received,
        change_given, net_cash_to_drawer, created_at, created_by
      ) VALUES (?, ?, ?, 'IN', 1140, 1140, 0, 1140, ?, ?)
    `).run(paymentId, saleId, paymentMethodId, now, userId);
  });

  afterEach(() => {
    dbConn.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('rejects UPDATE and DELETE on audit_logs ledger', () => {
    const auditId = generateUuid();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO audit_logs (id, sequence_no, organization_id, branch_id, action, entity_type, created_at, prev_hash, event_hash)
      VALUES (?, 1, ?, ?, 'TEST_ACTION', 'SALE', ?, '0', '1')
    `).run(auditId, orgId, branchId, now);


    expect(() => {
      db.prepare("UPDATE audit_logs SET action = 'ALTERED' WHERE id = ?").run(auditId);
    }).toThrow(/append-only and cannot be updated/i);

    expect(() => {
      db.prepare('DELETE FROM audit_logs WHERE id = ?').run(auditId);
    }).toThrow(/append-only and cannot be deleted/i);
  });

  it('rejects UPDATE and DELETE on stock_movements ledger', () => {
    const movId = generateUuid();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO stock_movements (
        id, organization_id, branch_id, variant_id, movement_type, quantity_base,
        source_type, source_id, created_at, created_by
      ) VALUES (?, ?, ?, 'var_1', 'OPENING', 10, 'TEST', '1', ?, ?)
    `).run(movId, orgId, branchId, now, userId);

    expect(() => {
      db.prepare('UPDATE stock_movements SET quantity_base = 20 WHERE id = ?').run(movId);
    }).toThrow(/append-only and cannot be updated/i);

    expect(() => {
      db.prepare('DELETE FROM stock_movements WHERE id = ?').run(movId);
    }).toThrow(/append-only and cannot be deleted/i);
  });

  it('rejects UPDATE and DELETE on cash_movements ledger', () => {
    const cashId = generateUuid();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO cash_movements (
        id, branch_id, device_id, shift_id, user_id, movement_type, amount,
        source_type, source_id, created_at, created_by
      ) VALUES (?, ?, ?, ?, ?, 'OPENING_FLOAT', 10000, 'SHIFT', '1', ?, ?)
    `).run(cashId, branchId, deviceId, shiftId, userId, now, userId);

    expect(() => {
      db.prepare('UPDATE cash_movements SET amount = 20000 WHERE id = ?').run(cashId);
    }).toThrow(/append-only and cannot be updated/i);

    expect(() => {
      db.prepare('DELETE FROM cash_movements WHERE id = ?').run(cashId);
    }).toThrow(/append-only and cannot be deleted/i);
  });

  it('rejects DELETE on closed and voided sales', () => {
    expect(() => {
      db.prepare('DELETE FROM sales WHERE id = ?').run(saleId);
    }).toThrow(/Closed or voided sales cannot be deleted/i);
  });

  it('rejects direct UPDATE on closed sale monetary totals or line items', () => {
    expect(() => {
      db.prepare('UPDATE sales SET grand_total = 500 WHERE id = ?').run(saleId);
    }).toThrow(/Closed sales cannot be modified/i);

    expect(() => {
      db.prepare('UPDATE sale_items SET quantity = 5 WHERE id = ?').run(saleItemId);
    }).toThrow(/Sale items on closed sales cannot be updated/i);

    expect(() => {
      db.prepare('DELETE FROM sale_items WHERE id = ?').run(saleItemId);
    }).toThrow(/Sale items on closed sales cannot be deleted/i);
  });

  it('rejects UPDATE and DELETE on payments of closed sales', () => {
    expect(() => {
      db.prepare('UPDATE payments SET amount_applied = 500 WHERE id = ?').run(paymentId);
    }).toThrow(/Payments cannot be updated/i);

    expect(() => {
      db.prepare('DELETE FROM payments WHERE id = ?').run(paymentId);
    }).toThrow(/Payments cannot be deleted/i);
  });
});
