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
import { GroceryModuleRepository } from '../../src/infrastructure/repositories/grocery.repository.js';
import { GroceryService } from '../../src/application/grocery/grocery.service.js';
import { ClothingModuleRepository } from '../../src/infrastructure/repositories/clothing.repository.js';
import { ClothingService } from '../../src/application/clothing/clothing.service.js';
import { createHttpServer } from '../../src/transport/http/server.js';
import { loadAppConfig } from '../../src/core/config/app-config.js';
import { createMockAdminSession } from '../helpers/test-session.js';

describe('Integration: Business Modules HTTP API (Phase 7 — Grocery & Clothing)', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let server: FastifyInstance;
  let groceryRepo: GroceryModuleRepository;
  let groceryService: GroceryService;
  let clothingRepo: ClothingModuleRepository;
  let clothingService: ClothingService;

  const testSecret = 'modules-test-secret-loopback-777';
  const orgId = 'org_modules_test';
  const branchId = 'br_modules_test';
  const userId = 'usr_admin';
  let variantId: string;
  let productId: string;
  let stockMovementId: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-modules-api-'));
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

    const now = new Date().toISOString();

    // Seed test organization, branch, user, product, variant, stock_movement
    connection.rawDb.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, created_at, updated_at)
      VALUES (?, 'Modules Test Org', 'Modules Test Org LLC', '123456789', ?, ?)
    `).run(orgId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO branches (id, organization_id, code, name, status, created_at, updated_at)
      VALUES (?, ?, 'BR01', 'Main Branch', 'ACTIVE', ?, ?)
    `).run(branchId, orgId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, pin_hash, status, created_at, updated_at)
      VALUES (?, ?, 'admin', 'Modules Admin', 'hash', 'ACTIVE', ?, ?)
    `).run(userId, orgId, now, now);

    productId = 'prod_clothing_test';
    variantId = 'var_clothing_red_m';
    stockMovementId = 'sm_recv_test_01';

    connection.rawDb.prepare(`
      INSERT INTO products (id, organization_id, name, is_active, created_at, updated_at)
      VALUES (?, ?, 'Cotton T-Shirt', 1, ?, ?)
    `).run(productId, orgId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO product_variants (id, product_id, sku, name, base_unit_id, is_active, created_at, updated_at)
      VALUES (?, ?, 'TSHIRT-RED-M', 'Red / M', 'u_sys_piece', 1, ?, ?)
    `).run(variantId, productId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, barcode, price, is_active, created_at, updated_at)
      VALUES ('pack_tshirt_m', ?, 'u_sys_piece', 1, '8800112233445', 25000, 1, ?, ?)
    `).run(variantId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO stock_movements (
        id, organization_id, branch_id, variant_id, movement_type,
        quantity_base, source_type, source_id, created_by, created_at
      ) VALUES (?, ?, ?, ?, 'PURCHASE', 100, 'MANUAL', 'recv_01', ?, ?)
    `).run(stockMovementId, orgId, branchId, variantId, userId, now);

    groceryRepo = new GroceryModuleRepository(connection.rawDb);
    groceryService = new GroceryService(groceryRepo);
    clothingRepo = new ClothingModuleRepository(connection.rawDb);
    clothingService = new ClothingService(clothingRepo);

    const devicePairingManager = new DevicePairingManager(connection.rawDb);
    const healthCheckService = new HealthCheckService(connection, migrationRunner, config);
    const persistenceTestService = new PersistenceTestService(connection);

    server = createHttpServer({
      config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager,
      groceryService,
      clothingService,
      mockSession: createMockAdminSession('usr_bm_admin', orgId)
    });

    await server.ready();
  });

  afterEach(async () => {
    if (server) await server.close();
    if (connection) connection.close();
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  // ── Grocery Module Tests ──────────────────────────────────────────────────

  it('GET /api/v1/grocery/formats — returns grocery barcode formats', async () => {
    const res = await server.inject({
      method: 'GET',
      url: `/api/v1/grocery/formats?organizationId=${orgId}`,
      headers: { 'X-Loopback-Secret': testSecret }
    });

    expect(res.statusCode).toBe(200);
    const data = JSON.parse(res.payload);
    expect(Array.isArray(data.formats)).toBe(true);
  });

  it('POST /api/v1/grocery/formats — creates a new weighted barcode format', async () => {
    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/grocery/formats',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        organizationId: orgId,
        name: 'Deli Scale (28x)',
        prefix: '28',
        barcodeLength: 13,
        itemCodeStart: 2,
        itemCodeLength: 5,
        valueStart: 7,
        valueLength: 5,
        valueType: 'WEIGHT',
        valueScale: 3
      }
    });

    expect(res.statusCode).toBe(201);
    const data = JSON.parse(res.payload);
    expect(data.success).toBe(true);
    expect(data.format.prefix).toBe('28');
    expect(data.format.name).toBe('Deli Scale (28x)');
    expect(data.format.value_type).toBe('WEIGHT');
  });

  it('POST /api/v1/grocery/parse-barcode — parses a weighted barcode correctly', async () => {
    // First, ensure a 21-prefix format exists for orgId
    groceryService.createBarcodeFormat({
      organizationId: orgId,
      name: 'EGY Weight (21x)',
      prefix: '21',
      barcodeLength: 13,
      itemCodeStart: 2,
      itemCodeLength: 5,
      valueStart: 7,
      valueLength: 5,
      valueType: 'WEIGHT',
      valueScale: 3
    });

    // 21 + 12345 (item code) + 00350 (350 grams) + 0 (check)
    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/grocery/parse-barcode',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        organizationId: orgId,
        barcode: '2112345003500'
      }
    });

    expect(res.statusCode).toBe(200);
    const data = JSON.parse(res.payload);
    expect(data.result.isWeighted).toBe(true);
    expect(data.result.itemCode).toBe('12345');
    expect(data.result.weightGrams).toBe(350);
  });

  it('POST /api/v1/grocery/batches & GET /api/v1/grocery/expiring — creates and lists batches', async () => {
    const expiryDate = '2026-11-15';
    const createRes = await server.inject({
      method: 'POST',
      url: '/api/v1/grocery/batches',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        organizationId: orgId,
        branchId,
        variantId,
        stockMovementId,
        batchNumber: 'LOT-2026-X88',
        expiryDate,
        receivedQuantity: 50,
        unitCostScaled: 15000,
        notes: 'Cold storage test batch'
      }
    });

    expect(createRes.statusCode).toBe(201);
    const createData = JSON.parse(createRes.payload);
    expect(createData.success).toBe(true);
    expect(createData.batch.batch_number).toBe('LOT-2026-X88');
    expect(createData.batch.remaining_quantity).toBe(50);

    // Verify expiry list endpoint
    const listRes = await server.inject({
      method: 'GET',
      url: `/api/v1/grocery/expiring?organizationId=${orgId}&withinDays=60`,
      headers: { 'X-Loopback-Secret': testSecret }
    });

    expect(listRes.statusCode).toBe(200);
    const listData = JSON.parse(listRes.payload);
    expect(Array.isArray(listData.batches)).toBe(true);
    const found = listData.batches.find((b: any) => b.batch_number === 'LOT-2026-X88');
    expect(found).toBeDefined();
    expect(found.expiry_date).toBe(expiryDate);
  });

  // ── Clothing Module Tests ─────────────────────────────────────────────────

  it('GET /api/v1/clothing/attributes — lists attribute definitions and values matrix', async () => {
    const res = await server.inject({
      method: 'GET',
      url: `/api/v1/clothing/attributes?organizationId=${orgId}`,
      headers: { 'X-Loopback-Secret': testSecret }
    });

    expect(res.statusCode).toBe(200);
    const data = JSON.parse(res.payload);
    expect(Array.isArray(data.attributes)).toBe(true);
  });

  it('POST /api/v1/clothing/attributes & values — creates definition and values', async () => {
    // 1. Create attribute definition
    const attrRes = await server.inject({
      method: 'POST',
      url: '/api/v1/clothing/attributes',
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        organizationId: orgId,
        name: 'Fabric',
        displayNameAr: 'نوع القماش'
      }
    });

    expect(attrRes.statusCode).toBe(201);
    const attrData = JSON.parse(attrRes.payload);
    expect(attrData.success).toBe(true);
    expect(attrData.attribute.name).toBe('Fabric');
    const attrId = attrData.attribute.id;

    // 2. Add value to attribute
    const valRes = await server.inject({
      method: 'POST',
      url: `/api/v1/clothing/attributes/${attrId}/values`,
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        value: 'Silk',
        displayNameAr: 'حرير'
      }
    });

    expect(valRes.statusCode).toBe(201);
    const valData = JSON.parse(valRes.payload);
    expect(valData.success).toBe(true);
    expect(valData.value.value).toBe('Silk');
    expect(valData.value.attribute_id).toBe(attrId);
  });

  it('PUT /api/v1/clothing/variant/:id/attributes & GET product variants — links attributes to variant', async () => {
    // Create an attribute and value
    const attr = clothingService.createAttributeDefinition({
      organizationId: orgId,
      name: 'Size',
      displayNameAr: 'المقاس'
    });
    const val = clothingService.createAttributeValue({
      attributeId: attr.id,
      value: 'Medium',
      displayNameAr: 'وسط'
    });

    // Link to variantId
    const linkRes = await server.inject({
      method: 'PUT',
      url: `/api/v1/clothing/variant/${variantId}/attributes`,
      headers: { 'X-Loopback-Secret': testSecret },
      payload: {
        attributeId: attr.id,
        attributeValueId: val.id
      }
    });

    expect(linkRes.statusCode).toBe(200);

    // Retrieve variant attributes
    const varAttrsRes = await server.inject({
      method: 'GET',
      url: `/api/v1/clothing/variant/${variantId}/attributes`,
      headers: { 'X-Loopback-Secret': testSecret }
    });

    expect(varAttrsRes.statusCode).toBe(200);
    const varAttrsData = JSON.parse(varAttrsRes.payload);
    expect(varAttrsData.attributes.length).toBe(1);
    expect(varAttrsData.attributes[0].attribute_value).toBe('Medium');
    expect(varAttrsData.attributes[0].attribute_value_ar).toBe('وسط');

    // Retrieve product variants with attributes for POS modal
    const prodVarsRes = await server.inject({
      method: 'GET',
      url: `/api/v1/clothing/product/${productId}/variants`,
      headers: { 'X-Loopback-Secret': testSecret }
    });

    expect(prodVarsRes.statusCode).toBe(200);
    const prodVarsData = JSON.parse(prodVarsRes.payload);
    expect(prodVarsData.variants.length).toBe(1);
    expect(prodVarsData.variants[0].variantId).toBe(variantId);
    expect(prodVarsData.variants[0].attributes[0].attribute_value).toBe('Medium');
  });
});
