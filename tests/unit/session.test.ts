import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { UserRepository } from '../../src/infrastructure/repositories/user.repository.js';
import { RoleRepository } from '../../src/infrastructure/repositories/role.repository.js';
import { SessionRepository } from '../../src/infrastructure/repositories/session.repository.js';
import { SessionService } from '../../src/application/identity/session.service.js';
import { Argon2PasswordHasher } from '../../src/infrastructure/security/argon2-password-hasher.js';
import { LockoutManager } from '../../src/infrastructure/security/lockout-manager.js';
import { generateUuid } from '../../src/domain/common/id.js';

describe('Session Management: Login, Expiry, Lock, Switch, and Revocation', () => {
  let tempDir: string;
  let dbPath: string;
  let dbConn: DatabaseConnection;
  let db: Database.Database;
  let userRepo: UserRepository;
  let roleRepo: RoleRepository;
  let sessionRepo: SessionRepository;
  let sessionService: SessionService;
  let passwordHasher: Argon2PasswordHasher;

  const orgId = 'org_' + generateUuid();
  const branchId = 'br_' + generateUuid();
  const deviceId = 'dev_' + generateUuid();
  let testUserId: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-session-test-'));
    dbPath = path.join(tempDir, 'pos.db');
    dbConn = new DatabaseConnection(dbPath);
    dbConn.initialize();
    db = dbConn.rawDb;

    const runner = new MigrationRunner(db, allMigrations);
    runner.runPendingMigrations();

    // Insert Organization, Branch, and Device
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
      VALUES (?, ?, 'POS01', 'POS Counter 1', 'POS', 'ACTIVE', datetime('now'), datetime('now'), datetime('now'))
    `).run(deviceId, branchId);

    userRepo = new UserRepository(db);
    roleRepo = new RoleRepository(db);
    sessionRepo = new SessionRepository(db);
    passwordHasher = new Argon2PasswordHasher();

    const lockoutManager = new LockoutManager({
      maxFailedAttempts: 5,
      lockoutDurationMs: 60 * 1000,
      backoffThreshold: 10,
      baseBackoffMs: 200,
      attemptWindowMs: 60 * 1000
    });

    sessionService = new SessionService(
      db,
      sessionRepo,
      userRepo,
      roleRepo,
      passwordHasher,
      { sessionTtlHours: 1, lockoutManager }
    );

    // Seed role & test user
    const cashierRole = roleRepo.createRole({
      organizationId: orgId,
      name: 'Cashier'
    });
    const allPerms = roleRepo.listPermissions();
    const permMap = new Map(allPerms.map((p) => [p.code, p.id]));
    const cashPermIds = ['SALE_CREATE'].map((code) => permMap.get(code)!).filter(Boolean);
    roleRepo.syncRolePermissions(cashierRole.id, cashPermIds);

    const pinHash = await passwordHasher.hash('1234');
    const user = userRepo.createUser({
      organizationId: orgId,
      username: 'cashier1',
      displayName: 'Ahmed Cashier',
      pinHash
    });
    testUserId = user.id;
    userRepo.assignRole(testUserId, cashierRole.id);
  });

  it('logs in with valid PIN and generates hashed token without persisting plaintext', async () => {
    const loginResult = await sessionService.login({
      username: 'cashier1',
      pin: '1234',
      deviceId
    });

    expect(loginResult.sessionToken).toBeDefined();
    expect(loginResult.sessionToken.length).toBe(64); // 32 random bytes hex
    expect(loginResult.user.id).toBe(testUserId);
    expect(loginResult.permissions).toContain('SALE_CREATE');

    // Invariant check: Plaintext token must NEVER exist in the SQLite database
    const rawSessions = db.prepare('SELECT * FROM sessions WHERE id = ?').all(loginResult.sessionId) as Array<{
      id: string;
      session_token_hash: string;
    }>;

    expect(rawSessions.length).toBe(1);
    expect(rawSessions[0].session_token_hash).not.toBe(loginResult.sessionToken);

    // Verify token hash is sha256 of the token
    const expectedHash = crypto.createHash('sha256').update(loginResult.sessionToken).digest('hex');
    expect(rawSessions[0].session_token_hash).toBe(expectedHash);
  });

  it('authenticates session with valid token and rejects tampered token', async () => {
    const loginResult = await sessionService.login({
      username: 'cashier1',
      pin: '1234',
      deviceId
    });

    const sessionData = await sessionService.authenticateSession(loginResult.sessionToken);
    expect(sessionData).not.toBeNull();
    expect(sessionData.user.id).toBe(testUserId);
    expect(sessionData.permissions).toContain('SALE_CREATE');

    // Tampered token throws
    const tampered = loginResult.sessionToken.slice(0, -2) + 'ff';
    await expect(sessionService.authenticateSession(tampered)).rejects.toThrow();
  });

  it('rejects login with invalid PIN and triggers lockout after threshold', async () => {
    // 1-4 attempts fail
    for (let i = 0; i < 4; i++) {
      await expect(
        sessionService.login({
          username: 'cashier1',
          pin: '9999',
          deviceId
        })
      ).rejects.toThrow();
    }

    // 5th attempt triggers lockout
    await expect(
      sessionService.login({
        username: 'cashier1',
        pin: '9999',
        deviceId
      })
    ).rejects.toThrow(/Account locked/);
  });

  it('supports session lock and unlock with PIN', async () => {
    const loginResult = await sessionService.login({
      username: 'cashier1',
      pin: '1234',
      deviceId
    });

    // Lock session
    sessionService.lock(loginResult.sessionToken);

    // Authenticating locked session should fail with SESSION_LOCKED
    await expect(
      sessionService.authenticateSession(loginResult.sessionToken)
    ).rejects.toThrow(/Session is locked/);

    // Unlock with correct PIN
    await sessionService.unlock({
      sessionToken: loginResult.sessionToken,
      pin: '1234'
    });

    // Authenticating now succeeds
    const sessionData = await sessionService.authenticateSession(loginResult.sessionToken);
    expect(sessionData).not.toBeNull();
    expect(sessionData.user.id).toBe(testUserId);
  });

  it('handles user switching seamlessly', async () => {
    const allPerms = roleRepo.listPermissions();
    const permMap = new Map(allPerms.map((p) => [p.code, p.id]));

    // Create second user (Manager)
    const managerRole = roleRepo.createRole({
      organizationId: orgId,
      name: 'Manager'
    });
    const mgrPermIds = ['SALE_VOID', 'USER_MANAGE'].map((code) => permMap.get(code)!).filter(Boolean);
    roleRepo.syncRolePermissions(managerRole.id, mgrPermIds);

    const mgrPinHash = await passwordHasher.hash('8888');
    const mgrUser = userRepo.createUser({
      organizationId: orgId,
      username: 'manager1',
      displayName: 'Fatima Manager',
      pinHash: mgrPinHash
    });
    userRepo.assignRole(mgrUser.id, managerRole.id);

    // First user logs in
    const cashierLogin = await sessionService.login({
      username: 'cashier1',
      pin: '1234',
      deviceId
    });

    // Switch to Fatima Manager
    const switchResult = await sessionService.switchUser({
      currentSessionToken: cashierLogin.sessionToken,
      newUsername: 'manager1',
      newPin: '8888',
      deviceId
    });

    expect(switchResult.user.id).toBe(mgrUser.id);
    expect(switchResult.sessionToken).not.toBe(cashierLogin.sessionToken);

    // Old cashier session should be marked as LOGGED_OUT
    await expect(
      sessionService.authenticateSession(cashierLogin.sessionToken)
    ).rejects.toThrow();

    // New session is active
    const active = await sessionService.authenticateSession(switchResult.sessionToken);
    expect(active.user.username).toBe('manager1');
  });

  it('handles logout and session revocation', async () => {
    const loginResult = await sessionService.login({
      username: 'cashier1',
      pin: '1234',
      deviceId
    });

    sessionService.logout(loginResult.sessionToken);

    await expect(
      sessionService.authenticateSession(loginResult.sessionToken)
    ).rejects.toThrow();
  });

  it('rejects expired sessions', async () => {
    // Create session service with -1 hour expiry (already expired)
    const instantExpiryService = new SessionService(
      db,
      sessionRepo,
      userRepo,
      roleRepo,
      passwordHasher,
      { sessionTtlHours: -1 }
    );

    const loginResult = await instantExpiryService.login({
      username: 'cashier1',
      pin: '1234',
      deviceId
    });

    await expect(
      instantExpiryService.authenticateSession(loginResult.sessionToken)
    ).rejects.toThrow(/Session has expired/);
  });
});
