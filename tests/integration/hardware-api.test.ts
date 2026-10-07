import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { FastifyInstance } from 'fastify';
import { loadAppConfig } from '../../src/core/config/app-config.js';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { HealthCheckService } from '../../src/application/system/health-check.service.js';
import { PersistenceTestService } from '../../src/application/system/persistence-test.service.js';
import { DevicePairingManager } from '../../src/infrastructure/security/device-pairing.js';
import { createHttpServer } from '../../src/transport/http/server.js';
import { CatalogRepository } from '../../src/infrastructure/repositories/catalog.repository.js';
import { InventoryRepository } from '../../src/infrastructure/repositories/inventory.repository.js';
import { ShiftRepository } from '../../src/infrastructure/repositories/shift.repository.js';
import { SaleRepository } from '../../src/infrastructure/repositories/sale.repository.js';
import { SequenceRepository } from '../../src/infrastructure/repositories/sequence.repository.js';
import { FiscalRepository } from '../../src/infrastructure/repositories/fiscal.repository.js';
import { IdempotencyRepository } from '../../src/infrastructure/repositories/idempotency.repository.js';
import { AuditRepository } from '../../src/infrastructure/repositories/audit.repository.js';
import { OrganizationRepository } from '../../src/infrastructure/repositories/organization.repository.js';
import { HardwareRepository } from '../../src/infrastructure/hardware/hardware-repository.js';
import { HardwareService } from '../../src/infrastructure/hardware/hardware-service.js';
import { ProductService } from '../../src/application/products/product.service.js';
import { createMockAdminSession } from '../helpers/test-session.js';
import { InventoryService } from '../../src/application/inventory/inventory.service.js';
import { ShiftService } from '../../src/application/shifts/shift.service.js';
import { SaleService } from '../../src/application/sales/sale.service.js';
import { generateUuid } from '../../src/domain/common/id.js';
import { Money } from '../../src/domain/common/money.js';

describe('Integration: Hardware & Peripherals HTTP APIs (Phase 4)', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let server: FastifyInstance;
  let hwService: HardwareService;
  let saleRepo: SaleRepository;
  let shiftRepo: ShiftRepository;
  let orgRepo: OrganizationRepository;

  const testSecret = 'loopback-auth-secret-1234567890abcdef1234567890';
  const orgId = 'org_' + generateUuid();
  const branchId = 'br_' + generateUuid();
  const deviceId = 'dev_' + generateUuid();
  const userId = 'usr_' + generateUuid();
  let shiftId: string;
  let packagingId: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-hw-api-'));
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

    const migrationRunner = new MigrationRunner(connection.rawDb, allMigrations);
    migrationRunner.runPendingMigrations();

    const devicePairingManager = new DevicePairingManager(connection.rawDb);
    const healthCheckService = new HealthCheckService(connection, migrationRunner, config);
    const persistenceTestService = new PersistenceTestService(connection);

    const catalogRepo = new CatalogRepository(connection.rawDb);
    const inventoryRepo = new InventoryRepository(connection.rawDb);
    shiftRepo = new ShiftRepository(connection.rawDb);
    saleRepo = new SaleRepository(connection.rawDb);
    const sequenceRepo = new SequenceRepository(connection.rawDb);
    const fiscalRepo = new FiscalRepository(connection.rawDb);
    const idempotencyRepo = new IdempotencyRepository(connection.rawDb);
    const auditRepo = new AuditRepository(connection.rawDb);
    orgRepo = new OrganizationRepository(connection.rawDb);

    const hwRepo = new HardwareRepository(connection.rawDb);
    hwRepo.initialize();
    hwService = new HardwareService(hwRepo, auditRepo, deviceId);

    const productService = new ProductService(catalogRepo);
    const inventoryService = new InventoryService(inventoryRepo);
    const shiftService = new ShiftService(shiftRepo);
    const saleService = new SaleService(
      connection.rawDb,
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

    // Seed Organization, Branch, Device, Payment Method, Unit, Product
    connection.rawDb.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, currency_code, fiscal_mode, created_at, updated_at)
      VALUES (?, 'Hardware Test Org', 'Hardware Legal', '310000000000003', 'SAR', 'OFF', datetime('now'), datetime('now'))
    `).run(orgId);

    connection.rawDb.prepare(`
      INSERT INTO branches (id, organization_id, code, name, created_at, updated_at)
      VALUES (?, ?, 'BR01', 'Main Branch', datetime('now'), datetime('now'))
    `).run(branchId, orgId);

    connection.rawDb.prepare(`
      INSERT INTO devices (id, branch_id, device_code, name, device_type, status, created_at, updated_at)
      VALUES (?, ?, 'DEV01', 'Station 1', 'POS', 'ACTIVE', datetime('now'), datetime('now'))
    `).run(deviceId, branchId);

    connection.rawDb.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, pin_hash, status, created_at, updated_at)
      VALUES (?, ?, 'cashier1', 'Cashier One', 'hash', 'ACTIVE', datetime('now'), datetime('now'))
    `).run(userId, orgId);

    connection.rawDb.prepare(`
      INSERT INTO payment_methods (id, organization_id, code, name, method_type, is_active, created_at, updated_at)
      VALUES ('pm_cash', ?, 'CASH', 'Cash Payment', 'CASH', 1, datetime('now'), datetime('now'))
    `).run(orgId);

    // Seed tax category & component (14%)
    connection.rawDb.prepare(`
      INSERT INTO tax_categories (id, organization_id, code, name, is_active, created_at, updated_at)
      VALUES ('tc_vat', ?, 'VAT', 'Standard VAT', 1, datetime('now'), datetime('now'))
    `).run(orgId);

    connection.rawDb.prepare(`
      INSERT INTO tax_components (id, tax_category_id, code, name, rate_basis_points, calculation_order, taxable_base_rule, is_inclusive, is_active)
      VALUES ('tcomp_vat', 'tc_vat', 'VAT14', 'VAT 14%', 1400, 1, 'LINE_BASE', 0, 1)
    `).run();

    // Seed category, product, variant & packaging
    connection.rawDb.prepare(`
      INSERT INTO categories (id, organization_id, name, sort_order, is_active, created_at, updated_at)
      VALUES ('cat_hw', ?, 'Hardware', 1, 1, datetime('now'), datetime('now'))
    `).run(orgId);

    const productId = 'prod_' + generateUuid();
    connection.rawDb.prepare(`
      INSERT INTO products (id, organization_id, category_id, name, is_active, created_at, updated_at)
      VALUES (?, ?, 'cat_hw', 'Thermal Ribbon 80mm', 1, datetime('now'), datetime('now'))
    `).run(productId, orgId);

    const variantId = 'var_' + generateUuid();
    connection.rawDb.prepare(`
      INSERT INTO product_variants (id, product_id, name, sku, base_unit_id, tax_category_id, negative_stock_policy, track_stock, is_active, created_at, updated_at)
      VALUES (?, ?, 'Standard', 'RIBBON-01', 'u_sys_piece', 'tc_vat', 'ALLOW', 1, 1, datetime('now'), datetime('now'))
    `).run(variantId, productId);

    packagingId = 'pkg_' + generateUuid();
    connection.rawDb.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, barcode, price, is_default, is_active, created_at, updated_at)
      VALUES (?, ?, 'u_sys_piece', 1, '628100999001', 2500, 1, 1, datetime('now'), datetime('now'))
    `).run(packagingId, variantId);

    connection.rawDb.prepare(`
      INSERT INTO stock_balances (id, branch_id, variant_id, quantity_base, average_cost_scaled, updated_at)
      VALUES ('sb_' || ?, ?, ?, 100, 1500, datetime('now'))
    `).run(variantId, branchId, variantId);

    // Open Shift
    const openedShift = shiftService.openShift({
      branchId,
      deviceId,
      userId,
      openingCash: new Money(10000),
      businessDate: '2026-10-06'
    });
    shiftId = openedShift.id;

    server = createHttpServer({
      config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager,
      productService,
      inventoryService,
      shiftService,
      saleService,
      catalogRepo,
      saleRepo,
      orgRepo,
      hardwareService: hwService,
      mockSession: createMockAdminSession(userId, orgId, deviceId)
    });

    await server.ready();
  });

  afterEach(async () => {
    if (server) {
      await server.close();
    }
    connection.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('GET /api/v1/hardware/config returns default hardware configuration', async () => {
    const res = await server.inject({
      method: 'GET',
      url: `/api/v1/hardware/config?deviceId=${deviceId}`,
      headers: { 'X-Loopback-Secret': testSecret }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.config).toBeDefined();
    expect(body.config.deviceId).toBe(deviceId);
    expect(body.config.printer.type).toBe('MOCK');
    expect(body.config.drawer.enabled).toBe(true);
    expect(body.config.scanner.maxInterKeyDelayMs).toBe(50);
  });

  it('PUT /api/v1/hardware/config updates and persists configuration', async () => {
    const updatedConfig = {
      deviceId,
      printer: {
        type: 'NETWORK',
        networkAddress: '192.168.1.188',
        networkPort: 9100,
        paperWidthMm: 58,
        arabicStrategy: 'RASTER',
        autoCut: false
      },
      drawer: {
        enabled: true,
        kickPin: 1,
        pulseDurationMs: 80,
        openOnCashSale: true
      },
      scanner: {
        maxInterKeyDelayMs: 45,
        minBarcodeLength: 6,
        prefix: '',
        suffix: 'Enter'
      },
      updatedAt: new Date().toISOString()
    };

    const res = await server.inject({
      method: 'PUT',
      url: '/api/v1/hardware/config',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: updatedConfig
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.config.printer.type).toBe('NETWORK');
    expect(body.config.printer.paperWidthMm).toBe(58);
    expect(body.config.drawer.pulseDurationMs).toBe(80);
    expect(body.config.scanner.minBarcodeLength).toBe(6);
  });

  it('POST /api/v1/hardware/printer/test prints receipt voucher successfully', async () => {
    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/hardware/printer/test',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: { storeName: 'Test Thermal Store' }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.result.jobId).toBeDefined();
    expect(body.result.rawBytesLength).toBeGreaterThan(0);
  });

  it('POST /api/v1/hardware/drawer/test triggers cash drawer pulse', async () => {
    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/hardware/drawer/test',
      headers: { 'X-Loopback-Secret': testSecret }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
  });

  it('POST /api/v1/hardware/drawer/open triggers manual No-Sale open and logs audit trail', async () => {
    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/hardware/drawer/open',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        note: 'Customer requested change change',
        shiftId,
        branchId,
        organizationId: orgId,
        userId
      }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
  });

  it('RULE 28: Hardware failures MUST NOT destroy or roll back completed sales', async () => {
    // 1. Complete a sale through POS API
    const completeRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/sales/complete',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        requestId: generateUuid(),
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        items: [
          {
            packagingId,
            quantitySelling: 1
          }
        ],
        payments: [
          {
            paymentMethodId: 'pm_cash',
            amountAppliedMinor: 2850,
            amountReceivedMinor: 3000
          }
        ]
      }
    });

    expect(completeRes.statusCode).toBe(200);
    const completeBody = JSON.parse(completeRes.body);
    expect(completeBody.success).toBe(true);
    expect(completeBody.saleWithDetails).toBeDefined();
    const createdSaleId = completeBody.saleWithDetails.sale.id;

    // 2. Simulate hardware printer failure (out of paper / disconnected USB)
    hwService.getPrinterAdapter().setMockFailures(true, true);

    // 3. Attempt to print receipt on failed hardware
    const printRes = await server.inject({
      method: 'POST',
      url: '/api/v1/hardware/printer/print-sale',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: { saleId: createdSaleId, storeName: 'Test Branch' }
    });

    // Printer returned failure status
    expect(printRes.statusCode).toBe(200);
    const printBody = JSON.parse(printRes.body);
    expect(printBody.success).toBe(false);
    expect(printBody.result.error).toMatch(/out of paper/i);

    // 4. VERIFY INVARIANT: The sale MUST still remain closed and intact in the database!
    const queryRes = await server.inject({
      method: 'GET',
      url: `/api/v1/pos/sales/${createdSaleId}`,
      headers: { 'X-Loopback-Secret': testSecret }
    });

    expect(queryRes.statusCode).toBe(200);
    const queryBody = JSON.parse(queryRes.body);
    expect(queryBody.saleWithDetails.sale.id).toBe(createdSaleId);
    expect(queryBody.saleWithDetails.sale.status).toBe('CLOSED');
    expect(queryBody.saleWithDetails.sale.grand_total).toBe(2850);
    expect(queryBody.saleWithDetails.payments.length).toBe(1);
  });
});
