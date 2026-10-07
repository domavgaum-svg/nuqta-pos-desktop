import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { SaleService } from '../../src/application/sales/sale.service.js';
import { InventoryService } from '../../src/application/inventory/inventory.service.js';
import { PurchasingService } from '../../src/application/purchasing/purchasing.service.js';
import { CatalogRepository } from '../../src/infrastructure/repositories/catalog.repository.js';
import { ShiftRepository } from '../../src/infrastructure/repositories/shift.repository.js';
import { OrganizationRepository } from '../../src/infrastructure/repositories/organization.repository.js';
import { SaleRepository } from '../../src/infrastructure/repositories/sale.repository.js';
import { SequenceRepository } from '../../src/infrastructure/repositories/sequence.repository.js';
import { InventoryRepository } from '../../src/infrastructure/repositories/inventory.repository.js';
import { FiscalRepository } from '../../src/infrastructure/repositories/fiscal.repository.js';
import { AuditRepository } from '../../src/infrastructure/repositories/audit.repository.js';
import { IdempotencyRepository } from '../../src/infrastructure/repositories/idempotency.repository.js';
import { PurchasingRepository } from '../../src/infrastructure/repositories/purchasing.repository.js';
import { CustomerRepository } from '../../src/infrastructure/repositories/customer.repository.js';
import { StockAuditRepository } from '../../src/infrastructure/repositories/stock-audit.repository.js';
import { SupplierRepository } from '../../src/infrastructure/repositories/supplier.repository.js';
import { Money } from '../../src/domain/common/money.js';
import { Quantity } from '../../src/domain/common/quantity.js';
import { generateUuid } from '../../src/domain/common/id.js';

describe('Architecture Section 5 Rule 3: Enforce BEGIN IMMEDIATE on ALL Write Paths', () => {
  let tempDir: string;
  let dbPath: string;
  let dbConn: DatabaseConnection;
  let rawDb: Database.Database;

  const orgId = generateUuid();
  const branchId = generateUuid();
  const userId = generateUuid();
  const deviceId = generateUuid();
  let shiftId: string;
  const pkgId = generateUuid();
  const variantId = generateUuid();
  const productId = generateUuid();
  const paymentMethodId = generateUuid();

  let transactionCalls: Array<{ mode: 'IMMEDIATE' | 'DEFERRED' | 'EXCLUSIVE'; stack?: string }> = [];

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-immediate-tx-test-'));
    dbPath = path.join(tempDir, 'pos.db');
    dbConn = new DatabaseConnection(dbPath);
    dbConn.initialize();
    rawDb = dbConn.rawDb;

    const runner = new MigrationRunner(rawDb, allMigrations);
    runner.runPendingMigrations();

    const now = new Date().toISOString();

    rawDb.prepare(`
      INSERT INTO organizations (id, name, created_at, updated_at)
      VALUES (?, 'Immediate Tx Org', ?, ?)
    `).run(orgId, now, now);

    rawDb.prepare(`
      INSERT INTO branches (id, organization_id, code, name, created_at, updated_at)
      VALUES (?, ?, 'MAIN', 'Main', ?, ?)
    `).run(branchId, orgId, now, now);

    rawDb.prepare(`
      INSERT INTO devices (id, branch_id, device_code, name, device_type, created_at, updated_at)
      VALUES (?, ?, 'DEV-01', 'Host POS', 'HOST', ?, ?)
    `).run(deviceId, branchId, now, now);

    rawDb.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, created_at, updated_at)
      VALUES (?, ?, 'cashier1', 'Cashier', ?, ?)
    `).run(userId, orgId, now, now);

    rawDb.prepare(`
      INSERT INTO payment_methods (id, organization_id, code, name, method_type, is_active, created_at, updated_at)
      VALUES (?, ?, 'CASH', 'Cash', 'CASH', 1, ?, ?)
    `).run(paymentMethodId, orgId, now, now);

    rawDb.prepare(`
      INSERT INTO categories (id, organization_id, name, created_at, updated_at)
      VALUES ('cat1', ?, 'Test Cat', ?, ?)
    `).run(orgId, now, now);

    rawDb.prepare(`
      INSERT INTO products (id, organization_id, category_id, name, created_at, updated_at)
      VALUES (?, ?, 'cat1', 'Test Product', ?, ?)
    `).run(productId, orgId, now, now);

    rawDb.prepare(`
      INSERT INTO product_variants (id, product_id, name, base_unit_id, sku, track_stock, created_at, updated_at)
      VALUES (?, ?, 'Standard', 'u_sys_piece', 'TEST-SKU', 1, ?, ?)
    `).run(variantId, productId, now, now);

    rawDb.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, is_default, price, created_at, updated_at)
      VALUES (?, ?, 'u_sys_piece', 1, 1, 1000, ?, ?)
    `).run(pkgId, variantId, now, now);

    // Initial stock
    rawDb.prepare(`
      INSERT INTO stock_balances (id, branch_id, variant_id, quantity_base, updated_at)
      VALUES ('bal_1', ?, ?, 500, ?)
    `).run(branchId, variantId, now);

    // Instrument rawDb.transaction to intercept and record transaction invocation mode
    transactionCalls = [];
    const originalTransaction = rawDb.transaction.bind(rawDb);
    (rawDb as any).transaction = function (fn: any) {
      const realTx = originalTransaction(fn);
      const spiedTx = function (...args: any[]) {
        transactionCalls.push({ mode: 'DEFERRED', stack: new Error().stack });
        return realTx(...args);
      };
      spiedTx.immediate = function (...args: any[]) {
        transactionCalls.push({ mode: 'IMMEDIATE' });
        return realTx.immediate(...args);
      };
      spiedTx.deferred = function (...args: any[]) {
        transactionCalls.push({ mode: 'DEFERRED', stack: new Error().stack });
        return realTx.deferred(...args);
      };
      spiedTx.exclusive = function (...args: any[]) {
        transactionCalls.push({ mode: 'EXCLUSIVE' });
        return realTx.exclusive(...args);
      };
      return spiedTx;
    };
  });

  afterEach(() => {
    dbConn.close();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  function assertOnlyImmediateTransactions(operationName: string) {
    expect(transactionCalls.length, `${operationName} must execute at least one transaction`).toBeGreaterThan(0);
    const deferredCalls = transactionCalls.filter(t => t.mode === 'DEFERRED');
    if (deferredCalls.length > 0) {
      throw new Error(
        `FAIL: ${operationName} executed ${deferredCalls.length} DEFERRED transaction(s)! Architecture Section 5 Rule 3 mandates BEGIN IMMEDIATE for all write paths.\nStack trace:\n${deferredCalls[0].stack}`
      );
    }
  }

  it('negative check: detects and fails when a deferred transaction is executed', () => {
    const dummyTx = rawDb.transaction(() => 42);
    dummyTx(); // Defaults to deferred in standard better-sqlite3

    const deferredCalls = transactionCalls.filter(t => t.mode === 'DEFERRED');
    expect(deferredCalls.length).toBe(1);
    expect(() => assertOnlyImmediateTransactions('dummyDeferredTest')).toThrow(/DEFERRED transaction/);
  });

  it('verifies ShiftRepository.openShift uses BEGIN IMMEDIATE', () => {
    transactionCalls = [];
    const shiftRepo = new ShiftRepository(rawDb);
    const shift = shiftRepo.openShift({
      branchId,
      deviceId,
      userId,
      openingCash: new Money(5000),
      businessDate: '2026-10-07'
    });
    shiftId = shift.id;

    assertOnlyImmediateTransactions('ShiftRepository.openShift');
  });

  it('verifies ShiftRepository.recordCashMovement uses BEGIN IMMEDIATE', () => {
    // Open a shift first without recording tracking
    const shiftRepo = new ShiftRepository(rawDb);
    const shift = shiftRepo.openShift({
      branchId,
      deviceId,
      userId,
      openingCash: new Money(5000),
      businessDate: '2026-10-07'
    });
    shiftId = shift.id;

    transactionCalls = [];
    shiftRepo.recordCashMovement({
      branchId,
      deviceId,
      shiftId,
      userId,
      movementType: 'CASH_IN',
      amount: new Money(2000),
      notes: 'Petty cash deposit',
      createdBy: userId
    });

    assertOnlyImmediateTransactions('ShiftRepository.recordCashMovement');
  });

  it('verifies ShiftRepository.closeShift uses BEGIN IMMEDIATE', () => {
    const shiftRepo = new ShiftRepository(rawDb);
    const shift = shiftRepo.openShift({
      branchId,
      deviceId,
      userId,
      openingCash: new Money(5000),
      businessDate: '2026-10-07'
    });
    shiftId = shift.id;

    transactionCalls = [];
    shiftRepo.closeShift({
      shiftId,
      actualCash: new Money(5000),
      closedBy: userId
    });

    assertOnlyImmediateTransactions('ShiftRepository.closeShift');
  });

  it('verifies SaleService.completeSale uses BEGIN IMMEDIATE', () => {
    const shiftRepo = new ShiftRepository(rawDb);
    const shift = shiftRepo.openShift({
      branchId,
      deviceId,
      userId,
      openingCash: new Money(5000),
      businessDate: '2026-10-07'
    });
    shiftId = shift.id;

    const saleService = new SaleService(
      rawDb,
      new CatalogRepository(rawDb),
      new InventoryRepository(rawDb),
      shiftRepo,
      new SaleRepository(rawDb),
      new SequenceRepository(rawDb),
      new FiscalRepository(rawDb),
      new IdempotencyRepository(rawDb),
      new AuditRepository(rawDb),
      new OrganizationRepository(rawDb)
    );

    transactionCalls = [];
    saleService.completeSale({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      items: [{ packagingId: pkgId, quantitySelling: 1 }],
      payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 2000 }]
    });

    assertOnlyImmediateTransactions('SaleService.completeSale');
  });

  it('verifies SaleService.processReturn uses BEGIN IMMEDIATE', () => {
    const shiftRepo = new ShiftRepository(rawDb);
    const shift = shiftRepo.openShift({
      branchId,
      deviceId,
      userId,
      openingCash: new Money(5000),
      businessDate: '2026-10-07'
    });
    shiftId = shift.id;

    const saleService = new SaleService(
      rawDb,
      new CatalogRepository(rawDb),
      new InventoryRepository(rawDb),
      shiftRepo,
      new SaleRepository(rawDb),
      new SequenceRepository(rawDb),
      new FiscalRepository(rawDb),
      new IdempotencyRepository(rawDb),
      new AuditRepository(rawDb),
      new OrganizationRepository(rawDb)
    );

    const completed = saleService.completeSale({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      items: [{ packagingId: pkgId, quantitySelling: 1 }],
      payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 2000 }]
    });

    transactionCalls = [];
    saleService.processReturn({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      originalSaleId: completed.sale.id,
      items: [{ originalSaleItemId: completed.items[0].id, quantityReturn: 1 }],
      refundPayments: [{ paymentMethodId, amountAppliedMinor: 1000 }]
    });

    assertOnlyImmediateTransactions('SaleService.processReturn');
  });

  it('verifies SaleService.voidSale uses BEGIN IMMEDIATE', () => {
    const shiftRepo = new ShiftRepository(rawDb);
    const shift = shiftRepo.openShift({
      branchId,
      deviceId,
      userId,
      openingCash: new Money(5000),
      businessDate: '2026-10-07'
    });
    shiftId = shift.id;

    const saleService = new SaleService(
      rawDb,
      new CatalogRepository(rawDb),
      new InventoryRepository(rawDb),
      shiftRepo,
      new SaleRepository(rawDb),
      new SequenceRepository(rawDb),
      new FiscalRepository(rawDb),
      new IdempotencyRepository(rawDb),
      new AuditRepository(rawDb),
      new OrganizationRepository(rawDb)
    );

    const completed = saleService.completeSale({
      requestId: generateUuid(),
      organizationId: orgId,
      branchId,
      deviceId,
      userId,
      shiftId,
      items: [{ packagingId: pkgId, quantitySelling: 1 }],
      payments: [{ paymentMethodId, amountAppliedMinor: 1000, amountReceivedMinor: 2000 }]
    });

    transactionCalls = [];
    saleService.voidSale({
      requestId: generateUuid(),
      saleId: completed.sale.id,
      userId,
      deviceId,
      reason: 'Customer cancelled transaction'
    });

    assertOnlyImmediateTransactions('SaleService.voidSale');
  });

  it('verifies InventoryService.adjustStock uses BEGIN IMMEDIATE', () => {
    const invRepo = new InventoryRepository(rawDb);
    const auditRepo = new StockAuditRepository(rawDb);
    const invService = new InventoryService(invRepo, auditRepo, rawDb);

    transactionCalls = [];
    invService.adjustStock({
      organizationId: orgId,
      branchId,
      variantId,
      quantityBase: Quantity.fromScaled(10, 0),
      reason: 'CYCLE_COUNT',
      createdBy: userId
    });

    assertOnlyImmediateTransactions('InventoryService.adjustStock');
  });

  it('verifies PurchasingRepository.createPurchase and PurchasingService.receivePurchaseOrder use BEGIN IMMEDIATE', () => {
    const suppRepo = new SupplierRepository(rawDb);
    const suppId = generateUuid();
    const now = new Date().toISOString();

    suppRepo.create({
      id: suppId,
      organization_id: orgId,
      name: 'Immediate Supplier Co',
      contact_name: 'Manager',
      phone: '01000000000',
      email: 'supp@test.com',
      tax_number: '111-222',
      address: 'Cairo',
      is_active: 1,
      created_at: now,
      updated_at: now
    });

    const purRepo = new PurchasingRepository(rawDb);
    const invRepo = new InventoryRepository(rawDb);
    const purService = new PurchasingService(rawDb, purRepo, invRepo);

    const purchaseId = generateUuid();
    const purchaseItemId = generateUuid();

    transactionCalls = [];
    purRepo.createPurchase(
      {
        id: purchaseId,
        organization_id: orgId,
        branch_id: branchId,
        supplier_id: suppId,
        purchase_number: 'PO-IMMED-01',
        supplier_invoice_number: 'INV-S-01',
        status: 'ORDERED',
        subtotal: 10000,
        tax_total: 1400,
        grand_total: 11400,
        notes: null,
        ordered_at: now,
        received_at: null,
        created_at: now,
        updated_at: now,
        created_by: userId,
        received_by: null
      },
      [
        {
          id: purchaseItemId,
          purchase_id: purchaseId,
          variant_id: variantId,
          packaging_id: pkgId,
          quantity_ordered: 10,
          quantity_received: 0,
          unit_cost_minor: 1000,
          total_cost_minor: 10000,
          tax_rate_basis_points: 1400,
          tax_amount_minor: 1400,
          created_at: now
        }
      ]
    );

    assertOnlyImmediateTransactions('PurchasingRepository.createPurchase');

    transactionCalls = [];
    purService.receivePurchase({
      purchaseId,
      receivedBy: userId,
      items: [{ variantId, quantityReceived: 10, unitCostMinor: 1000 }]
    });

    assertOnlyImmediateTransactions('PurchasingService.receivePurchase');
  });

  it('verifies InventoryService.reconcileStockCount uses BEGIN IMMEDIATE', () => {
    const invRepo = new InventoryRepository(rawDb);
    const auditRepo = new StockAuditRepository(rawDb);
    const invService = new InventoryService(invRepo, auditRepo, rawDb);

    const stockCountId = generateUuid();
    const countItemId = generateUuid();
    const now = new Date().toISOString();

    auditRepo.createStockCount(
      {
        id: stockCountId,
        organization_id: orgId,
        branch_id: branchId,
        count_number: 'CNT-001',
        status: 'IN_PROGRESS',
        notes: 'Monthly audit',
        created_at: now,
        updated_at: now,
        created_by: userId,
        reconciled_at: null,
        reconciled_by: null
      },
      [
        {
          id: countItemId,
          stock_count_id: stockCountId,
          variant_id: variantId,
          expected_quantity_base: 500,
          counted_quantity_base: 550,
          discrepancy_base: 50,
          notes: null,
          created_at: now,
          updated_at: now
        }
      ]
    );

    transactionCalls = [];
    invService.reconcileStockCount({
      stockCountId,
      reconciledBy: userId
    });

    assertOnlyImmediateTransactions('InventoryService.reconcileStockCount');
  });

  it('verifies CustomerRepository.recordLedgerEntry uses BEGIN IMMEDIATE', () => {
    const custRepo = new CustomerRepository(rawDb);
    const now = new Date().toISOString();
    const custId = generateUuid();

    rawDb.prepare(`
      INSERT INTO customers (id, organization_id, name, phone, current_balance, credit_limit, allow_credit, is_active, created_at, updated_at)
      VALUES (?, ?, 'Test Customer', '01012345678', 0, 500000, 1, 1, ?, ?)
    `).run(custId, orgId, now, now);

    transactionCalls = [];
    custRepo.recordLedgerEntry({
      organizationId: orgId,
      customerId: custId,
      entryType: 'SALE_CHARGE',
      direction: 'DEBIT',
      amount: 15000,
      sourceType: 'SALE',
      sourceId: generateUuid()
    });

    assertOnlyImmediateTransactions('CustomerRepository.recordLedgerEntry');
  });
});
