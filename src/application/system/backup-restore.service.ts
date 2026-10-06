import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { DatabaseConnection } from '../../infrastructure/database/connection.js';
import { getLogger } from '../../core/logging/logger.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';
import { generateUuid } from '../../domain/common/id.js';

export interface BackupMetadata {
  id: string;
  filename: string;
  label: string;
  createdAt: string;
  sizeBytes: number;
  sha256: string;
  schemaVersion: number;
  integrityStatus: string;
}

export interface RestoreResult {
  success: boolean;
  backupId: string;
  restoredAt: string;
  sizeBytes: number;
  previousSchemaVersion: number;
  restoredSchemaVersion: number;
}

export class BackupRestoreService {
  private readonly dbConnection: DatabaseConnection;
  private readonly backupsDir: string;

  constructor(dbConnection: DatabaseConnection, backupsDir?: string) {
    this.dbConnection = dbConnection;
    if (backupsDir) {
      this.backupsDir = backupsDir;
    } else {
      const liveDbDir = path.dirname(dbConnection.path);
      this.backupsDir = path.join(liveDbDir, 'backups');
    }

    if (!fs.existsSync(this.backupsDir)) {
      fs.mkdirSync(this.backupsDir, { recursive: true });
    }
  }

  public getBackupsDirectory(): string {
    return this.backupsDir;
  }

  public async createBackup(label?: string): Promise<BackupMetadata> {
    const logger = getLogger();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const shortId = generateUuid().slice(0, 8);
    const backupId = `backup_${timestamp}_${shortId}`;
    const filename = `${backupId}.db`;
    const destinationPath = path.join(this.backupsDir, filename);

    logger.info({ backupId, destinationPath, label }, 'Initiating point-in-time database backup snapshot');

    // 1. Create consistent online backup via SQLite Backup API
    await this.dbConnection.backup(destinationPath);

    // 2. Query schema version and verify integrity directly from the backup file
    let schemaVersion = 0;
    let integrityStatus = 'unknown';

    const backupDb = new Database(destinationPath, { readonly: true });
    try {
      integrityStatus = backupDb.pragma('integrity_check', { simple: true }) as string;
      if (integrityStatus !== 'ok') {
        throw new AppError(
          `Backup verification failed: integrity_check returned "${integrityStatus}"`,
          ErrorCodes.DATABASE_INTEGRITY_CHECK_FAILED
        );
      }

      const versionRow = backupDb.prepare(
        'SELECT MAX(version) as max_version FROM schema_migrations'
      ).get() as { max_version: number | null } | undefined;
      schemaVersion = versionRow?.max_version ?? 0;
    } finally {
      backupDb.close();
    }

    // 3. Compute SHA-256 hash of backup file
    const fileBuffer = fs.readFileSync(destinationPath);
    const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');
    const sizeBytes = fileBuffer.length;

    const metadata: BackupMetadata = {
      id: backupId,
      filename,
      label: label?.trim() || `Manual Backup ${new Date().toLocaleDateString()}`,
      createdAt: new Date().toISOString(),
      sizeBytes,
      sha256,
      schemaVersion,
      integrityStatus
    };

    // 4. Save metadata sidecar JSON file
    const metaPath = path.join(this.backupsDir, `${backupId}.meta.json`);
    fs.writeFileSync(metaPath, JSON.stringify(metadata, null, 2), 'utf-8');

    logger.info({ backupId, sizeBytes, sha256, schemaVersion }, 'Database backup snapshot successfully created and verified');
    return metadata;
  }

  public async listBackups(): Promise<BackupMetadata[]> {
    if (!fs.existsSync(this.backupsDir)) {
      return [];
    }

    const files = fs.readdirSync(this.backupsDir);
    const metaFiles = files.filter((f) => f.endsWith('.meta.json'));
    const backups: BackupMetadata[] = [];

    for (const metaFile of metaFiles) {
      try {
        const metaPath = path.join(this.backupsDir, metaFile);
        const content = fs.readFileSync(metaPath, 'utf-8');
        const meta = JSON.parse(content) as BackupMetadata;
        const dbPath = path.join(this.backupsDir, meta.filename);

        // Verify that the actual backup database file exists
        if (fs.existsSync(dbPath)) {
          backups.push(meta);
        }
      } catch (err) {
        getLogger().warn({ err, metaFile }, 'Failed to parse backup metadata sidecar file');
      }
    }

    // Sort newest first
    backups.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return backups;
  }

  public async getBackup(id: string): Promise<BackupMetadata | null> {
    const metaPath = path.join(this.backupsDir, `${id}.meta.json`);
    if (!fs.existsSync(metaPath)) {
      return null;
    }
    try {
      const content = fs.readFileSync(metaPath, 'utf-8');
      const meta = JSON.parse(content) as BackupMetadata;
      const dbPath = path.join(this.backupsDir, meta.filename);
      if (!fs.existsSync(dbPath)) {
        return null;
      }
      return meta;
    } catch {
      return null;
    }
  }

  public async restoreBackup(id: string): Promise<RestoreResult> {
    const logger = getLogger();
    logger.warn({ id }, 'Preparing to restore database from backup');

    const meta = await this.getBackup(id);
    if (!meta) {
      throw new AppError(`Backup with id "${id}" not found`, ErrorCodes.NOT_FOUND, 404);
    }

    const backupFilePath = path.join(this.backupsDir, meta.filename);

    // 1. Verify integrity of the backup file before touching live database
    const backupDb = new Database(backupFilePath, { readonly: true });
    let restoredSchemaVersion = 0;
    try {
      const integrity = backupDb.pragma('integrity_check', { simple: true }) as string;
      if (integrity !== 'ok') {
        throw new AppError(
          `Cannot restore corrupt backup file: integrity_check returned "${integrity}"`,
          ErrorCodes.DATABASE_INTEGRITY_CHECK_FAILED,
          400
        );
      }

      // Verify SHA-256 matches metadata
      const fileBuffer = fs.readFileSync(backupFilePath);
      const computedHash = crypto.createHash('sha256').update(fileBuffer).digest('hex');
      if (computedHash !== meta.sha256) {
        throw new AppError(
          `Backup file hash mismatch: expected ${meta.sha256}, got ${computedHash}`,
          ErrorCodes.VALIDATION_FAILED,
          400
        );
      }

      const versionRow = backupDb.prepare(
        'SELECT MAX(version) as max_version FROM schema_migrations'
      ).get() as { max_version: number | null } | undefined;
      restoredSchemaVersion = versionRow?.max_version ?? 0;
    } finally {
      backupDb.close();
    }

    // 2. Query previous live schema version
    let previousSchemaVersion = 0;
    try {
      const prevVersionRow = this.dbConnection.rawDb.prepare(
        'SELECT MAX(version) as max_version FROM schema_migrations'
      ).get() as { max_version: number | null } | undefined;
      previousSchemaVersion = prevVersionRow?.max_version ?? 0;
    } catch {
      // Live DB might be freshly empty or corrupted
    }

    // 3. Create an emergency safety copy of the current live database
    const liveDbPath = this.dbConnection.path;
    const safetySnapshotPath = path.join(
      this.backupsDir,
      `emergency_pre_restore_${Date.now()}.db`
    );

    try {
      if (fs.existsSync(liveDbPath)) {
        await this.dbConnection.backup(safetySnapshotPath);
        logger.info({ safetySnapshotPath }, 'Created emergency pre-restore snapshot');
      }
    } catch (err) {
      logger.warn({ err }, 'Could not create online safety backup of live DB; falling back to direct file copy');
      if (fs.existsSync(liveDbPath)) {
        fs.copyFileSync(liveDbPath, safetySnapshotPath);
      }
    }

    // 4. Safely close active connection
    this.dbConnection.close();

    // 5. Clean up any existing live DB WAL/SHM companion files to prevent WAL inconsistency
    const liveWal = `${liveDbPath}-wal`;
    const liveShm = `${liveDbPath}-shm`;
    if (fs.existsSync(liveWal)) {
      try { fs.unlinkSync(liveWal); } catch {}
    }
    if (fs.existsSync(liveShm)) {
      try { fs.unlinkSync(liveShm); } catch {}
    }

    // 6. Overwrite live DB with backup file
    try {
      fs.copyFileSync(backupFilePath, liveDbPath);

      // 7. Re-initialize connection and verify live DB integrity
      this.dbConnection.initialize();
      const checkResult = this.dbConnection.runIntegrityCheck();
      if (checkResult !== 'ok') {
        throw new Error(`Restored database failed integrity check: ${checkResult}`);
      }
    } catch (restoreError) {
      logger.error({ restoreError }, 'Database restoration failed. Reverting to safety snapshot');
      // Revert to safety copy
      try {
        this.dbConnection.close();
        if (fs.existsSync(safetySnapshotPath)) {
          fs.copyFileSync(safetySnapshotPath, liveDbPath);
          this.dbConnection.initialize();
        }
      } catch (rollbackErr) {
        logger.error({ rollbackErr }, 'Critical error: Failed to rollback to safety snapshot');
      }
      throw new AppError(
        `Failed to restore database: ${(restoreError as Error).message}`,
        ErrorCodes.INTERNAL_ERROR,
        500
      );
    }

    const restoredAt = new Date().toISOString();
    logger.info({ id, restoredAt, previousSchemaVersion, restoredSchemaVersion }, 'Database successfully restored from backup snapshot');

    return {
      success: true,
      backupId: id,
      restoredAt,
      sizeBytes: meta.sizeBytes,
      previousSchemaVersion,
      restoredSchemaVersion
    };
  }
}
