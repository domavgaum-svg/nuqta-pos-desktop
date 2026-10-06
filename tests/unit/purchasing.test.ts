import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { SupplierRepository } from '../../src/infrastructure/repositories/supplier.repository.js';
import { PurchasingRepository } from '../../src/infrastructure/repositories/purchasing.repository.js';
import { InventoryRepository } from '../../src/infrastructure/repositories/inventory.repository.js';
import { PurchasingService } from '../../src/application/purchasing/purchasing.service.js';
import { generateUuid } from '../../src/domain/common/id.js';
import { Quantity } from '../../src/domain/common/quantity.js';
import { InventoryCost } from '../../src/domain/common/cost.js';

describe('Unit: Purchasing & Weighted Average Cost Updates', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let db: Database.Database;
  let supplierRepo: SupplierRepository;
  let purchasingRepo: PurchasingRepository;
  let inventoryRepo: InventoryRepository;
  let purchasingService: PurchasingService;

  const orgId = 'org_test';
  const branchId = 'br_test';
  const userId = 'usr_test';
  let supplierId: string;
  let variantId: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-purchasing-'));
    const dbPath = path.join(tempDir, 'pos.db');
    connection = new DatabaseConnection(dbPath);
    connection.initialize();
    db = connection.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();

    supplierRepo = new SupplierRepository(db);
    purchasingRepo = new PurchasingRepository(db);
    inventoryRepo = new InventoryRepository(db);
    purchasingService = new PurchasingService(db, purchasingRepo, inventoryRepo);

    // Seed Organization, Branch, User, Unit, Category, Product, Variant
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, created_at, updated_at)
      VALUES (?, 'Test Org', 'Test Legal', '300000000000003', ?, ?)
    `).run(orgId, now, now);

    db.prepare(`
      INSERT INTO branches (id, organization_id, code, name, status, created_at, updated_at)
      VALUES (?, ?, 'MAIN', 'Main Branch', 'ACTIVE', ?, ?)
    `).run(branchId, orgId, now, now);

    db.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, pin_hash, status, created_at, updated_at)
      VALUES (?, ?, 'admin', 'Admin User', 'hash', 'ACTIVE', ?, ?)
    `).run(userId, orgId, now, now);

    db.prepare(`
      INSERT INTO units (id, code, name, symbol, dimension, scale, is_system, is_active)
      VALUES ('u_piece', 'PCS', 'Piece', 'pc', 'COUNT', 0, 1, 1)
    `).run();

    db.prepare(`
      INSERT INTO categories (id, organization_id, name, sort_order, is_active, created_at, updated_at)
      VALUES ('cat_1', ?, 'Beverages', 1, 1, ?, ?)
    `).run(orgId, now, now);

    db.prepare(`
      INSERT INTO products (id, organization_id, category_id, name, is_active, created_at, updated_at)
      VALUES ('prod_1', ?, 'cat_1', 'Orange Juice', 1, ?, ?)
    `).run(orgId, now, now);

    variantId = 'var_oj';
    db.prepare(`
      INSERT INTO product_variants (id, product_id, name, sku, base_unit_id, track_stock, is_active, created_at, updated_at)
      VALUES (?, 'prod_1', 'Orange Juice 1L', 'SKU-OJ-1L', 'u_piece', 1, 1, ?, ?)
    `).run(variantId, now, now);

    supplierId = generateUuid();
    supplierRepo.create({
      id: supplierId,
      organization_id: orgId,
      name: 'Al-Marai Supplies',
      contact_name: 'Ahmed',
      phone: '01001234567',
      email: 'ahmed@almarai.test',
      tax_number: '123456789',
      address: 'Cairo, Egypt',
      is_active: 1,
      created_at: now,
      updated_at: now
    });
  });

  afterEach(() => {
    connection.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates purchase orders with line items and totals', () => {
    const po = purchasingService.createPurchase({
      organizationId: orgId,
      branchId,
      supplierId,
      supplierInvoiceNumber: 'INV-99881',
      notes: 'Urgent stock order',
      createdBy: userId,
      items: [
        {
          variantId,
          quantityOrdered: 20,
          unitCostMinor: 1500, // 15.00 EGP per piece
          taxRateBasisPoints: 1400 // 14% VAT
        }
      ]
    });

    expect(po.purchase.status).toBe('ORDERED');
    expect(po.purchase.supplier_id).toBe(supplierId);
    expect(po.purchase.subtotal).toBe(30000); // 20 * 1500 = 30,000
    expect(po.purchase.tax_total).toBe(4200); // 14% of 30,000 = 4,200
    expect(po.purchase.grand_total).toBe(34200); // 34,200
    expect(po.items.length).toBe(1);
    expect(po.items[0].quantity_ordered).toBe(20);
    expect(po.items[0].quantity_received).toBe(0);
    expect(po.items[0].unit_cost_minor).toBe(1500);
  });

  it('updates stock ledger and recalculates Weighted Average Cost upon receipt', () => {
    // 1. Establish opening stock: 10 units @ 10.00 EGP (1,000,000 cost-subunits)
    inventoryRepo.recordMovement({
      organizationId: orgId,
      branchId,
      variantId,
      movementType: 'OPENING',
      quantityBase: Quantity.fromScaled(10, 0),
      unitCostScaled: new InventoryCost(1000000n), // 10 EGP
      costTotalScaled: new InventoryCost(10000000n),
      sourceType: 'OPENING',
      sourceId: variantId,
      createdBy: userId
    });

    const initialBalance = inventoryRepo.getBalance(branchId, variantId)!;
    expect(initialBalance.quantity_base).toBe(10);
    expect(initialBalance.average_cost_scaled).toBe(1000000); // 10.00 EGP

    // 2. Create purchase: 10 units @ 20.00 EGP (2000 minor units -> 2,000,000 cost-subunits)
    const po = purchasingService.createPurchase({
      organizationId: orgId,
      branchId,
      supplierId,
      createdBy: userId,
      items: [
        {
          variantId,
          quantityOrdered: 10,
          unitCostMinor: 2000
        }
      ]
    });

    // 3. Receive the purchase order
    const receivedPo = purchasingService.receivePurchase({
      purchaseId: po.purchase.id,
      receivedBy: userId
    });

    expect(receivedPo.purchase.status).toBe('RECEIVED');
    expect(receivedPo.items[0].quantity_received).toBe(10);

    // 4. Verify stock_balances cache:
    // Old: 10 units @ 10 EGP = 100 EGP
    // New: 10 units @ 20 EGP = 200 EGP
    // Total: 20 units, Total Cost = 300 EGP -> Average Cost = 15.00 EGP (1,500,000 cost-subunits)
    const updatedBalance = inventoryRepo.getBalance(branchId, variantId)!;
    expect(updatedBalance.quantity_base).toBe(20);
    expect(updatedBalance.average_cost_scaled).toBe(1500000);

    // 5. Verify stock_movements ledger contains the immutable PURCHASE entry
    const movements = inventoryRepo.listMovements(branchId, { variantId });
    expect(movements.length).toBe(2); // OPENING and PURCHASE
    const purchaseMovement = movements.find(m => m.movement_type === 'PURCHASE')!;
    expect(purchaseMovement).toBeDefined();
    expect(purchaseMovement.quantity_base).toBe(10);
    expect(purchaseMovement.unit_cost_scaled).toBe(2000000); // 20.00 EGP in cost-subunits
    expect(purchaseMovement.source_type).toBe('PURCHASE_ORDER');
    expect(purchaseMovement.source_id).toBe(po.purchase.id);

    // 6. Verify rebuild from ledger yields the exact same balance and WAC
    const rebuilt = inventoryRepo.rebuildBalanceCache(branchId, variantId);
    expect(rebuilt.quantity_base).toBe(20);
    expect(rebuilt.average_cost_scaled).toBe(1500000);
  });

  it('rejects double-receiving and cancelling already received orders', () => {
    const po = purchasingService.createPurchase({
      organizationId: orgId,
      branchId,
      supplierId,
      createdBy: userId,
      items: [
        {
          variantId,
          quantityOrdered: 5,
          unitCostMinor: 1000
        }
      ]
    });

    purchasingService.receivePurchase({
      purchaseId: po.purchase.id,
      receivedBy: userId
    });

    // Double receive must throw
    expect(() => purchasingService.receivePurchase({
      purchaseId: po.purchase.id,
      receivedBy: userId
    })).toThrow(/already been received/i);

    // Cancel received must throw
    expect(() => purchasingService.cancelPurchase(po.purchase.id)).toThrow(/Cannot cancel an already received/i);
  });
});
