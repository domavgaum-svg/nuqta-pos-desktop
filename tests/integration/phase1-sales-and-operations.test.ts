import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { generateUuid } from '../../src/domain/common/id.js';
import { Money } from '../../src/domain/common/money.js';
import { Quantity } from '../../src/domain/common/quantity.js';
import { InventoryCost } from '../../src/domain/common/cost.js';
import { OrganizationRepository } from '../../src/infrastructure/repositories/organization.repository.js';
import { CatalogRepository } from '../../src/infrastructure/repositories/catalog.repository.js';
import { InventoryRepository } from '../../src/infrastructure/repositories/inventory.repository.js';
import { ShiftRepository } from '../../src/infrastructure/repositories/shift.repository.js';
import { SaleRepository } from '../../src/infrastructure/repositories/sale.repository.js';
import { SequenceRepository } from '../../src/infrastructure/repositories/sequence.repository.js';
import { FiscalRepository } from '../../src/infrastructure/repositories/fiscal.repository.js';
import { IdempotencyRepository } from '../../src/infrastructure/repositories/idempotency.repository.js';
import { AuditRepository } from '../../src/infrastructure/repositories/audit.repository.js';
import { ProductService } from '../../src/application/products/product.service.js';
import { InventoryService } from '../../src/application/inventory/inventory.service.js';
import { ShiftService } from '../../src/application/shifts/shift.service.js';
import { SaleService } from '../../src/application/sales/sale.service.js';
import { AuditService } from '../../src/application/system/audit.service.js';

describe('Integration: Phase 1 Complete End-to-End Sales, Inventory, Cash, and Fiscal Lifecycle', () => {
  let tempDir: string;
  let dbPath: string;
  let dbConn: DatabaseConnection;
  let db: Database.Database;

  // Repositories & Services
  let orgRepo: OrganizationRepository;
  let catalogRepo: CatalogRepository;
  let inventoryRepo: InventoryRepository;
  let shiftRepo: ShiftRepository;
  let saleRepo: SaleRepository;
  let sequenceRepo: SequenceRepository;
  let fiscalRepo: FiscalRepository;
  let idempotencyRepo: IdempotencyRepository;
  let auditRepo: AuditRepository;

  let productService: ProductService;
  let inventoryService: InventoryService;
  let shiftService: ShiftService;
  let saleService: SaleService;
  let auditService: AuditService;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-p1-e2e-'));
    dbPath = path.join(tempDir, 'pos.db');

    dbConn = new DatabaseConnection(dbPath);
    dbConn.initialize();
    db = dbConn.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();

    orgRepo = new OrganizationRepository(db);
    catalogRepo = new CatalogRepository(db);
    inventoryRepo = new InventoryRepository(db);
    shiftRepo = new ShiftRepository(db);
    saleRepo = new SaleRepository(db);
    sequenceRepo = new SequenceRepository(db);
    fiscalRepo = new FiscalRepository(db);
    idempotencyRepo = new IdempotencyRepository(db);
    auditRepo = new AuditRepository(db);

    productService = new ProductService(catalogRepo);
    inventoryService = new InventoryService(inventoryRepo);
    shiftService = new ShiftService(shiftRepo);
    auditService = new AuditService(auditRepo);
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
  });

  afterEach(() => {
    dbConn.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('executes full Phase 1 scenario: catalog, inventory, shifts, sales, mixed payments, returns, and immutability', () => {
    // -------------------------------------------------------------
    // 1. SETUP MASTER DATA: Organization, Branch, Device, User
    // -------------------------------------------------------------
    const org = orgRepo.createOrganization({
      name: 'Gourmet Market',
      taxNumber: '123-456-789',
      fiscalMode: 'E_RECEIPT'
    });

    const branch = orgRepo.createBranch({
      organizationId: org.id,
      code: 'MAIN-01',
      name: 'Main Store'
    });

    const device = orgRepo.createDevice({
      branchId: branch.id,
      deviceCode: 'POS-01',
      name: 'Cashier Station 1',
      deviceType: 'POS'
    });

    const user = orgRepo.createUser({
      organizationId: org.id,
      username: 'cashier1',
      displayName: 'Ahmed Cashier'
    });

    const cashMethod = orgRepo.createPaymentMethod({
      organizationId: org.id,
      code: 'CASH',
      name: 'Cash',
      methodType: 'CASH'
    });

    const cardMethod = orgRepo.createPaymentMethod({
      organizationId: org.id,
      code: 'CARD',
      name: 'Visa/Mastercard',
      methodType: 'CARD'
    });

    // -------------------------------------------------------------
    // 2. SETUP CATALOG: Category, Product, Variant, Packaging, Taxes
    // -------------------------------------------------------------
    const category = productService.createCategory({
      organizationId: org.id,
      name: 'Beverages'
    });

    const product = productService.createProduct({
      organizationId: org.id,
      categoryId: category.id,
      name: 'Coca Cola'
    });

    // Tax: 14% VAT (exclusive)
    const taxCat = catalogRepo.createTaxCategory({
      organizationId: org.id,
      code: 'VAT_CAT',
      name: 'Standard VAT'
    });
    catalogRepo.createTaxComponent({
      taxCategoryId: taxCat.id,
      code: 'VAT_14',
      name: '14% VAT',
      rateBasisPoints: 1400,
      isInclusive: false
    });

    const variant = productService.createVariant({
      productId: product.id,
      name: '330ml Can',
      baseUnitId: 'u_sys_piece',
      taxCategoryId: taxCat.id,
      trackStock: true,
      negativeStockPolicy: 'BLOCK'
    });

    // Packaging 1: Piece (factor: 1, 15.00 EGP = 1500 piastres)
    const piecePkg = productService.createPackaging({
      variantId: variant.id,
      unitId: 'u_sys_piece',
      factorToBase: 1,
      price: new Money(1500),
      barcode: '622100000001',
      isDefault: true
    });

    // Packaging 2: Carton (factor: 24, 340.00 EGP = 34000 piastres)
    const cartonPkg = productService.createPackaging({
      variantId: variant.id,
      unitId: 'u_sys_piece',
      factorToBase: 24,
      price: new Money(34000),
      barcode: '622100000024'
    });

    // Barcode lookup verification
    const lookup = productService.findByBarcode('622100000001');
    expect(lookup).not.toBeNull();
    expect(lookup?.product.name).toBe('Coca Cola');

    // -------------------------------------------------------------
    // 3. INVENTORY SETUP: Opening Stock with Weighted Average Cost
    // -------------------------------------------------------------
    // 100 pieces @ 10.00 EGP (1000 piastres = 1,000,000 cost-subunits)
    inventoryService.recordOpeningStock({
      organizationId: org.id,
      branchId: branch.id,
      variantId: variant.id,
      quantityBase: new Quantity(100, 0),
      unitCostScaled: InventoryCost.fromPiastres(1000),
      createdBy: user.id
    });

    const initialBalance = inventoryService.getBalance(branch.id, variant.id);
    expect(initialBalance?.quantity_base).toBe(100);
    expect(initialBalance?.average_cost_scaled).toBe(1000000); // 10.00 EGP scaled

    // -------------------------------------------------------------
    // 4. SHIFTS & CASH SETUP: Open Register Shift
    // -------------------------------------------------------------
    // Opening float: 500.00 EGP (50000 piastres)
    const shift = shiftService.openShift({
      branchId: branch.id,
      deviceId: device.id,
      userId: user.id,
      openingCash: new Money(50000),
      businessDate: '2026-10-06'
    });
    expect(shift.status).toBe('OPEN');
    expect(shift.opening_cash).toBe(50000);

    // Verify initial expected cash is 500.00 EGP
    expect(shiftService.reconstructExpectedCash(shift.id).minorUnits).toBe(50000);

    // -------------------------------------------------------------
    // 5. TRANSACTION 1: Complete Multi-payment Sale with Change
    // -------------------------------------------------------------
    // Sale: 2 pieces of Cola @ 15.00 EGP = 30.00 EGP (3000 piastres)
    // 14% exclusive VAT: 30.00 * 14% = 4.20 EGP (420 piastres)
    // Grand Total: 34.20 EGP (3420 piastres)
    // Payments:
    //   - Card: 14.20 EGP (1420 piastres)
    //   - Cash: 20.00 EGP applied (2000 piastres)
    //     Customer tender: 50.00 EGP (5000 piastres) -> Change: 30.00 EGP (3000 piastres)
    //     Net cash to drawer: 20.00 EGP (2000 piastres)
    const saleRequestId1 = generateUuid();
    const sale1 = saleService.completeSale({
      requestId: saleRequestId1,
      organizationId: org.id,
      branchId: branch.id,
      deviceId: device.id,
      userId: user.id,
      shiftId: shift.id,
      items: [
        { packagingId: piecePkg.id, quantitySelling: 2 }
      ],
      payments: [
        { paymentMethodId: cardMethod.id, amountAppliedMinor: 1420 },
        { paymentMethodId: cashMethod.id, amountAppliedMinor: 2000, amountReceivedMinor: 5000 }
      ]
    });

    expect(sale1.sale.document_number).toBe('INV-000001');
    expect(sale1.sale.subtotal).toBe(3000);
    expect(sale1.sale.tax_total).toBe(420);
    expect(sale1.sale.grand_total).toBe(3420);
    expect(sale1.sale.status).toBe('CLOSED');

    // Verify Cash Change and Net Cash to Drawer
    const cashPayment = sale1.payments.find((p) => p.payment_method_id === cashMethod.id);
    expect(cashPayment?.amount_applied).toBe(2000);
    expect(cashPayment?.amount_received).toBe(5000);
    expect(cashPayment?.change_given).toBe(3000);
    expect(cashPayment?.net_cash_to_drawer).toBe(2000);

    // Verify Stock deduction
    const stockAfterSale1 = inventoryService.getBalance(branch.id, variant.id);
    expect(stockAfterSale1?.quantity_base).toBe(98); // 100 - 2 = 98

    // Verify Expected Drawer Cash: 500.00 float + 20.00 net cash = 520.00 EGP
    expect(shiftService.reconstructExpectedCash(shift.id).minorUnits).toBe(52000);

    // Verify Fiscal Document created (since fiscal_mode = 'E_RECEIPT')
    const fiscalDoc = fiscalRepo.getBySaleId(sale1.sale.id);
    expect(fiscalDoc).not.toBeNull();
    expect(fiscalDoc?.channel).toBe('E_RECEIPT');
    expect(fiscalDoc?.grand_total).toBe(3420);
    expect(fiscalDoc?.status).toBe('PENDING');

    // Verify Outbox Event created
    const outboxRow = db.prepare(`SELECT * FROM outbox_events WHERE aggregate_id = ?`).get(sale1.sale.id);
    expect(outboxRow).not.toBeNull();

    // Verify Audit Log & Chain
    const auditVerification = auditService.verifyChainIntegrity();
    expect(auditVerification.isValid).toBe(true);

    // Verify Idempotency replay
    const replayed = saleService.completeSale({
      requestId: saleRequestId1,
      organizationId: org.id,
      branchId: branch.id,
      deviceId: device.id,
      userId: user.id,
      shiftId: shift.id,
      items: [{ packagingId: piecePkg.id, quantitySelling: 2 }],
      payments: [
        { paymentMethodId: cardMethod.id, amountAppliedMinor: 1420 },
        { paymentMethodId: cashMethod.id, amountAppliedMinor: 2000, amountReceivedMinor: 5000 }
      ]
    });
    expect(replayed.sale.id).toBe(sale1.sale.id);

    // -------------------------------------------------------------
    // 6. TRANSACTION 2: Sale with Document Discount & Packaging Factor
    // -------------------------------------------------------------
    // Sale: 1 Carton (factor: 24 pieces) @ 340.00 EGP (34000 piastres)
    // Document discount: 20.00 EGP (2000 piastres)
    // Net: 320.00 EGP (32000 piastres) + 14% VAT (4480 piastres) = 364.80 EGP (36480 piastres)
    const sale2 = saleService.completeSale({
      requestId: generateUuid(),
      organizationId: org.id,
      branchId: branch.id,
      deviceId: device.id,
      userId: user.id,
      shiftId: shift.id,
      documentDiscountMinor: 2000,
      items: [
        { packagingId: cartonPkg.id, quantitySelling: 1 }
      ],
      payments: [
        { paymentMethodId: cardMethod.id, amountAppliedMinor: 36480 }
      ]
    });

    expect(sale2.sale.document_number).toBe('INV-000002');
    expect(sale2.sale.discount_total).toBe(2000);
    expect(sale2.sale.grand_total).toBe(36480);

    // Stock reduced by 24 pieces: 98 - 24 = 74 pieces
    const stockAfterSale2 = inventoryService.getBalance(branch.id, variant.id);
    expect(stockAfterSale2?.quantity_base).toBe(74);

    // -------------------------------------------------------------
    // 7. TRANSACTION 3: Process Return against Sale 1
    // -------------------------------------------------------------
    // Return 1 piece from Sale 1
    // Sold: 2 pieces, Returning: 1 piece
    // 1 piece gross: 15.00 EGP + 14% VAT (2.10 EGP) = 17.10 EGP (1710 piastres) refund
    const returnRequestId = generateUuid();
    const return1 = saleService.processReturn({
      requestId: returnRequestId,
      originalSaleId: sale1.sale.id,
      organizationId: org.id,
      branchId: branch.id,
      deviceId: device.id,
      userId: user.id,
      shiftId: shift.id,
      items: [
        { originalSaleItemId: sale1.items[0].id, quantityReturn: 1 }
      ],
      refundPayments: [
        { paymentMethodId: cardMethod.id, amountAppliedMinor: 710 },
        { paymentMethodId: cashMethod.id, amountAppliedMinor: 1000 }
      ]
    });

    expect(return1.sale.document_number).toBe('RET-000001');
    expect(return1.sale.sale_type).toBe('RETURN');
    expect(return1.sale.original_sale_id).toBe(sale1.sale.id);
    expect(return1.sale.grand_total).toBe(1710);

    // Stock restored by 1 piece: 74 + 1 = 75 pieces
    const stockAfterReturn = inventoryService.getBalance(branch.id, variant.id);
    expect(stockAfterReturn?.quantity_base).toBe(75);

    // Cash drawer reduced proportionally by 10.00 EGP cash: 520.00 - 10.00 = 510.00 EGP (51000 piastres)
    // Card amount (7.10 EGP) is returned to card and does not touch cash drawer
    expect(shiftService.reconstructExpectedCash(shift.id).minorUnits).toBe(51000);

    // Trying to return more than remaining 1 piece should be rejected
    expect(() =>
      saleService.processReturn({
        requestId: generateUuid(),
        originalSaleId: sale1.sale.id,
        organizationId: org.id,
        branchId: branch.id,
        deviceId: device.id,
        userId: user.id,
        shiftId: shift.id,
        items: [
          { originalSaleItemId: sale1.items[0].id, quantityReturn: 2 } // Only 1 returnable!
        ],
        refundPayments: [
          { paymentMethodId: cardMethod.id, amountAppliedMinor: 1420 },
          { paymentMethodId: cashMethod.id, amountAppliedMinor: 2000 }
        ]
      })
    ).toThrow(/exceeds remaining returnable/i);

    // -------------------------------------------------------------
    // 8. VERIFY CACHE REBUILD: Rebuild Stock Balances from Ledger
    // -------------------------------------------------------------
    const rebuiltBalance = inventoryService.rebuildBalanceCache(branch.id, variant.id);
    expect(rebuiltBalance.quantity_base).toBe(75);
    expect(rebuiltBalance.average_cost_scaled).toBe(1000000); // Historical 10.00 EGP cost preserved

    // -------------------------------------------------------------
    // 9. CLOSE SHIFT & RECONCILE CASH
    // -------------------------------------------------------------
    // Physical count in drawer: 500.00 EGP (50000 piastres)
    // Expected cash: 502.90 EGP (50290 piastres)
    // Difference: 500.00 - 502.90 = -2.90 EGP (-290 piastres shortage)
    const closedShift = shiftService.closeShift({
      shiftId: shift.id,
      actualCash: new Money(50000),
      closedBy: user.id
    });

    expect(closedShift.status).toBe('CLOSED');
    expect(closedShift.expected_cash).toBe(51000);
    expect(closedShift.actual_cash).toBe(50000);
    expect(closedShift.difference).toBe(-1000); // Shortage of 10.00 EGP

    // -------------------------------------------------------------
    // 10. IMMUTABILITY CHECK: Closed Sale Cannot Be Deleted
    // -------------------------------------------------------------
    expect(() => {
      db.prepare(`DELETE FROM sales WHERE id = ?`).run(sale1.sale.id);
    }).toThrow(/closed.*sales cannot be deleted/i);

    // Final audit chain check
    const finalAuditCheck = auditService.verifyChainIntegrity();
    expect(finalAuditCheck.isValid).toBe(true);
  });
});
