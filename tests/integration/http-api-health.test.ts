import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { FastifyInstance } from 'fastify';
import { loadAppConfig } from '../../src/core/config/app-config.js';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { HealthCheckService } from '../../src/application/system/health-check.service.js';
import { PersistenceTestService } from '../../src/application/system/persistence-test.service.js';
import { DevicePairingManager } from '../../src/infrastructure/security/device-pairing.js';
import { createHttpServer } from '../../src/transport/http/server.js';
import { ErrorCodes } from '../../src/core/errors/codes.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';

describe('Integration: Host Local API & Loopback Transport', () => {
  let tempDir: string;
  let connection: DatabaseConnection;
  let server: FastifyInstance;
  const testSecret = 'test-secret-1234567890abcdef1234567890abcdef';

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-http-'));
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

    const migrationRunner = new MigrationRunner(connection.rawDb);
    migrationRunner.runPendingMigrations();

    const healthCheckService = new HealthCheckService(connection, migrationRunner, config);
    const persistenceTestService = new PersistenceTestService(connection);
    const devicePairingManager = new DevicePairingManager(connection.rawDb);

    server = createHttpServer({
      config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager
    });

    await server.ready();
  });

  afterEach(async () => {
    await server.close();
    connection.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
    delete process.env.POS_DATA_DIR;
    delete process.env.POS_LOOPBACK_SECRET;
  });

  it('GET /api/v1/health returns 200 OK with healthy status and database details', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/api/v1/health'
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);

    expect(body.status).toBe('healthy');
    expect(body.application.name).toBe('POS Platform Host Runtime');
    expect(body.database.status).toBe('connected');
    expect(body.database.pragmas.journalMode).toBe('wal');
    expect(body.database.pragmas.foreignKeys).toBe(true);
    expect(body.database.pragmas.synchronous).toBe('FULL');
    expect(body.database.schemaVersion).toBe(allMigrations.length);
    expect(body.database.integrityCheck).toBe('ok');
  });

  it('rejects protected endpoints without loopback secret', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/api/v1/system/status'
    });

    expect(res.statusCode).toBe(401);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe(ErrorCodes.INVALID_LOOPBACK_SECRET);
  });

  it('rejects protected endpoints with incorrect loopback secret', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/api/v1/system/status',
      headers: {
        'x-loopback-secret': 'wrong-secret'
      }
    });

    expect(res.statusCode).toBe(403);
    const body = JSON.parse(res.body);
    expect(body.error.code).toBe(ErrorCodes.INVALID_LOOPBACK_SECRET);
  });

  it('accepts protected endpoints with valid loopback secret', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/api/v1/system/status',
      headers: {
        'x-loopback-secret': testSecret
      }
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe('healthy');
  });

  it('writes and reads persistence records over HTTP API', async () => {
    const postRes = await server.inject({
      method: 'POST',
      url: '/api/v1/test/persistence',
      headers: {
        'x-loopback-secret': testSecret
      },
      payload: {
        value: 'Testing HTTP Persistence'
      }
    });

    expect(postRes.statusCode).toBe(201);
    const postBody = JSON.parse(postRes.body);
    expect(postBody.success).toBe(true);
    expect(postBody.record.test_value).toBe('Testing HTTP Persistence');

    const getRes = await server.inject({
      method: 'GET',
      url: '/api/v1/test/persistence',
      headers: {
        'x-loopback-secret': testSecret
      }
    });

    expect(getRes.statusCode).toBe(200);
    const getBody = JSON.parse(getRes.body);
    expect(getBody.records.length).toBe(1);
    expect(getBody.records[0].test_value).toBe('Testing HTTP Persistence');
  });
});
