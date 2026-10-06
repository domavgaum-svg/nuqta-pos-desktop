import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { SaleService } from '../../src/application/sales/sale.service.js';
import { CatalogRepository } from '../../src/infrastructure/repositories/catalog.repository.js';
import { ShiftRepository } from '../../src/infrastructure/repositories/shift.repository.js';
import { OrganizationRepository } from '../../src/infrastructure/repositories/organization.repository.js';
import { SaleRepository } from '../../src/infrastructure/repositories/sale.repository.js';
import { SequenceRepository } from '../../src/infrastructure/repositories/sequence.repository.js';
import { InventoryRepository } from '../../src/infrastructure/repositories/inventory.repository.js';
import { FiscalRepository } from '../../src/infrastructure/repositories/fiscal.repository.js';
import { AuditRepository } from '../../src/infrastructure/repositories/audit.repository.js';
import { IdempotencyRepository } from '../../src/infrastructure/repositories/idempotency.repository.js';
import { generateUuid } from '../../src/domain/common/id.js';

describe('P0 & Quality Gate 8: Monotonic Clock Regression Protection', () => {
  let tempDir: string;
  let dbPath: string;
  let dbConn: DatabaseConnection;
  let db: Database.Database;
  let saleService: SaleService;

  const orgId = generateUuid();
  const branchId = generateUuid();
  const userId = generateUuid();
  const deviceId = generateUuid();
  const shiftId = generateUuid();
  const pkgId = generateUuid();
  const paymentMethodId = generateUuid();

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-clock-test-'));
    dbPath = path.join(tempDir, 'pos.db');
    dbConn = new DatabaseConnection(dbPath);
    dbConn.initialize();
    db = dbConn.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();

    const catalogRepo = new CatalogRepository(db);
    const shiftRepo = new ShiftRepository(db);
    const orgRepo = new OrganizationRepository(db);
    const saleRepo = new SaleRepository(db);
    const sequenceRepo = new SequenceRepository(db);
    const inventoryRepo = new InventoryRepository(db);
    const fiscalRepo = new FiscalRepository(db);
    const auditRepo = new AuditRepository(db);
    const idempotencyRepo = new IdempotencyRepository(db);

    saleService = new SaleService(
      db,
      catalogRepo,
      inventoryRepo,
      shiftRepo,
      saleRepo,
      sequenceRepo,
      fiscalRepo,
      idempotencyRepo,
      auditRepo,
      orgRepo
    );


    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO organizations (id, name, created_at, updated_at)
      VALUES (?, 'Clock Org', ?, ?)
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

    db.prepare(`
      INSERT INTO products (id, organization_id, name, created_at, updated_at)
      VALUES ('prod_1', ?, 'Product 1', ?, ?)
    `).run(orgId, now, now);

    db.prepare(`
      INSERT INTO product_variants (id, product_id, name, base_unit_id, track_stock, created_at, updated_at)
      VALUES ('var_1', 'prod_1', 'Variant 1', 'u_sys_piece', 0, ?, ?)
    `).run(now, now);

    db.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, price, created_at, updated_at)
      VALUES (?, 'var_1', 'u_sys_piece', 1, 1000, ?, ?)
    `).run(pkgId, now, now);
  });

  afterEach(() => {
    dbConn.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('allows completing sale when clock is moving forward', () => {
    const sale = saleService.completeSale({
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      requestId: generateUuid(),
      items: [{ packagingId: pkgId, quantitySelling: 1 }],
      payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 1000 }]
    });

    expect(sale.sale.document_number).toBe('INV-000001');
  });

  it('blocks sale with explicit clock regression error if system clock moved backwards relative to last transaction', () => {
    // 1. Record a transaction with a future timestamp
    const futureTime = new Date(Date.now() + 3600000).toISOString(); // 1 hour in future
    db.prepare(`
      INSERT INTO sales (
        id, organization_id, branch_id, device_id, user_id, shift_id, request_id,
        document_number, sale_type, status, subtotal, discount_total, tax_total,
        grand_total, business_date, receipt_profile_snapshot, created_at, closed_at, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'INV-000099', 'SALE', 'CLOSED', 1000, 0, 0, 1000, '2026-10-07', '{}', ?, ?, ?)
    `).run(generateUuid(), orgId, branchId, deviceId, userId, shiftId, generateUuid(), futureTime, futureTime, userId);

    // 2. Attempt to complete sale now (time regression relative to futureTime)
    expect(() => {
      saleService.completeSale({
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        requestId: generateUuid(),
        items: [{ packagingId: pkgId, quantitySelling: 1 }],
        payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 1000 }]
      });
    }).toThrow(/Clock regression detected/i);
  });
});
