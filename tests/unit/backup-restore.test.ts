import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { BackupRestoreService } from '../../src/application/system/backup-restore.service.js';

describe('Phase 11: Backup & Recovery Service', () => {
  let tempDir: string;
  let dbPath: string;
  let connection: DatabaseConnection;
  let backupService: BackupRestoreService;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-backup-test-'));
    dbPath = path.join(tempDir, 'pos.db');
    connection = new DatabaseConnection(dbPath);
    connection.initialize();

    const runner = new MigrationRunner(connection.rawDb, allMigrations);
    runner.runPendingMigrations();

    backupService = new BackupRestoreService(connection, path.join(tempDir, 'backups'));
  });

  afterEach(() => {
    connection.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates consistent snapshot backup with sha256 checksum and integrity verification', async () => {
    const meta = await backupService.createBackup('Test Pre-Shift Snapshot');

    expect(meta.id).toBeDefined();
    expect(meta.filename).toBe(`${meta.id}.db`);
    expect(meta.label).toBe('Test Pre-Shift Snapshot');
    expect(meta.sizeBytes).toBeGreaterThan(0);
    expect(meta.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(meta.schemaVersion).toBe(allMigrations.length);
    expect(meta.integrityStatus).toBe('ok');

    // Verify file and sidecar json exist
    const backupFile = path.join(backupService.getBackupsDirectory(), meta.filename);
    const metaFile = path.join(backupService.getBackupsDirectory(), `${meta.id}.meta.json`);
    expect(fs.existsSync(backupFile)).toBe(true);
    expect(fs.existsSync(metaFile)).toBe(true);
  });

  it('lists created backups sorted newest first', async () => {
    await backupService.createBackup('Backup 1');
    await backupService.createBackup('Backup 2');

    const list = await backupService.listBackups();
    expect(list.length).toBe(2);
    expect(list[0].label).toBe('Backup 2');
    expect(list[1].label).toBe('Backup 1');
  });

  it('retrieves backup by id', async () => {
    const created = await backupService.createBackup('Target Backup');
    const retrieved = await backupService.getBackup(created.id);

    expect(retrieved).not.toBeNull();
    expect(retrieved?.id).toBe(created.id);
    expect(retrieved?.label).toBe('Target Backup');
  });

  it('safely restores database and verifies integrity after restore', async () => {
    // 1. Seed some distinct records
    connection.rawDb.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, currency_code, fiscal_mode, status, created_at, updated_at)
      VALUES ('org_snap_1', 'Original Supermarket', 'Original LLC', '111-222', 'EGP', 'OFF', 'ACTIVE', '2026-10-07T00:00:00Z', '2026-10-07T00:00:00Z')
    `).run();

    // 2. Take backup
    const snapshot = await backupService.createBackup('Pre-Change Snapshot');

    // 3. Mutate the live database
    connection.rawDb.prepare(`
      UPDATE organizations SET name = 'Mutated Store Name' WHERE id = 'org_snap_1'
    `).run();

    const mutatedOrg = connection.rawDb.prepare("SELECT name FROM organizations WHERE id = 'org_snap_1'").get() as any;
    expect(mutatedOrg.name).toBe('Mutated Store Name');

    // 4. Restore from snapshot
    const restoreResult = await backupService.restoreBackup(snapshot.id);
    expect(restoreResult.success).toBe(true);
    expect(restoreResult.backupId).toBe(snapshot.id);

    // 5. Verify the live database was reverted to the snapshot state
    const revertedOrg = connection.rawDb.prepare("SELECT name FROM organizations WHERE id = 'org_snap_1'").get() as any;
    expect(revertedOrg.name).toBe('Original Supermarket');
  });

  it('rejects restore if backup id does not exist', async () => {
    await expect(backupService.restoreBackup('non_existent_id')).rejects.toThrow('not found');
  });
});
