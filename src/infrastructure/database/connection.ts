import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { getLogger } from '../../core/logging/logger.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface DatabasePragmas {
  journalMode: string;
  foreignKeys: boolean;
  busyTimeout: number;
  synchronous: string | number;
}

export class DatabaseConnection {
  private db: Database.Database | null = null;
  private readOnlyDb: Database.Database | null = null;
  private readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
  }

  private dbProxy: Database.Database | null = null;
  private readDbProxy: Database.Database | null = null;

  get rawDb(): Database.Database {
    if (!this.dbProxy) {
      this.dbProxy = new Proxy({} as Database.Database, {
        get: (_target, prop) => {
          if (!this.db) {
            throw new AppError('Database is not initialized', ErrorCodes.DATABASE_INITIALIZATION_FAILED);
          }
          const val = (this.db as any)[prop];
          if (typeof val === 'function') {
            return val.bind(this.db);
          }
          return val;
        },
        set: (_target, prop, value) => {
          if (!this.db) {
            throw new AppError('Database is not initialized', ErrorCodes.DATABASE_INITIALIZATION_FAILED);
          }
          (this.db as any)[prop] = value;
          return true;
        }
      });
    }
    return this.dbProxy;
  }

  /**
   * Separate read-only connection per Architecture Section 5 Rule 4
   * Used for reports and analytical queries so reads never lock the serialized writer.
   */
  get readDb(): Database.Database {
    if (!this.readDbProxy) {
      this.readDbProxy = new Proxy({} as Database.Database, {
        get: (_target, prop) => {
          const active = this.getOrCreateReadDb();
          const val = (active as any)[prop];
          if (typeof val === 'function') {
            return val.bind(active);
          }
          return val;
        },
        set: (_target, prop, value) => {
          const active = this.getOrCreateReadDb();
          (active as any)[prop] = value;
          return true;
        }
      });
    }
    return this.readDbProxy;
  }

  private getOrCreateReadDb(): Database.Database {
    if (!this.readOnlyDb) {
      if (!this.db) {
        throw new AppError('Database is not initialized', ErrorCodes.DATABASE_INITIALIZATION_FAILED);
      }
      this.readOnlyDb = new Database(this.dbPath, { readonly: true });
      this.readOnlyDb.pragma('journal_mode = WAL');
      this.readOnlyDb.pragma('busy_timeout = 5000');
    }
    return this.readOnlyDb;
  }

  get path(): string {
    return this.dbPath;
  }


  initialize(): void {
    const logger = getLogger();
    logger.info({ path: this.dbPath }, 'Initializing SQLite database connection');

    const dbDir = path.dirname(this.dbPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }

    try {
      this.db = new Database(this.dbPath);
    } catch (err) {
      logger.error({ err, path: this.dbPath }, 'Failed to open SQLite database file');
      throw new AppError(
        `Failed to open SQLite database at ${this.dbPath}: ${(err as Error).message}`,
        ErrorCodes.DATABASE_INITIALIZATION_FAILED
      );
    }

    // Apply and verify mandatory SQLite Pragmas per Architecture Doc Section 5
    this.applyPragmas();
    this.verifyPragmas();

    // Verify database quick check at startup
    const checkResult = this.runQuickCheck();
    if (checkResult !== 'ok') {
      logger.error({ checkResult }, 'Database quick check failed');
      throw new AppError(
        `Database integrity check failed: ${checkResult}`,
        ErrorCodes.DATABASE_INTEGRITY_CHECK_FAILED
      );
    }

    logger.info('Database connection initialized and verified successfully');
  }

  private applyPragmas(): void {
    if (!this.db) return;
    // WAL mode
    this.db.pragma('journal_mode = WAL');
    // Enforce foreign keys
    this.db.pragma('foreign_keys = ON');
    // Busy timeout 5000ms
    this.db.pragma('busy_timeout = 5000');
    // Synchronous FULL (2) for financial durability
    this.db.pragma('synchronous = FULL');
  }

  public verifyPragmas(): DatabasePragmas {
    if (!this.db) {
      throw new AppError('Database is not initialized', ErrorCodes.DATABASE_INITIALIZATION_FAILED);
    }

    const journalModeResult = this.db.pragma('journal_mode', { simple: true }) as string;
    const foreignKeysResult = this.db.pragma('foreign_keys', { simple: true }) as number;
    const busyTimeoutResult = this.db.pragma('busy_timeout', { simple: true }) as number;
    const synchronousResult = this.db.pragma('synchronous', { simple: true }) as number;

    const pragmas: DatabasePragmas = {
      journalMode: String(journalModeResult).toLowerCase(),
      foreignKeys: foreignKeysResult === 1,
      busyTimeout: busyTimeoutResult,
      synchronous: synchronousResult === 2 ? 'FULL' : synchronousResult
    };

    if (pragmas.journalMode !== 'wal') {
      throw new AppError(
        `Expected journal_mode = wal, got ${pragmas.journalMode}`,
        ErrorCodes.DATABASE_PRAGMA_CHECK_FAILED
      );
    }

    if (!pragmas.foreignKeys) {
      throw new AppError(
        `Expected foreign_keys = ON, got ${foreignKeysResult}`,
        ErrorCodes.DATABASE_PRAGMA_CHECK_FAILED
      );
    }

    if (pragmas.busyTimeout < 5000) {
      throw new AppError(
        `Expected busy_timeout >= 5000, got ${pragmas.busyTimeout}`,
        ErrorCodes.DATABASE_PRAGMA_CHECK_FAILED
      );
    }

    if (pragmas.synchronous !== 'FULL' && pragmas.synchronous !== 2) {
      throw new AppError(
        `Expected synchronous = FULL, got ${pragmas.synchronous}`,
        ErrorCodes.DATABASE_PRAGMA_CHECK_FAILED
      );
    }

    return pragmas;
  }

  public runQuickCheck(): string {
    if (!this.db) {
      throw new AppError('Database is not initialized', ErrorCodes.DATABASE_INITIALIZATION_FAILED);
    }
    const result = this.db.pragma('quick_check', { simple: true }) as string;
    return result;
  }

  public runIntegrityCheck(): string {
    if (!this.db) {
      throw new AppError('Database is not initialized', ErrorCodes.DATABASE_INITIALIZATION_FAILED);
    }
    const result = this.db.pragma('integrity_check', { simple: true }) as string;
    return result;
  }

  public async backup(destinationPath: string): Promise<void> {
    if (!this.db) {
      throw new AppError('Database is not initialized', ErrorCodes.DATABASE_INITIALIZATION_FAILED);
    }

    const logger = getLogger();
    logger.info({ destinationPath }, 'Starting SQLite online backup');

    const destDir = path.dirname(destinationPath);
    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }

    // Using better-sqlite3 native backup API
    await this.db.backup(destinationPath);

    // Verify backup integrity
    const backupDb = new Database(destinationPath, { readonly: true });
    try {
      const integrity = backupDb.pragma('integrity_check', { simple: true }) as string;
      if (integrity !== 'ok') {
        throw new AppError(
          `Backup verification failed: integrity_check returned "${integrity}"`,
          ErrorCodes.DATABASE_INTEGRITY_CHECK_FAILED
        );
      }
    } finally {
      backupDb.close();
    }

    logger.info({ destinationPath }, 'SQLite online backup completed and verified');
  }

  public setBusyTimeout(timeoutMs: number): void {
    if (!this.db) {
      throw new AppError('Database is not initialized', ErrorCodes.DATABASE_INITIALIZATION_FAILED);
    }
    const safeTimeout = Math.max(5000, timeoutMs);
    this.db.pragma(`busy_timeout = ${safeTimeout}`);
  }

  public checkpoint(mode: 'PASSIVE' | 'FULL' | 'RESTART' | 'TRUNCATE' = 'PASSIVE'): void {
    if (!this.db) {
      throw new AppError('Database is not initialized', ErrorCodes.DATABASE_INITIALIZATION_FAILED);
    }
    this.db.pragma(`wal_checkpoint(${mode})`);
  }

  public reopen(): void {
    this.close();
    this.initialize();
  }

  public withBusyRetry<T>(operation: () => T, maxRetries = 5, initialDelayMs = 50): T {
    let attempt = 0;
    while (true) {
      try {
        return operation();
      } catch (err: any) {
        const isBusy =
          err?.code === 'SQLITE_BUSY' ||
          err?.code === 'SQLITE_LOCKED' ||
          (typeof err?.message === 'string' &&
            (err.message.includes('database is locked') ||
              err.message.includes('database is busy')));

        if (isBusy && attempt < maxRetries) {
          attempt++;
          const jitter = Math.floor(Math.random() * 30);
          const backoffMs = initialDelayMs * Math.pow(2, attempt - 1) + jitter;
          getLogger().warn(
            { attempt, maxRetries, backoffMs, errCode: err?.code },
            'Database busy or locked, retrying operation with exponential backoff'
          );
          // Synchronous sleep since better-sqlite3 runs synchronously on current thread
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, backoffMs);
          continue;
        }
        throw err;
      }
    }
  }

  public close(): void {
    if (this.readOnlyDb) {
      try {
        this.readOnlyDb.close();
      } catch (err) {
        getLogger().warn({ err }, 'Error during read-only database close');
      } finally {
        this.readOnlyDb = null;
      }
    }

    if (this.db) {
      try {
        // Run checkpoint before closing
        this.db.pragma('wal_checkpoint(TRUNCATE)');
        this.db.close();
      } catch (err) {
        getLogger().warn({ err }, 'Error during database close');
      } finally {
        this.db = null;
      }
    }
  }
}

