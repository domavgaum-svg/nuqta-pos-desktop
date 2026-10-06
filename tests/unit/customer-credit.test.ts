import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { CustomerRepository } from '../../src/infrastructure/repositories/customer.repository.js';
import { ShiftRepository } from '../../src/infrastructure/repositories/shift.repository.js';
import { OrganizationRepository } from '../../src/infrastructure/repositories/organization.repository.js';
import { CustomerService } from '../../src/application/customers/customer.service.js';
import { SaleRepository } from '../../src/infrastructure/repositories/sale.repository.js';
import { SaleService } from '../../src/application/sales/sale.service.js';
import { CatalogRepository } from '../../src/infrastructure/repositories/catalog.repository.js';
import { InventoryRepository } from '../../src/infrastructure/repositories/inventory.repository.js';
import { SequenceRepository } from '../../src/infrastructure/repositories/sequence.repository.js';
import { FiscalRepository } from '../../src/infrastructure/repositories/fiscal.repository.js';
import { IdempotencyRepository } from '../../src/infrastructure/repositories/idempotency.repository.js';
import { AuditRepository } from '../../src/infrastructure/repositories/audit.repository.js';
import { generateUuid } from '../../src/domain/common/id.js';
import { Money } from '../../src/domain/common/money.js';

describe('Unit: Customer, Credit & Immutable Ledger (Phase 6)', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let db: Database.Database;
  let customerRepo: CustomerRepository;
  let shiftRepo: ShiftRepository;
  let orgRepo: OrganizationRepository;
  let customerService: CustomerService;
  let saleRepo: SaleRepository;
  let catalogRepo: CatalogRepository;
  let inventoryRepo: InventoryRepository;
  let sequenceRepo: SequenceRepository;
  let fiscalRepo: FiscalRepository;
  let saleService: SaleService;

  const orgId = 'org_credit_test';
  const branchId = 'br_credit_test';
  const deviceId = 'dev_credit_test';
  const userId = 'usr_credit_test';
  let packagingId: string;
  let openShiftId: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-credit-'));
    const dbPath = path.join(tempDir, 'pos.db');
    connection = new DatabaseConnection(dbPath);
    connection.initialize();
    db = connection.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();

    customerRepo = new CustomerRepository(db);
    shiftRepo = new ShiftRepository(db);
    orgRepo = new OrganizationRepository(db);
    customerService = new CustomerService(customerRepo, orgRepo, shiftRepo);
    saleRepo = new SaleRepository(db);
    catalogRepo = new CatalogRepository(db);
    inventoryRepo = new InventoryRepository(db);
    sequenceRepo = new SequenceRepository(db);
    fiscalRepo = new FiscalRepository(db);
    const idempotencyRepo = new IdempotencyRepository(db);
    const auditRepo = new AuditRepository(db);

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

    const now = new Date().toISOString();

    // Seed Organization
    db.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, created_at, updated_at)
      VALUES (?, 'Credit Test Org', 'Credit Legal Ltd', '300000000000005', ?, ?)
    `).run(orgId, now, now);

    // Seed Branch
    db.prepare(`
      INSERT INTO branches (id, organization_id, code, name, status, created_at, updated_at)
      VALUES (?, ?, 'MAIN', 'Main Store', 'ACTIVE', ?, ?)
    `).run(branchId, orgId, now, now);

    // Seed Device
    db.prepare(`
      INSERT INTO devices (id, branch_id, device_code, name, device_type, status, created_at, updated_at)
      VALUES (?, ?, 'DEV-01', 'Register 1', 'POS', 'ACTIVE', ?, ?)
    `).run(deviceId, branchId, now, now);

    // Seed User
    db.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, pin_hash, status, created_at, updated_at)
      VALUES (?, ?, 'cashier', 'Cashier One', 'hash', 'ACTIVE', ?, ?)
    `).run(userId, orgId, now, now);

    // Seed Payment Methods (pm_cash & pm_credit)
    db.prepare(`
      INSERT OR IGNORE INTO payment_methods (id, organization_id, code, name, method_type, is_active, created_at, updated_at)
      VALUES ('pm_cash', ?, 'CASH', 'Cash', 'CASH', 1, ?, ?),
             ('pm_credit', ?, 'CREDIT', 'Customer Credit', 'CREDIT', 1, ?, ?)
    `).run(orgId, now, now, orgId, now, now);

    // Seed Unit
    const unitId = 'u_piece';
    db.prepare(`
      INSERT INTO units (id, code, name, symbol, dimension, scale, is_system, is_active)
      VALUES (?, 'PCS', 'Piece', 'pc', 'COUNT', 0, 1, 1)
    `).run(unitId);

    // Seed Product & Variant & Packaging
    const prodId = 'prod_widget';
    const varId = 'var_widget';
    packagingId = 'pkg_widget';

    db.prepare(`
      INSERT INTO products (id, organization_id, name, is_active, created_at, updated_at)
      VALUES (?, ?, 'Widget A', 1, ?, ?)
    `).run(prodId, orgId, now, now);

    db.prepare(`
      INSERT INTO product_variants (id, product_id, name, sku, base_unit_id, track_stock, is_active, created_at, updated_at)
      VALUES (?, ?, 'Standard', 'SKU-01', ?, 1, 1, ?, ?)
    `).run(varId, prodId, unitId, now, now);

    db.prepare(`
      INSERT INTO variant_packagings (id, variant_id, unit_id, factor_to_base, barcode, price, is_default, is_active, created_at, updated_at)
      VALUES (?, ?, ?, 1, '123456789012', 5000, 1, 1, ?, ?)
    `).run(packagingId, varId, unitId, now, now);

    // Seed stock balance (100 units)
    db.prepare(`
      INSERT INTO stock_balances (id, branch_id, variant_id, quantity_base, average_cost_scaled, updated_at)
      VALUES (?, ?, ?, 100, 2000, ?)
    `).run(generateUuid(), branchId, varId, now);

    // Open Shift
    const shift = shiftRepo.openShift({
      branchId,
      deviceId,
      userId,
      openingCash: Money.fromMinor(10000),
      businessDate: '2026-10-06'
    });
    openShiftId = shift.id;
  });

  afterEach(() => {
    connection.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  describe('Customer CRUD & Constraints', () => {
    it('creates a customer with credit limit and balance 0', () => {
      const customer = customerService.createCustomer({
        organizationId: orgId,
        name: 'Ahmed Mohamed',
        phone: '01012345678',
        creditLimit: 50000, // 500.00 EGP
        allowCredit: true
      });

      expect(customer.id).toBeDefined();
      expect(customer.name).toBe('Ahmed Mohamed');
      expect(customer.credit_limit).toBe(50000);
      expect(customer.allow_credit).toBe(1);
      expect(customer.current_balance).toBe(0);
      expect(customer.is_active).toBe(1);
    });

    it('updates customer details and credit limits', () => {
      const customer = customerService.createCustomer({
        organizationId: orgId,
        name: 'Mahmoud Ali',
        creditLimit: 10000,
        allowCredit: true
      });

      const updated = customerService.updateCustomer(customer.id, {
        name: 'Mahmoud Ali Updated',
        creditLimit: 25000,
        allowCredit: false
      });

      expect(updated.name).toBe('Mahmoud Ali Updated');
      expect(updated.credit_limit).toBe(25000);
      expect(updated.allow_credit).toBe(0);
    });

    it('lists customers and filters by search query', () => {
      customerService.createCustomer({ organizationId: orgId, name: 'Khaled Omar', phone: '01122334455' });
      customerService.createCustomer({ organizationId: orgId, name: 'Omar Youssef', phone: '01299887766' });

      const all = customerService.listCustomers(orgId);
      expect(all.length).toBe(2);

      const searched = customerService.listCustomers(orgId, { search: '0112233' });
      expect(searched.length).toBe(1);
      expect(searched[0].name).toBe('Khaled Omar');
    });
  });

  describe('Immutable Customer Ledger & Balance Calculation', () => {
    it('records debit and credit ledger entries and updates running balance correctly', () => {
      const customer = customerService.createCustomer({
        organizationId: orgId,
        name: 'Tarek Zaki',
        creditLimit: 100000,
        allowCredit: true
      });

      // 1. Charge sale of 150.00 (15000 minor)
      const { entry: debitEntry } = customerRepo.recordLedgerEntry({
        organizationId: orgId,
        customerId: customer.id,
        entryType: 'SALE_CHARGE',
        direction: 'DEBIT',
        amountMinor: 15000,
        referenceId: 'sale_1',
        description: 'Invoice #1'
      });

      expect(debitEntry.balance_after).toBe(15000);
      let refreshed = customerRepo.getCustomerById(customer.id);
      expect(refreshed?.current_balance).toBe(15000);

      // 2. Partial Payment of 50.00 (5000 minor)
      const { entry: creditEntry } = customerRepo.recordLedgerEntry({
        organizationId: orgId,
        customerId: customer.id,
        entryType: 'PAYMENT',
        direction: 'CREDIT',
        amountMinor: 5000,
        referenceId: 'pay_1',
        description: 'Partial Cash Payment'
      });

      expect(creditEntry.balance_after).toBe(10000);
      refreshed = customerRepo.getCustomerById(customer.id);
      expect(refreshed?.current_balance).toBe(10000);

      // 3. Verify ledger history
      const ledger = customerRepo.getLedger(customer.id);
      expect(ledger.length).toBe(2);
      expect(ledger[0].entry_type).toBe('PAYMENT');
      expect(ledger[1].entry_type).toBe('SALE_CHARGE');
    });

    it('rejects update or delete on customer_ledger via database triggers (IMMUTABILITY)', () => {
      const customer = customerService.createCustomer({
        organizationId: orgId,
        name: 'Sara Nour',
        allowCredit: true
      });

      const { entry } = customerRepo.recordLedgerEntry({
        organizationId: orgId,
        customerId: customer.id,
        entryType: 'SALE_CHARGE',
        direction: 'DEBIT',
        amountMinor: 20000,
        description: 'Credit Sale'
      });

      // Attempt UPDATE - must fail by trigger
      expect(() => {
        db.prepare('UPDATE customer_ledger SET amount = 1000 WHERE id = ?').run(entry.id);
      }).toThrow(/strictly append-only and cannot be updated/);

      // Attempt DELETE - must fail by trigger
      expect(() => {
        db.prepare('DELETE FROM customer_ledger WHERE id = ?').run(entry.id);
      }).toThrow(/strictly append-only and cannot be deleted/);
    });
  });

  describe('Credit Sales Workflow via SaleService', () => {
    it('successfully completes a credit sale and charges the customer ledger', () => {
      const customer = customerService.createCustomer({
        organizationId: orgId,
        name: 'Karim Mostafa',
        creditLimit: 50000, // 500.00 EGP
        allowCredit: true
      });

      // Complete sale: 1 item Widget A at 50.00 (5000 minor)
      const result = saleService.completeSale({
        requestId: generateUuid(),
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId: openShiftId,
        customerId: customer.id,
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
            amountAppliedMinor: 5000
          }
        ]
      });

      expect(result.sale.id).toBeDefined();
      expect(result.sale.customer_id).toBe(customer.id);

      // Verify customer balance updated
      const refreshed = customerRepo.getCustomerById(customer.id);
      expect(refreshed?.current_balance).toBe(5000);

      // Verify ledger has SALE_CHARGE
      const ledger = customerRepo.getLedger(customer.id);
      expect(ledger.length).toBe(1);
      expect(ledger[0].entry_type).toBe('SALE_CHARGE');
      expect(ledger[0].direction).toBe('DEBIT');
      expect(ledger[0].amount).toBe(5000);
      expect(ledger[0].balance_after).toBe(5000);
      expect(ledger[0].source_id).toBe(result.sale.id);
    });

    it('blocks credit sale when customer credit limit is exceeded', () => {
      const customer = customerService.createCustomer({
        organizationId: orgId,
        name: 'Hassan Reda',
        creditLimit: 4000, // 40.00 EGP limit
        allowCredit: true
      });

      // Attempt sale of 50.00 (5000 minor) > 4000 limit
      expect(() => {
        saleService.completeSale({
          requestId: generateUuid(),
          organizationId: orgId,
          branchId,
          deviceId,
          userId,
          shiftId: openShiftId,
          customerId: customer.id,
          items: [{ packagingId, quantitySelling: 1 }],
          payments: [{ paymentMethodId: 'pm_credit', amountAppliedMinor: 5000 }]
        });
      }).toThrow(/Credit limit exceeded/i);

      // Verify balance remains 0
      const refreshed = customerRepo.getCustomerById(customer.id);
      expect(refreshed?.current_balance).toBe(0);
    });

    it('blocks credit sale when customer has allowCredit = false', () => {
      const customer = customerService.createCustomer({
        organizationId: orgId,
        name: 'Cash-Only Customer',
        creditLimit: 100000,
        allowCredit: false
      });

      expect(() => {
        saleService.completeSale({
          requestId: generateUuid(),
          organizationId: orgId,
          branchId,
          deviceId,
          userId,
          shiftId: openShiftId,
          customerId: customer.id,
          items: [{ packagingId, quantitySelling: 1 }],
          payments: [{ paymentMethodId: 'pm_credit', amountAppliedMinor: 5000 }]
        });
      }).toThrow(/not allowed to purchase on credit/);
    });

    it('blocks credit sale if customer is not specified', () => {
      expect(() => {
        saleService.completeSale({
          requestId: generateUuid(),
          organizationId: orgId,
          branchId,
          deviceId,
          userId,
          shiftId: openShiftId,
          customerId: undefined,
          items: [{ packagingId, quantitySelling: 1 }],
          payments: [{ paymentMethodId: 'pm_credit', amountAppliedMinor: 5000 }]
        });
      }).toThrow(/Customer must be specified for credit payment method/);
    });
  });

  describe('Customer Debt Repayment & Cash Drawer Integration', () => {
    it('records customer payment in cash and adds cash movement to active shift', () => {
      const customer = customerService.createCustomer({
        organizationId: orgId,
        name: 'Yasser Gamal',
        creditLimit: 100000,
        allowCredit: true
      });

      // 1. Initial credit purchase of 100.00 (10000 minor)
      customerRepo.recordLedgerEntry({
        organizationId: orgId,
        customerId: customer.id,
        entryType: 'SALE_CHARGE',
        direction: 'DEBIT',
        amountMinor: 10000,
        description: 'Past Credit Purchase'
      });

      // Expected cash in shift before payment: 10000 (opening cash)
      let expectedCash = shiftRepo.reconstructExpectedCash(openShiftId).minorUnits;
      expect(expectedCash).toBe(10000);

      // 2. Customer pays 60.00 in cash
      const paymentResult = customerService.recordCustomerPayment({
        organizationId: orgId,
        branchId,
        deviceId,
        userId,
        shiftId: openShiftId,
        customerId: customer.id,
        paymentMethodId: 'pm_cash',
        amountMinor: 6000,
        notes: 'Partial settlement'
      });

      expect(paymentResult.payment.amount).toBe(6000);
      expect(paymentResult.customer.current_balance).toBe(4000); // 10000 - 6000 = 4000
      expect(paymentResult.ledgerEntry.direction).toBe('CREDIT');
      expect(paymentResult.ledgerEntry.balance_after).toBe(4000);

      // 3. CRITICAL: Expected cash in drawer must have increased by 6000
      expectedCash = shiftRepo.reconstructExpectedCash(openShiftId).minorUnits;
      expect(expectedCash).toBe(16000); // 10000 + 6000
    });

    it('rejects payment if amount is less than or equal to zero', () => {
      const customer = customerService.createCustomer({ organizationId: orgId, name: 'Test Neg' });
      expect(() => {
        customerService.recordCustomerPayment({
          organizationId: orgId,
          branchId,
          deviceId,
          userId,
          customerId: customer.id,
          paymentMethodId: 'pm_cash',
          amountMinor: 0
        });
      }).toThrow(/Payment amount must be greater than zero/);
    });
  });

  describe('Administrative Adjustments & Statement', () => {
    it('adjusts balance with debit and credit adjustments', () => {
      const customer = customerService.createCustomer({ organizationId: orgId, name: 'Mona Salem' });

      // Debit adjustment: +20.00
      const debitAdj = customerService.adjustBalance({
        organizationId: orgId,
        customerId: customer.id,
        direction: 'DEBIT',
        amountMinor: 2000,
        reason: 'Opening balance migration',
        userId
      });

      expect(debitAdj.customer.current_balance).toBe(2000);

      // Credit adjustment: -5.00
      const creditAdj = customerService.adjustBalance({
        organizationId: orgId,
        customerId: customer.id,
        direction: 'CREDIT',
        amountMinor: 500,
        reason: 'Courtesy discount waiver',
        userId
      });

      expect(creditAdj.customer.current_balance).toBe(1500);

      // Verify Statement
      const statement = customerService.getStatement(customer.id);
      expect(statement.customer.current_balance).toBe(1500);
      expect(statement.ledger.length).toBe(2);
      expect(statement.totalPayments).toBe(0);
    });
  });
});
