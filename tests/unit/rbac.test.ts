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
import { IdentityService } from '../../src/application/identity/identity.service.js';
import { Argon2PasswordHasher } from '../../src/infrastructure/security/argon2-password-hasher.js';
import { generateUuid } from '../../src/domain/common/id.js';

describe('RBAC Foundation: Users, Roles, and Permissions', () => {
  let tempDir: string;
  let dbPath: string;
  let dbConn: DatabaseConnection;
  let db: Database.Database;
  let userRepo: UserRepository;
  let roleRepo: RoleRepository;
  let identityService: IdentityService;
  let passwordHasher: Argon2PasswordHasher;

  const orgId = 'org_' + generateUuid();

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-rbac-test-'));
    dbPath = path.join(tempDir, 'pos.db');
    dbConn = new DatabaseConnection(dbPath);
    dbConn.initialize();
    db = dbConn.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();

    // Insert organization for foreign keys
    db.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, created_at, updated_at)
      VALUES (?, 'Test Org', 'Test Legal', '300000000000003', datetime('now'), datetime('now'))
    `).run(orgId);

    userRepo = new UserRepository(db);
    roleRepo = new RoleRepository(db);
    passwordHasher = new Argon2PasswordHasher();
    identityService = new IdentityService(userRepo, roleRepo, passwordHasher);
  });

  it('creates roles and assigns granular permissions', async () => {
    const role = identityService.createRole({
      organizationId: orgId,
      name: 'Cashier Role',
      permissionCodes: ['SALE_CREATE', 'SHIFT_OPEN', 'SHIFT_CLOSE']
    });

    const retrievedRole = roleRepo.getRoleById(role.id);
    expect(retrievedRole).toBeDefined();
    expect(retrievedRole?.name).toBe('Cashier Role');

    const perms = roleRepo.getRolePermissions(role.id);
    expect(perms.map((p) => p.code).sort()).toEqual(['SALE_CREATE', 'SHIFT_CLOSE', 'SHIFT_OPEN']);
  });

  it('creates user with Argon2id PIN and verifies credentials', async () => {
    const role = identityService.createRole({
      organizationId: orgId,
      name: 'Supervisor',
      permissionCodes: ['SALE_VOID', 'SALE_DISCOUNT']
    });

    const user = await identityService.createUser({
      organizationId: orgId,
      username: 'supervisor1',
      displayName: 'Sarah Supervisor',
      pin: '5678',
      roleIds: [role.id]
    });

    expect(user.id).toBeDefined();
    expect(user.username).toBe('supervisor1');
    expect(user.status).toBe('ACTIVE');

    // Verify stored PIN hash is an Argon2id format
    const rawUser = userRepo.getUserById(user.id);
    expect(rawUser?.pin_hash).toContain('$argon2id$');

    // Verify correct password verification
    const isValid = await passwordHasher.verify('5678', rawUser!.pin_hash!);
    expect(isValid).toBe(true);

    const isWrong = await passwordHasher.verify('0000', rawUser!.pin_hash!);
    expect(isWrong).toBe(false);
  });

  it('resolves effective permissions correctly across multiple assigned roles', async () => {
    const cashierRole = identityService.createRole({
      organizationId: orgId,
      name: 'Cashier',
      permissionCodes: ['SALE_CREATE']
    });

    const inventoryRole = identityService.createRole({
      organizationId: orgId,
      name: 'Inventory Clerk',
      permissionCodes: ['INVENTORY_ADJUST']
    });

    const user = await identityService.createUser({
      organizationId: orgId,
      username: 'multi_role_user',
      displayName: 'Dual Worker',
      pin: '1122',
      roleIds: [cashierRole.id, inventoryRole.id]
    });

    // Check individual permissions
    const canSell = identityService.hasPermission(user.id, 'SALE_CREATE');
    const canAdjust = identityService.hasPermission(user.id, 'INVENTORY_ADJUST');
    const canVoid = identityService.hasPermission(user.id, 'SALE_VOID');

    expect(canSell).toBe(true);
    expect(canAdjust).toBe(true);
    expect(canVoid).toBe(false);

    // User with roles
    const userDetail = await identityService.getUserSummary(user.id);
    expect(userDetail.roles.length).toBe(2);
    expect(userDetail.permissions.sort()).toEqual(['INVENTORY_ADJUST', 'SALE_CREATE']);
  });

  it('updates role permissions dynamically and updates user effective access', async () => {
    const role = identityService.createRole({
      organizationId: orgId,
      name: 'Dynamic Role',
      permissionCodes: ['SALE_CREATE']
    });

    const user = await identityService.createUser({
      organizationId: orgId,
      username: 'dynamic_user',
      displayName: 'Dynamic User',
      pin: '3344',
      roleIds: [role.id]
    });

    expect(identityService.hasPermission(user.id, 'SALE_VOID')).toBe(false);

    // Update role permissions to include SALE_VOID
    identityService.syncRolePermissions(role.id, ['SALE_CREATE', 'SALE_VOID']);

    expect(identityService.hasPermission(user.id, 'SALE_VOID')).toBe(true);
  });

  it('denies permissions when user is deactivated (disabled)', async () => {
    const role = identityService.createRole({
      organizationId: orgId,
      name: 'Active Role',
      permissionCodes: ['SALE_CREATE']
    });

    const user = await identityService.createUser({
      organizationId: orgId,
      username: 'deactivated_user',
      displayName: 'Terminated Staff',
      pin: '9999',
      roleIds: [role.id]
    });

    expect(identityService.hasPermission(user.id, 'SALE_CREATE')).toBe(true);

    // Deactivate user
    await identityService.updateUser(user.id, { status: 'DISABLED' });

    // When inactive, user should have zero permissions
    expect(identityService.hasPermission(user.id, 'SALE_CREATE')).toBe(false);
  });

  it('lists seeded standard permissions from migration', async () => {
    const permissions = identityService.listPermissions();
    expect(permissions.length).toBeGreaterThanOrEqual(14);
    const codes = permissions.map((p) => p.code);
    expect(codes).toContain('SALE_CREATE');
    expect(codes).toContain('SALE_VOID');
    expect(codes).toContain('SHIFT_CLOSE');
    expect(codes).toContain('USER_MANAGE');
  });
});
