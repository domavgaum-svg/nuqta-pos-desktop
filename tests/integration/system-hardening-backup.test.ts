import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { FastifyInstance } from 'fastify';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { DevicePairingManager } from '../../src/infrastructure/security/device-pairing.js';
import { HealthCheckService } from '../../src/application/system/health-check.service.js';
import { PersistenceTestService } from '../../src/application/system/persistence-test.service.js';
import { BackupRestoreService } from '../../src/application/system/backup-restore.service.js';
import { createHttpServer } from '../../src/transport/http/server.js';
import { loadAppConfig } from '../../src/core/config/app-config.js';
import { createMockAdminSession } from '../helpers/test-session.js';

describe('Phase 10 & 11: Network Hardening, Rate Limiting & Backup REST API', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let server: FastifyInstance;
  let backupService: BackupRestoreService;
  const testSecret = 'hardening-test-secret-444455556666';

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-hardening-test-'));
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

    const healthCheckService = new HealthCheckService(connection, migrationRunner, config);
    const persistenceTestService = new PersistenceTestService(connection);
    const devicePairingManager = new DevicePairingManager(connection.rawDb);
    backupService = new BackupRestoreService(connection, path.join(tempDir, 'backups'));

    server = createHttpServer({
      config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager,
      backupRestoreService: backupService,
      mockSession: createMockAdminSession()
    });

    await server.ready();
  });

  afterEach(async () => {
    await server.close();
    connection.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('GET /api/v1/system/diagnostics returns sanitized system and database telemetry omitting secrets', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/api/v1/system/diagnostics',
      headers: { 'x-loopback-secret': testSecret }
    });

    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json.diagnostics).toBeDefined();

    // System info
    expect(json.diagnostics.system.platform).toBe(process.platform);
    expect(json.diagnostics.system.nodeVersion).toBe(process.version);
    expect(json.diagnostics.system.uptimeSeconds).toBeGreaterThanOrEqual(0);

    // Database info
    expect(json.diagnostics.database.status).toBe('connected');
    expect(json.diagnostics.database.schemaVersion).toBe(allMigrations.length);
    expect(json.diagnostics.database.pragmas.journalMode).toBe('wal');
    expect(json.diagnostics.database.integrityCheck).toBe('ok');

    // Network info - MUST NOT leak loopbackSecret
    expect(json.diagnostics.network.bindAddress).toBe('127.0.0.1');
    expect(json.diagnostics.network.loopbackSecret).toBeUndefined();
    expect(JSON.stringify(json.diagnostics)).not.toContain(testSecret);
  });

  it('POST /api/v1/system/backups creates a new backup and GET lists it', async () => {
    // 1. Trigger backup
    const createRes = await server.inject({
      method: 'POST',
      url: '/api/v1/system/backups',
      headers: { 'x-loopback-secret': testSecret },
      payload: { label: 'Manual Integration Backup' }
    });

    expect(createRes.statusCode).toBe(200);
    const createJson = createRes.json();
    expect(createJson.success).toBe(true);
    expect(createJson.backup.label).toBe('Manual Integration Backup');
    expect(createJson.backup.schemaVersion).toBe(allMigrations.length);

    // 2. List backups
    const listRes = await server.inject({
      method: 'GET',
      url: '/api/v1/system/backups',
      headers: { 'x-loopback-secret': testSecret }
    });

    expect(listRes.statusCode).toBe(200);
    const listJson = listRes.json();
    expect(listJson.backups.length).toBe(1);
    expect(listJson.backups[0].id).toBe(createJson.backup.id);
  });

  it('POST /api/v1/system/backups/restore successfully restores operational state', async () => {
    // 1. Create a snapshot
    const snap = await backupService.createBackup('Pre-Restore REST Test');

    // 2. Request restore via REST API
    const restoreRes = await server.inject({
      method: 'POST',
      url: '/api/v1/system/backups/restore',
      headers: { 'x-loopback-secret': testSecret },
      payload: { backupId: snap.id }
    });

    expect(restoreRes.statusCode).toBe(200);
    const restoreJson = restoreRes.json();
    expect(restoreJson.success).toBe(true);
    expect(restoreJson.result.backupId).toBe(snap.id);
  });

  it('enforces rate limits on /api/v1/devices/pair against burst floods', async () => {
    let lastStatusCode = 200;
    // Rapidly submit requests to exceed rate limit (threshold is 30 in window)
    for (let i = 0; i < 35; i++) {
      const res = await server.inject({
        method: 'POST',
        url: '/api/v1/devices/pair',
        payload: {
          pairingCode: '000000',
          deviceId: `dev_${i}`,
          deviceName: `Dev ${i}`
        }
      });
      lastStatusCode = res.statusCode;
      if (res.statusCode === 429) {
        break;
      }
    }

    expect(lastStatusCode).toBe(429);
  });
});
