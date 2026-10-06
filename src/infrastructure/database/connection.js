"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DatabaseConnection = void 0;
const better_sqlite3_1 = __importDefault(require("better-sqlite3"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const logger_js_1 = require("../../core/logging/logger.js");
const app_error_js_1 = require("../../core/errors/app-error.js");
const codes_js_1 = require("../../core/errors/codes.js");
class DatabaseConnection {
    db = null;
    dbPath;
    constructor(dbPath) {
        this.dbPath = dbPath;
    }
    get rawDb() {
        if (!this.db) {
            throw new app_error_js_1.AppError('Database is not initialized', codes_js_1.ErrorCodes.DATABASE_INITIALIZATION_FAILED);
        }
        return this.db;
    }
    get path() {
        return this.dbPath;
    }
    initialize() {
        const logger = (0, logger_js_1.getLogger)();
        logger.info({ path: this.dbPath }, 'Initializing SQLite database connection');
        const dbDir = node_path_1.default.dirname(this.dbPath);
        if (!node_fs_1.default.existsSync(dbDir)) {
            node_fs_1.default.mkdirSync(dbDir, { recursive: true });
        }
        try {
            this.db = new better_sqlite3_1.default(this.dbPath);
        }
        catch (err) {
            logger.error({ err, path: this.dbPath }, 'Failed to open SQLite database file');
            throw new app_error_js_1.AppError(`Failed to open SQLite database at ${this.dbPath}: ${err.message}`, codes_js_1.ErrorCodes.DATABASE_INITIALIZATION_FAILED);
        }
        // Apply and verify mandatory SQLite Pragmas per Architecture Doc Section 5
        this.applyPragmas();
        this.verifyPragmas();
        // Verify database quick check at startup
        const checkResult = this.runQuickCheck();
        if (checkResult !== 'ok') {
            logger.error({ checkResult }, 'Database quick check failed');
            throw new app_error_js_1.AppError(`Database integrity check failed: ${checkResult}`, codes_js_1.ErrorCodes.DATABASE_INTEGRITY_CHECK_FAILED);
        }
        logger.info('Database connection initialized and verified successfully');
    }
    applyPragmas() {
        if (!this.db)
            return;
        // WAL mode
        this.db.pragma('journal_mode = WAL');
        // Enforce foreign keys
        this.db.pragma('foreign_keys = ON');
        // Busy timeout 5000ms
        this.db.pragma('busy_timeout = 5000');
        // Synchronous FULL (2) for financial durability
        this.db.pragma('synchronous = FULL');
    }
    verifyPragmas() {
        if (!this.db) {
            throw new app_error_js_1.AppError('Database is not initialized', codes_js_1.ErrorCodes.DATABASE_INITIALIZATION_FAILED);
        }
        const journalModeResult = this.db.pragma('journal_mode', { simple: true });
        const foreignKeysResult = this.db.pragma('foreign_keys', { simple: true });
        const busyTimeoutResult = this.db.pragma('busy_timeout', { simple: true });
        const synchronousResult = this.db.pragma('synchronous', { simple: true });
        const pragmas = {
            journalMode: String(journalModeResult).toLowerCase(),
            foreignKeys: foreignKeysResult === 1,
            busyTimeout: busyTimeoutResult,
            synchronous: synchronousResult === 2 ? 'FULL' : synchronousResult
        };
        if (pragmas.journalMode !== 'wal') {
            throw new app_error_js_1.AppError(`Expected journal_mode = wal, got ${pragmas.journalMode}`, codes_js_1.ErrorCodes.DATABASE_PRAGMA_CHECK_FAILED);
        }
        if (!pragmas.foreignKeys) {
            throw new app_error_js_1.AppError(`Expected foreign_keys = ON, got ${foreignKeysResult}`, codes_js_1.ErrorCodes.DATABASE_PRAGMA_CHECK_FAILED);
        }
        if (pragmas.busyTimeout < 5000) {
            throw new app_error_js_1.AppError(`Expected busy_timeout >= 5000, got ${pragmas.busyTimeout}`, codes_js_1.ErrorCodes.DATABASE_PRAGMA_CHECK_FAILED);
        }
        if (pragmas.synchronous !== 'FULL' && pragmas.synchronous !== 2) {
            throw new app_error_js_1.AppError(`Expected synchronous = FULL, got ${pragmas.synchronous}`, codes_js_1.ErrorCodes.DATABASE_PRAGMA_CHECK_FAILED);
        }
        return pragmas;
    }
    runQuickCheck() {
        if (!this.db) {
            throw new app_error_js_1.AppError('Database is not initialized', codes_js_1.ErrorCodes.DATABASE_INITIALIZATION_FAILED);
        }
        const result = this.db.pragma('quick_check', { simple: true });
        return result;
    }
    runIntegrityCheck() {
        if (!this.db) {
            throw new app_error_js_1.AppError('Database is not initialized', codes_js_1.ErrorCodes.DATABASE_INITIALIZATION_FAILED);
        }
        const result = this.db.pragma('integrity_check', { simple: true });
        return result;
    }
    async backup(destinationPath) {
        if (!this.db) {
            throw new app_error_js_1.AppError('Database is not initialized', codes_js_1.ErrorCodes.DATABASE_INITIALIZATION_FAILED);
        }
        const logger = (0, logger_js_1.getLogger)();
        logger.info({ destinationPath }, 'Starting SQLite online backup');
        const destDir = node_path_1.default.dirname(destinationPath);
        if (!node_fs_1.default.existsSync(destDir)) {
            node_fs_1.default.mkdirSync(destDir, { recursive: true });
        }
        // Using better-sqlite3 native backup API
        await this.db.backup(destinationPath);
        // Verify backup integrity
        const backupDb = new better_sqlite3_1.default(destinationPath, { readonly: true });
        try {
            const integrity = backupDb.pragma('integrity_check', { simple: true });
            if (integrity !== 'ok') {
                throw new app_error_js_1.AppError(`Backup verification failed: integrity_check returned "${integrity}"`, codes_js_1.ErrorCodes.DATABASE_INTEGRITY_CHECK_FAILED);
            }
        }
        finally {
            backupDb.close();
        }
        logger.info({ destinationPath }, 'SQLite online backup completed and verified');
    }
    close() {
        if (this.db) {
            try {
                // Run checkpoint before closing
                this.db.pragma('wal_checkpoint(TRUNCATE)');
                this.db.close();
            }
            catch (err) {
                (0, logger_js_1.getLogger)().warn({ err }, 'Error during database close');
            }
            finally {
                this.db = null;
            }
        }
    }
}
exports.DatabaseConnection = DatabaseConnection;
//# sourceMappingURL=connection.js.map