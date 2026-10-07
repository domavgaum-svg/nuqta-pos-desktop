import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { FastifyInstance } from 'fastify';
import { loadAppConfig } from '../../src/core/config/app-config.js';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { HealthCheckService } from '../../src/application/system/health-check.service.js';
import { PersistenceTestService } from '../../src/application/system/persistence-test.service.js';
import { DevicePairingManager } from '../../src/infrastructure/security/device-pairing.js';
import { createHttpServer } from '../../src/transport/http/server.js';
import { UserRepository } from '../../src/infrastructure/repositories/user.repository.js';
import { RoleRepository } from '../../src/infrastructure/repositories/role.repository.js';
import { SessionRepository } from '../../src/infrastructure/repositories/session.repository.js';
import { IdentityService } from '../../src/application/identity/identity.service.js';
import { SessionService } from '../../src/application/identity/session.service.js';
import { ManagerApprovalService } from '../../src/application/security/manager-approval.service.js';
import { Argon2PasswordHasher } from '../../src/infrastructure/security/argon2-password-hasher.js';
import { LockoutPolicy } from '../../src/domain/security/lockout-policy.js';
import { generateUuid } from '../../src/domain/common/id.js';

describe('Integration: Identity, RBAC, Sessions, and Manager Approval HTTP APIs', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let server: FastifyInstance;
  const testSecret = 'loopback-auth-secret-1234567890abcdef1234567890';
  const orgId = 'org_' + generateUuid();
  const branchId = 'br_' + generateUuid();
  const deviceId = 'dev_' + generateUuid();

  let identityService: IdentityService;
  let sessionService: SessionService;
  let managerApprovalService: ManagerApprovalService;
  let adminUserId: string;
  let cashierUserId: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-identity-api-'));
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

    const db = connection.rawDb;

    // Seed org, branch, and device
    db.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, created_at, updated_at)
      VALUES (?, 'Test Org', 'Test Legal', '300000000000003', datetime('now'), datetime('now'))
    `).run(orgId);

    db.prepare(`
      INSERT INTO branches (id, organization_id, code, name, status, created_at, updated_at)
      VALUES (?, ?, 'MAIN', 'Main Branch', 'ACTIVE', datetime('now'), datetime('now'))
    `).run(branchId, orgId);

    db.prepare(`
      INSERT INTO devices (id, branch_id, device_code, name, device_type, status, paired_at, created_at, updated_at)
      VALUES (?, ?, 'POS01', 'POS Terminal 1', 'POS', 'ACTIVE', datetime('now'), datetime('now'), datetime('now'))
    `).run(deviceId, branchId);

    const userRepo = new UserRepository(db);
    const roleRepo = new RoleRepository(db);
    const sessionRepo = new SessionRepository(db);
    const passwordHasher = new Argon2PasswordHasher();
    const lockoutPolicy = new LockoutPolicy();

    identityService = new IdentityService(userRepo, roleRepo, passwordHasher);
    sessionService = new SessionService(
      db,
      sessionRepo,
      userRepo,
      roleRepo,
      passwordHasher,
      { sessionTtlHours: 2 }
    );
    managerApprovalService = new ManagerApprovalService(userRepo, roleRepo, passwordHasher);

    // Seed Admin Role & User
    const adminRole = roleRepo.createRole({
      organizationId: orgId,
      name: 'System Admin'
    });
    const allPerms = roleRepo.listPermissions();
    roleRepo.syncRolePermissions(
      adminRole.id,
      allPerms.map((p) => p.id)
    );

    const adminPin = await passwordHasher.hash('1234');
    const adminUser = userRepo.createUser({
      organizationId: orgId,
      username: 'admin',
      displayName: 'System Admin',
      pinHash: adminPin
    });
    adminUserId = adminUser.id;
    userRepo.assignRole(adminUserId, adminRole.id);

    // Seed Cashier Role & User
    const cashierRole = roleRepo.createRole({
      organizationId: orgId,
      name: 'Cashier'
    });
    const permMap = new Map(allPerms.map((p) => [p.code, p.id]));
    const cashPermIds = ['SALE_CREATE', 'SHIFT_OPEN'].map((code) => permMap.get(code)!).filter(Boolean);
    roleRepo.syncRolePermissions(cashierRole.id, cashPermIds);

    const cashierPin = await passwordHasher.hash('0000');
    const cashierUser = userRepo.createUser({
      organizationId: orgId,
      username: 'cashier',
      displayName: 'Store Cashier',
      pinHash: cashierPin
    });
    cashierUserId = cashierUser.id;
    userRepo.assignRole(cashierUserId, cashierRole.id);

    const healthCheckService = new HealthCheckService(connection, migrationRunner, config);
    const persistenceTestService = new PersistenceTestService(connection);
    const devicePairingManager = new DevicePairingManager(connection.rawDb);

    server = createHttpServer({
      config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager,
      identityService,
      sessionService,
      managerApprovalService
    });

    await server.ready();
  });

  afterEach(async () => {
    if (server) {
      await server.close();
    }
    if (connection) {
      connection.close();
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
    delete process.env.POS_DATA_DIR;
    delete process.env.POS_LOOPBACK_SECRET;
  });

  it('handles full login, me, lock, unlock, switch-user, and logout lifecycle', async () => {
    // 1. Login as Cashier
    const loginRes = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        username: 'cashier',
        pin: '0000',
        deviceId
      }
    });

    expect(loginRes.statusCode).toBe(200);
    const loginData = JSON.parse(loginRes.body);
    expect(loginData.sessionToken).toBeDefined();
    expect(loginData.user.username).toBe('cashier');
    expect(loginData.permissions).toContain('SALE_CREATE');

    const sessionToken = loginData.sessionToken;

    // 2. Validate session via /api/v1/auth/me
    const meRes = await server.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: {
        'x-session-token': sessionToken
      }
    });

    expect(meRes.statusCode).toBe(200);
    const meData = JSON.parse(meRes.body);
    expect(meData.user.id).toBe(cashierUserId);
    expect(meData.permissions).toContain('SALE_CREATE');

    // 3. Lock session
    const lockRes = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/lock',
      headers: { 'x-session-token': sessionToken },
      payload: { sessionToken }
    });
    expect(lockRes.statusCode).toBe(200);

    // 4. Me fails after locking (423 Locked)
    const meLockedRes = await server.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { 'x-session-token': sessionToken }
    });
    expect(meLockedRes.statusCode).toBe(423);

    // 5. Unlock session
    const unlockRes = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/unlock',
      payload: {
        sessionToken,
        pin: '0000'
      }
    });
    expect(unlockRes.statusCode).toBe(200);

    // 6. Switch user to Admin
    const switchRes = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/switch-user',
      payload: {
        currentSessionToken: sessionToken,
        newUsername: 'admin',
        newPin: '1234',
        deviceId
      }
    });
    expect(switchRes.statusCode).toBe(200);
    const switchData = JSON.parse(switchRes.body);
    expect(switchData.user.username).toBe('admin');
    expect(switchData.permissions).toContain('SALE_VOID');

    // 7. Logout active session
    const logoutRes = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { 'x-session-token': switchData.sessionToken },
      payload: { sessionToken: switchData.sessionToken }
    });
    expect(logoutRes.statusCode).toBe(200);
  });

  it('verifies manager approval for sensitive operations via API', async () => {
    // Valid manager approval
    const approvalRes = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/manager-approval',
      payload: {
        organizationId: orgId,
        managerUsername: 'admin',
        managerPin: '1234',
        targetAction: 'SALE_VOID',
        reason: 'Refund customer error'
      }
    });

    expect(approvalRes.statusCode).toBe(200);
    const approvalData = JSON.parse(approvalRes.body);
    expect(approvalData.approved).toBe(true);
    expect(approvalData.managerName).toBe('System Admin');
    expect(approvalData.reason).toBe('Refund customer error');

    // Rejected cashier trying to approve SALE_VOID
    const failApprovalRes = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/manager-approval',
      payload: {
        organizationId: orgId,
        managerUsername: 'cashier',
        managerPin: '0000',
        targetAction: 'SALE_VOID'
      }
    });

    expect(failApprovalRes.statusCode).toBe(403);
  });

  it('manages users, roles, and permissions through REST APIs with admin session', async () => {
    // 0. Login as Admin
    const loginRes = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        username: 'admin',
        pin: '1234',
        deviceId
      }
    });
    const adminToken = JSON.parse(loginRes.body).sessionToken;

    // 1. List Users
    const usersRes = await server.inject({
      method: 'GET',
      url: `/api/v1/users?organizationId=${orgId}`,
      headers: { 'x-loopback-secret': testSecret, 'x-session-token': adminToken }
    });
    expect(usersRes.statusCode).toBe(200);
    const usersData = JSON.parse(usersRes.body);
    expect(usersData.users.length).toBe(2);

    // 2. Create New User
    const createRes = await server.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { 'x-loopback-secret': testSecret, 'x-session-token': adminToken },
      payload: {
        organizationId: orgId,
        username: 'supervisor99',
        displayName: 'Supervisor 99',
        pin: '7788'
      }
    });
    expect(createRes.statusCode).toBe(201);
    const newUserData = JSON.parse(createRes.body);
    expect(newUserData.user.username).toBe('supervisor99');

    // 3. Update User PIN
    const updatePinRes = await server.inject({
      method: 'POST',
      url: `/api/v1/users/${newUserData.user.id}/pin`,
      headers: { 'x-loopback-secret': testSecret, 'x-session-token': adminToken },
      payload: { pin: '9900' }
    });
    expect(updatePinRes.statusCode).toBe(200);

    // 4. List Roles and Permissions
    const rolesRes = await server.inject({
      method: 'GET',
      url: `/api/v1/roles?organizationId=${orgId}`,
      headers: { 'x-loopback-secret': testSecret, 'x-session-token': adminToken }
    });
    expect(rolesRes.statusCode).toBe(200);
    const rolesData = JSON.parse(rolesRes.body);
    expect(rolesData.roles.length).toBe(2);

    const permsRes = await server.inject({
      method: 'GET',
      url: '/api/v1/permissions',
      headers: { 'x-loopback-secret': testSecret, 'x-session-token': adminToken }
    });
    expect(permsRes.statusCode).toBe(200);
    const permsData = JSON.parse(permsRes.body);
    expect(permsData.permissions.length).toBeGreaterThanOrEqual(14);
  });

  it('checks devices status endpoint', async () => {
    const devicesRes = await server.inject({
      method: 'GET',
      url: '/api/v1/devices/status',
      headers: { 'x-loopback-secret': testSecret }
    });

    expect(devicesRes.statusCode).toBe(200);
    const devicesData = JSON.parse(devicesRes.body);
    expect(devicesData.pairedDevices.length).toBe(1);
    expect(devicesData.pairedDevices[0].device_type).toBe('POS');
  });
});
