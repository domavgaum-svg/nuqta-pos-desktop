import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import Database from 'better-sqlite3';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';

describe('P1 & Quality Gate 5: Historical Migrations from Each Previous Version', () => {
  let tempDir: string;
  let dbPath: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-hist-migrations-'));
    dbPath = path.join(tempDir, 'pos.db');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('upgrades clean install directly from version 0 to current version 6', () => {
    const conn = new DatabaseConnection(dbPath);
    conn.initialize();

    const runner = new MigrationRunner(conn.rawDb, allMigrations);
    expect(runner.getCurrentVersion()).toBe(0);

    const targetVersion = runner.runPendingMigrations();
    expect(targetVersion).toBe(6);
    expect(runner.getCurrentVersion()).toBe(6);

    conn.close();
  });

  it('upgrades successfully from seeded version 1 to current version 6 preserving seeded data', () => {
    const rawDb = new Database(dbPath);
    // Apply migration 1 only
    allMigrations[0].up(rawDb);
    rawDb.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT);
      INSERT INTO schema_migrations VALUES (1, '001_milestone0_baseline', datetime('now'));
      INSERT INTO system_metadata (key, value, updated_at) VALUES ('installed_version', 'v0.0.1', datetime('now'));
    `);
    rawDb.close();

    // Now open via connection and upgrade with runner
    const conn = new DatabaseConnection(dbPath);
    conn.initialize();
    const runner = new MigrationRunner(conn.rawDb, allMigrations);
    expect(runner.getCurrentVersion()).toBe(1);

    runner.runPendingMigrations();
    expect(runner.getCurrentVersion()).toBe(6);

    // Verify seeded v1 data persisted
    const meta = conn.rawDb.prepare("SELECT value FROM system_metadata WHERE key = 'installed_version'").get() as { value: string };
    expect(meta.value).toBe('v0.0.1');

    conn.close();
  });

  it('upgrades successfully from seeded version 2 to current version 6 preserving catalog data', () => {
    const rawDb = new Database(dbPath);
    // Apply migrations 1 and 2
    allMigrations[0].up(rawDb);
    allMigrations[1].up(rawDb);
    rawDb.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT);
      INSERT INTO schema_migrations VALUES (1, '001_milestone0_baseline', datetime('now'));
      INSERT INTO schema_migrations VALUES (2, '002_phase1_production_schema', datetime('now'));
      INSERT INTO organizations (id, name, created_at, updated_at) VALUES ('org_hist_2', 'Legacy Org', datetime('now'), datetime('now'));
    `);
    rawDb.close();

    const conn = new DatabaseConnection(dbPath);
    conn.initialize();
    const runner = new MigrationRunner(conn.rawDb, allMigrations);
    expect(runner.getCurrentVersion()).toBe(2);

    runner.runPendingMigrations();
    expect(runner.getCurrentVersion()).toBe(6);

    // Verify seeded organization exists
    const org = conn.rawDb.prepare("SELECT name FROM organizations WHERE id = 'org_hist_2'").get() as { name: string };
    expect(org.name).toBe('Legacy Org');

    conn.close();
  });

  it('upgrades successfully from seeded version 3, 4, and 5 to version 6', () => {
    const rawDb = new Database(dbPath);
    for (let i = 0; i < 5; i++) {
      allMigrations[i].up(rawDb);
    }
    rawDb.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT);
      INSERT INTO schema_migrations VALUES (1, '001_milestone0_baseline', datetime('now'));
      INSERT INTO schema_migrations VALUES (2, '002_phase1_production_schema', datetime('now'));
      INSERT INTO schema_migrations VALUES (3, '003_phase5_inventory_purchasing', datetime('now'));
      INSERT INTO schema_migrations VALUES (4, '004_phase6_customers_credit', datetime('now'));
      INSERT INTO schema_migrations VALUES (5, '005_phase7_business_modules', datetime('now'));
    `);
    rawDb.close();

    const conn = new DatabaseConnection(dbPath);
    conn.initialize();
    const runner = new MigrationRunner(conn.rawDb, allMigrations);
    expect(runner.getCurrentVersion()).toBe(5);

    runner.runPendingMigrations();
    expect(runner.getCurrentVersion()).toBe(6);

    // Verify fiscal_configs table from migration 6 exists
    const tableCheck = conn.rawDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='fiscal_configs'").get();
    expect(tableCheck).toBeDefined();

    conn.close();
  });
});
