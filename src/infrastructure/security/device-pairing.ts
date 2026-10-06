import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface PairedDevice {
  device_id: string;
  device_name: string;
  device_type: string;
  is_revoked: number;
  paired_at: string;
  last_seen_at: string | null;
}

export class DevicePairingManager {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
    this.initializeTables();
  }

  private initializeTables(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS paired_devices (
        device_id TEXT PRIMARY KEY,
        device_name TEXT NOT NULL,
        device_type TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        is_revoked INTEGER NOT NULL DEFAULT 0,
        paired_at TEXT NOT NULL,
        last_seen_at TEXT
      );

      CREATE TABLE IF NOT EXISTS pairing_codes (
        code TEXT PRIMARY KEY,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        is_used INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  public createPairingCode(ttlMinutes = 5): { code: string; expiresAt: string } {
    // Generate a secure 6-digit numeric code
    const code = crypto.randomInt(100000, 999999).toString();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000).toISOString();

    this.db.prepare(`
      INSERT INTO pairing_codes (code, expires_at, created_at, is_used)
      VALUES (?, ?, ?, 0)
    `).run(code, expiresAt, now.toISOString());

    return { code, expiresAt };
  }

  public pairDevice(
    code: string,
    deviceId: string,
    deviceName: string,
    deviceType: string
  ): { deviceToken: string; deviceId: string } {
    const row = this.db.prepare(`
      SELECT code, expires_at, is_used FROM pairing_codes WHERE code = ?
    `).get(code) as { code: string; expires_at: string; is_used: number } | undefined;

    if (!row) {
      throw new AppError('Invalid pairing code', ErrorCodes.INVALID_PAIRING_CODE, 400);
    }

    if (row.is_used === 1) {
      throw new AppError('Pairing code has already been used', ErrorCodes.INVALID_PAIRING_CODE, 400);
    }

    if (new Date() > new Date(row.expires_at)) {
      throw new AppError('Pairing code has expired', ErrorCodes.PAIRING_CODE_EXPIRED, 400);
    }

    // Generate unique device token and store its hash
    const deviceToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(deviceToken).digest('hex');
    const now = new Date().toISOString();

    const tx = this.db.transaction(() => {
      this.db.prepare(`
        UPDATE pairing_codes SET is_used = 1 WHERE code = ?
      `).run(code);

      this.db.prepare(`
        INSERT OR REPLACE INTO paired_devices (device_id, device_name, device_type, token_hash, is_revoked, paired_at, last_seen_at)
        VALUES (?, ?, ?, ?, 0, ?, ?)
      `).run(deviceId, deviceName, deviceType, tokenHash, now, now);
    });

    tx.immediate();

    return { deviceToken, deviceId };
  }

  public authenticateToken(token: string): PairedDevice {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const device = this.db.prepare(`
      SELECT device_id, device_name, device_type, is_revoked, paired_at, last_seen_at
      FROM paired_devices WHERE token_hash = ?
    `).get(tokenHash) as PairedDevice | undefined;

    if (!device) {
      throw new AppError('Device token is not recognized or device is unpaired', ErrorCodes.DEVICE_NOT_PAIRED, 401);
    }

    if (device.is_revoked === 1) {
      throw new AppError('Device has been revoked by administrator', ErrorCodes.DEVICE_REVOKED, 403);
    }

    // Update last seen asynchronously or synchronously
    this.db.prepare(`
      UPDATE paired_devices SET last_seen_at = ? WHERE device_id = ?
    `).run(new Date().toISOString(), device.device_id);

    return device;
  }

  public revokeDevice(deviceId: string): boolean {
    const result = this.db.prepare(`
      UPDATE paired_devices SET is_revoked = 1 WHERE device_id = ?
    `).run(deviceId);
    return result.changes > 0;
  }

  public listDevices(): PairedDevice[] {
    return this.db.prepare(`
      SELECT device_id, device_name, device_type, is_revoked, paired_at, last_seen_at
      FROM paired_devices ORDER BY paired_at DESC
    `).all() as PairedDevice[];
  }
}
