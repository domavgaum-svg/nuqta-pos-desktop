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
import { SupplierRepository } from '../../src/infrastructure/repositories/supplier.repository.js';
import { PurchasingRepository } from '../../src/infrastructure/repositories/purchasing.repository.js';
import { StockAuditRepository } from '../../src/infrastructure/repositories/stock-audit.repository.js';
import { InventoryService } from '../../src/application/inventory/inventory.service.js';
import { PurchasingService } from '../../src/application/purchasing/purchasing.service.js';
import { createHttpServer } from '../../src/transport/http/server.js';
import { loadAppConfig } from '../../src/core/config/app-config.js';
import { generateUuid } from '../../src/domain/common/id.js';
import { createMockAdminSession } from '../helpers/test-session.js';

describe('Integration: Inventory & Purchasing API', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let server: FastifyInstance;
  const testSecret = 'inv-purchasing-loopback-secret-xyz123';
  const orgId = 'org_test';
  const branchId = 'br_test';
  const userId = 'usr_admin';
  let variantId: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-inv-api-'));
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
    const supplierRepo = new SupplierRepository(db);
    const purchasingRepo = new PurchasingRepository(db);
    const stockAuditRepo = new StockAuditRepository(db);

    const inventoryService = new InventoryService(inventoryRepo, stockAuditRepo, db);
    const purchasingService = new PurchasingService(db, purchasingRepo, inventoryRepo);

    // Seed Organization, Branch, User, Units, Product, Variant
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, created_at, updated_at)
      VALUES (?, 'Inventory Test Org', 'Test Corp', '300000000000003', ?, ?)
    `).run(orgId, now, now);

    db.prepare(`
      INSERT INTO branches (id, organization_id, code, name, status, created_at, updated_at)
      VALUES (?, ?, 'MAIN', 'Main Store', 'ACTIVE', ?, ?)
    `).run(branchId, orgId, now, now);

    db.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, pin_hash, status, created_at, updated_at)
      VALUES (?, ?, 'admin', 'Admin User', 'hash', 'ACTIVE', ?, ?)
    `).run(userId, orgId, now, now);

    db.prepare(`
      INSERT INTO units (id, code, name, symbol, dimension, scale, is_system, is_active)
      VALUES ('u_box', 'BOX', 'Box', 'bx', 'COUNT', 0, 1, 1)
    `).run();

    db.prepare(`
      INSERT INTO categories (id, organization_id, name, sort_order, is_active, created_at, updated_at)
      VALUES ('cat_1', ?, 'Pantry', 1, 1, ?, ?)
    `).run(orgId, now, now);

    db.prepare(`
      INSERT INTO products (id, organization_id, category_id, name, is_active, created_at, updated_at)
      VALUES ('prod_tea', ?, 'cat_1', 'Ceylon Black Tea', 1, ?, ?)
    `).run(orgId, now, now);

    variantId = 'var_tea_100g';
    db.prepare(`
      INSERT INTO product_variants (id, product_id, name, sku, base_unit_id, track_stock, is_active, created_at, updated_at)
      VALUES (?, 'prod_tea', 'Ceylon Tea 100g', 'SKU-TEA-100', 'u_box', 1, 1, ?, ?)
    `).run(variantId, now, now);

    server = createHttpServer({
      config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager,
      catalogRepo,
      inventoryService,
      supplierRepo,
      purchasingRepo,
      purchasingService,
      stockAuditRepo,
      mockSession: createMockAdminSession(userId, orgId)
    });

    await server.ready();
  });

  afterEach(async () => {
    if (server) await server.close();
    if (connection) connection.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('manages suppliers and retrieves list', async () => {
    // 1. Create supplier
    const createRes = await server.inject({
      method: 'POST',
      url: '/api/v1/suppliers',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        organizationId: orgId,
        name: 'El-Arouba Tea Traders',
        contactName: 'Mahmoud',
        phone: '0122334455',
        email: 'info@elarouba.test',
        taxNumber: '998877665',
        address: 'Alexandria, Egypt'
      }
    });

    expect(createRes.statusCode).toBe(201);
    const createBody = JSON.parse(createRes.body);
    expect(createBody.success).toBe(true);
    expect(createBody.supplier.name).toBe('El-Arouba Tea Traders');
    const createdSupplierId = createBody.supplier.id;

    // 2. Query suppliers
    const listRes = await server.inject({
      method: 'GET',
      url: `/api/v1/suppliers?organizationId=${orgId}`,
      headers: { 'X-Loopback-Secret': testSecret }
    });

    expect(listRes.statusCode).toBe(200);
    const listBody = JSON.parse(listRes.body);
    expect(listBody.suppliers.length).toBe(1);
    expect(listBody.suppliers[0].id).toBe(createdSupplierId);

    // 3. Update supplier
    const updateRes = await server.inject({
      method: 'PUT',
      url: `/api/v1/suppliers/${createdSupplierId}`,
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        phone: '0100998877'
      }
    });

    expect(updateRes.statusCode).toBe(200);
    const updateBody = JSON.parse(updateRes.body);
    expect(updateBody.supplier.phone).toBe('0100998877');
  });

  it('creates purchase order and receives goods into stock with WAC cost update', async () => {
    // Create supplier
    const supplierRes = await server.inject({
      method: 'POST',
      url: '/api/v1/suppliers',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        organizationId: orgId,
        name: 'Tea Importers Ltd'
      }
    });
    const supplierId = JSON.parse(supplierRes.body).supplier.id;

    // 1. Create Purchase Order for 50 boxes @ 25.00 EGP (2500 minor units)
    const poRes = await server.inject({
      method: 'POST',
      url: '/api/v1/purchases',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        organizationId: orgId,
        branchId,
        supplierId,
        supplierInvoiceNumber: 'INV-2026-001',
        notes: 'Monthly batch order',
        createdBy: userId,
        items: [
          {
            variantId,
            quantityOrdered: 50,
            unitCostMinor: 2500,
            taxRateBasisPoints: 1400 // 14% VAT
          }
        ]
      }
    });

    expect(poRes.statusCode).toBe(201);
    const poBody = JSON.parse(poRes.body);
    expect(poBody.success).toBe(true);
    expect(poBody.purchaseWithItems.purchase.status).toBe('ORDERED');
    expect(poBody.purchaseWithItems.purchase.grand_total).toBe(142500); // 50 * 2500 = 125,000 + 17,500 VAT
    const poId = poBody.purchaseWithItems.purchase.id;

    // 2. Receive the purchase order
    const receiveRes = await server.inject({
      method: 'POST',
      url: `/api/v1/purchases/${poId}/receive`,
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        receivedBy: userId
      }
    });

    expect(receiveRes.statusCode).toBe(200);
    const receiveBody = JSON.parse(receiveRes.body);
    expect(receiveBody.purchaseWithItems.purchase.status).toBe('RECEIVED');

    // 3. Query inventory balances API
    const balancesRes = await server.inject({
      method: 'GET',
      url: `/api/v1/inventory/balances?branchId=${branchId}`,
      headers: { 'X-Loopback-Secret': testSecret }
    });

    expect(balancesRes.statusCode).toBe(200);
    const balancesBody = JSON.parse(balancesRes.body);
    expect(balancesBody.balances.length).toBe(1);
    expect(balancesBody.balances[0].variant_id).toBe(variantId);
    expect(balancesBody.balances[0].quantity_base).toBe(50);
    // 2500 minor units * 1000 = 2,500,000 cost-subunits
    expect(balancesBody.balances[0].average_cost_scaled).toBe(2500000);

    // 4. Query movements ledger API
    const movementsRes = await server.inject({
      method: 'GET',
      url: `/api/v1/inventory/movements?branchId=${branchId}`,
      headers: { 'X-Loopback-Secret': testSecret }
    });

    expect(movementsRes.statusCode).toBe(200);
    const movementsBody = JSON.parse(movementsRes.body);
    expect(movementsBody.movements.length).toBe(1);
    expect(movementsBody.movements[0].movement_type).toBe('PURCHASE');
    expect(movementsBody.movements[0].quantity_base).toBe(50);
  });

  it('conducts physical stock count and reconciles discrepancy via API', async () => {
    // 1. Post a manual stock adjustment (+20 units)
    const adjRes = await server.inject({
      method: 'POST',
      url: '/api/v1/inventory/adjustments',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        organizationId: orgId,
        branchId,
        reason: 'MANUAL_CORRECTION',
        notes: 'Initial opening stock',
        createdBy: userId,
        items: [
          {
            variantId,
            quantityDeltaBase: 20,
            unitCostMinor: 2000
          }
        ]
      }
    });

    expect(adjRes.statusCode).toBe(201);
    const adjBody = JSON.parse(adjRes.body);
    expect(adjBody.adjustment.status).toBe('POSTED');

    // 2. Start physical stock count
    const countRes = await server.inject({
      method: 'POST',
      url: '/api/v1/inventory/counts',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        organizationId: orgId,
        branchId,
        notes: 'Weekly spot check',
        createdBy: userId
      }
    });

    expect(countRes.statusCode).toBe(201);
    const countBody = JSON.parse(countRes.body);
    const countId = countBody.countWithItems.count.id;
    expect(countBody.countWithItems.items[0].expected_quantity_base).toBe(20);

    // 3. Record audit count: found 18 (shrinkage -2)
    const countItemRes = await server.inject({
      method: 'POST',
      url: `/api/v1/inventory/counts/${countId}/items`,
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        variantId,
        countedQuantity: 18,
        notes: '2 damaged packages removed'
      }
    });

    expect(countItemRes.statusCode).toBe(200);

    // 4. Reconcile the count
    const reconRes = await server.inject({
      method: 'POST',
      url: `/api/v1/inventory/counts/${countId}/reconcile`,
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        reconciledBy: userId
      }
    });

    expect(reconRes.statusCode).toBe(200);
    const reconBody = JSON.parse(reconRes.body);
    expect(reconBody.countWithItems.count.status).toBe('RECONCILED');

    // 5. Verify final balance is 18
    const finalBalanceRes = await server.inject({
      method: 'GET',
      url: `/api/v1/inventory/balances?branchId=${branchId}`,
      headers: { 'X-Loopback-Secret': testSecret }
    });

    const finalBalanceBody = JSON.parse(finalBalanceRes.body);
    expect(finalBalanceBody.balances[0].quantity_base).toBe(18);
  });
});
