import { describe, it, expect, beforeAll, afterAll } from 'vitest';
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

describe('Requirement 5: Route Contract Test (UI/Preload to Server Parity)', () => {
  let tempDir: string;
  let dbConn: DatabaseConnection;
  let app: any;
  let registeredServerRoutes: Array<{ method: string; path: string; pattern: RegExp }> = [];

  function getFiles(dir: string): string[] {
    let results: string[] = [];
    if (!fs.existsSync(dir)) return results;
    const list = fs.readdirSync(dir);
    for (const file of list) {
      const fullPath = path.join(dir, file);
      const stat = fs.statSync(fullPath);
      if (stat && stat.isDirectory()) {
        results = results.concat(getFiles(fullPath));
      } else if (file.endsWith('.ts') || file.endsWith('.tsx') || file.endsWith('.js') || file.endsWith('.jsx')) {
        results.push(fullPath);
      }
    }
    return results;
  }

  function routeToPattern(routePath: string): RegExp {
    const parts = routePath.split('/');
    const patternParts = parts.map(p => {
      if (p.startsWith(':')) return '[^/]+';
      return p;
    });
    return new RegExp('^' + patternParts.join('/') + '$');
  }

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-route-contract-test-'));
    process.env.POS_DATA_DIR = tempDir;

    dbConn = new DatabaseConnection(path.join(tempDir, 'pos.db'));
    dbConn.initialize();

    const runner = new MigrationRunner(dbConn.rawDb, allMigrations);
    runner.runPendingMigrations();

    const userRepo = new UserRepository(dbConn.rawDb);
    const roleRepo = new RoleRepository(dbConn.rawDb);
    const passwordHasher = new Argon2PasswordHasher();
    const identityService = new IdentityService(userRepo, roleRepo, passwordHasher);
    const pairingManager = new DevicePairingManager(dbConn.rawDb, 'test-route-secret');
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
        loopbackSecret: 'test-route-secret'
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

    // Parse all routes directly registered on the Fastify instance or server.ts
    const serverFilePath = path.resolve('src/transport/http/server.ts');
    const serverContent = fs.readFileSync(serverFilePath, 'utf-8');
    const serverRouteRegex = /app\.(get|post|put|delete|patch)\(\s*['"]([^'"]+)['"]/g;
    let match;
    while ((match = serverRouteRegex.exec(serverContent)) !== null) {
      registeredServerRoutes.push({
        method: match[1].toUpperCase(),
        path: match[2],
        pattern: routeToPattern(match[2])
      });
    }
  });

  afterAll(async () => {
    if (app) await app.close();
    if (dbConn) dbConn.close();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  });

  it('scans all UI and client files and asserts 100% of invoked API routes exist on server', () => {
    const clientFiles = [...getFiles(path.resolve('src/ui')), ...getFiles(path.resolve('src/electron'))];
    const clientRouteInvocations = new Set<string>();

    const callPatterns = [
      /(?:apiFetch|fetch|doFetch)\s*\(\s*[`'"](?:https?:\/\/[^/]+)?([^`'"?]+)/g,
      /(?:apiFetch|fetch|doFetch)\s*\(\s*`\$\{[^}]+\}([^`'"?]+)/g,
      /['"`](\/api\/v1\/[^'"`?]+)/g
    ];

    for (const file of clientFiles) {
      const content = fs.readFileSync(file, 'utf-8');
      for (const regex of callPatterns) {
        let m;
        while ((m = regex.exec(content)) !== null) {
          const rawRoute = m[1].trim();
          if (rawRoute.startsWith('/api/v1')) {
            clientRouteInvocations.add(rawRoute);
          }
        }
      }
    }

    expect(clientRouteInvocations.size).toBeGreaterThan(40);

    const missingRoutes: string[] = [];
    for (const clientRoute of clientRouteInvocations) {
      // Normalize query strings like ${q} and parameters like ${id}
      const normalizedRoute = clientRoute
        .replace(/\$\{q\}/g, '')
        .replace(/\$\{[^}]+\}/g, 'id_123')
        .replace(/\?.*$/, '');
      const matched = registeredServerRoutes.some(sr => sr.pattern.test(normalizedRoute));
      if (!matched) {
        missingRoutes.push(clientRoute);
      }
    }

    if (missingRoutes.length > 0) {
      throw new Error(
        `Route Contract Violation: The following ${missingRoutes.length} endpoint(s) are called by UI/Client but NOT implemented on Fastify server:\n` +
          missingRoutes.map(r => `  - ${r}`).join('\n')
      );
    }

    expect(missingRoutes).toEqual([]);
  });

  it('verifies there are zero duplicate route definitions on the Fastify server', () => {
    const serverFilePath = path.resolve('src/transport/http/server.ts');
    const serverContent = fs.readFileSync(serverFilePath, 'utf-8');
    const serverRouteRegex = /app\.(get|post|put|delete|patch)\(\s*['"]([^'"]+)['"]/g;
    const seen = new Set<string>();
    const duplicates: string[] = [];

    let match;
    while ((match = serverRouteRegex.exec(serverContent)) !== null) {
      const routeKey = `${match[1].toUpperCase()} ${match[2]}`;
      if (seen.has(routeKey)) {
        duplicates.push(routeKey);
      } else {
        seen.add(routeKey);
      }
    }

    expect(duplicates, `Found duplicate route registrations: ${duplicates.join(', ')}`).toEqual([]);
  });
});
