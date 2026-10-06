import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';

describe('Integration: SQLite Native Integration & Pragmas', () => {
  let tempDir: string;
  let dbPath: string;
  let connection: DatabaseConnection | null = null;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-test-db-'));
    dbPath = path.join(tempDir, 'pos.db');
  });

  afterEach(() => {
    if (connection) {
      connection.close();
      connection = null;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('initializes SQLite with WAL, foreign_keys=ON, busy_timeout=5000, synchronous=FULL', () => {
    connection = new DatabaseConnection(dbPath);
    connection.initialize();

    const pragmas = connection.verifyPragmas();
    expect(pragmas.journalMode).toBe('wal');
    expect(pragmas.foreignKeys).toBe(true);
    expect(pragmas.busyTimeout).toBe(5000);
    expect(pragmas.synchronous).toBe('FULL');
  });

  it('passes quick_check and integrity_check', () => {
    connection = new DatabaseConnection(dbPath);
    connection.initialize();

    expect(connection.runQuickCheck()).toBe('ok');
    expect(connection.runIntegrityCheck()).toBe('ok');
  });

  it('performs safe online SQLite backup and verifies backup copy', async () => {
    connection = new DatabaseConnection(dbPath);
    connection.initialize();

    // Insert some test data
    connection.rawDb.exec('CREATE TABLE test_data (id INTEGER PRIMARY KEY, name TEXT);');
    connection.rawDb.exec("INSERT INTO test_data (name) VALUES ('Sale 1'), ('Sale 2');");

    const backupPath = path.join(tempDir, 'backup.db');
    await connection.backup(backupPath);

    expect(fs.existsSync(backupPath)).toBe(true);

    // Verify backup has identical data
    const Database = (await import('better-sqlite3')).default;
    const backupDb = new Database(backupPath);
    const count = backupDb.prepare('SELECT count(*) as count FROM test_data').get() as { count: number };
    expect(count.count).toBe(2);
    backupDb.close();
  });
});
