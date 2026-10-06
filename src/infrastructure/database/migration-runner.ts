import Database from 'better-sqlite3';
import { getLogger } from '../../core/logging/logger.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';
import { Migration, allMigrations } from './migrations/index.js';

export interface MigrationRecord {
  version: number;
  name: string;
  applied_at: string;
}

export class MigrationRunner {
  private readonly db: Database.Database;
  private readonly defaultMigrations: Migration[];

  constructor(db: Database.Database, defaultMigrations: Migration[] = allMigrations) {
    this.db = db;
    this.defaultMigrations = defaultMigrations;
  }

  public ensureMigrationsTable(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
  }

  public getAppliedMigrations(): MigrationRecord[] {
    this.ensureMigrationsTable();
    const rows = this.db.prepare(
      'SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC'
    ).all() as MigrationRecord[];
    return rows;
  }

  public getCurrentVersion(): number {
    this.ensureMigrationsTable();
    const row = this.db.prepare(
      'SELECT MAX(version) as max_version FROM schema_migrations'
    ).get() as { max_version: number | null };
    return row?.max_version ?? 0;
  }

  public runPendingMigrations(migrations: Migration[] = this.defaultMigrations): number {
    const logger = getLogger();
    this.ensureMigrationsTable();

    const applied = this.getAppliedMigrations();
    const appliedVersions = new Set(applied.map(m => m.version));

    const pending = migrations
      .filter(m => !appliedVersions.has(m.version))
      .sort((a, b) => a.version - b.version);

    if (pending.length === 0) {
      logger.info('Database schema is up to date. No pending migrations.');
      return this.getCurrentVersion();
    }

    logger.info({ pendingCount: pending.length }, 'Applying pending database migrations');

    for (const migration of pending) {
      logger.info({ version: migration.version, name: migration.name }, 'Applying migration');

      const applyTx = this.db.transaction(() => {
        migration.up(this.db);
        this.db.prepare(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
        ).run(migration.version, migration.name, new Date().toISOString());
      });

      try {
        applyTx.immediate();
        logger.info({ version: migration.version, name: migration.name }, 'Migration applied successfully');
      } catch (err) {
        logger.error({ err, version: migration.version, name: migration.name }, 'Migration failed to apply');
        throw new AppError(
          `Migration ${migration.version} (${migration.name}) failed: ${(err as Error).message}`,
          ErrorCodes.MIGRATION_EXECUTION_FAILED,
          500,
          { version: migration.version, name: migration.name }
        );
      }
    }

    return this.getCurrentVersion();
  }
}
