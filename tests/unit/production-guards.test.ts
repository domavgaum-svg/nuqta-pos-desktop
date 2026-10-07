import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHttpServer, HttpServerDependencies } from '../../src/transport/http/server.js';
import { configureRemoteDebugging, CommandLineLike } from '../../src/electron/remote-debugging.js';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { loadAppConfig } from '../../src/core/config/app-config.js';
import { HealthCheckService } from '../../src/application/system/health-check.service.js';
import { PersistenceTestService } from '../../src/application/system/persistence-test.service.js';
import { DevicePairingManager } from '../../src/infrastructure/security/device-pairing.js';
import { createMockAdminSession } from '../helpers/test-session.js';

describe('Production Guards Verification (Step 2)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  const dummyMockSession = createMockAdminSession('usr_mock', 'org_mock');

  const createDummyDeps = (): HttpServerDependencies => {
    const config = loadAppConfig({
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        loopbackSecret: 'test-secret-guard-1234567890123456'
      }
    });
    return {
      config,
      healthCheckService: {} as any,
      persistenceTestService: {} as any,
      devicePairingManager: {} as any
    };
  };

  describe('createHttpServer mockSession Production Guard', () => {
    it('throws at startup if mockSession is provided while NODE_ENV=production', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.POS_PACKAGED;

      const deps = createDummyDeps();
      deps.mockSession = dummyMockSession;

      expect(() => createHttpServer(deps)).toThrow(
        /mockSession is strictly forbidden when packaged or in production environment/
      );
    });

    it('throws at startup if mockSession is provided while POS_PACKAGED=true', () => {
      process.env.NODE_ENV = 'development';
      process.env.POS_PACKAGED = 'true';

      const deps = createDummyDeps();
      deps.mockSession = dummyMockSession;

      expect(() => createHttpServer(deps)).toThrow(
        /mockSession is strictly forbidden when packaged or in production environment/
      );
    });

    it('does not throw if mockSession is not provided in production', () => {
      process.env.NODE_ENV = 'production';
      delete process.env.POS_PACKAGED;

      const deps = createDummyDeps();
      expect(() => {
        const app = createHttpServer(deps);
        app.close();
      }).not.toThrow();
    });

    it('allows mockSession in non-packaged test/dev environments', () => {
      process.env.NODE_ENV = 'test';
      delete process.env.POS_PACKAGED;

      const deps = createDummyDeps();
      deps.mockSession = dummyMockSession;

      expect(() => {
        const app = createHttpServer(deps);
        app.close();
      }).not.toThrow();
    });
  });

  describe('Remote Debugging Guard in Electron', () => {
    it('never enables remote debugging in production, even with POS_TEST_REMOTE_DEBUG=1', () => {
      const switches: Array<{ switchName: string; value?: string }> = [];
      const mockCommandLine: CommandLineLike = {
        appendSwitch: (switchName, value) => switches.push({ switchName, value })
      };

      const result = configureRemoteDebugging(mockCommandLine, false, {
        NODE_ENV: 'production',
        POS_TEST_REMOTE_DEBUG: '1'
      });

      expect(result).toBe(false);
      expect(switches).toHaveLength(0);
    });

    it('never enables remote debugging when packaged (isPackaged=true), even with POS_TEST_REMOTE_DEBUG=1', () => {
      const switches: Array<{ switchName: string; value?: string }> = [];
      const mockCommandLine: CommandLineLike = {
        appendSwitch: (switchName, value) => switches.push({ switchName, value })
      };

      const result = configureRemoteDebugging(mockCommandLine, true, {
        NODE_ENV: 'development',
        POS_TEST_REMOTE_DEBUG: '1'
      });

      expect(result).toBe(false);
      expect(switches).toHaveLength(0);
    });

    it('never enables remote debugging by default in unpacked development without flag', () => {
      const switches: Array<{ switchName: string; value?: string }> = [];
      const mockCommandLine: CommandLineLike = {
        appendSwitch: (switchName, value) => switches.push({ switchName, value })
      };

      const result = configureRemoteDebugging(mockCommandLine, false, {
        NODE_ENV: 'development'
      });

      expect(result).toBe(false);
      expect(switches).toHaveLength(0);
    });

    it('enables remote debugging only in unpackaged dev/test when POS_TEST_REMOTE_DEBUG=1', () => {
      const switches: Array<{ switchName: string; value?: string }> = [];
      const mockCommandLine: CommandLineLike = {
        appendSwitch: (switchName, value) => switches.push({ switchName, value })
      };

      const result = configureRemoteDebugging(mockCommandLine, false, {
        NODE_ENV: 'development',
        POS_TEST_REMOTE_DEBUG: '1',
        POS_REMOTE_DEBUG_PORT: '9333'
      });

      expect(result).toBe(true);
      expect(switches).toEqual([{ switchName: 'remote-debugging-port', value: '9333' }]);
    });
  });

  describe('Zero Default Users, PINs, or Passwords Verification', () => {
    it('proves a newly migrated database contains 0 default users, 0 PIN hashes, and 0 passwords', () => {
      const tempDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-zero-users-'));
      const dbPath = path.join(tempDbDir, 'test.db');
      const dbConn = new DatabaseConnection(dbPath);
      dbConn.initialize();

      const runner = new MigrationRunner(dbConn.rawDb, allMigrations);
      runner.runPendingMigrations();

      const db = dbConn.rawDb;

      // Check users table
      const users = db.prepare('SELECT * FROM users').all();
      expect(users).toHaveLength(0);

      // Check any default credentials
      const pinCount = db.prepare('SELECT COUNT(*) as count FROM users WHERE pin_hash IS NOT NULL').get() as { count: number };
      expect(pinCount.count).toBe(0);

      dbConn.close();
      try {
        fs.rmSync(tempDbDir, { recursive: true, force: true });
      } catch {}
    });
  });
});
