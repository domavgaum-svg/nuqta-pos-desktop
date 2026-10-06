import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';

describe('Integration: Phase 1 Database Schema & Integrity Constraints', () => {
  let tempDir: string;
  let dbPath: string;
  let dbConn: DatabaseConnection;
  let db: Database.Database;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-schema-test-'));
    dbPath = path.join(tempDir, 'pos.db');

    dbConn = new DatabaseConnection(dbPath);
    dbConn.initialize();
    db = dbConn.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();
  });

  afterEach(() => {
    dbConn.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('successfully creates all Phase 1 core tables and system seed data', () => {
    const tables = db.prepare(`
      SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    `).all() as Array<{ name: string }>;

    const tableNames = new Set(tables.map((t) => t.name));
    const requiredTables = [
      'organizations', 'branches', 'organization_modules', 'devices', 'pairing_codes',
      'users', 'roles', 'permissions', 'user_roles', 'role_permissions', 'sessions',
      'units', 'categories', 'products', 'product_variants', 'variant_packagings',
      'tax_categories', 'tax_components', 'payment_methods', 'document_sequences',
      'shifts', 'cash_movements', 'sales', 'sale_items', 'sale_item_taxes', 'payments',
      'stock_movements', 'stock_balances', 'fiscal_documents', 'fiscal_document_items',
      'fiscal_document_item_taxes', 'fiscal_submissions', 'idempotency_records',
      'outbox_events', 'audit_logs'
    ];

    for (const req of requiredTables) {
      expect(tableNames.has(req), `Table ${req} should exist`).toBe(true);
    }

    // Verify seed units
    const units = db.prepare('SELECT code FROM units WHERE is_system = 1').all() as Array<{ code: string }>;
    const unitCodes = units.map((u) => u.code);
    expect(unitCodes).toContain('PIECE');
    expect(unitCodes).toContain('GRAM');
    expect(unitCodes).toContain('KILOGRAM');

    // Verify seed permissions
    const permissions = db.prepare('SELECT code FROM permissions').all() as Array<{ code: string }>;
    const permCodes = permissions.map((p) => p.code);
    expect(permCodes).toContain('SALE_CREATE');
    expect(permCodes).toContain('SHIFT_OPEN');
    expect(permCodes).toContain('INVENTORY_ADJUST');
  });

  it('enforces foreign key constraints', () => {
    expect(() => {
      db.prepare(`
        INSERT INTO branches (id, organization_id, code, name, created_at, updated_at)
        VALUES ('br-1', 'non-existent-org', 'B01', 'Main Branch', '2026-10-06T10:00:00Z', '2026-10-06T10:00:00Z')
      `).run();
    }).toThrow(/FOREIGN KEY/i);
  });

  it('enforces append-only immutability trigger on audit_logs', () => {
    db.prepare(`
      INSERT INTO organizations (id, name, created_at, updated_at)
      VALUES ('org-1', 'Test Org', '2026-10-06T10:00:00Z', '2026-10-06T10:00:00Z')
    `).run();

    db.prepare(`
      INSERT INTO audit_logs (
        id, sequence_no, organization_id, action, entity_type,
        created_at, prev_hash, event_hash
      ) VALUES ('aud-1', 1, 'org-1', 'TEST', 'SYS', '2026-10-06T10:00:00Z', '0000', '1111')
    `).run();

    expect(() => {
      db.prepare(`UPDATE audit_logs SET action = 'HACKED' WHERE id = 'aud-1'`).run();
    }).toThrow(/append-only/i);

    expect(() => {
      db.prepare(`DELETE FROM audit_logs WHERE id = 'aud-1'`).run();
    }).toThrow(/append-only/i);
  });

  it('enforces append-only immutability trigger on stock_movements', () => {
    db.prepare(`
      INSERT INTO organizations (id, name, created_at, updated_at)
      VALUES ('org-1', 'Test Org', '2026-10-06T10:00:00Z', '2026-10-06T10:00:00Z')
    `).run();
    db.prepare(`
      INSERT INTO branches (id, organization_id, code, name, created_at, updated_at)
      VALUES ('br-1', 'org-1', 'B1', 'Main Branch', '2026-10-06T10:00:00Z', '2026-10-06T10:00:00Z')
    `).run();
    db.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, created_at, updated_at)
      VALUES ('u-1', 'org-1', 'admin', 'Admin User', '2026-10-06T10:00:00Z', '2026-10-06T10:00:00Z')
    `).run();
    db.prepare(`
      INSERT INTO products (id, organization_id, name, created_at, updated_at)
      VALUES ('p-1', 'org-1', 'Test Product', '2026-10-06T10:00:00Z', '2026-10-06T10:00:00Z')
    `).run();
    db.prepare(`
      INSERT INTO product_variants (id, product_id, name, base_unit_id, created_at, updated_at)
      VALUES ('pv-1', 'p-1', 'Standard', 'u_sys_piece', '2026-10-06T10:00:00Z', '2026-10-06T10:00:00Z')
    `).run();

    db.prepare(`
      INSERT INTO stock_movements (
        id, organization_id, branch_id, variant_id, movement_type,
        quantity_base, source_type, source_id, created_at, created_by
      ) VALUES ('sm-1', 'org-1', 'br-1', 'pv-1', 'OPENING', 10, 'OPENING', 'pv-1', '2026-10-06T10:00:00Z', 'u-1')
    `).run();

    expect(() => {
      db.prepare(`UPDATE stock_movements SET quantity_base = 999 WHERE id = 'sm-1'`).run();
    }).toThrow(/append-only/i);

    expect(() => {
      db.prepare(`DELETE FROM stock_movements WHERE id = 'sm-1'`).run();
    }).toThrow(/append-only/i);
  });
});
