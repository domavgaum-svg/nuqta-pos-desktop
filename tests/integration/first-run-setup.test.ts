import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { createHttpServer } from '../../src/transport/http/server.js';
import { UserRepository } from '../../src/infrastructure/repositories/user.repository.js';
import { RoleRepository } from '../../src/infrastructure/repositories/role.repository.js';
import { Argon2PasswordHasher } from '../../src/infrastructure/security/argon2-password-hasher.js';
import { IdentityService } from '../../src/application/identity/identity.service.js';
import { DevicePairingManager } from '../../src/infrastructure/security/device-pairing.js';
import { HealthCheckService } from '../../src/application/system/health-check.service.js';
import { PersistenceTestService } from '../../src/application/system/persistence-test.service.js';
import { AppConfig } from '../../src/core/config/app-config.js';

describe('Requirement 6: First-Run Owner Setup Flow (No Default Users or Passwords)', () => {
  let tempDir: string;
  let dbConn: DatabaseConnection;
  let app: any;
  const loopbackSecret = 'test-secret-loopback-first-run-1234567890';
  const orgId = 'org_default';

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-first-run-test-'));
    process.env.POS_DATA_DIR = tempDir;

    dbConn = new DatabaseConnection(path.join(tempDir, 'pos.db'));
    dbConn.initialize();

    const runner = new MigrationRunner(dbConn.rawDb, allMigrations);
    runner.runPendingMigrations();

    const now = new Date().toISOString();
    dbConn.rawDb.prepare(`
      INSERT INTO organizations (id, name, created_at, updated_at)
      VALUES (?, 'First Run Test Store', ?, ?)
    `).run(orgId, now, now);

    dbConn.rawDb.prepare(`
      INSERT INTO roles (id, organization_id, name, created_at, updated_at)
      VALUES ('role_admin', ?, 'Administrator', ?, ?)
    `).run(orgId, now, now);

    const userRepo = new UserRepository(dbConn.rawDb);
    const roleRepo = new RoleRepository(dbConn.rawDb);
    const passwordHasher = new Argon2PasswordHasher();
    const identityService = new IdentityService(userRepo, roleRepo, passwordHasher);
    const pairingManager = new DevicePairingManager(dbConn.rawDb, loopbackSecret);
    const healthCheckService = new HealthCheckService(dbConn.rawDb, {
      version: '0.1.0',
      installDir: tempDir,
      userDataDir: tempDir
    });
    const persistenceTestService = new PersistenceTestService(dbConn.rawDb);

    const config: AppConfig = {
      version: '0.1.0',
      mode: 'HOST',
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        loopbackSecret
      },
      database: {
        path: path.join(tempDir, 'pos.db'),
        busyTimeoutMs: 5000,
        walAutocheckpoint: 1000
      },
      security: {
        jwtSecret: 'test-jwt-secret-at-least-32-chars-long',
        sessionTtlMinutes: 480
      }
    };

    app = createHttpServer({
      config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager: pairingManager,
      identityService
    });

    await app.ready();
  });

  afterEach(async () => {
    if (app) await app.close();
    if (dbConn) dbConn.close();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it('verifies that no default user exists on first run and returns isFirstRun: true', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/system/first-run-status'
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.isFirstRun).toBe(true);
    expect(body.userCount).toBe(0);

    // Verify database directly has 0 users (NO admin/1234 or cashier/0000)
    const userCount = dbConn.rawDb.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
    expect(userCount.count).toBe(0);
  });

  it('successfully creates initial owner account with custom credentials and assigns Administrator role', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/system/setup-owner',
      payload: {
        organizationId: orgId,
        username: 'my_store_owner',
        displayName: 'Hajji Ahmed',
        pin: '889900'
      }
    });

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.owner.username).toBe('my_store_owner');
    expect(body.owner.displayName).toBe('Hajji Ahmed');
    expect(body.owner.roles.some((r: any) => r.name === 'Administrator')).toBe(true);

    // Direct DB verification
    const userRow = dbConn.rawDb.prepare('SELECT * FROM users WHERE username = ?').get('my_store_owner') as any;
    expect(userRow).toBeDefined();
    expect(userRow.status).toBe('ACTIVE');
    expect(userRow.pin_hash).toBeTruthy();
    expect(userRow.pin_hash).not.toContain('889900'); // Argon2 hashed

    // First-run status should now be false
    const statusRes = await app.inject({
      method: 'GET',
      url: '/api/v1/system/first-run-status'
    });
    expect(JSON.parse(statusRes.body).isFirstRun).toBe(false);
  });

  it('rejects subsequent owner setup attempts with 409 Conflict', async () => {
    // 1. Initial owner setup
    await app.inject({
      method: 'POST',
      url: '/api/v1/system/setup-owner',
      payload: {
        organizationId: orgId,
        username: 'initial_owner',
        displayName: 'Owner 1',
        pin: '112233'
      }
    });

    // 2. Second attempt must be rejected
    const secondRes = await app.inject({
      method: 'POST',
      url: '/api/v1/system/setup-owner',
      payload: {
        organizationId: orgId,
        username: 'imposter_owner',
        displayName: 'Imposter',
        pin: '999999'
      }
    });

    expect(secondRes.statusCode).toBe(409);
    const body = JSON.parse(secondRes.body);
    expect(body.error.code).toBe('ERR_CONFLICT');
  });
});
