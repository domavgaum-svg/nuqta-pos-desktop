import { describe, it, expect, beforeEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { CatalogRepository } from '../../src/infrastructure/repositories/catalog.repository.js';
import { InventoryRepository } from '../../src/infrastructure/repositories/inventory.repository.js';
import { ShiftRepository } from '../../src/infrastructure/repositories/shift.repository.js';
import { SaleRepository } from '../../src/infrastructure/repositories/sale.repository.js';
import { SequenceRepository } from '../../src/infrastructure/repositories/sequence.repository.js';
import { FiscalRepository } from '../../src/infrastructure/repositories/fiscal.repository.js';
import { IdempotencyRepository } from '../../src/infrastructure/repositories/idempotency.repository.js';
import { AuditRepository } from '../../src/infrastructure/repositories/audit.repository.js';
import { OrganizationRepository } from '../../src/infrastructure/repositories/organization.repository.js';
import { ShiftService } from '../../src/application/shifts/shift.service.js';
import { SaleService } from '../../src/application/sales/sale.service.js';
import { generateUuid } from '../../src/domain/common/id.js';

describe('Unit: Financial Invariants & Money Safety (Step 1)', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let saleService: SaleService;
  let shiftService: ShiftService;
  let saleRepo: SaleRepository;
  let shiftRepo: ShiftRepository;

  const orgId = 'org_' + generateUuid();
  const branchId = 'br_' + generateUuid();
  const deviceId = 'dev_' + generateUuid();
  const userId = 'usr_' + generateUuid();
  const shiftId = 'shf_' + generateUuid();
  const packagingId = 'pkg_juice';
  const cashMethodId = 'pm_cash';
  const cardMethodId = 'pm_card';

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-fin-inv-'));
    const dbPath = path.join(tempDir, 'pos.db');
    process.env.POS_DATA_DIR = tempDir;

    connection = new DatabaseConnection(dbPath);
    connection.initialize();

    const migrationRunner = new MigrationRunner(connection.rawDb, allMigrations);
    migrationRunner.runPendingMigrations();

    const db = connection.rawDb;

    // Seed org, branch, device, user
    db.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, currency_code, fiscal_mode, created_at, updated_at)
      VALUES (?, 'Financial Store', 'Financial LLC', '100-200-300', 'EGP', 'OFF', datetime('now'), datetime('now'))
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
      VALUES (?, ?, 'cashier', 'Cashier User', 'ACTIVE', datetime('now'), datetime('now'))
    `).run(userId, orgId);

    // Payment methods
    db.prepare(`
      INSERT INTO payment_methods (id, organization_id, code, name, method_type, is_active, created_at, updated_at)
      VALUES 
        (?, ?, 'CASH', 'Cash', 'CASH', 1, datetime('now'), datetime('now')),
        (?, ?, 'CARD', 'Credit Card', 'CARD', 1, datetime('now'), datetime('now'))
    `).run(cashMethodId, orgId, cardMethodId, orgId);

    // Tax category & standard VAT 14%
    db.prepare(`
      INSERT INTO tax_categories (id, organization_id, code, name, is_active, created_at, updated_at)
      VALUES ('tc_standard', ?, 'VAT14', 'VAT 14%', 1, datetime('now'), datetime('now'))
    `).run(orgId);

    db.prepare(`
      INSERT INTO tax_components (id, tax_category_id, code, name, rate_basis_points, calculation_order, taxable_base_rule, is_inclusive, is_active)
      VALUES ('tcomp_standard', 'tc_standard', 'VAT14', 'VAT 14%', 1400, 1, 'LINE_BASE', 0, 1)
    `).run();

    // Catalog: Category, Product, Variant, Packaging
    db.prepare(`
      INSERT INTO categories (id, organization_id, name, sort_order, is_active, created_at, updated_at)
      VALUES ('cat_bev', ?, 'Beverages', 1, 1, datetime('now'), datetime('now'))
    `).run(orgId);

    db.prepare(`
      INSERT INTO products (id, organization_id, category_id, name, is_active, created_at, updated_at)
      VALUES ('p_juice', ?, 'cat_bev', 'Mango Juice', 1, datetime('now'), datetime('now'))
    `).run(orgId);

    db.prepare(`
      INSERT INTO product_variants (id, product_id, name, sku, base_unit_id, tax_category_id, negative_stock_policy, track_stock, is_active, created_at, updated_at)
      VALUES ('v_juice', 'p_juice', 'Standard 1L', 'MNG-01', 'u_sys_piece', 'tc_standard', 'ALLOW', 1, 1, datetime('now'), datetime('now'))
    `).run();

    // Price: 50.00 EGP (5000 minor) + 14% VAT (700 minor) = 57.00 EGP (5700 minor) per unit
    db.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, barcode, price, is_default, is_active, created_at, updated_at)
      VALUES (?, 'v_juice', 'u_sys_piece', 1, '6221001001001', 5000, 1, 1, datetime('now'), datetime('now'))
    `).run(packagingId);

    // Initial stock: 100 units
    db.prepare(`
      INSERT INTO stock_balances (id, branch_id, variant_id, quantity_base, average_cost_scaled, updated_at)
      VALUES ('sb_juice', ?, 'v_juice', 100, 25000000, datetime('now'))
    `).run(branchId);

    // Shift: open shift with 500.00 float
    db.prepare(`
      INSERT INTO shifts (id, branch_id, device_id, user_id, opening_cash, status, business_date, opened_at)
      VALUES (?, ?, ?, ?, 50000, 'OPEN', '2026-10-07', datetime('now'))
    `).run(shiftId, branchId, deviceId, userId);

    db.prepare(`
      INSERT INTO cash_movements (id, branch_id, device_id, shift_id, user_id, movement_type, amount, notes, created_by, created_at)
      VALUES ('cm_float', ?, ?, ?, ?, 'OPENING_FLOAT', 50000, 'Opening Float', ?, datetime('now'))
    `).run(branchId, deviceId, shiftId, userId, userId);

    const catalogRepo = new CatalogRepository(db);
    const inventoryRepo = new InventoryRepository(db);
    shiftRepo = new ShiftRepository(db);
    saleRepo = new SaleRepository(db);
    const sequenceRepo = new SequenceRepository(db);
    const fiscalRepo = new FiscalRepository(db);
    const idempotencyRepo = new IdempotencyRepository(db);
    const auditRepo = new AuditRepository(db);
    const orgRepo = new OrganizationRepository(db);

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

    shiftService = new ShiftService(shiftRepo);
  });

  it('ENFORCES: a sale with returns CANNOT be voided', () => {
    // 1. Complete sale of 2 juices paid in cash (2 * 5700 = 11400 minor)
    const sale = saleService.completeSale({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      items: [{ packagingId, quantitySelling: 2 }],
      payments: [{ paymentMethodId: cashMethodId, amountAppliedMinor: 11400 }]
    });

    expect(sale.sale.status).toBe('CLOSED');

    // 2. Return 1 juice (5700 minor)
    const returnSale = saleService.processReturn({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      originalSaleId: sale.sale.id,
      items: [{ originalSaleItemId: sale.items[0].id, quantityReturn: 1 }],
      refundPayments: [{ paymentMethodId: cashMethodId, amountAppliedMinor: 5700 }]
    });

    expect(returnSale.sale.sale_type).toBe('RETURN');

    // 3. Attempt to void the original sale
    expect(() =>
      saleService.voidSale({
        requestId: generateUuid(),
        saleId: sale.sale.id,
        userId,
        deviceId,
        reason: 'Customer cancelled'
      })
    ).toThrow(/sale with returns cannot be voided/i);

    // Verify sale status is still CLOSED
    const checkSale = saleRepo.getSaleWithDetails(sale.sale.id);
    expect(checkSale?.sale.status).toBe('CLOSED');
  });

  it('ENFORCES: a voided sale CANNOT be returned', () => {
    // 1. Complete sale of 1 juice paid in cash (5700 minor)
    const sale = saleService.completeSale({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      items: [{ packagingId, quantitySelling: 1 }],
      payments: [{ paymentMethodId: cashMethodId, amountAppliedMinor: 5700 }]
    });

    // 2. Void the sale
    saleService.voidSale({
      requestId: generateUuid(),
      saleId: sale.sale.id,
      userId,
      deviceId,
      reason: 'Mistake entered'
    });

    const checkSale = saleRepo.getSaleWithDetails(sale.sale.id);
    expect(checkSale?.sale.status).toBe('VOIDED');

    // 3. Attempt to return the voided sale
    expect(() =>
      saleService.processReturn({
        requestId: generateUuid(),
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        originalSaleId: sale.sale.id,
        items: [{ originalSaleItemId: sale.items[0].id, quantityReturn: 1 }],
        refundPayments: [{ paymentMethodId: cashMethodId, amountAppliedMinor: 5700 }]
      })
    ).toThrow(/voided sale cannot be returned/i);
  });

  it('ENFORCES: total returned quantity never exceeds sold quantity', () => {
    // 1. Complete sale of 2 juices
    const sale = saleService.completeSale({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      items: [{ packagingId, quantitySelling: 2 }],
      payments: [{ paymentMethodId: cashMethodId, amountAppliedMinor: 11400 }]
    });

    // 2. Reject zero or negative return quantities
    expect(() =>
      saleService.processReturn({
        requestId: generateUuid(),
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        originalSaleId: sale.sale.id,
        items: [{ originalSaleItemId: sale.items[0].id, quantityReturn: 0 }]
      })
    ).toThrow(/greater than zero/i);

    // 3. Partial return 1 unit (allowed)
    saleService.processReturn({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      originalSaleId: sale.sale.id,
      items: [{ originalSaleItemId: sale.items[0].id, quantityReturn: 1 }]
    });

    // 4. Attempt to return 2 more units (only 1 remaining returnable)
    expect(() =>
      saleService.processReturn({
        requestId: generateUuid(),
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        originalSaleId: sale.sale.id,
        items: [{ originalSaleItemId: sale.items[0].id, quantityReturn: 2 }]
      })
    ).toThrow(/exceeds remaining returnable quantity/i);
  });

  it('ENFORCES: a return on a split-payment sale refunds proportionally and NEVER pays card amounts from cash drawer', () => {
    // 1. Complete split-payment sale: 1 juice (57.00 EGP total = 5700 minor)
    // Paid 20.00 EGP cash (2000 minor) + 37.00 EGP card (3700 minor)
    const sale = saleService.completeSale({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      items: [{ packagingId, quantitySelling: 1 }],
      payments: [
        { paymentMethodId: cashMethodId, amountAppliedMinor: 2000 },
        { paymentMethodId: cardMethodId, amountAppliedMinor: 3700 }
      ]
    });

    // Drawer cash after sale: float (500.00) + cash received (20.00) = 520.00 EGP (52000 minor)
    expect(shiftService.reconstructExpectedCash(shiftId).minorUnits).toBe(52000);

    // 2. Attempt to refund 100% in CASH (5700 minor) -> MUST BE REJECTED!
    expect(() =>
      saleService.processReturn({
        requestId: generateUuid(),
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        originalSaleId: sale.sale.id,
        items: [{ originalSaleItemId: sale.items[0].id, quantityReturn: 1 }],
        refundPayments: [{ paymentMethodId: cashMethodId, amountAppliedMinor: 5700 }]
      })
    ).toThrow(/split-payment sale must refund each payment method proportionally/i);

    // 3. Process return with proportional refund: 2000 cash, 3700 card
    const ret = saleService.processReturn({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      originalSaleId: sale.sale.id,
      items: [{ originalSaleItemId: sale.items[0].id, quantityReturn: 1 }],
      refundPayments: [
        { paymentMethodId: cashMethodId, amountAppliedMinor: 2000 },
        { paymentMethodId: cardMethodId, amountAppliedMinor: 3700 }
      ]
    });

    expect(ret.sale.grand_total).toBe(5700);

    // 4. Verify drawer impact: EXACTLY -20.00 EGP cash!
    // Expected drawer cash is 500.00 EGP (50000 minor).
    // The 37.00 EGP card amount was refunded to card and did NOT hit the cash drawer!
    expect(shiftService.reconstructExpectedCash(shiftId).minorUnits).toBe(50000);
  });

  it('ENFORCES: a return on a 100% card sale NEVER pays cash from cash drawer', () => {
    // 1. Complete 100% card sale (5700 minor)
    const sale = saleService.completeSale({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      items: [{ packagingId, quantitySelling: 1 }],
      payments: [{ paymentMethodId: cardMethodId, amountAppliedMinor: 5700 }]
    });

    // Drawer cash is still just the float (50000 minor)
    expect(shiftService.reconstructExpectedCash(shiftId).minorUnits).toBe(50000);

    // 2. Attempting to refund with cash MUST BE REJECTED
    expect(() =>
      saleService.processReturn({
        requestId: generateUuid(),
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId,
        originalSaleId: sale.sale.id,
        items: [{ originalSaleItemId: sale.items[0].id, quantityReturn: 1 }],
        refundPayments: [{ paymentMethodId: cashMethodId, amountAppliedMinor: 5700 }]
      })
    ).toThrow(/cannot refund card or non-cash payment methods from cash drawer/i);

    // 3. Refunding via card succeeds and drawer cash remains exactly 500.00 EGP
    const ret = saleService.processReturn({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      originalSaleId: sale.sale.id,
      items: [{ originalSaleItemId: sale.items[0].id, quantityReturn: 1 }],
      refundPayments: [{ paymentMethodId: cardMethodId, amountAppliedMinor: 5700 }]
    });

    expect(ret.sale.grand_total).toBe(5700);
    expect(shiftService.reconstructExpectedCash(shiftId).minorUnits).toBe(50000);
  });
});
