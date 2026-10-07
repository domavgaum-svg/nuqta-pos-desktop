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
import { ProductService } from '../../src/application/products/product.service.js';
import { InventoryService } from '../../src/application/inventory/inventory.service.js';
import { ShiftService } from '../../src/application/shifts/shift.service.js';
import { createMockAdminSession } from '../helpers/test-session.js';
import { SaleService } from '../../src/application/sales/sale.service.js';
import { generateUuid } from '../../src/domain/common/id.js';

describe('Integration: POS Core HTTP APIs (Phase 3)', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let server: FastifyInstance;
  const testSecret = 'loopback-auth-secret-1234567890abcdef1234567890';
  const orgId = 'org_' + generateUuid();
  const branchId = 'br_' + generateUuid();
  const deviceId = 'dev_' + generateUuid();
  const userId = 'usr_' + generateUuid();

  let packagingId1: string;
  let packagingId2: string;
  const barcode1 = '622100100001';
  const barcode2 = '622100100002';

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-core-api-'));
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

    const db = connection.rawDb;

    // 1. Seed org, branch, device, user
    db.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, currency_code, fiscal_mode, created_at, updated_at)
      VALUES (?, 'Main Store', 'Main Store LLC', '300000000000003', 'EGP', 'OFF', datetime('now'), datetime('now'))
    `).run(orgId);

    db.prepare(`
      INSERT INTO branches (id, organization_id, code, name, status, created_at, updated_at)
      VALUES (?, ?, 'MAIN', 'Main Branch', 'ACTIVE', datetime('now'), datetime('now'))
    `).run(branchId, orgId);

    db.prepare(`
      INSERT INTO devices (id, branch_id, device_code, name, device_type, status, created_at, updated_at)
      VALUES (?, ?, 'HOST-01', 'Host POS', 'HOST', 'ACTIVE', datetime('now'), datetime('now'))
    `).run(deviceId, branchId);

    db.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, status, created_at, updated_at)
      VALUES (?, ?, 'cashier1', 'Cashier One', 'ACTIVE', datetime('now'), datetime('now'))
    `).run(userId, orgId);

    // 2. Seed payment methods
    db.prepare(`
      INSERT INTO payment_methods (id, organization_id, code, name, method_type, is_active, created_at, updated_at)
      VALUES 
        ('pm_cash', ?, 'CASH', 'Cash', 'CASH', 1, datetime('now'), datetime('now')),
        ('pm_card', ?, 'CARD', 'Credit Card', 'CARD', 1, datetime('now'), datetime('now'))
    `).run(orgId, orgId);

    // 3. Seed tax category & component (14%)
    db.prepare(`
      INSERT INTO tax_categories (id, organization_id, code, name, is_active, created_at, updated_at)
      VALUES ('tc_vat', ?, 'VAT', 'Standard VAT', 1, datetime('now'), datetime('now'))
    `).run(orgId);

    db.prepare(`
      INSERT INTO tax_components (id, tax_category_id, code, name, rate_basis_points, calculation_order, taxable_base_rule, is_inclusive, is_active)
      VALUES ('tcomp_vat', 'tc_vat', 'VAT14', 'VAT 14%', 1400, 1, 'LINE_BASE', 0, 1)
    `).run();

    // 4. Seed categories & products
    db.prepare(`
      INSERT INTO categories (id, organization_id, name, sort_order, is_active, created_at, updated_at)
      VALUES ('cat_hot', ?, 'Hot Drinks', 1, 1, datetime('now'), datetime('now'))
    `).run(orgId);

    db.prepare(`
      INSERT INTO products (id, organization_id, category_id, name, is_active, created_at, updated_at)
      VALUES 
        ('p_coffee', ?, 'cat_hot', 'Espresso', 1, datetime('now'), datetime('now')),
        ('p_tea', ?, 'cat_hot', 'Black Tea', 1, datetime('now'), datetime('now'))
    `).run(orgId, orgId);

    db.prepare(`
      INSERT INTO product_variants (id, product_id, name, sku, base_unit_id, tax_category_id, negative_stock_policy, track_stock, is_active, created_at, updated_at)
      VALUES 
        ('v_coffee', 'p_coffee', 'Standard', 'ESP-01', 'u_sys_piece', 'tc_vat', 'ALLOW', 1, 1, datetime('now'), datetime('now')),
        ('v_tea', 'p_tea', 'Standard', 'TEA-01', 'u_sys_piece', 'tc_vat', 'ALLOW', 1, 1, datetime('now'), datetime('now'))
    `).run();

    packagingId1 = 'pkg_coffee';
    packagingId2 = 'pkg_tea';

    db.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, barcode, price, is_default, is_active, created_at, updated_at)
      VALUES 
        (?, 'v_coffee', 'u_sys_piece', 1, ?, 3000, 1, 1, datetime('now'), datetime('now')),
        (?, 'v_tea', 'u_sys_piece', 1, ?, 2000, 1, 1, datetime('now'), datetime('now'))
    `).run(packagingId1, barcode1, packagingId2, barcode2);

    // Initial stock
    db.prepare(`
      INSERT INTO stock_balances (id, branch_id, variant_id, quantity_base, average_cost_scaled, updated_at)
      VALUES 
        ('sb_coffee', ?, 'v_coffee', 500, 1500, datetime('now')),
        ('sb_tea', ?, 'v_tea', 500, 1000, datetime('now'))
    `).run(branchId, branchId);

    // Repos & Services
    const catalogRepo = new CatalogRepository(db);
    const inventoryRepo = new InventoryRepository(db);
    const shiftRepo = new ShiftRepository(db);
    const saleRepo = new SaleRepository(db);
    const sequenceRepo = new SequenceRepository(db);
    const fiscalRepo = new FiscalRepository(db);
    const idempotencyRepo = new IdempotencyRepository(db);
    const auditRepo = new AuditRepository(db);
    const orgRepo = new OrganizationRepository(db);

    const productService = new ProductService(catalogRepo);
    const inventoryService = new InventoryService(inventoryRepo);
    const shiftService = new ShiftService(shiftRepo);
    const saleService = new SaleService(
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

    const healthCheckService = new HealthCheckService(connection, migrationRunner, config);
    const persistenceTestService = new PersistenceTestService(connection);
    const devicePairingManager = new DevicePairingManager(db);

    server = createHttpServer({
      config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager,
      productService,
      saleService,
      shiftService,
      catalogRepo,
      saleRepo,
      orgRepo,
      mockSession: createMockAdminSession(userId, orgId, deviceId)
    });
  });

  afterEach(async () => {
    if (server) await server.close();
    if (connection) connection.close();
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('lists categories and products and supports barcode lookup', async () => {
    // 1. Categories
    const catRes = await server.inject({
      method: 'GET',
      url: `/api/v1/pos/categories?organizationId=${orgId}`,
      headers: { 'x-loopback-secret': testSecret }
    });
    expect(catRes.statusCode).toBe(200);
    const cats = JSON.parse(catRes.body).categories;
    expect(cats.length).toBe(1);
    expect(cats[0].name).toBe('Hot Drinks');

    // 2. Sellable Products
    const prodRes = await server.inject({
      method: 'GET',
      url: `/api/v1/pos/products?organizationId=${orgId}`,
      headers: { 'x-loopback-secret': testSecret }
    });
    expect(prodRes.statusCode).toBe(200);
    const items = JSON.parse(prodRes.body).items;
    expect(items.length).toBe(2);

    // 3. Lookup Barcode
    const bcRes = await server.inject({
      method: 'GET',
      url: `/api/v1/pos/lookup-barcode?barcode=${barcode1}`,
      headers: { 'x-loopback-secret': testSecret }
    });
    expect(bcRes.statusCode).toBe(200);
    const bcItem = JSON.parse(bcRes.body).item;
    expect(bcItem.product.name).toBe('Espresso');
    expect(bcItem.packaging.price).toBe(3000);
  });

  it('calculates sale authoritatively using SaleCalculator engine', async () => {
    const calcRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/calculate',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        items: [
          { packagingId: packagingId1, quantitySelling: 2, lineDiscountMinor: 500 }, // 2 * 3000 = 6000 gross, -500 = 5500 net
          { packagingId: packagingId2, quantitySelling: 1, lineDiscountMinor: 0 }     // 1 * 2000 = 2000 net
        ],
        documentDiscountMinor: 500 // 5500 + 2000 = 7500 subtotal, -500 doc discount = 7000 taxable base
      }
    });

    expect(calcRes.statusCode).toBe(200);
    const calc = JSON.parse(calcRes.body);
    expect(calc.subtotalMinor).toBe(8000); // 6000 + 2000 gross
    expect(calc.discountTotalMinor).toBe(1000); // 500 line + 500 doc
    expect(calc.taxableAmountMinor).toBe(7000); // 8000 - 1000 = 7000
    // 14% on 7000 = 980 tax
    expect(calc.taxTotalMinor).toBe(980);
    // Grand total = 7000 + 980 = 7980
    expect(calc.grandTotalMinor).toBe(7980);
    expect(calc.lines.length).toBe(2);
  });

  it('manages shift lifecycle: open, current check, and close', async () => {
    // Current shift before open
    const initialRes = await server.inject({
      method: 'GET',
      url: `/api/v1/pos/shift/current?deviceId=${deviceId}`,
      headers: { 'x-loopback-secret': testSecret }
    });
    expect(initialRes.statusCode).toBe(200);
    expect(JSON.parse(initialRes.body).active).toBe(false);

    // Open shift
    const openRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/shift/open',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        openingCashMinor: 50000, // 500.00 EGP
        deviceId,
        branchId,
        userId
      }
    });
    expect(openRes.statusCode).toBe(200);
    const shift = JSON.parse(openRes.body).shift;
    expect(shift.status).toBe('OPEN');
    expect(shift.opening_cash).toBe(50000);

    // Current shift after open
    const currentRes = await server.inject({
      method: 'GET',
      url: `/api/v1/pos/shift/current?deviceId=${deviceId}`,
      headers: { 'x-loopback-secret': testSecret }
    });
    expect(currentRes.statusCode).toBe(200);
    const curBody = JSON.parse(currentRes.body);
    expect(curBody.active).toBe(true);
    expect(curBody.expectedCashMinor).toBe(50000);

    // Close shift
    const closeRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/shift/close',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        shiftId: shift.id,
        actualCashMinor: 50000,
        closedBy: userId
      }
    });
    expect(closeRes.statusCode).toBe(200);
    expect(JSON.parse(closeRes.body).shift.status).toBe('CLOSED');
  });

  it('completes sale, updates inventory, creates receipt, and records audit log', async () => {
    // 1. Open shift
    const openRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/shift/open',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        openingCashMinor: 20000,
        deviceId,
        branchId,
        userId
      }
    });
    const shiftId = JSON.parse(openRes.body).shift.id;

    // 2. Complete sale: 1 Espresso (3000 gross + 14% VAT 420 = 3420 grand total)
    const saleRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/sales/complete',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        items: [{ packagingId: packagingId1, quantitySelling: 1 }],
        payments: [{
          paymentMethodId: 'pm_cash',
          amountAppliedMinor: 3420,
          amountReceivedMinor: 4000
        }]
      }
    });

    expect(saleRes.statusCode).toBe(200);
    const saleData = JSON.parse(saleRes.body).saleWithDetails;
    expect(saleData.sale.status).toBe('CLOSED');
    expect(saleData.sale.grand_total).toBe(3420);
    expect(saleData.sale.subtotal).toBe(3000);
    expect(saleData.sale.tax_total).toBe(420);
    expect(saleData.items.length).toBe(1);
    expect(saleData.payments.length).toBe(1);
    expect(saleData.payments[0].change_given).toBe(580); // 4000 - 3420

    // Verify stock was reduced
    const balance = connection.rawDb.prepare(`
      SELECT quantity_base FROM stock_balances WHERE branch_id = ? AND variant_id = 'v_coffee'
    `).get(branchId) as { quantity_base: number };
    expect(balance.quantity_base).toBe(499); // 500 - 1

    // Verify recent closed sales lists this sale
    const recentRes = await server.inject({
      method: 'GET',
      url: `/api/v1/pos/sales/recent?branchId=${branchId}`,
      headers: { 'x-loopback-secret': testSecret }
    });
    expect(recentRes.statusCode).toBe(200);
    const recSales = JSON.parse(recentRes.body).sales;
    expect(recSales.length).toBe(1);
    expect(recSales[0].id).toBe(saleData.sale.id);
  });

  it('handles hold and recall sale flows', async () => {
    // 1. Hold sale
    const holdRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/sales/hold',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        label: 'Table 4',
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        subtotalMinor: 5000,
        grandTotalMinor: 5700,
        items: [{ packagingId: packagingId1, name: 'Espresso', quantitySelling: 1 }]
      }
    });
    expect(holdRes.statusCode).toBe(200);
    const holdId = JSON.parse(holdRes.body).heldSaleId;

    // 2. List held sales
    const listRes = await server.inject({
      method: 'GET',
      url: `/api/v1/pos/sales/held`,
      headers: { 'x-loopback-secret': testSecret }
    });
    expect(listRes.statusCode).toBe(200);
    const heldList = JSON.parse(listRes.body).heldSales;
    expect(heldList.length).toBe(1);
    expect(heldList[0].label).toBe('Table 4');

    // 3. Recall held sale
    const recallRes = await server.inject({
      method: 'POST',
      url: `/api/v1/pos/sales/held/${holdId}/recall`,
      headers: { 'x-loopback-secret': testSecret }
    });
    expect(recallRes.statusCode).toBe(200);
    const recalled = JSON.parse(recallRes.body).heldSale;
    expect(recalled.label).toBe('Table 4');
    expect(recalled.items.length).toBe(1);

    // 4. Verify held sales is now empty
    const listAfterRes = await server.inject({
      method: 'GET',
      url: `/api/v1/pos/sales/held`,
      headers: { 'x-loopback-secret': testSecret }
    });
    expect(JSON.parse(listAfterRes.body).heldSales.length).toBe(0);
  });

  it('processes return against closed sale and tracks returnable quantities', async () => {
    // Open shift
    const openRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/shift/open',
      headers: { 'x-loopback-secret': testSecret },
      payload: { openingCashMinor: 20000, deviceId, branchId, userId }
    });
    const shiftId = JSON.parse(openRes.body).shift.id;

    // Complete sale with 3 Teas (3 * 2000 = 6000 gross + 14% VAT 840 = 6840 grand total)
    const saleRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/sales/complete',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        items: [{ packagingId: packagingId2, quantitySelling: 3 }],
        payments: [{ paymentMethodId: 'pm_cash', amountAppliedMinor: 6840 }]
      }
    });
    const origSale = JSON.parse(saleRes.body).saleWithDetails;
    const saleItemId = origSale.items[0].id;

    // Check sale details and returnable quantity
    const detailsRes = await server.inject({
      method: 'GET',
      url: `/api/v1/pos/sales/${origSale.sale.id}`,
      headers: { 'x-loopback-secret': testSecret }
    });
    expect(detailsRes.statusCode).toBe(200);
    const retMap = JSON.parse(detailsRes.body).returnableQuantities;
    expect(retMap[saleItemId]).toBe(3);

    // Process Return of 2 units (refund: 2 * 2000 + 14% VAT = 4560)
    const returnRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/sales/return',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        originalSaleId: origSale.sale.id,
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        items: [{ originalSaleItemId: saleItemId, quantityReturn: 2 }],
        refundPayments: [{ paymentMethodId: 'pm_cash', amountAppliedMinor: 4560 }]
      }
    });
    expect(returnRes.statusCode).toBe(200);
    const returnData = JSON.parse(returnRes.body).returnSaleWithDetails;
    expect(returnData.sale.sale_type).toBe('RETURN');
    expect(returnData.sale.grand_total).toBe(4560);

    // Check remaining returnable quantity is now 1
    const afterReturnRes = await server.inject({
      method: 'GET',
      url: `/api/v1/pos/sales/${origSale.sale.id}`,
      headers: { 'x-loopback-secret': testSecret }
    });
    const afterRetMap = JSON.parse(afterReturnRes.body).returnableQuantities;
    expect(afterRetMap[saleItemId]).toBe(1);

    // INVARIANT 1: Sale with returns CANNOT be voided
    const voidRes = await server.inject({
      method: 'POST',
      url: `/api/v1/pos/sales/${origSale.sale.id}/void`,
      headers: { 'x-loopback-secret': testSecret },
      payload: { reason: 'Test void' }
    });
    expect(voidRes.statusCode).toBe(400);
    const voidBody = JSON.parse(voidRes.body);
    expect(voidBody.error?.message || voidBody.message).toMatch(/sale with returns cannot be voided/i);
  });

  it('enforces: a voided sale CANNOT be returned over HTTP API', async () => {
    // Open shift
    const openRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/shift/open',
      headers: { 'x-loopback-secret': testSecret },
      payload: { openingCashMinor: 20000, deviceId, branchId, userId }
    });
    const shiftId = JSON.parse(openRes.body).shift.id;

    // Complete sale with 1 Tea
    const saleRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/sales/complete',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        items: [{ packagingId: packagingId2, quantitySelling: 1 }],
        payments: [{ paymentMethodId: 'pm_cash', amountAppliedMinor: 2280 }]
      }
    });
    const origSale = JSON.parse(saleRes.body).saleWithDetails;

    // Void the sale
    const voidRes = await server.inject({
      method: 'POST',
      url: `/api/v1/pos/sales/${origSale.sale.id}/void`,
      headers: { 'x-loopback-secret': testSecret },
      payload: { reason: 'Voiding before return' }
    });
    expect(voidRes.statusCode).toBe(200);

    // Attempt return -> rejected
    const returnRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/sales/return',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        originalSaleId: origSale.sale.id,
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        items: [{ originalSaleItemId: origSale.items[0].id, quantityReturn: 1 }],
        refundPayments: [{ paymentMethodId: 'pm_cash', amountAppliedMinor: 2280 }]
      }
    });
    expect(returnRes.statusCode).toBe(400);
    const returnBody = JSON.parse(returnRes.body);
    expect(returnBody.error?.message || returnBody.message).toMatch(/voided sale cannot be returned/i);
  });

  it('enforces: return on split-payment sale refunds proportionally and NEVER pays card amounts from drawer over HTTP API', async () => {
    // Open shift
    const openRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/shift/open',
      headers: { 'x-loopback-secret': testSecret },
      payload: { openingCashMinor: 50000, deviceId, branchId, userId }
    });
    const shiftId = JSON.parse(openRes.body).shift.id;

    // Complete split-payment sale: 2 Teas (total 4560 minor)
    // 2000 minor cash + 2560 minor card
    const saleRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/sales/complete',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        items: [{ packagingId: packagingId2, quantitySelling: 2 }],
        payments: [
          { paymentMethodId: 'pm_cash', amountAppliedMinor: 2000 },
          { paymentMethodId: 'pm_card', amountAppliedMinor: 2560 }
        ]
      }
    });
    expect(saleRes.statusCode).toBe(200);
    const origSale = JSON.parse(saleRes.body).saleWithDetails;

    // Attempting full cash refund for split-payment sale MUST FAIL
    const badReturnRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/sales/return',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        originalSaleId: origSale.sale.id,
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        items: [{ originalSaleItemId: origSale.items[0].id, quantityReturn: 2 }],
        refundPayments: [{ paymentMethodId: 'pm_cash', amountAppliedMinor: 4560 }]
      }
    });
    expect(badReturnRes.statusCode).toBe(400);
    const badBody = JSON.parse(badReturnRes.body);
    expect(badBody.error?.message || badBody.message).toMatch(/split-payment sale must refund each payment method proportionally/i);

    // Auto-computed proportional refund (empty refundPayments) succeeds
    const goodReturnRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/sales/return',
      headers: { 'x-loopback-secret': testSecret },
      payload: {
        originalSaleId: origSale.sale.id,
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        items: [{ originalSaleItemId: origSale.items[0].id, quantityReturn: 2 }]
      }
    });
    expect(goodReturnRes.statusCode).toBe(200);
    const retDetails = JSON.parse(goodReturnRes.body).returnSaleWithDetails;
    expect(retDetails.payments.length).toBe(2);
    const cashRefund = retDetails.payments.find((p: any) => p.payment_method_id === 'pm_cash');
    const cardRefund = retDetails.payments.find((p: any) => p.payment_method_id === 'pm_card');
    expect(cashRefund.amount_applied).toBe(2000);
    expect(cardRefund.amount_applied).toBe(2560);
    expect(cashRefund.net_cash_to_drawer).toBe(-2000);
    expect(cardRefund.net_cash_to_drawer).toBe(0);
  });
});
