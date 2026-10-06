import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { InventoryRepository } from '../../src/infrastructure/repositories/inventory.repository.js';
import { StockAuditRepository } from '../../src/infrastructure/repositories/stock-audit.repository.js';
import { InventoryService } from '../../src/application/inventory/inventory.service.js';
import { Quantity } from '../../src/domain/common/quantity.js';
import { InventoryCost } from '../../src/domain/common/cost.js';

describe('Unit: Stock Adjustments, Counts & Reconciliation', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let db: Database.Database;
  let inventoryRepo: InventoryRepository;
  let auditRepo: StockAuditRepository;
  let inventoryService: InventoryService;

  const orgId = 'org_test';
  const branchId = 'br_test';
  const userId = 'usr_test';
  let variantId1: string;
  let variantId2: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-stock-audit-'));
    const dbPath = path.join(tempDir, 'pos.db');
    connection = new DatabaseConnection(dbPath);
    connection.initialize();
    db = connection.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();

    inventoryRepo = new InventoryRepository(db);
    auditRepo = new StockAuditRepository(db);
    inventoryService = new InventoryService(inventoryRepo, auditRepo, db);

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
      VALUES ('cat_1', ?, 'Bakery', 1, 1, ?, ?)
    `).run(orgId, now, now);

    db.prepare(`
      INSERT INTO products (id, organization_id, category_id, name, is_active, created_at, updated_at)
      VALUES ('prod_bread', ?, 'cat_1', 'Bread', 1, ?, ?)
    `).run(orgId, now, now);

    variantId1 = 'var_white_bread';
    variantId2 = 'var_brown_bread';

    db.prepare(`
      INSERT INTO product_variants (id, product_id, name, sku, base_unit_id, track_stock, is_active, created_at, updated_at)
      VALUES (?, 'prod_bread', 'White Bread', 'SKU-WB', 'u_piece', 1, 1, ?, ?)
    `).run(variantId1, now, now);

    db.prepare(`
      INSERT INTO product_variants (id, product_id, name, sku, base_unit_id, track_stock, is_active, created_at, updated_at)
      VALUES (?, 'prod_bread', 'Brown Bread', 'SKU-BB', 'u_piece', 1, 1, ?, ?)
    `).run(variantId2, now, now);

    // Initial stock: 50 White Bread @ 5.00 EGP, 30 Brown Bread @ 6.00 EGP
    inventoryRepo.recordMovement({
      organizationId: orgId,
      branchId,
      variantId: variantId1,
      movementType: 'OPENING',
      quantityBase: Quantity.fromScaled(50, 0),
      unitCostScaled: new InventoryCost(500000n),
      costTotalScaled: new InventoryCost(25000000n),
      sourceType: 'OPENING',
      sourceId: variantId1,
      createdBy: userId
    });

    inventoryRepo.recordMovement({
      organizationId: orgId,
      branchId,
      variantId: variantId2,
      movementType: 'OPENING',
      quantityBase: Quantity.fromScaled(30, 0),
      unitCostScaled: new InventoryCost(600000n),
      costTotalScaled: new InventoryCost(18000000n),
      sourceType: 'OPENING',
      sourceId: variantId2,
      createdBy: userId
    });
  });

  afterEach(() => {
    connection.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('records stock adjustments and posts movements directly through stock_movements ledger', () => {
    // Damage 5 loaves of White Bread
    const adj = inventoryService.createStockAdjustment({
      organizationId: orgId,
      branchId,
      reason: 'DAMAGED_GOODS',
      notes: 'Water leak damage in bakery storage',
      createdBy: userId,
      items: [
        {
          variantId: variantId1,
          quantityDeltaBase: -5 // deduction of 5
        }
      ]
    });

    expect(adj.adjustment.status).toBe('POSTED');
    expect(adj.items.length).toBe(1);
    expect(adj.items[0].quantity_delta_base).toBe(-5);

    // Check balance was updated to 45
    const balance = inventoryRepo.getBalance(branchId, variantId1)!;
    expect(balance.quantity_base).toBe(45);

    // Verify movement recorded in ledger
    const movements = inventoryRepo.listMovements(branchId, { variantId: variantId1 });
    const adjMovement = movements.find(m => m.source_type === 'STOCK_ADJUSTMENT');
    expect(adjMovement).toBeDefined();
    expect(adjMovement!.movement_type).toBe('ADJUSTMENT');
    expect(adjMovement!.quantity_base).toBe(-5);
  });

  it('performs physical stock count and reconciles discrepancies into stock ledger', () => {
    // 1. Start a full stock count for the branch
    const count = inventoryService.startStockCount({
      organizationId: orgId,
      branchId,
      notes: 'Monthly inventory count',
      createdBy: userId
    });

    expect(count.count.status).toBe('IN_PROGRESS');
    expect(count.items.length).toBe(2);

    const wbItem = count.items.find(i => i.variant_id === variantId1)!;
    const bbItem = count.items.find(i => i.variant_id === variantId2)!;

    expect(wbItem.expected_quantity_base).toBe(50);
    expect(bbItem.expected_quantity_base).toBe(30);

    // 2. Staff performs physical audit:
    // White Bread: found 48 (shrinkage of -2)
    // Brown Bread: found 35 (surplus of +5)
    inventoryService.recordCountedItem(count.count.id, variantId1, 48, '2 items squashed/lost');
    inventoryService.recordCountedItem(count.count.id, variantId2, 35, 'Found extra unopened carton');

    const updatedCount = inventoryService.getStockCountById(count.count.id)!;
    const updatedWb = updatedCount.items.find(i => i.variant_id === variantId1)!;
    const updatedBb = updatedCount.items.find(i => i.variant_id === variantId2)!;

    expect(updatedWb.counted_quantity_base).toBe(48);
    expect(updatedWb.discrepancy_base).toBe(-2);

    expect(updatedBb.counted_quantity_base).toBe(35);
    expect(updatedBb.discrepancy_base).toBe(5);

    // 3. Reconcile stock count
    const reconciled = inventoryService.reconcileStockCount({
      stockCountId: count.count.id,
      reconciledBy: userId
    });

    expect(reconciled.count.status).toBe('RECONCILED');

    // 4. Verify balances match physical counts exactly
    const wbBalance = inventoryRepo.getBalance(branchId, variantId1)!;
    const bbBalance = inventoryRepo.getBalance(branchId, variantId2)!;

    expect(wbBalance.quantity_base).toBe(48);
    expect(bbBalance.quantity_base).toBe(35);

    // 5. Verify movements ledger has reconciliation records
    const wbMovements = inventoryRepo.listMovements(branchId, { variantId: variantId1 });
    const bbMovements = inventoryRepo.listMovements(branchId, { variantId: variantId2 });

    const wbReconMovement = wbMovements.find(m => m.source_type === 'STOCK_COUNT_RECONCILIATION');
    const bbReconMovement = bbMovements.find(m => m.source_type === 'STOCK_COUNT_RECONCILIATION');

    expect(wbReconMovement).toBeDefined();
    expect(wbReconMovement!.quantity_base).toBe(-2);

    expect(bbReconMovement).toBeDefined();
    expect(bbReconMovement!.quantity_base).toBe(5);

    // 6. Invariant: Rebuilding balance cache from movements ledger produces exact count
    const rebuiltWb = inventoryRepo.rebuildBalanceCache(branchId, variantId1);
    const rebuiltBb = inventoryRepo.rebuildBalanceCache(branchId, variantId2);

    expect(rebuiltWb.quantity_base).toBe(48);
    expect(rebuiltBb.quantity_base).toBe(35);
  });
});
