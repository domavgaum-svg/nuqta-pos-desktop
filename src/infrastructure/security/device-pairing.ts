import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';
import { generateUuid } from '../../domain/common/id.js';
import { LockoutManager } from './lockout-manager.js';
import { LockoutPolicyOptions } from '../../domain/security/lockout-policy.js';

export type DeviceType = 'HOST' | 'POS' | 'ADMIN' | 'KITCHEN';
export type DeviceStatus = 'ACTIVE' | 'REVOKED' | 'DISABLED';

export interface PairedDevice {
  id: string; // Internal primary key (UUID)
  branch_id: string;
  device_id: string; // Human-readable device code (e.g. 'POS-01'), backward-compatible
  device_code: string;
  device_name: string; // Display name, backward-compatible
  name: string;
  device_type: DeviceType;
  status: DeviceStatus;
  is_revoked: number; // 1 if REVOKED, 0 otherwise, backward-compatible
  paired_at: string;
  last_seen_at: string | null;
  last_seen_app_version?: string | null;
  last_seen_protocol_version?: string | null;
}

export interface PairingCodeInfo {
  code: string;
  expiresAt: string;
  branchId: string;
}

export interface PairDeviceResult {
  deviceToken: string;
  deviceId: string;
  id: string;
}

export interface DevicePairingManagerOptions {
  lockoutOptions?: LockoutPolicyOptions;
}

export class DevicePairingManager {
  private readonly db: Database.Database;
  private readonly lockoutManager: LockoutManager;

  constructor(db: Database.Database, options?: DevicePairingManagerOptions) {
    this.db = db;
    this.lockoutManager = new LockoutManager(options?.lockoutOptions || {
      maxFailedAttempts: 5,
      lockoutDurationMs: 15 * 60 * 1000, // 15 minutes
      backoffThreshold: 3,
      baseBackoffMs: 1000,
      attemptWindowMs: 15 * 60 * 1000
    });
    this.initializeTables();
  }

  private initializeTables(): void {
    // Ensure Phase 1 compliant tables and relations exist
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS organizations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        currency_code TEXT NOT NULL DEFAULT 'EGP',
        timezone TEXT NOT NULL DEFAULT 'Africa/Cairo',
        business_day_start_time TEXT NOT NULL DEFAULT '00:00:00',
        fiscal_mode TEXT NOT NULL DEFAULT 'OFF',
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS branches (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(organization_id, code)
      );

      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
        device_code TEXT NOT NULL,
        name TEXT NOT NULL,
        device_type TEXT NOT NULL CHECK(device_type IN ('HOST', 'POS', 'ADMIN', 'KITCHEN')),
        status TEXT NOT NULL CHECK(status IN ('ACTIVE', 'REVOKED', 'DISABLED')) DEFAULT 'ACTIVE',
        paired_at TEXT,
        last_seen_at TEXT,
        last_seen_app_version TEXT,
        last_seen_protocol_version TEXT,
        token_hash TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(branch_id, device_code)
      );

      CREATE TABLE IF NOT EXISTS pairing_codes (
        code TEXT PRIMARY KEY,
        branch_id TEXT REFERENCES branches(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        is_used INTEGER NOT NULL DEFAULT 0 CHECK(is_used IN (0, 1))
      );
    `);
  }

  public ensureDefaultBranch(): string {
    const existingBranch = this.db.prepare(
      `SELECT id FROM branches WHERE status = 'ACTIVE' LIMIT 1`
    ).get() as { id: string } | undefined;

    if (existingBranch) {
      return existingBranch.id;
    }

    const orgId = generateUuid();
    const branchId = generateUuid();
    const now = new Date().toISOString();

    const tx = this.db.transaction(() => {
      this.db.prepare(`
        INSERT OR IGNORE INTO organizations (id, name, created_at, updated_at)
        VALUES (?, 'Default Organization', ?, ?)
      `).run(orgId, now, now);

      this.db.prepare(`
        INSERT OR IGNORE INTO branches (id, organization_id, code, name, created_at, updated_at)
        VALUES (?, ?, 'MAIN', 'Main Branch', ?, ?)
      `).run(branchId, orgId, now, now);
    });

    tx.immediate();
    return branchId;
  }

  public normalizeDeviceType(type: string): DeviceType {
    const upper = (type || '').trim().toUpperCase();
    if (upper === 'POS' || upper === 'CASHIER' || upper === 'CASHIER_STATION') {
      return 'POS';
    }
    if (upper === 'HOST') {
      return 'HOST';
    }
    if (upper === 'ADMIN') {
      return 'ADMIN';
    }
    if (upper === 'KITCHEN') {
      return 'KITCHEN';
    }
    return 'POS';
  }

  public createPairingCode(ttlMinutes = 5, branchId?: string): PairingCodeInfo {
    const code = crypto.randomInt(100000, 999999).toString();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000).toISOString();
    const targetBranchId = branchId || this.ensureDefaultBranch();

    this.db.prepare(`
      INSERT INTO pairing_codes (code, branch_id, expires_at, created_at, is_used)
      VALUES (?, ?, ?, ?, 0)
    `).run(code, targetBranchId, expiresAt, now.toISOString());

    return {
      code,
      expiresAt,
      branchId: targetBranchId
    };
  }

  public pairDevice(
    code: string,
    deviceId: string,
    deviceName: string,
    deviceType: string,
    options: {
      branchId?: string;
      appVersion?: string;
      protocolVersion?: string;
      attemptKey?: string;
      now?: number;
    } = {}
  ): PairDeviceResult {
    const attemptKey = options.attemptKey || deviceId || 'global_pairing_attempt';
    const attemptNow = options.now !== undefined ? options.now : Date.now();

    // 1. Rate limiting & Brute Force Prevention (Phase 2 Security Foundation)
    const lockoutEval = this.lockoutManager.check(attemptKey, attemptNow);
    if (!lockoutEval.allowed) {
      if (lockoutEval.isLocked) {
        throw new AppError(
          `Too many failed pairing attempts. Locked out for ${Math.ceil(lockoutEval.retryAfterMs / 1000)} seconds.`,
          ErrorCodes.TOO_MANY_ATTEMPTS,
          429,
          { retryAfterMs: lockoutEval.retryAfterMs }
        );
      }
      throw new AppError(
        `Too many rapid pairing attempts. Please wait ${Math.ceil(lockoutEval.retryAfterMs / 1000)} seconds before retrying.`,
        ErrorCodes.TOO_MANY_ATTEMPTS,
        429,
        { retryAfterMs: lockoutEval.retryAfterMs }
      );
    }

    if (!code || typeof code !== 'string') {
      this.lockoutManager.recordFailure(attemptKey, attemptNow);
      throw new AppError('Pairing code is required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    if (!deviceId || typeof deviceId !== 'string') {
      throw new AppError('deviceId is required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    if (!deviceName || typeof deviceName !== 'string') {
      throw new AppError('deviceName is required', ErrorCodes.VALIDATION_FAILED, 400);
    }

    const row = this.db.prepare(`
      SELECT code, branch_id, expires_at, is_used FROM pairing_codes WHERE code = ?
    `).get(code) as { code: string; branch_id: string | null; expires_at: string; is_used: number } | undefined;

    if (!row) {
      this.lockoutManager.recordFailure(attemptKey, attemptNow);
      throw new AppError('Invalid pairing code', ErrorCodes.INVALID_PAIRING_CODE, 400);
    }

    if (row.is_used === 1) {
      this.lockoutManager.recordFailure(attemptKey, attemptNow);
      throw new AppError('Pairing code has already been used', ErrorCodes.INVALID_PAIRING_CODE, 400);
    }

    if (new Date() > new Date(row.expires_at)) {
      this.lockoutManager.recordFailure(attemptKey, attemptNow);
      throw new AppError('Pairing code has expired', ErrorCodes.PAIRING_CODE_EXPIRED, 400);
    }

    // Valid attempt - clear any previous failure strikes
    this.lockoutManager.recordSuccess(attemptKey);

    const targetBranchId = options.branchId || row.branch_id || this.ensureDefaultBranch();
    const normalizedType = this.normalizeDeviceType(deviceType);

    // 2. High-entropy token generation: 32 bytes (256 bits) cryptographically random
    const deviceToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(deviceToken).digest('hex');
    const now = new Date().toISOString();

    // Check if device already exists in this branch
    const existing = this.db.prepare(`
      SELECT id, status FROM devices WHERE branch_id = ? AND device_code = ?
    `).get(targetBranchId, deviceId) as { id: string; status: string } | undefined;

    let internalId: string;

    const tx = this.db.transaction(() => {
      // Mark code as used
      this.db.prepare(`
        UPDATE pairing_codes SET is_used = 1 WHERE code = ?
      `).run(code);

      if (existing) {
        internalId = existing.id;
        this.db.prepare(`
          UPDATE devices
          SET name = ?,
              device_type = ?,
              token_hash = ?,
              status = 'ACTIVE',
              paired_at = ?,
              last_seen_at = ?,
              last_seen_app_version = ?,
              last_seen_protocol_version = ?,
              updated_at = ?
          WHERE id = ?
        `).run(
          deviceName,
          normalizedType,
          tokenHash,
          now,
          now,
          options.appVersion || null,
          options.protocolVersion || null,
          now,
          internalId
        );
      } else {
        internalId = generateUuid();
        this.db.prepare(`
          INSERT INTO devices (
            id, branch_id, device_code, name, device_type, status,
            paired_at, last_seen_at, last_seen_app_version, last_seen_protocol_version,
            token_hash, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?)
        `).run(
          internalId,
          targetBranchId,
          deviceId,
          deviceName,
          normalizedType,
          now,
          now,
          options.appVersion || null,
          options.protocolVersion || null,
          tokenHash,
          now,
          now
        );
      }
    });

    tx.immediate();

    return {
      deviceToken,
      deviceId,
      id: internalId!
    };
  }

  public authenticateToken(token: string): PairedDevice {
    if (!token || typeof token !== 'string') {
      throw new AppError('Missing device authentication token', ErrorCodes.UNAUTHORIZED, 401);
    }

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const device = this.db.prepare(`
      SELECT id, branch_id, device_code, name, device_type, status,
             paired_at, last_seen_at, last_seen_app_version, last_seen_protocol_version
      FROM devices WHERE token_hash = ?
    `).get(tokenHash) as {
      id: string;
      branch_id: string;
      device_code: string;
      name: string;
      device_type: DeviceType;
      status: DeviceStatus;
      paired_at: string | null;
      last_seen_at: string | null;
      last_seen_app_version: string | null;
      last_seen_protocol_version: string | null;
    } | undefined;

    if (!device) {
      throw new AppError('Device token is not recognized or device is unpaired', ErrorCodes.DEVICE_NOT_PAIRED, 401);
    }

    if (device.status === 'REVOKED') {
      throw new AppError('Device has been revoked by administrator', ErrorCodes.DEVICE_REVOKED, 403);
    }

    if (device.status === 'DISABLED') {
      throw new AppError('Device is disabled', ErrorCodes.DEVICE_DISABLED, 403);
    }

    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE devices SET last_seen_at = ?, updated_at = ? WHERE id = ?
    `).run(now, now, device.id);

    return {
      id: device.id,
      branch_id: device.branch_id,
      device_id: device.device_code,
      device_code: device.device_code,
      device_name: device.name,
      name: device.name,
      device_type: device.device_type,
      status: device.status,
      is_revoked: 0,
      paired_at: device.paired_at || now,
      last_seen_at: now,
      last_seen_app_version: device.last_seen_app_version,
      last_seen_protocol_version: device.last_seen_protocol_version
    };
  }

  public revokeDevice(deviceIdOrCode: string): boolean {
    const now = new Date().toISOString();
    const result = this.db.prepare(`
      UPDATE devices
      SET status = 'REVOKED', updated_at = ?
      WHERE device_code = ? OR id = ?
    `).run(now, deviceIdOrCode, deviceIdOrCode);

    return result.changes > 0;
  }

  public disableDevice(deviceIdOrCode: string): boolean {
    const now = new Date().toISOString();
    const result = this.db.prepare(`
      UPDATE devices
      SET status = 'DISABLED', updated_at = ?
      WHERE device_code = ? OR id = ?
    `).run(now, deviceIdOrCode, deviceIdOrCode);

    return result.changes > 0;
  }

  public enableDevice(deviceIdOrCode: string): boolean {
    const now = new Date().toISOString();
    const result = this.db.prepare(`
      UPDATE devices
      SET status = 'ACTIVE', updated_at = ?
      WHERE device_code = ? OR id = ?
    `).run(now, deviceIdOrCode, deviceIdOrCode);

    return result.changes > 0;
  }

  public unpairDevice(deviceIdOrCode: string): boolean {
    const now = new Date().toISOString();
    const result = this.db.prepare(`
      UPDATE devices
      SET token_hash = NULL, status = 'DISABLED', updated_at = ?
      WHERE device_code = ? OR id = ?
    `).run(now, deviceIdOrCode, deviceIdOrCode);

    return result.changes > 0;
  }

  public getDeviceByCode(deviceCode: string): PairedDevice | null {
    const row = this.db.prepare(`
      SELECT id, branch_id, device_code, name, device_type, status,
             paired_at, last_seen_at, last_seen_app_version, last_seen_protocol_version
      FROM devices WHERE device_code = ?
    `).get(deviceCode) as {
      id: string;
      branch_id: string;
      device_code: string;
      name: string;
      device_type: DeviceType;
      status: DeviceStatus;
      paired_at: string | null;
      last_seen_at: string | null;
      last_seen_app_version: string | null;
      last_seen_protocol_version: string | null;
    } | undefined;

    if (!row) return null;

    return {
      id: row.id,
      branch_id: row.branch_id,
      device_id: row.device_code,
      device_code: row.device_code,
      device_name: row.name,
      name: row.name,
      device_type: row.device_type,
      status: row.status,
      is_revoked: row.status === 'REVOKED' ? 1 : 0,
      paired_at: row.paired_at || '',
      last_seen_at: row.last_seen_at,
      last_seen_app_version: row.last_seen_app_version,
      last_seen_protocol_version: row.last_seen_protocol_version
    };
  }

  public getDeviceById(id: string): PairedDevice | null {
    const row = this.db.prepare(`
      SELECT id, branch_id, device_code, name, device_type, status,
             paired_at, last_seen_at, last_seen_app_version, last_seen_protocol_version
      FROM devices WHERE id = ?
    `).get(id) as {
      id: string;
      branch_id: string;
      device_code: string;
      name: string;
      device_type: DeviceType;
      status: DeviceStatus;
      paired_at: string | null;
      last_seen_at: string | null;
      last_seen_app_version: string | null;
      last_seen_protocol_version: string | null;
    } | undefined;

    if (!row) return null;

    return {
      id: row.id,
      branch_id: row.branch_id,
      device_id: row.device_code,
      device_code: row.device_code,
      device_name: row.name,
      name: row.name,
      device_type: row.device_type,
      status: row.status,
      is_revoked: row.status === 'REVOKED' ? 1 : 0,
      paired_at: row.paired_at || '',
      last_seen_at: row.last_seen_at,
      last_seen_app_version: row.last_seen_app_version,
      last_seen_protocol_version: row.last_seen_protocol_version
    };
  }

  public listDevices(): PairedDevice[] {
    const rows = this.db.prepare(`
      SELECT id, branch_id, device_code, name, device_type, status,
             paired_at, last_seen_at, last_seen_app_version, last_seen_protocol_version
      FROM devices ORDER BY created_at DESC
    `).all() as {
      id: string;
      branch_id: string;
      device_code: string;
      name: string;
      device_type: DeviceType;
      status: DeviceStatus;
      paired_at: string | null;
      last_seen_at: string | null;
      last_seen_app_version: string | null;
      last_seen_protocol_version: string | null;
    }[];

    return rows.map((row) => ({
      id: row.id,
      branch_id: row.branch_id,
      device_id: row.device_code,
      device_code: row.device_code,
      device_name: row.name,
      name: row.name,
      device_type: row.device_type,
      status: row.status,
      is_revoked: row.status === 'REVOKED' ? 1 : 0,
      paired_at: row.paired_at || '',
      last_seen_at: row.last_seen_at,
      last_seen_app_version: row.last_seen_app_version,
      last_seen_protocol_version: row.last_seen_protocol_version
    }));
  }
}
