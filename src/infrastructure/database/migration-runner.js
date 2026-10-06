"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MigrationRunner = void 0;
const logger_js_1 = require("../../core/logging/logger.js");
const app_error_js_1 = require("../../core/errors/app-error.js");
const codes_js_1 = require("../../core/errors/codes.js");
const index_js_1 = require("./migrations/index.js");
class MigrationRunner {
    db;
    constructor(db) {
        this.db = db;
    }
    ensureMigrationsTable() {
        this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    }
    getAppliedMigrations() {
        this.ensureMigrationsTable();
        const rows = this.db.prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC').all();
        return rows;
    }
    getCurrentVersion() {
        this.ensureMigrationsTable();
        const row = this.db.prepare('SELECT MAX(version) as max_version FROM schema_migrations').get();
        return row?.max_version ?? 0;
    }
    runPendingMigrations(migrations = index_js_1.allMigrations) {
        const logger = (0, logger_js_1.getLogger)();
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
                this.db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(migration.version, migration.name, new Date().toISOString());
            });
            try {
                applyTx.immediate();
                logger.info({ version: migration.version, name: migration.name }, 'Migration applied successfully');
            }
            catch (err) {
                logger.error({ err, version: migration.version, name: migration.name }, 'Migration failed to apply');
                throw new app_error_js_1.AppError(`Migration ${migration.version} (${migration.name}) failed: ${err.message}`, codes_js_1.ErrorCodes.MIGRATION_EXECUTION_FAILED, 500, { version: migration.version, name: migration.name });
            }
        }
        return this.getCurrentVersion();
    }
}
exports.MigrationRunner = MigrationRunner;
//# sourceMappingURL=migration-runner.js.map