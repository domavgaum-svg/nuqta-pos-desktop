import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';

describe('Integration: Migration Runner', () => {
  let tempDir: string;
  let dbPath: string;
  let connection: DatabaseConnection;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-migrations-'));
    dbPath = path.join(tempDir, 'pos.db');
    connection = new DatabaseConnection(dbPath);
    connection.initialize();
  });

  afterEach(() => {
    connection.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('runs baseline migration successfully and tracks version in schema_migrations', () => {
    const runner = new MigrationRunner(connection.rawDb, allMigrations);
    expect(runner.getCurrentVersion()).toBe(0);

    const newVersion = runner.runPendingMigrations();
    expect(newVersion).toBe(7);
    expect(runner.getCurrentVersion()).toBe(7);

    const applied = runner.getAppliedMigrations();
    expect(applied.length).toBe(7);
    expect(applied[0].name).toBe('001_milestone0_baseline');
    expect(applied[1].name).toBe('002_phase1_production_schema');
    expect(applied[2].name).toBe('003_phase5_inventory_purchasing');
    expect(applied[3].name).toBe('004_phase6_customers_credit');
    expect(applied[4].name).toBe('005_phase7_business_modules');
    expect(applied[5].name).toBe('006_phase9_fiscal_integration');
    expect(applied[6].name).toBe('007_phase1_immutability_triggers');

    // Verify system_metadata table created
    const tableExists = connection.rawDb.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='system_metadata'"
    ).get();
    expect(tableExists).toBeDefined();
  });

  it('is idempotent when run multiple times', () => {
    const runner = new MigrationRunner(connection.rawDb, allMigrations);
    runner.runPendingMigrations();
    expect(runner.getCurrentVersion()).toBe(7);

    // Running again should apply 0 migrations and retain version 7
    const secondRunVersion = runner.runPendingMigrations();
    expect(secondRunVersion).toBe(7);
    expect(runner.getAppliedMigrations().length).toBe(7);
  });

  it('rolls back and leaves database clean if a migration fails', () => {
    const runner = new MigrationRunner(connection.rawDb, allMigrations);
    runner.runPendingMigrations();

    const failingMigration = {
      version: 8,
      name: '008_failing_migration',
      up: () => {
        throw new Error('Intentional migration syntax failure');
      }
    };

    expect(() => runner.runPendingMigrations([failingMigration])).toThrow(/Migration 8/);

    // Version remains at 7
    expect(runner.getCurrentVersion()).toBe(7);
  });
});
