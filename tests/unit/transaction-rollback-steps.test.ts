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

describe('P1 & Quality Gate 2: Step-by-Step Transaction Rollback Invariants', () => {
  let tempDir: string;
  let dbPath: string;
  let dbConn: DatabaseConnection;
  let db: Database.Database;

  const orgId = generateUuid();
  const branchId = generateUuid();
  const userId = generateUuid();
  const deviceId = generateUuid();
  const shiftId = generateUuid();
  const pkgId = generateUuid();
  const paymentMethodId = generateUuid();

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-tx-step-test-'));
    dbPath = path.join(tempDir, 'pos.db');
    dbConn = new DatabaseConnection(dbPath);
    dbConn.initialize();
    db = dbConn.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();

    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO organizations (id, name, created_at, updated_at)
      VALUES (?, 'Rollback Org', ?, ?)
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
      VALUES ('var_1', 'prod_1', 'Variant 1', 'u_sys_piece', 1, ?, ?)
    `).run(now, now);

    db.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, price, created_at, updated_at)
      VALUES (?, 'var_1', 'u_sys_piece', 1, 1000, ?, ?)
    `).run(pkgId, now, now);

    // Initial stock: 10 units
    db.prepare(`
      INSERT INTO stock_balances (id, branch_id, variant_id, quantity_base, average_cost_scaled, updated_at)
      VALUES ('bal_1', ?, 'var_1', 10, 500000, ?)
    `).run(branchId, now);
  });

  afterEach(() => {
    dbConn.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function getCounts() {
    const salesCount = (db.prepare('SELECT count(*) as count FROM sales').get() as { count: number }).count;
    const itemsCount = (db.prepare('SELECT count(*) as count FROM sale_items').get() as { count: number }).count;
    const paymentsCount = (db.prepare('SELECT count(*) as count FROM payments').get() as { count: number }).count;
    const movementsCount = (db.prepare('SELECT count(*) as count FROM stock_movements').get() as { count: number }).count;
    const cashMovCount = (db.prepare('SELECT count(*) as count FROM cash_movements').get() as { count: number }).count;
    const outboxCount = (db.prepare('SELECT count(*) as count FROM outbox_events').get() as { count: number }).count;
    const auditCount = (db.prepare('SELECT count(*) as count FROM audit_logs').get() as { count: number }).count;
    const idempotencyCount = (db.prepare('SELECT count(*) as count FROM idempotency_records').get() as { count: number }).count;
    const balance = (db.prepare("SELECT quantity_base FROM stock_balances WHERE branch_id = ? AND variant_id = 'var_1'").get(branchId) as { quantity_base: number }).quantity_base;
    return {
      salesCount,
      itemsCount,
      paymentsCount,
      movementsCount,
      cashMovCount,
      outboxCount,
      auditCount,
      idempotencyCount,
      balance
    };
  }

  it('proves zero partial data remains when failure is injected at stock deduction (Step 6)', () => {
    const initial = getCounts();
    const catalogRepo = new CatalogRepository(db);
    const shiftRepo = new ShiftRepository(db);
    const orgRepo = new OrganizationRepository(db);
    const saleRepo = new SaleRepository(db);
    const sequenceRepo = new SequenceRepository(db);
    const inventoryRepo = new InventoryRepository(db);
    const fiscalRepo = new FiscalRepository(db);
    const auditRepo = new AuditRepository(db);
    const idempotencyRepo = new IdempotencyRepository(db);

    // Mock inventoryRepo.recordMovement to fail
    inventoryRepo.recordMovement = () => {
      throw new Error('Simulated failure during inventory deduction');
    };

    const service = new SaleService(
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

    expect(() => {
      service.completeSale({
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        requestId: generateUuid(),
        items: [{ packagingId: pkgId, quantitySelling: 1 }],
        payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 1000 }]
      });
    }).toThrow(/Simulated failure during inventory deduction/);

    const after = getCounts();
    expect(after).toEqual(initial);
  });

  it('proves zero partial data remains when failure is injected at document sequence allocation (Step 8)', () => {
    const initial = getCounts();
    const catalogRepo = new CatalogRepository(db);
    const shiftRepo = new ShiftRepository(db);
    const orgRepo = new OrganizationRepository(db);
    const saleRepo = new SaleRepository(db);
    const sequenceRepo = new SequenceRepository(db);
    const inventoryRepo = new InventoryRepository(db);
    const fiscalRepo = new FiscalRepository(db);
    const auditRepo = new AuditRepository(db);
    const idempotencyRepo = new IdempotencyRepository(db);

    sequenceRepo.allocateNextNumber = () => {
      throw new Error('Simulated failure during invoice sequence allocation');
    };

    const service = new SaleService(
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

    expect(() => {
      service.completeSale({
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        requestId: generateUuid(),
        items: [{ packagingId: pkgId, quantitySelling: 1 }],
        payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 1000 }]
      });
    }).toThrow(/Simulated failure during invoice sequence allocation/);

    const after = getCounts();
    expect(after).toEqual(initial);
  });

  it('proves zero partial data remains when failure is injected at sale persistence (Step 9)', () => {
    const initial = getCounts();
    const catalogRepo = new CatalogRepository(db);
    const shiftRepo = new ShiftRepository(db);
    const orgRepo = new OrganizationRepository(db);
    const saleRepo = new SaleRepository(db);
    const sequenceRepo = new SequenceRepository(db);
    const inventoryRepo = new InventoryRepository(db);
    const fiscalRepo = new FiscalRepository(db);
    const auditRepo = new AuditRepository(db);
    const idempotencyRepo = new IdempotencyRepository(db);

    saleRepo.insertClosedSale = () => {
      throw new Error('Simulated failure during sale persistence');
    };

    const service = new SaleService(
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

    expect(() => {
      service.completeSale({
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        requestId: generateUuid(),
        items: [{ packagingId: pkgId, quantitySelling: 1 }],
        payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 1000 }]
      });
    }).toThrow(/Simulated failure during sale persistence/);

    const after = getCounts();
    expect(after).toEqual(initial);
  });

  it('proves zero partial data remains when failure is injected at audit logging (Step 12)', () => {
    const initial = getCounts();
    const catalogRepo = new CatalogRepository(db);
    const shiftRepo = new ShiftRepository(db);
    const orgRepo = new OrganizationRepository(db);
    const saleRepo = new SaleRepository(db);
    const sequenceRepo = new SequenceRepository(db);
    const inventoryRepo = new InventoryRepository(db);
    const fiscalRepo = new FiscalRepository(db);
    const auditRepo = new AuditRepository(db);
    const idempotencyRepo = new IdempotencyRepository(db);

    auditRepo.append = () => {
      throw new Error('Simulated failure during audit log writing');
    };

    const service = new SaleService(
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

    expect(() => {
      service.completeSale({
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        requestId: generateUuid(),
        items: [{ packagingId: pkgId, quantitySelling: 1 }],
        payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 1000 }]
      });
    }).toThrow(/Simulated failure during audit log writing/);

    const after = getCounts();
    expect(after).toEqual(initial);
  });
});
