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
import { FiscalRepository } from '../../src/infrastructure/repositories/fiscal.repository.js';
import { OrganizationRepository } from '../../src/infrastructure/repositories/organization.repository.js';
import { FiscalService } from '../../src/application/fiscal/fiscal.service.js';
import { MockFiscalAdapter } from '../../src/infrastructure/fiscal/mock-fiscal.adapter.js';
import { FiscalAdapterFactory } from '../../src/infrastructure/fiscal/index.js';
import { createHttpServer } from '../../src/transport/http/server.js';
import { loadAppConfig } from '../../src/core/config/app-config.js';
import { createMockAdminSession } from '../helpers/test-session.js';

describe('Integration: Fiscal Integration & Outbox Processing (Phase 9)', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let server: FastifyInstance;
  let fiscalRepo: FiscalRepository;
  let orgRepo: OrganizationRepository;
  let fiscalService: FiscalService;
  let mockAdapter: MockFiscalAdapter;

  const testSecret = 'fiscal-test-secret-loopback-888';
  const orgId = 'org_fiscal_test';
  const branchId = 'br_fiscal_test';
  const now = new Date().toISOString();

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-fiscal-test-'));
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

    fiscalRepo = new FiscalRepository(connection.rawDb);
    orgRepo = new OrganizationRepository(connection.rawDb);
    fiscalService = new FiscalService(connection.rawDb, fiscalRepo, orgRepo);

    mockAdapter = new MockFiscalAdapter();
    FiscalAdapterFactory.setMockAdapter(mockAdapter);

    // Seed Organization & Branch with E_RECEIPT fiscal mode
    connection.rawDb.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, currency_code, fiscal_mode, status, created_at, updated_at)
      VALUES (?, 'Test Hypermarket', 'Test Hypermarket LLC', '100-200-300', 'EGP', 'E_RECEIPT', 'ACTIVE', ?, ?)
    `).run(orgId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO branches (id, organization_id, code, name, status, created_at, updated_at)
      VALUES (?, ?, 'MAIN', 'Main Cairo Branch', 'ACTIVE', ?, ?)
    `).run(branchId, orgId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO devices (id, branch_id, device_code, name, device_type, status, created_at, updated_at)
      VALUES ('dev_1', ?, 'POS-01', 'Register 1', 'POS', 'ACTIVE', ?, ?)
    `).run(branchId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, pin_hash, status, created_at, updated_at)
      VALUES ('usr_1', ?, 'cashier1', 'Cashier One', 'hash_test', 'ACTIVE', ?, ?)
    `).run(orgId, now, now);

    // Seed Catalog (units, categories, products, variants, packaging)
    connection.rawDb.prepare(`
      INSERT INTO units (id, organization_id, code, name, symbol, dimension, scale, is_system, is_active)
      VALUES ('u_piece', ?, 'EA', 'Piece', 'pc', 'COUNT', 0, 0, 1)
    `).run(orgId);

    connection.rawDb.prepare(`
      INSERT INTO categories (id, organization_id, name, is_active, created_at, updated_at)
      VALUES ('cat_general', ?, 'General', 1, ?, ?)
    `).run(orgId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO products (id, organization_id, category_id, name, is_active, created_at, updated_at)
      VALUES ('prod_1', ?, 'cat_general', 'Test Product', 1, ?, ?)
    `).run(orgId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO product_variants (id, product_id, name, sku, base_unit_id, track_stock, is_active, created_at, updated_at)
      VALUES ('var_1', 'prod_1', 'Default Variant', 'SKU-001', 'u_piece', 0, 1, ?, ?)
    `).run(now, now);

    connection.rawDb.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, barcode, price, is_default, is_active, created_at, updated_at)
      VALUES ('pkg_1', 'var_1', 'u_piece', 1, '111222333', 10000, 1, 1, ?, ?)
    `).run(now, now);

    // Save default fiscal config
    fiscalRepo.saveFiscalConfig({
      organizationId: orgId,
      branchId,
      authorityType: 'MOCK',
      environment: 'MOCK',
      isEnabled: true,
      taxpayerRin: '100-200-300',
      branchCode: '0',
      posSerialNumber: 'POS-TEST-01',
      maxRetries: 3,
      retryIntervalSeconds: 10
    });

    // Setup Fastify Server
    const healthCheckService = new HealthCheckService(connection, migrationRunner, config);
    const persistenceTestService = new PersistenceTestService(connection);
    const devicePairingManager = new DevicePairingManager(connection.rawDb);

    server = createHttpServer({
      config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager,
      fiscalService,
      fiscalRepo,
      orgRepo,
      mockSession: createMockAdminSession('usr_fisc_admin', orgId)
    });

    await server.ready();
  });

  afterEach(async () => {
    fiscalService.stopBackgroundWorker();
    await server.close();
    connection.close();
    FiscalAdapterFactory.clear();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('correctly creates fiscal document, line items, and enqueues FISCAL_SUBMIT outbox event', () => {
    // 1. Seed Sale
    const saleId = 'sale_test_01';
    connection.rawDb.prepare(`
      INSERT INTO sales (
        id, organization_id, branch_id, device_id, user_id, request_id,
        document_number, sale_type, status, subtotal, discount_total,
        tax_total, grand_total, rounding_mode, rounding_delta, business_date,
        receipt_profile_snapshot, created_at, created_by
      ) VALUES (
        ?, ?, ?, 'dev_1', 'usr_1', 'req_01',
        'INV-0001', 'SALE', 'CLOSED', 10000, 1000,
        1260, 10260, 'HALF_UP', 0, '2026-10-07',
        '{}', ?, 'usr_1'
      )
    `).run(saleId, orgId, branchId, now);

    connection.rawDb.prepare(`
      INSERT INTO sale_items (
        id, sale_id, line_number, variant_id, packaging_id, product_name_snapshot, variant_name_snapshot,
        sku_snapshot, barcode_snapshot, unit_id_snapshot, unit_name_snapshot, quantity, quantity_in_base_units,
        unit_price, gross_line_amount, discount_amount, taxable_amount, tax_total, line_total, created_at
      ) VALUES (
        'item_1', ?, 1, 'var_1', 'pkg_1', 'Olive Oil 1L', 'Default',
        'SKU-001', '111222333', 'u_piece', 'Piece', 1, 1,
        10000, 10000, 1000, 9000, 1260, 10260, ?
      )
    `).run(saleId, now);

    // 2. Create Fiscal Document with items & taxes
    const doc = fiscalRepo.createFiscalDocument({
      organizationId: orgId,
      branchId,
      saleId,
      channel: 'E_RECEIPT',
      documentKind: 'SALE',
      sellerSnapshot: { headerText: 'Test Store' },
      buyerSnapshot: { customerType: 'B2C' },
      subtotal: 10000,
      discountTotal: 1000,
      taxTotal: 1260,
      grandTotal: 10260,
      roundingMode: 'HALF_UP',
      roundingDelta: 0,
      items: [
        {
          saleItemId: 'item_1',
          lineNumber: 1,
          productCode: 'SKU-001',
          productName: 'Olive Oil 1L',
          unitCode: 'BTL',
          quantity: 1,
          unitPrice: 10000,
          discountAmount: 1000,
          netAmount: 9000,
          taxAmount: 1260,
          grossAmount: 10260,
          taxes: [
            {
              taxCode: 'T1',
              taxName: 'VAT 14%',
              rateBasisPoints: 1400,
              taxBase: 9000,
              taxAmount: 1260
            }
          ]
        }
      ]
    });

    expect(doc.id).toBeDefined();
    expect(doc.status).toBe('PENDING');

    // 3. Enqueue outbox event
    const outboxId = fiscalRepo.enqueueFiscalSubmission(doc.id, saleId);
    expect(outboxId).toBeDefined();

    // Verify outbox record
    const pendingEvents = fiscalRepo.getPendingFiscalOutboxEvents();
    expect(pendingEvents.length).toBe(1);
    expect(pendingEvents[0].aggregate_id).toBe(doc.id);
    expect(pendingEvents[0].event_type).toBe('FISCAL_SUBMIT');
    expect(pendingEvents[0].status).toBe('PENDING');
  });

  it('processes outbox queue asynchronously and transitions document to ACCEPTED', async () => {
    // Create doc and enqueue
    const saleId = 'sale_test_02';
    connection.rawDb.prepare(`
      INSERT INTO sales (
        id, organization_id, branch_id, device_id, user_id, request_id,
        document_number, sale_type, status, subtotal, discount_total,
        tax_total, grand_total, rounding_mode, rounding_delta, business_date,
        receipt_profile_snapshot, created_at, created_by
      ) VALUES (
        ?, ?, ?, 'dev_1', 'usr_1', 'req_02',
        'INV-0002', 'SALE', 'CLOSED', 5000, 0,
        700, 5700, 'HALF_UP', 0, '2026-10-07',
        '{}', ?, 'usr_1'
      )
    `).run(saleId, orgId, branchId, now);

    connection.rawDb.prepare(`
      INSERT INTO sale_items (
        id, sale_id, line_number, variant_id, packaging_id, product_name_snapshot, variant_name_snapshot,
        sku_snapshot, barcode_snapshot, unit_id_snapshot, unit_name_snapshot, quantity, quantity_in_base_units,
        unit_price, gross_line_amount, discount_amount, taxable_amount, tax_total, line_total, created_at
      ) VALUES (
        'item_2', ?, 1, 'var_1', 'pkg_1', 'Egyptian Rice 1kg', 'Default',
        'SKU-002', '111222333', 'u_piece', 'Piece', 1, 1,
        5000, 5000, 0, 5000, 700, 5700, ?
      )
    `).run(saleId, now);

    const doc = fiscalRepo.createFiscalDocument({
      organizationId: orgId,
      branchId,
      saleId,
      channel: 'E_RECEIPT',
      documentKind: 'SALE',
      sellerSnapshot: { headerText: 'Test Store' },
      buyerSnapshot: { customerType: 'B2C' },
      subtotal: 5000,
      discountTotal: 0,
      taxTotal: 700,
      grandTotal: 5700,
      roundingMode: 'HALF_UP',
      roundingDelta: 0,
      items: [
        {
          saleItemId: 'item_2',
          lineNumber: 1,
          productCode: 'SKU-002',
          productName: 'Egyptian Rice 1kg',
          unitCode: 'BAG',
          quantity: 1,
          unitPrice: 5000,
          discountAmount: 0,
          netAmount: 5000,
          taxAmount: 700,
          grossAmount: 5700
        }
      ]
    });

    fiscalRepo.enqueueFiscalSubmission(doc.id, saleId);

    // Process outbox
    const batchResult = await fiscalService.processOutbox(10);
    expect(batchResult.processed).toBe(1);
    expect(batchResult.succeeded).toBe(1);
    expect(batchResult.failed).toBe(0);

    // Verify document updated to ACCEPTED
    const updatedDoc = fiscalRepo.getById(doc.id)!;
    expect(updatedDoc.status).toBe('ACCEPTED');
    expect(updatedDoc.authority_document_number).toMatch(/^MOCK-REC-/);
    expect(updatedDoc.accepted_at).toBeDefined();

    // Verify fiscal submission recorded
    const submissions = fiscalRepo.getSubmissions(doc.id);
    expect(submissions.length).toBe(1);
    expect(submissions[0].attempt_number).toBe(1);
    expect(submissions[0].status).toBe('SUCCEEDED');
    expect(submissions[0].transport_status_code).toBe(200);

    // Verify outbox queue stats
    const stats = fiscalService.getQueueStats(orgId);
    expect(stats.pendingCount).toBe(0);
    expect(stats.succeededCount).toBe(1);
  });

  it('handles transient errors with exponential backoff and leaves sale intact', async () => {
    // Configure transient error on mock adapter
    mockAdapter.simulateTransientError = true;

    const saleId = 'sale_test_03';
    connection.rawDb.prepare(`
      INSERT INTO sales (
        id, organization_id, branch_id, device_id, user_id, request_id,
        document_number, sale_type, status, subtotal, discount_total,
        tax_total, grand_total, rounding_mode, rounding_delta, business_date,
        receipt_profile_snapshot, created_at, created_by
      ) VALUES (
        ?, ?, ?, 'dev_1', 'usr_1', 'req_03',
        'INV-0003', 'SALE', 'CLOSED', 5000, 0,
        700, 5700, 'HALF_UP', 0, '2026-10-07',
        '{}', ?, 'usr_1'
      )
    `).run(saleId, orgId, branchId, now);

    connection.rawDb.prepare(`
      INSERT INTO sale_items (
        id, sale_id, line_number, variant_id, packaging_id, product_name_snapshot, variant_name_snapshot,
        sku_snapshot, barcode_snapshot, unit_id_snapshot, unit_name_snapshot, quantity, quantity_in_base_units,
        unit_price, gross_line_amount, discount_amount, taxable_amount, tax_total, line_total, created_at
      ) VALUES (
        'item_3', ?, 1, 'var_1', 'pkg_1', 'Biscuits', 'Default',
        'SKU-003', '111222333', 'u_piece', 'Piece', 1, 1,
        5000, 5000, 0, 5000, 700, 5700, ?
      )
    `).run(saleId, now);

    const doc = fiscalRepo.createFiscalDocument({
      organizationId: orgId,
      branchId,
      saleId,
      channel: 'E_RECEIPT',
      documentKind: 'SALE',
      sellerSnapshot: {},
      buyerSnapshot: {},
      subtotal: 5000,
      discountTotal: 0,
      taxTotal: 700,
      grandTotal: 5700,
      roundingMode: 'HALF_UP',
      roundingDelta: 0,
      items: [
        {
          saleItemId: 'item_3',
          lineNumber: 1,
          productName: 'Biscuits',
          unitCode: 'PC',
          quantity: 1,
          unitPrice: 5000,
          discountAmount: 0,
          netAmount: 5000,
          taxAmount: 700,
          grossAmount: 5700
        }
      ]
    });

    fiscalRepo.enqueueFiscalSubmission(doc.id, saleId);

    // Attempt processing with network downtime
    const batchResult = await fiscalService.processOutbox(10);
    expect(batchResult.processed).toBe(1);
    expect(batchResult.failed).toBe(1);

    // Verify submission recorded as FAILED
    const submissions = fiscalRepo.getSubmissions(doc.id);
    expect(submissions.length).toBe(1);
    expect(submissions[0].status).toBe('FAILED');
    expect(submissions[0].error_code).toBe('SERVICE_UNAVAILABLE');

    // Document remains in PENDING for future retry
    const docAfterFail = fiscalRepo.getById(doc.id)!;
    expect(docAfterFail.status).toBe('PENDING');

    // CRITICAL ISOLATION CHECK (Architecture §26):
    // Core local sale MUST NOT be rolled back or modified
    const localSale = connection.rawDb.prepare('SELECT status FROM sales WHERE id = ?').get(saleId) as any;
    expect(localSale.status).toBe('CLOSED');
  });

  it('allows manual retry from Admin and completes upon recovery', async () => {
    // 1. Create doc that failed
    const saleId = 'sale_test_04';
    connection.rawDb.prepare(`
      INSERT INTO sales (
        id, organization_id, branch_id, device_id, user_id, request_id,
        document_number, sale_type, status, subtotal, discount_total,
        tax_total, grand_total, rounding_mode, rounding_delta, business_date,
        receipt_profile_snapshot, created_at, created_by
      ) VALUES (
        ?, ?, ?, 'dev_1', 'usr_1', 'req_04',
        'INV-0004', 'SALE', 'CLOSED', 1000, 0,
        140, 1140, 'HALF_UP', 0, '2026-10-07',
        '{}', ?, 'usr_1'
      )
    `).run(saleId, orgId, branchId, now);

    connection.rawDb.prepare(`
      INSERT INTO sale_items (
        id, sale_id, line_number, variant_id, packaging_id, product_name_snapshot, variant_name_snapshot,
        sku_snapshot, barcode_snapshot, unit_id_snapshot, unit_name_snapshot, quantity, quantity_in_base_units,
        unit_price, gross_line_amount, discount_amount, taxable_amount, tax_total, line_total, created_at
      ) VALUES (
        'item_4', ?, 1, 'var_1', 'pkg_1', 'Mineral Water', 'Default',
        'SKU-004', '111222333', 'u_piece', 'Piece', 1, 1,
        1000, 1000, 0, 1000, 140, 1140, ?
      )
    `).run(saleId, now);

    const doc = fiscalRepo.createFiscalDocument({
      organizationId: orgId,
      branchId,
      saleId,
      channel: 'E_RECEIPT',
      documentKind: 'SALE',
      sellerSnapshot: {},
      buyerSnapshot: {},
      subtotal: 1000,
      discountTotal: 0,
      taxTotal: 140,
      grandTotal: 1140,
      roundingMode: 'HALF_UP',
      roundingDelta: 0,
      items: [
        {
          saleItemId: 'item_4',
          lineNumber: 1,
          productName: 'Mineral Water',
          unitCode: 'BTL',
          quantity: 1,
          unitPrice: 1000,
          discountAmount: 0,
          netAmount: 1000,
          taxAmount: 140,
          grossAmount: 1140
        }
      ]
    });

    fiscalRepo.enqueueFiscalSubmission(doc.id, saleId);

    // Fail first attempt
    mockAdapter.simulateTransientError = true;
    await fiscalService.processOutbox(10);
    expect(fiscalRepo.getSubmissions(doc.id).length).toBe(1);

    // Gateway recovers
    mockAdapter.simulateTransientError = false;

    // Trigger manual retry
    const retryResult = await fiscalService.retryDocument(doc.id);
    expect(retryResult.success).toBe(true);

    // Document is now ACCEPTED
    const finalDoc = fiscalRepo.getById(doc.id)!;
    expect(finalDoc.status).toBe('ACCEPTED');

    // Has 2 submission attempts: 1 failed, 1 succeeded
    const finalSubmissions = fiscalRepo.getSubmissions(doc.id);
    expect(finalSubmissions.length).toBe(2);
    expect(finalSubmissions[0].status).toBe('FAILED');
    expect(finalSubmissions[1].status).toBe('SUCCEEDED');
  });

  describe('HTTP REST API (/api/v1/fiscal/*)', () => {
    it('GET /api/v1/fiscal/config returns active fiscal settings', async () => {
      const res = await server.inject({
        method: 'GET',
        url: `/api/v1/fiscal/config?organizationId=${orgId}&branchId=${branchId}`,
        headers: { 'x-loopback-secret': testSecret }
      });

      expect(res.statusCode).toBe(200);
      const json = res.json();
      expect(json.config.authorityType).toBe('MOCK');
      expect(json.fiscalMode).toBe('E_RECEIPT');
      expect(json.config.taxpayerRin).toBe('100-200-300');
    });

    it('PUT /api/v1/fiscal/config updates credentials and authority configuration', async () => {
      const res = await server.inject({
        method: 'PUT',
        url: '/api/v1/fiscal/config',
        headers: { 'x-loopback-secret': testSecret },
        payload: {
          organizationId: orgId,
          branchId,
          fiscalMode: 'E_RECEIPT',
          dto: {
            authorityType: 'ETA',
            environment: 'SANDBOX',
            taxpayerRin: '999888777',
            branchCode: 'CAIRO-NORTH',
            posSerialNumber: 'POS-ETA-100',
            maxRetries: 7
          }
        }
      });

      expect(res.statusCode).toBe(200);
      const json = res.json();
      expect(json.success).toBe(true);
      expect(json.config.authorityType).toBe('ETA');
      expect(json.config.environment).toBe('SANDBOX');
      expect(json.config.taxpayerRin).toBe('999888777');
      expect(json.config.maxRetries).toBe(7);
    });

    it('GET /api/v1/fiscal/queue returns real-time queue metrics', async () => {
      const res = await server.inject({
        method: 'GET',
        url: `/api/v1/fiscal/queue?organizationId=${orgId}`,
        headers: { 'x-loopback-secret': testSecret }
      });

      expect(res.statusCode).toBe(200);
      const json = res.json();
      expect(json.stats).toBeDefined();
      expect(typeof json.stats.pendingCount).toBe('number');
      expect(typeof json.stats.succeededCount).toBe('number');
      expect(typeof json.stats.totalDocuments).toBe('number');
    });

    it('GET /api/v1/fiscal/documents lists documents with filtering', async () => {
      const res = await server.inject({
        method: 'GET',
        url: `/api/v1/fiscal/documents?organizationId=${orgId}&status=ALL`,
        headers: { 'x-loopback-secret': testSecret }
      });

      expect(res.statusCode).toBe(200);
      const json = res.json();
      expect(Array.isArray(json.documents)).toBe(true);
      expect(typeof json.total).toBe('number');
    });

    it('POST /api/v1/fiscal/process manually triggers outbox execution', async () => {
      const res = await server.inject({
        method: 'POST',
        url: '/api/v1/fiscal/process',
        headers: { 'x-loopback-secret': testSecret },
        payload: { batchSize: 5 }
      });

      expect(res.statusCode).toBe(200);
      const json = res.json();
      expect(json.success).toBe(true);
      expect(json.result).toBeDefined();
    });
  });
});
