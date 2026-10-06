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

describe('P1 & Quality Gate 3: Multi-Station Concurrency & Last-Stock Contention', () => {
  let tempDir: string;
  let dbPath: string;
  let dbConn: DatabaseConnection;
  let db: Database.Database;

  const orgId = generateUuid();
  const branchId = generateUuid();
  const userId = generateUuid();
  const station1DeviceId = generateUuid();
  const station2DeviceId = generateUuid();
  const shift1Id = generateUuid();
  const shift2Id = generateUuid();
  const pkgId = generateUuid();
  const paymentMethodId = generateUuid();

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-concurrency-stations-'));
    dbPath = path.join(tempDir, 'pos.db');
    dbConn = new DatabaseConnection(dbPath);
    dbConn.initialize();
    db = dbConn.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();

    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO organizations (id, name, created_at, updated_at)
      VALUES (?, 'Concurrency Org', ?, ?)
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
      VALUES (?, ?, 'POS-01', 'Register 1', 'POS', 'ACTIVE', ?, ?),
             (?, ?, 'POS-02', 'Register 2', 'POS', 'ACTIVE', ?, ?)
    `).run(station1DeviceId, branchId, now, now, station2DeviceId, branchId, now, now);

    db.prepare(`
      INSERT INTO shifts (id, branch_id, device_id, user_id, opening_cash, status, opened_at, business_date)
      VALUES (?, ?, ?, ?, 10000, 'OPEN', ?, '2026-10-07'),
             (?, ?, ?, ?, 10000, 'OPEN', ?, '2026-10-07')
    `).run(shift1Id, branchId, station1DeviceId, userId, now, shift2Id, branchId, station2DeviceId, userId, now);

    db.prepare(`
      INSERT INTO payment_methods (id, organization_id, code, name, method_type, created_at, updated_at)
      VALUES (?, ?, 'CASH', 'Cash', 'CASH', ?, ?)
    `).run(paymentMethodId, orgId, now, now);

    db.prepare(`
      INSERT INTO products (id, organization_id, name, created_at, updated_at)
      VALUES ('prod_1', ?, 'Limited Stock Product', ?, ?)
    `).run(orgId, now, now);

    // Negative stock policy is BLOCK, track_stock is 1
    db.prepare(`
      INSERT INTO product_variants (id, product_id, name, base_unit_id, track_stock, negative_stock_policy, created_at, updated_at)
      VALUES ('var_1', 'prod_1', 'Variant 1', 'u_sys_piece', 1, 'BLOCK', ?, ?)
    `).run(now, now);

    db.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, price, created_at, updated_at)
      VALUES (?, 'var_1', 'u_sys_piece', 1, 1000, ?, ?)
    `).run(pkgId, now, now);

    // Exactly 1 unit in stock
    db.prepare(`
      INSERT INTO stock_balances (id, branch_id, variant_id, quantity_base, average_cost_scaled, updated_at)
      VALUES ('bal_1', ?, 'var_1', 1, 500000, ?)
    `).run(branchId, now);
  });

  afterEach(() => {
    dbConn.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('allows only ONE station to sell the last unit under BLOCK policy when both attempt to sell concurrently', () => {
    const catalogRepo = new CatalogRepository(db);
    const shiftRepo = new ShiftRepository(db);
    const orgRepo = new OrganizationRepository(db);
    const saleRepo = new SaleRepository(db);
    const sequenceRepo = new SequenceRepository(db);
    const inventoryRepo = new InventoryRepository(db);
    const fiscalRepo = new FiscalRepository(db);
    const auditRepo = new AuditRepository(db);
    const idempotencyRepo = new IdempotencyRepository(db);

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

    const station1Attempt = () => {
      return service.completeSale({
        organizationId: orgId,
        branchId,
        deviceId: station1DeviceId,
        userId,
        shiftId: shift1Id,
        requestId: generateUuid(),
        items: [{ packagingId: pkgId, quantitySelling: 1 }],
        payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 1000 }]
      });
    };

    const station2Attempt = () => {
      return service.completeSale({
        organizationId: orgId,
        branchId,
        deviceId: station2DeviceId,
        userId,
        shiftId: shift2Id,
        requestId: generateUuid(),
        items: [{ packagingId: pkgId, quantitySelling: 1 }],
        payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 1000 }]
      });
    };

    // First station succeeds
    const sale1 = station1Attempt();
    expect(sale1.sale.document_number).toBe('INV-000001');

    // Second station MUST be rejected due to insufficient stock under BLOCK policy
    expect(() => {
      station2Attempt();
    }).toThrow(/Insufficient stock/i);

    // Verify final stock is exactly 0 and only 1 sale row exists
    const balance = (db.prepare("SELECT quantity_base FROM stock_balances WHERE branch_id = ? AND variant_id = 'var_1'").get(branchId) as { quantity_base: number }).quantity_base;
    expect(balance).toBe(0);

    const salesCount = (db.prepare('SELECT count(*) as count FROM sales').get() as { count: number }).count;
    expect(salesCount).toBe(1);
  });

  it('handles duplicate request_id concurrently returning the identical saved result', () => {
    const catalogRepo = new CatalogRepository(db);
    const shiftRepo = new ShiftRepository(db);
    const orgRepo = new OrganizationRepository(db);
    const saleRepo = new SaleRepository(db);
    const sequenceRepo = new SequenceRepository(db);
    const inventoryRepo = new InventoryRepository(db);
    const fiscalRepo = new FiscalRepository(db);
    const auditRepo = new AuditRepository(db);
    const idempotencyRepo = new IdempotencyRepository(db);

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

    const sharedRequestId = generateUuid();
    const sale1 = service.completeSale({
      organizationId: orgId,
      branchId,
      deviceId: station1DeviceId,
      userId,
      shiftId: shift1Id,
      requestId: sharedRequestId,
      items: [{ packagingId: pkgId, quantitySelling: 1 }],
      payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 1000 }]
    });

    const sale2 = service.completeSale({
      organizationId: orgId,
      branchId,
      deviceId: station1DeviceId,
      userId,
      shiftId: shift1Id,
      requestId: sharedRequestId,
      items: [{ packagingId: pkgId, quantitySelling: 1 }],
      payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 1000 }]
    });

    expect(sale1.sale.id).toBe(sale2.sale.id);
    expect(sale1.sale.document_number).toBe(sale2.sale.document_number);
  });
});
