import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { FastifyInstance } from 'fastify';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { DevicePairingManager } from '../../src/infrastructure/security/device-pairing.js';
import { HealthCheckService } from '../../src/application/system/health-check.service.js';
import { PersistenceTestService } from '../../src/application/system/persistence-test.service.js';
import { CatalogRepository } from '../../src/infrastructure/repositories/catalog.repository.js';
import { InventoryRepository } from '../../src/infrastructure/repositories/inventory.repository.js';
import { ShiftRepository } from '../../src/infrastructure/repositories/shift.repository.js';
import { SaleRepository } from '../../src/infrastructure/repositories/sale.repository.js';
import { SequenceRepository } from '../../src/infrastructure/repositories/sequence.repository.js';
import { FiscalRepository } from '../../src/infrastructure/repositories/fiscal.repository.js';
import { IdempotencyRepository } from '../../src/infrastructure/repositories/idempotency.repository.js';
import { AuditRepository } from '../../src/infrastructure/repositories/audit.repository.js';
import { OrganizationRepository } from '../../src/infrastructure/repositories/organization.repository.js';
import { CustomerRepository } from '../../src/infrastructure/repositories/customer.repository.js';
import { CustomerService } from '../../src/application/customers/customer.service.js';
import { SaleService } from '../../src/application/sales/sale.service.js';
import { createHttpServer } from '../../src/transport/http/server.js';
import { loadAppConfig } from '../../src/core/config/app-config.js';
import { Money } from '../../src/domain/common/money.js';
import { createMockAdminSession } from '../helpers/test-session.js';

describe('Integration: Customers & Credit HTTP API (Phase 6)', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let server: FastifyInstance;
  let customerRepo: CustomerRepository;
  let customerService: CustomerService;
  let shiftRepo: ShiftRepository;
  let saleService: SaleService;

  const testSecret = 'customer-credit-loopback-secret-abc999';
  const orgId = 'org_test_cust';
  const branchId = 'br_test_cust';
  const deviceId = 'dev_test_cust';
  const userId = 'usr_admin_cust';
  let packagingId: string;
  let openShiftId: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-cust-api-'));
    const dbPath = path.join(tempDir, 'pos.db');

    process.env.POS_DATA_DIR = tempDir;
    process.env.POS_LOOPBACK_SECRET = testSecret;

    const config = loadAppConfig({
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        loopbackSecret: testSecret
      }
    });

    connection = new DatabaseConnection(dbPath);
    connection.initialize();
    const db = connection.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();

    const devicePairingManager = new DevicePairingManager(db);
    const healthCheckService = new HealthCheckService(connection, runner, config);
    const persistenceTestService = new PersistenceTestService(connection);

    const catalogRepo = new CatalogRepository(db);
    const inventoryRepo = new InventoryRepository(db);
    shiftRepo = new ShiftRepository(db);
    const saleRepo = new SaleRepository(db);
    const sequenceRepo = new SequenceRepository(db);
    const fiscalRepo = new FiscalRepository(db);
    const idempotencyRepo = new IdempotencyRepository(db);
    const auditRepo = new AuditRepository(db);
    const orgRepo = new OrganizationRepository(db);

    customerRepo = new CustomerRepository(db);
    customerService = new CustomerService(customerRepo, orgRepo, shiftRepo);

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
      orgRepo,
      customerRepo
    );

    // Seed master data
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, created_at, updated_at)
      VALUES (?, 'Customer Test Org', 'Customer Org Ltd', '300000000000004', ?, ?)
    `).run(orgId, now, now);

    db.prepare(`
      INSERT INTO branches (id, organization_id, code, name, status, created_at, updated_at)
      VALUES (?, ?, 'MAIN', 'Main Store', 'ACTIVE', ?, ?)
    `).run(branchId, orgId, now, now);

    db.prepare(`
      INSERT INTO devices (id, branch_id, device_code, name, device_type, status, created_at, updated_at)
      VALUES (?, ?, 'DEV-01', 'Main POS', 'POS', 'ACTIVE', ?, ?)
    `).run(deviceId, branchId, now, now);

    db.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, pin_hash, status, created_at, updated_at)
      VALUES (?, ?, 'admin', 'Store Admin', 'hash', 'ACTIVE', ?, ?)
    `).run(userId, orgId, now, now);

    db.prepare(`
      INSERT OR IGNORE INTO payment_methods (id, organization_id, code, name, method_type, is_active, created_at, updated_at)
      VALUES ('pm_cash', ?, 'CASH', 'Cash', 'CASH', 1, ?, ?),
             ('pm_card', ?, 'CARD', 'Card', 'CARD', 1, ?, ?),
             ('pm_credit', ?, 'CREDIT', 'Customer Credit', 'CREDIT', 1, ?, ?)
    `).run(orgId, now, now, orgId, now, now, orgId, now, now);

    // Seed unit & catalog
    db.prepare(`
      INSERT INTO units (id, code, name, symbol, dimension, scale, is_system, is_active)
      VALUES ('u_piece', 'PCS', 'Piece', 'pc', 'COUNT', 0, 1, 1)
    `).run();

    db.prepare(`
      INSERT INTO products (id, organization_id, name, is_active, created_at, updated_at)
      VALUES ('prod_olive', ?, 'Extra Virgin Olive Oil', 1, ?, ?)
    `).run(orgId, now, now);

    db.prepare(`
      INSERT INTO product_variants (id, product_id, name, sku, base_unit_id, track_stock, is_active, created_at, updated_at)
      VALUES ('var_olive_1l', 'prod_olive', '1 Liter Bottle', 'SKU-OIL-1L', 'u_piece', 1, 1, ?, ?)
    `).run(now, now);

    packagingId = 'pkg_olive_1l';
    db.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, barcode, price, is_default, is_active, created_at, updated_at)
      VALUES (?, 'var_olive_1l', 'u_piece', 1, '6221122334455', 12000, 1, 1, ?, ?)
    `).run(packagingId, now, now);

    // Seed inventory stock (100 bottles)
    db.prepare(`
      INSERT INTO stock_balances (id, branch_id, variant_id, quantity_base, average_cost_scaled, updated_at)
      VALUES ('sb_oil', ?, 'var_olive_1l', 100, 8000, ?)
    `).run(branchId, now);

    // Open Shift (200.00 EGP opening cash)
    const shift = shiftRepo.openShift({
      branchId,
      deviceId,
      userId,
      openingCash: Money.fromMinor(20000),
      businessDate: '2026-10-06'
    });
    openShiftId = shift.id;

    server = createHttpServer({
      config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager,
      catalogRepo,
      saleService,
      shiftRepo,
      customerRepo,
      customerService,
      mockSession: createMockAdminSession(userId, orgId, deviceId)
    });

    await server.ready();
  });

  afterEach(async () => {
    if (server) await server.close();
    if (connection) connection.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('performs end-to-end customer management and credit lifecycle', async () => {
    // 1. Create Customer
    const createRes = await server.inject({
      method: 'POST',
      url: '/api/v1/customers',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        organizationId: orgId,
        name: 'Hany Shaker',
        phone: '01099887766',
        creditLimit: 50000, // 500.00 EGP limit
        allowCredit: true,
        notes: 'VIP customer'
      }
    });

    expect(createRes.statusCode).toBe(201);
    const createdCustomer = createRes.json().customer;
    expect(createdCustomer.id).toBeDefined();
    expect(createdCustomer.name).toBe('Hany Shaker');
    expect(createdCustomer.credit_limit).toBe(50000);
    expect(createdCustomer.current_balance).toBe(0);

    const customerId = createdCustomer.id;

    // 2. Fetch Customer List
    const listRes = await server.inject({
      method: 'GET',
      url: `/api/v1/customers?organizationId=${orgId}&search=0109988`,
      headers: { 'X-Loopback-Secret': testSecret }
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().customers.length).toBe(1);

    // 3. Complete POS Credit Sale (1 bottle Olive Oil at 120.00 EGP = 12000 minor)
    const saleRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/sales/complete',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        shiftId: openShiftId,
        customerId,
        items: [
          {
            packagingId,
            quantitySelling: 1,
            lineDiscountMinor: 0
          }
        ],
        payments: [
          {
            paymentMethodId: 'pm_credit',
            amountAppliedMinor: 12000
          }
        ]
      }
    });

    expect(saleRes.statusCode).toBe(200);
    const saleData = saleRes.json();
    expect(saleData.saleWithDetails.sale.status).toBe('CLOSED');
    expect(saleData.saleWithDetails.sale.customer_id).toBe(customerId);

    // 4. Verify Customer Balance Updated (debt increased to 120.00 EGP)
    const custRes = await server.inject({
      method: 'GET',
      url: `/api/v1/customers/${customerId}`,
      headers: { 'X-Loopback-Secret': testSecret }
    });
    expect(custRes.statusCode).toBe(200);
    expect(custRes.json().customer.current_balance).toBe(12000);

    // 5. Inspect Customer Statement (verify 1 SALE_CHARGE debit entry)
    const stmtRes = await server.inject({
      method: 'GET',
      url: `/api/v1/customers/${customerId}/statement`,
      headers: { 'X-Loopback-Secret': testSecret }
    });
    expect(stmtRes.statusCode).toBe(200);
    const stmt = stmtRes.json();
    expect(stmt.customer.current_balance).toBe(12000);
    expect(stmt.ledger.length).toBe(1);
    expect(stmt.ledger[0].entry_type).toBe('SALE_CHARGE');
    expect(stmt.ledger[0].direction).toBe('DEBIT');
    expect(stmt.ledger[0].amount).toBe(12000);
    expect(stmt.ledger[0].balance_after).toBe(12000);

    // 6. Record Customer Debt Payment (pays 70.00 EGP in cash = 7000 minor)
    const payRes = await server.inject({
      method: 'POST',
      url: `/api/v1/customers/${customerId}/payments`,
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        organizationId: orgId,
        branchId,
        deviceId,
        shiftId: openShiftId,
        paymentMethodId: 'pm_cash',
        amountMinor: 7000,
        notes: 'Partial cash payment at register',
        userId
      }
    });

    expect(payRes.statusCode).toBe(201);
    const payData = payRes.json();
    expect(payData.newBalance).toBe(5000); // 12000 - 7000 = 5000
    expect(payData.ledgerEntry.direction).toBe('CREDIT');
    expect(payData.ledgerEntry.amount).toBe(7000);

    // 7. Verify Shift Cash Drawer increased by 70.00 EGP (200.00 float + 70.00 payment = 270.00 EGP)
    const expectedDrawerCash = shiftRepo.reconstructExpectedCash(openShiftId).minorUnits;
    expect(expectedDrawerCash).toBe(27000);

    // 8. Administrative Balance Adjustment (discount waiver of 10.00 EGP = 1000 minor)
    const adjRes = await server.inject({
      method: 'POST',
      url: `/api/v1/customers/${customerId}/adjust`,
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        organizationId: orgId,
        direction: 'CREDIT',
        amountMinor: 1000,
        notes: 'Courtesy waiver approved by manager',
        userId
      }
    });

    expect(adjRes.statusCode).toBe(200);
    expect(adjRes.json().newBalance).toBe(4000); // 5000 - 1000 = 4000

    // 9. Verify Final Statement reflects all ledger operations
    const finalStmtRes = await server.inject({
      method: 'GET',
      url: `/api/v1/customers/${customerId}/statement`,
      headers: { 'X-Loopback-Secret': testSecret }
    });
    expect(finalStmtRes.statusCode).toBe(200);
    const finalStmt = finalStmtRes.json();
    expect(finalStmt.customer.current_balance).toBe(4000);
    expect(finalStmt.ledger.length).toBe(3);
    expect(finalStmt.totalPayments).toBe(7000);
  });
});
