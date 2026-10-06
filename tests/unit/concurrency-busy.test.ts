import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';

describe('Phase 10: Multi-Station Concurrency & BUSY Retry Handling', () => {
  let tempDir: string;
  let dbPath: string;
  let connection: DatabaseConnection;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-concurrency-test-'));
    dbPath = path.join(tempDir, 'pos.db');
    connection = new DatabaseConnection(dbPath);
    connection.initialize();
  });

  afterEach(() => {
    connection.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('verifies WAL mode, busy timeout, and FULL synchronous pragmas', () => {
    const pragmas = connection.verifyPragmas();
    expect(pragmas.journalMode).toBe('wal');
    expect(pragmas.foreignKeys).toBe(true);
    expect(pragmas.busyTimeout).toBeGreaterThanOrEqual(5000);
    expect(pragmas.synchronous).toBe('FULL');
  });

  it('allows dynamically increasing busy timeout for high-concurrency environments', () => {
    connection.setBusyTimeout(15000);
    const pragmas = connection.verifyPragmas();
    expect(pragmas.busyTimeout).toBe(15000);
  });

  it('performs WAL checkpointing successfully', () => {
    connection.rawDb.exec('CREATE TABLE test_checkpoint (id TEXT PRIMARY KEY, val INTEGER)');
    connection.rawDb.exec("INSERT INTO test_checkpoint VALUES ('1', 100)");
    expect(() => connection.checkpoint('PASSIVE')).not.toThrow();
    expect(() => connection.checkpoint('TRUNCATE')).not.toThrow();
  });

  it('automatically retries and recovers from transient SQLITE_BUSY errors', () => {
    let attempts = 0;
    const result = connection.withBusyRetry(() => {
      attempts++;
      if (attempts < 3) {
        const busyErr: any = new Error('database is locked');
        busyErr.code = 'SQLITE_BUSY';
        throw busyErr;
      }
      return 'success_after_busy';
    }, 5, 20);

    expect(attempts).toBe(3);
    expect(result).toBe('success_after_busy');
  });

  it('throws non-busy errors immediately without retry loop', () => {
    let attempts = 0;
    expect(() => {
      connection.withBusyRetry(() => {
        attempts++;
        throw new Error('UNIQUE constraint failed');
      }, 5, 20);
    }).toThrow('UNIQUE constraint failed');

    expect(attempts).toBe(1);
  });
});
