import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { AppError } from '../../src/core/errors/app-error.js';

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
    const runner = new MigrationRunner(connection.rawDb);
    expect(runner.getCurrentVersion()).toBe(0);

    const newVersion = runner.runPendingMigrations();
    expect(newVersion).toBe(1);
    expect(runner.getCurrentVersion()).toBe(1);

    const applied = runner.getAppliedMigrations();
    expect(applied.length).toBe(1);
    expect(applied[0].name).toBe('001_milestone0_baseline');

    // Verify system_metadata table created
    const tableExists = connection.rawDb.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='system_metadata'"
    ).get();
    expect(tableExists).toBeDefined();
  });

  it('is idempotent when run multiple times', () => {
    const runner = new MigrationRunner(connection.rawDb);
    runner.runPendingMigrations();
    expect(runner.getCurrentVersion()).toBe(1);

    // Running again should apply 0 migrations and retain version 1
    const secondRunVersion = runner.runPendingMigrations();
    expect(secondRunVersion).toBe(1);
    expect(runner.getAppliedMigrations().length).toBe(1);
  });

  it('rolls back and leaves database clean if a migration fails', () => {
    const runner = new MigrationRunner(connection.rawDb);
    runner.runPendingMigrations();

    const failingMigration = {
      version: 2,
      name: '002_failing_migration',
      up: () => {
        throw new Error('Intentional migration syntax failure');
      }
    };

    expect(() => runner.runPendingMigrations([failingMigration])).toThrow(/Migration 2/);

    // Version remains at 1
    expect(runner.getCurrentVersion()).toBe(1);
  });
});
