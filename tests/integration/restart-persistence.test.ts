import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { PersistenceTestService } from '../../src/application/system/persistence-test.service.js';

describe('Integration: Restart Data Persistence', () => {
  let tempDir: string;
  let dbPath: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-persistence-'));
    dbPath = path.join(tempDir, 'pos.db');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('persists data across database connection restarts', () => {
    // Session 1: Boot DB, run migrations, write data, then shutdown
    let conn1: DatabaseConnection | null = new DatabaseConnection(dbPath);
    conn1.initialize();

    const migrationRunner = new MigrationRunner(conn1.rawDb);
    migrationRunner.runPendingMigrations();

    const service1 = new PersistenceTestService(conn1);
    const rec1 = service1.recordTestValue('Order #101');
    const rec2 = service1.recordTestValue('Order #102');

    expect(rec1.test_value).toBe('Order #101');
    expect(rec2.test_value).toBe('Order #102');

    // Simulate clean restart / shutdown
    conn1.close();
    conn1 = null;

    // Session 2: Boot DB again on the same path
    const conn2 = new DatabaseConnection(dbPath);
    conn2.initialize();

    const service2 = new PersistenceTestService(conn2);
    const records = service2.getAllTestValues();

    expect(records.length).toBe(2);
    const values = records.map(r => r.test_value);
    expect(values).toContain('Order #101');
    expect(values).toContain('Order #102');

    conn2.close();
  });
});
