import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { UserRepository } from '../../src/infrastructure/repositories/user.repository.js';
import { RoleRepository } from '../../src/infrastructure/repositories/role.repository.js';
import { ManagerApprovalService } from '../../src/application/security/manager-approval.service.js';
import { Argon2PasswordHasher } from '../../src/infrastructure/security/argon2-password-hasher.js';
import { LockoutManager } from '../../src/infrastructure/security/lockout-manager.js';
import { generateUuid } from '../../src/domain/common/id.js';

describe('Manager Approval Logic for Sensitive Operations', () => {
  let tempDir: string;
  let dbPath: string;
  let dbConn: DatabaseConnection;
  let db: Database.Database;
  let userRepo: UserRepository;
  let roleRepo: RoleRepository;
  let managerApprovalService: ManagerApprovalService;
  let passwordHasher: Argon2PasswordHasher;

  const orgId = 'org_' + generateUuid();
  let managerUserId: string;
  let cashierUserId: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-mgr-approval-test-'));
    dbPath = path.join(tempDir, 'pos.db');
    dbConn = new DatabaseConnection(dbPath);
    dbConn.initialize();
    db = dbConn.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();

    // Insert Organization
    db.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, created_at, updated_at)
      VALUES (?, 'Test Org', 'Test Legal', '300000000000003', datetime('now'), datetime('now'))
    `).run(orgId);

    userRepo = new UserRepository(db);
    roleRepo = new RoleRepository(db);
    passwordHasher = new Argon2PasswordHasher();

    const lockoutManager = new LockoutManager({
      maxFailedAttempts: 5,
      lockoutDurationMs: 60 * 1000,
      backoffThreshold: 10,
      baseBackoffMs: 200,
      attemptWindowMs: 60 * 1000
    });
    managerApprovalService = new ManagerApprovalService(userRepo, roleRepo, passwordHasher, lockoutManager);

    const allPerms = roleRepo.listPermissions();
    const permMap = new Map(allPerms.map((p) => [p.code, p.id]));

    // Create Manager Role with SALE_VOID, SALE_DISCOUNT, CASH_OUT, INVENTORY_ADJUST
    const managerRole = roleRepo.createRole({
      organizationId: orgId,
      name: 'Store Manager'
    });
    const mgrPermIds = ['SALE_VOID', 'SALE_DISCOUNT', 'CASH_OUT', 'INVENTORY_ADJUST', 'SETTINGS_MANAGE']
      .map((code) => permMap.get(code)!)
      .filter(Boolean);
    roleRepo.syncRolePermissions(managerRole.id, mgrPermIds);

    // Create Cashier Role without sensitive permissions
    const cashierRole = roleRepo.createRole({
      organizationId: orgId,
      name: 'Cashier'
    });
    const cashPermIds = ['SALE_CREATE'].map((code) => permMap.get(code)!).filter(Boolean);
    roleRepo.syncRolePermissions(cashierRole.id, cashPermIds);

    // Create Manager user
    const mgrPin = await passwordHasher.hash('9988');
    const mgrUser = userRepo.createUser({
      organizationId: orgId,
      username: 'manager_boss',
      displayName: 'Boss Tariq',
      pinHash: mgrPin
    });
    managerUserId = mgrUser.id;
    userRepo.assignRole(managerUserId, managerRole.id);

    // Create Cashier user
    const cashierPin = await passwordHasher.hash('1111');
    const cashierUser = userRepo.createUser({
      organizationId: orgId,
      username: 'cashier_bob',
      displayName: 'Bob Cashier',
      pinHash: cashierPin
    });
    cashierUserId = cashierUser.id;
    userRepo.assignRole(cashierUserId, cashierRole.id);
  });

  it('approves sensitive operation with valid manager PIN and permission', async () => {
    const approval = await managerApprovalService.verifyApproval({
      organizationId: orgId,
      managerUsername: 'manager_boss',
      managerPin: '9988',
      targetAction: 'SALE_VOID',
      reason: 'Customer cancelled transaction before payment'
    });

    expect(approval.approved).toBe(true);
    expect(approval.managerId).toBe(managerUserId);
    expect(approval.managerName).toBe('Boss Tariq');
    expect(approval.approvedAt).toBeDefined();
    expect(approval.reason).toBe('Customer cancelled transaction before payment');
  });

  it('rejects approval when user does not possess required permission', async () => {
    // Cashier Bob tries to approve a SALE_VOID using his own PIN
    await expect(
      managerApprovalService.verifyApproval({
        organizationId: orgId,
        managerUsername: 'cashier_bob',
        managerPin: '1111',
        targetAction: 'SALE_VOID'
      })
    ).rejects.toThrow(/does not possess manager permission for SALE_VOID/);
  });

  it('rejects approval with incorrect PIN', async () => {
    await expect(
      managerApprovalService.verifyApproval({
        organizationId: orgId,
        managerUsername: 'manager_boss',
        managerPin: '0000',
        targetAction: 'SALE_VOID'
      })
    ).rejects.toThrow(/Invalid manager PIN/);
  });

  it('locks out manager account after repeated failed attempts', async () => {
    for (let i = 0; i < 4; i++) {
      await expect(
        managerApprovalService.verifyApproval({
          organizationId: orgId,
          managerUsername: 'manager_boss',
          managerPin: 'wrong',
          targetAction: 'SALE_VOID'
        })
      ).rejects.toThrow();
    }

    // 5th attempt locks the account
    await expect(
      managerApprovalService.verifyApproval({
        organizationId: orgId,
        managerUsername: 'manager_boss',
        managerPin: 'wrong',
        targetAction: 'SALE_VOID'
      })
    ).rejects.toThrow(/Manager account locked/);
  });

  it('rejects deactivated manager', async () => {
    userRepo.updateUser(managerUserId, { status: 'DISABLED' });

    await expect(
      managerApprovalService.verifyApproval({
        organizationId: orgId,
        managerUsername: 'manager_boss',
        managerPin: '9988',
        targetAction: 'SALE_VOID'
      })
    ).rejects.toThrow(/disabled/);
  });
});
