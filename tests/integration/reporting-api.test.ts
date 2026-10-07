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
import { ReportingRepository } from '../../src/infrastructure/repositories/reporting.repository.js';
import { ReportingService } from '../../src/application/reporting/reporting.service.js';
import { createHttpServer } from '../../src/transport/http/server.js';
import { loadAppConfig } from '../../src/core/config/app-config.js';
import { createMockAdminSession } from '../helpers/test-session.js';

describe('Integration: Management Reporting HTTP API (Phase 8)', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let server: FastifyInstance;
  let reportingRepo: ReportingRepository;
  let reportingService: ReportingService;

  const testSecret = 'reporting-test-secret-loopback-999';
  const orgId = 'org_rep_test';
  const branchId = 'br_rep_test';
  const deviceId = 'dev_rep_test';
  const cashierId = 'usr_cashier1';
  const shiftId = 'sh_rep_test_01';
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-reporting-api-'));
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

    // 1. Seed Org, Branch, Device, User
    connection.rawDb.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, currency_code, status, created_at, updated_at)
      VALUES (?, 'Test Org', 'Test Legal', '123456789', 'EGP', 'ACTIVE', ?, ?)
    `).run(orgId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO branches (id, organization_id, code, name, status, created_at, updated_at)
      VALUES (?, ?, 'MAIN', 'Main Branch', 'ACTIVE', ?, ?)
    `).run(branchId, orgId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO devices (id, branch_id, device_code, name, device_type, status, created_at, updated_at)
      VALUES (?, ?, 'POS-01', 'Register 1', 'POS', 'ACTIVE', ?, ?)
    `).run(deviceId, branchId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, pin_hash, status, created_at, updated_at)
      VALUES (?, ?, 'ahmed', 'Ahmed Cashier', 'hash_test', 'ACTIVE', ?, ?)
    `).run(cashierId, orgId, now, now);

    // 2. Seed Payment Methods
    connection.rawDb.prepare(`
      INSERT INTO payment_methods (id, organization_id, code, name, method_type, is_active, created_at, updated_at)
      VALUES
        ('pm_cash', ?, 'CASH', 'Cash Payment', 'CASH', 1, ?, ?),
        ('pm_card', ?, 'CARD', 'Credit Card', 'CARD', 1, ?, ?)
    `).run(orgId, now, now, orgId, now, now);

    // 3. Seed Category, Unit, Tax Category & Component, Product, Variant, Packaging
    connection.rawDb.prepare(`
      INSERT INTO units (id, organization_id, code, name, symbol, dimension, scale, is_system, is_active)
      VALUES ('u_piece', ?, 'PCS', 'Pieces', 'pcs', 'COUNT', 0, 1, 1)
    `).run(orgId);

    connection.rawDb.prepare(`
      INSERT INTO categories (id, organization_id, name, sort_order, is_active, created_at, updated_at)
      VALUES ('cat_groceries', ?, 'Groceries', 0, 1, ?, ?)
    `).run(orgId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO tax_categories (id, organization_id, code, name, is_active, created_at, updated_at)
      VALUES ('tc_std', ?, 'STD', 'Standard Rate', 1, ?, ?)
    `).run(orgId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO tax_components (id, tax_category_id, code, name, rate_basis_points, calculation_order, taxable_base_rule, is_inclusive, is_active)
      VALUES ('tax_vat_14', 'tc_std', 'VAT14', 'Value Added Tax 14%', 1400, 1, 'LINE_BASE', 0, 1)
    `).run();

    connection.rawDb.prepare(`
      INSERT INTO products (id, organization_id, category_id, name, description, is_active, created_at, updated_at)
      VALUES ('prod_olive_oil', ?, 'cat_groceries', 'Extra Virgin Olive Oil 1L', 'Quality Oil', 1, ?, ?)
    `).run(orgId, now, now);

    connection.rawDb.prepare(`
      INSERT INTO product_variants (id, product_id, name, sku, base_unit_id, tax_category_id, negative_stock_policy, track_stock, is_active, created_at, updated_at)
      VALUES ('var_olive_oil', 'prod_olive_oil', '1L Bottle', 'OIL-001', 'u_piece', 'tc_std', 'BLOCK', 1, 1, ?, ?)
    `).run(now, now);

    connection.rawDb.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, barcode, price, is_default, is_active, created_at, updated_at)
      VALUES ('pkg_olive_oil', 'var_olive_oil', 'u_piece', 1, '62210001', 20000, 1, 1, ?, ?)
    `).run(now, now);

    // Stock balance: 50 bottles in stock with average cost of 150.00 EGP (15000 piastres * 1000 = 15,000,000 scaled)
    connection.rawDb.prepare(`
      INSERT INTO stock_balances (id, branch_id, variant_id, quantity_base, average_cost_scaled, updated_at)
      VALUES ('sb_oil', ?, 'var_olive_oil', 50, 15000000, ?)
    `).run(branchId, now);

    // 4. Seed Shift
    connection.rawDb.prepare(`
      INSERT INTO shifts (id, branch_id, device_id, user_id, opening_cash, status, opened_at, business_date, expected_cash, actual_cash, difference, closed_at, closed_by)
      VALUES (?, ?, ?, ?, 100000, 'CLOSED', ?, ?, 145600, 145000, -600, ?, ?)
    `).run(shiftId, branchId, deviceId, cashierId, now, today, now, cashierId);

    // Shift cash movements: opening float (1000.00 EGP) and sale cash (456.00 EGP)
    connection.rawDb.prepare(`
      INSERT INTO cash_movements (id, branch_id, device_id, shift_id, user_id, movement_type, amount, source_type, source_id, notes, created_at, created_by)
      VALUES
        ('cm_open', ?, ?, ?, ?, 'OPENING_FLOAT', 100000, 'SHIFT', ?, 'Opening Float', ?, ?),
        ('cm_sale1', ?, ?, ?, ?, 'SALE', 45600, 'SALE', 'sale_001', 'Cash Sale #1', ?, ?)
    `).run(
      branchId, deviceId, shiftId, cashierId, shiftId, now, cashierId,
      branchId, deviceId, shiftId, cashierId, now, cashierId
    );

    // 5. Seed Sale 1 (Closed Cash Sale)
    // 2 bottles @ 200.00 EGP = 400.00 EGP subtotal, 14% tax = 56.00 EGP, grand_total = 456.00 EGP
    // COGS = 2 * 150.00 = 300.00 EGP (300,000,000 scaled)
    connection.rawDb.prepare(`
      INSERT INTO sales (
        id, organization_id, branch_id, device_id, user_id, shift_id, request_id, document_number,
        sale_type, status, subtotal, discount_total, tax_total, grand_total, rounding_delta,
        business_date, receipt_profile_snapshot, created_at, closed_at, created_by
      ) VALUES (
        'sale_001', ?, ?, ?, ?, ?, 'req_001', 'INV-001',
        'SALE', 'CLOSED', 40000, 0, 5600, 45600, 0,
        ?, '{}', ?, ?, ?
      )
    `).run(orgId, branchId, deviceId, cashierId, shiftId, today, now, now, cashierId);

    connection.rawDb.prepare(`
      INSERT INTO sale_items (
        id, sale_id, line_number, variant_id, packaging_id, product_name_snapshot, variant_name_snapshot,
        sku_snapshot, barcode_snapshot, unit_id_snapshot, unit_name_snapshot, quantity, quantity_in_base_units,
        unit_price, gross_line_amount, discount_amount, taxable_amount, tax_total, line_total,
        cogs_unit_cost_scaled, cogs_total_scaled, created_at
      ) VALUES (
        'item_001', 'sale_001', 1, 'var_olive_oil', 'pkg_olive_oil', 'Extra Virgin Olive Oil 1L', '1L Bottle',
        'OIL-001', '62210001', 'u_piece', 'Pieces', 2, 2,
        20000, 40000, 0, 40000, 5600, 45600,
        15000000, 30000000, ?
      )
    `).run(now);

    connection.rawDb.prepare(`
      INSERT INTO sale_item_taxes (
        id, sale_item_id, tax_component_id, tax_code_snapshot, tax_name_snapshot, rate_basis_points,
        calculation_order, taxable_base_rule, is_inclusive, tax_base, tax_amount, rounding_delta
      ) VALUES (
        'sit_001', 'item_001', 'tax_vat_14', 'VAT14', 'Value Added Tax 14%', 1400,
        1, 'LINE_NET', 0, 40000, 5600, 0
      )
    `).run();

    connection.rawDb.prepare(`
      INSERT INTO payments (
        id, sale_id, payment_method_id, direction, amount_applied, amount_received, change_given,
        net_cash_to_drawer, created_at, created_by
      ) VALUES (
        'pay_001', 'sale_001', 'pm_cash', 'IN', 45600, 50000, 4400,
        45600, ?, ?
      )
    `).run(now, cashierId);

    // 6. Seed Sale 2 (Closed Card Sale)
    // 1 bottle @ 200.00 EGP, 20.00 EGP discount = 180.00 EGP taxable, 14% tax = 25.20 EGP -> round to 25.20
    connection.rawDb.prepare(`
      INSERT INTO sales (
        id, organization_id, branch_id, device_id, user_id, shift_id, request_id, document_number,
        sale_type, status, subtotal, discount_total, tax_total, grand_total, rounding_delta,
        business_date, receipt_profile_snapshot, created_at, closed_at, created_by
      ) VALUES (
        'sale_002', ?, ?, ?, ?, ?, 'req_002', 'INV-002',
        'SALE', 'CLOSED', 20000, 2000, 2520, 20520, 0,
        ?, '{}', ?, ?, ?
      )
    `).run(orgId, branchId, deviceId, cashierId, shiftId, today, now, now, cashierId);

    connection.rawDb.prepare(`
      INSERT INTO sale_items (
        id, sale_id, line_number, variant_id, packaging_id, product_name_snapshot, variant_name_snapshot,
        sku_snapshot, barcode_snapshot, unit_id_snapshot, unit_name_snapshot, quantity, quantity_in_base_units,
        unit_price, gross_line_amount, discount_amount, taxable_amount, tax_total, line_total,
        cogs_unit_cost_scaled, cogs_total_scaled, created_at
      ) VALUES (
        'item_002', 'sale_002', 1, 'var_olive_oil', 'pkg_olive_oil', 'Extra Virgin Olive Oil 1L', '1L Bottle',
        'OIL-001', '62210001', 'u_piece', 'Pieces', 1, 1,
        20000, 20000, 2000, 18000, 2520, 20520,
        15000000, 15000000, ?
      )
    `).run(now);

    connection.rawDb.prepare(`
      INSERT INTO sale_item_taxes (
        id, sale_item_id, tax_component_id, tax_code_snapshot, tax_name_snapshot, rate_basis_points,
        calculation_order, taxable_base_rule, is_inclusive, tax_base, tax_amount, rounding_delta
      ) VALUES (
        'sit_002', 'item_002', 'tax_vat_14', 'VAT14', 'Value Added Tax 14%', 1400,
        1, 'LINE_NET', 0, 18000, 2520, 0
      )
    `).run();

    connection.rawDb.prepare(`
      INSERT INTO payments (
        id, sale_id, payment_method_id, direction, amount_applied, amount_received, change_given,
        net_cash_to_drawer, reference_number, created_at, created_by
      ) VALUES (
        'pay_002', 'sale_002', 'pm_card', 'IN', 20520, 20520, 0,
        0, 'AUTH_998877', ?, ?
      )
    `).run(now, cashierId);

    // Initialize Reporting
    reportingRepo = new ReportingRepository(connection.rawDb);
    reportingService = new ReportingService(reportingRepo);

    const healthCheckService = new HealthCheckService(connection, migrationRunner, config);
    const persistenceTestService = new PersistenceTestService(connection);
    const devicePairingManager = new DevicePairingManager(connection.rawDb);

    server = createHttpServer({
      config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager,
      reportingService,
      mockSession: createMockAdminSession('usr_admin_report', orgId)
    });
  });

  afterEach(async () => {
    if (server) await server.close();
    if (connection) connection.close();
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('1. GET /api/v1/reports/sales-summary returns correct sales totals and ATV', async () => {
    const res = await server.inject({
      method: 'GET',
      url: `/api/v1/reports/sales-summary?organizationId=${orgId}&startDate=${today}&endDate=${today}`,
      headers: {
        'x-loopback-secret': testSecret
      }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.report).toBeDefined();
    expect(body.report.totals.transactionCount).toBe(2);
    // Subtotal 400 + 200 = 600.00 EGP (60000 minor)
    expect(body.report.totals.subtotalMinor).toBe(60000);
    // Discounts = 20.00 EGP (2000 minor)
    expect(body.report.totals.discountTotalMinor).toBe(2000);
    // Grand total = 45600 + 20520 = 66120
    expect(body.report.totals.grandTotalMinor).toBe(66120);
    // Total tax = 5600 + 2520 = 8120 minor (81.20 EGP)
    expect(body.report.totals.taxTotalMinor).toBe(8120);
    // ATV = 66120 / 2 = 33060 minor
    expect(body.report.totals.averageTransactionValueMinor).toBe(33060);
    expect(body.report.daily.length).toBe(1);
    expect(body.report.daily[0].date).toBe(today);
  });

  it('2. GET /api/v1/reports/payment-methods returns correct breakdown and percentages', async () => {
    const res = await server.inject({
      method: 'GET',
      url: `/api/v1/reports/payment-methods?organizationId=${orgId}&startDate=${today}&endDate=${today}`,
      headers: {
        'x-loopback-secret': testSecret
      }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    // Total payments: 45600 + 20520 = 66120
    expect(body.report.totalInMinor).toBe(66120);
    expect(body.report.netTotalMinor).toBe(66120);
    expect(body.report.methods.length).toBe(2);

    const cashMethod = body.report.methods.find((m: any) => m.name === 'Cash Payment');
    expect(cashMethod).toBeDefined();
    expect(cashMethod.totalInMinor).toBe(45600);
    expect(cashMethod.percentage).toBeCloseTo((45600 / 66120) * 100, 1);
  });

  it('3. GET /api/v1/reports/cashier-sales returns cashier performance', async () => {
    const res = await server.inject({
      method: 'GET',
      url: `/api/v1/reports/cashier-sales?organizationId=${orgId}&startDate=${today}&endDate=${today}`,
      headers: {
        'x-loopback-secret': testSecret
      }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.report.cashiers.length).toBe(1);
    expect(body.report.cashiers[0].displayName).toBe('Ahmed Cashier');
    expect(body.report.cashiers[0].transactionCount).toBe(2);
    expect(body.report.cashiers[0].grandTotalMinor).toBe(66120);
  });

  it('4. GET /api/v1/reports/shifts and shifts/:id returns drawer variance and movements', async () => {
    const listRes = await server.inject({
      method: 'GET',
      url: `/api/v1/reports/shifts?organizationId=${orgId}`,
      headers: {
        'x-loopback-secret': testSecret
      }
    });

    expect(listRes.statusCode).toBe(200);
    const listBody = JSON.parse(listRes.body);
    expect(listBody.shifts.length).toBe(1);
    const s = listBody.shifts[0];
    expect(s.shiftId).toBe(shiftId);
    expect(s.openingCashMinor).toBe(100000);
    expect(s.expectedCashMinor).toBe(145600);
    expect(s.actualCashMinor).toBe(145000);
    expect(s.differenceMinor).toBe(-600);

    // Detail endpoint
    const detailRes = await server.inject({
      method: 'GET',
      url: `/api/v1/reports/shifts/${shiftId}?organizationId=${orgId}`,
      headers: {
        'x-loopback-secret': testSecret
      }
    });

    expect(detailRes.statusCode).toBe(200);
    const detailBody = JSON.parse(detailRes.body);
    expect(detailBody.detail.shift.shiftId).toBe(shiftId);
    expect(detailBody.detail.movements.length).toBe(2);
  });

  it('5. GET /api/v1/reports/inventory returns current stock, valuation, and reorder alerts', async () => {
    const res = await server.inject({
      method: 'GET',
      url: `/api/v1/reports/inventory?organizationId=${orgId}`,
      headers: {
        'x-loopback-secret': testSecret
      }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.report.summary.totalItems).toBe(1);
    // 50 bottles * 150.00 EGP = 7,500.00 EGP (750,000 minor units)
    expect(body.report.summary.totalValuationMinor).toBe(750000);
    expect(body.report.items[0].sku).toBe('OIL-001');
    expect(body.report.items[0].quantityBase).toBe(50);
    expect(body.report.items[0].averageUnitCostMinor).toBe(15000); // 150.00 EGP
    expect(body.report.items[0].totalValuationMinor).toBe(750000);
  });

  it('6. GET /api/v1/reports/tax-summary returns VAT breakdown', async () => {
    const res = await server.inject({
      method: 'GET',
      url: `/api/v1/reports/tax-summary?organizationId=${orgId}&startDate=${today}&endDate=${today}`,
      headers: {
        'x-loopback-secret': testSecret
      }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.report.taxes.length).toBe(1);
    expect(body.report.taxes[0].ratePercent).toBe(14);
    // Total taxable: 40000 + 18000 = 58000
    expect(body.report.taxes[0].saleTaxBaseMinor).toBe(58000);
    // Total tax: 5600 + 2520 = 8120
    expect(body.report.taxes[0].saleTaxAmountMinor).toBe(8120);
    expect(body.report.overall.totalTaxAmountMinor).toBe(8120);
  });

  it('7. GET /api/v1/reports/gross-profit returns WAC COGS and margin percentages', async () => {
    const res = await server.inject({
      method: 'GET',
      url: `/api/v1/reports/gross-profit?organizationId=${orgId}&startDate=${today}&endDate=${today}`,
      headers: {
        'x-loopback-secret': testSecret
      }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    // Net sales: 580.00 EGP (58000 minor)
    expect(body.report.overall.netRevenueMinor).toBe(58000);
    // Total COGS: 3 bottles @ 150.00 = 450.00 EGP (45000 minor)
    expect(body.report.overall.totalCogsMinor).toBe(45000);
    // Gross profit: 58000 - 45000 = 13000 minor (130.00 EGP)
    expect(body.report.overall.grossProfitMinor).toBe(13000);
    // Profit margin: (13000 / 58000) * 100 = ~22.4%
    expect(body.report.overall.marginPercent).toBeCloseTo(22.41, 1);

    expect(body.report.items.length).toBe(1);
    expect(body.report.items[0].sku).toBe('OIL-001');
    expect(body.report.items[0].grossProfitMinor).toBe(13000);
  });
});
