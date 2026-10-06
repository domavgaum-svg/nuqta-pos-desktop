import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import {
  DevicePairingManager,
  PairedDevice
} from '../../src/infrastructure/security/device-pairing.js';
import { ErrorCodes } from '../../src/core/errors/codes.js';
import { AppError } from '../../src/core/errors/app-error.js';

describe('Unit: Device Pairing, Token Generation & Revocation Flows', () => {
  let db: Database.Database;
  let pairingManager: DevicePairingManager;

  beforeEach(() => {
    db = new Database(':memory:');
    pairingManager = new DevicePairingManager(db, {
      lockoutOptions: {
        maxFailedAttempts: 5,
        lockoutDurationMs: 60 * 1000,
        backoffThreshold: 3,
        baseBackoffMs: 200,
        attemptWindowMs: 60 * 1000
      }
    });
  });

  afterEach(() => {
    db.close();
  });

  describe('Pairing Code Generation', () => {
    it('generates a 6-digit numeric pairing code with TTL and branch association', () => {
      const codeInfo = pairingManager.createPairingCode(5);

      expect(codeInfo.code).toMatch(/^\d{6}$/);
      expect(codeInfo.expiresAt).toBeDefined();
      expect(codeInfo.branchId).toBeDefined();

      // Check pairing_codes table
      const row = db.prepare('SELECT * FROM pairing_codes WHERE code = ?').get(codeInfo.code) as any;
      expect(row).toBeDefined();
      expect(row.code).toBe(codeInfo.code);
      expect(row.is_used).toBe(0);
      expect(row.branch_id).toBe(codeInfo.branchId);

      // Verify expiration timestamp is in the future
      const expiresAt = new Date(row.expires_at).getTime();
      expect(expiresAt).toBeGreaterThan(Date.now());
    });
  });

  describe('Device Pairing and Token Generation Flow', () => {
    it('pairs a new device, stores token hash only, and records Phase 1 device attributes', () => {
      const { code } = pairingManager.createPairingCode(5);

      const result = pairingManager.pairDevice(
        code,
        'POS-01',
        'Front Cashier 1',
        'CASHIER_STATION'
      );

      expect(result.deviceId).toBe('POS-01');
      expect(result.deviceToken).toBeDefined();
      expect(result.deviceToken.length).toBe(64); // 32 bytes hex

      // Verify device in SQLite devices table
      const deviceRow = db.prepare('SELECT * FROM devices WHERE device_code = ?').get('POS-01') as any;
      expect(deviceRow).toBeDefined();
      expect(deviceRow.name).toBe('Front Cashier 1');
      expect(deviceRow.device_type).toBe('POS'); // Normalized from CASHIER_STATION
      expect(deviceRow.status).toBe('ACTIVE');
      expect(deviceRow.paired_at).toBeDefined();
      expect(deviceRow.last_seen_at).toBeDefined();

      // Invariant: PLAINTEXT TOKEN MUST NEVER BE PERSISTED IN THE DATABASE
      expect(deviceRow.token_hash).not.toBe(result.deviceToken);

      // Verify token_hash matches SHA-256 of the returned deviceToken
      const expectedHash = crypto.createHash('sha256').update(result.deviceToken).digest('hex');
      expect(deviceRow.token_hash).toBe(expectedHash);

      // Invariant: Single-use pairing code is marked used
      const codeRow = db.prepare('SELECT is_used FROM pairing_codes WHERE code = ?').get(code) as any;
      expect(codeRow.is_used).toBe(1);
    });

    it('rejects pairing with already used pairing code', () => {
      const { code } = pairingManager.createPairingCode(5);

      // First pairing succeeds
      pairingManager.pairDevice(code, 'POS-01', 'Front Cashier 1', 'POS');

      // Second pairing with same code fails
      expect(() => {
        pairingManager.pairDevice(code, 'POS-02', 'Front Cashier 2', 'POS');
      }).toThrowError(AppError);

      try {
        pairingManager.pairDevice(code, 'POS-02', 'Front Cashier 2', 'POS');
      } catch (err) {
        expect((err as AppError).code).toBe(ErrorCodes.INVALID_PAIRING_CODE);
      }
    });

    it('rejects pairing with expired pairing code', () => {
      // Create pairing code with negative TTL (already expired)
      const { code } = pairingManager.createPairingCode(-1);

      expect(() => {
        pairingManager.pairDevice(code, 'POS-01', 'Station 1', 'POS');
      }).toThrowError(AppError);

      try {
        pairingManager.pairDevice(code, 'POS-01', 'Station 1', 'POS');
      } catch (err) {
        expect((err as AppError).code).toBe(ErrorCodes.PAIRING_CODE_EXPIRED);
      }
    });

    it('rejects pairing with non-existent pairing code', () => {
      expect(() => {
        pairingManager.pairDevice('999999', 'POS-01', 'Station 1', 'POS');
      }).toThrowError(AppError);

      try {
        pairingManager.pairDevice('999999', 'POS-01', 'Station 1', 'POS');
      } catch (err) {
        expect((err as AppError).code).toBe(ErrorCodes.INVALID_PAIRING_CODE);
      }
    });

    it('normalizes various device type representations', () => {
      expect(pairingManager.normalizeDeviceType('POS')).toBe('POS');
      expect(pairingManager.normalizeDeviceType('cashier')).toBe('POS');
      expect(pairingManager.normalizeDeviceType('CASHIER_STATION')).toBe('POS');
      expect(pairingManager.normalizeDeviceType('host')).toBe('HOST');
      expect(pairingManager.normalizeDeviceType('ADMIN')).toBe('ADMIN');
      expect(pairingManager.normalizeDeviceType('kitchen')).toBe('KITCHEN');
      expect(pairingManager.normalizeDeviceType('UNKNOWN_TYPE')).toBe('POS');
    });

    it('re-pairs an existing device updating its token and reactivating status', () => {
      const code1 = pairingManager.createPairingCode(5).code;
      const pair1 = pairingManager.pairDevice(code1, 'POS-01', 'Station Initial', 'POS');

      // Admin revokes device
      pairingManager.revokeDevice('POS-01');
      const revokedCheck = db.prepare('SELECT status FROM devices WHERE device_code = ?').get('POS-01') as any;
      expect(revokedCheck.status).toBe('REVOKED');

      // Station initiates re-pairing with new code
      const code2 = pairingManager.createPairingCode(5).code;
      const pair2 = pairingManager.pairDevice(code2, 'POS-01', 'Station Renamed', 'POS');

      expect(pair2.deviceId).toBe('POS-01');
      expect(pair2.deviceToken).not.toBe(pair1.deviceToken);

      // Verify status is back to ACTIVE with new token
      const recheck = db.prepare('SELECT * FROM devices WHERE device_code = ?').get('POS-01') as any;
      expect(recheck.status).toBe('ACTIVE');
      expect(recheck.name).toBe('Station Renamed');

      const expectedNewHash = crypto.createHash('sha256').update(pair2.deviceToken).digest('hex');
      expect(recheck.token_hash).toBe(expectedNewHash);
    });
  });

  describe('Authentication Flow', () => {
    it('authenticates valid device token and updates last_seen_at timestamp', () => {
      const { code } = pairingManager.createPairingCode(5);
      const { deviceToken } = pairingManager.pairDevice(code, 'POS-01', 'Front Cashier', 'POS');

      const device = pairingManager.authenticateToken(deviceToken);

      expect(device.device_id).toBe('POS-01');
      expect(device.device_name).toBe('Front Cashier');
      expect(device.device_type).toBe('POS');
      expect(device.status).toBe('ACTIVE');
      expect(device.is_revoked).toBe(0);
      expect(device.last_seen_at).toBeDefined();

      // Check DB update
      const dbRow = db.prepare('SELECT last_seen_at FROM devices WHERE device_code = ?').get('POS-01') as any;
      expect(dbRow.last_seen_at).toBe(device.last_seen_at);
    });

    it('rejects unrecognized / invalid device token', () => {
      expect(() => {
        pairingManager.authenticateToken('invalid-token-1234567890abcdef');
      }).toThrowError(AppError);

      try {
        pairingManager.authenticateToken('invalid-token-1234567890abcdef');
      } catch (err) {
        expect((err as AppError).code).toBe(ErrorCodes.DEVICE_NOT_PAIRED);
        expect((err as AppError).statusCode).toBe(401);
      }
    });

    it('rejects revoked device at next authentication attempt', () => {
      const { code } = pairingManager.createPairingCode(5);
      const { deviceToken } = pairingManager.pairDevice(code, 'POS-01', 'Front Cashier', 'POS');

      // Verify active first
      expect(pairingManager.authenticateToken(deviceToken).status).toBe('ACTIVE');

      // Admin revokes device
      const revoked = pairingManager.revokeDevice('POS-01');
      expect(revoked).toBe(true);

      // Next request must be rejected with DEVICE_REVOKED (403)
      expect(() => {
        pairingManager.authenticateToken(deviceToken);
      }).toThrowError(AppError);

      try {
        pairingManager.authenticateToken(deviceToken);
      } catch (err) {
        expect((err as AppError).code).toBe(ErrorCodes.DEVICE_REVOKED);
        expect((err as AppError).statusCode).toBe(403);
      }
    });

    it('rejects disabled device at authentication attempt', () => {
      const { code } = pairingManager.createPairingCode(5);
      const { deviceToken } = pairingManager.pairDevice(code, 'POS-01', 'Front Cashier', 'POS');

      pairingManager.disableDevice('POS-01');

      expect(() => {
        pairingManager.authenticateToken(deviceToken);
      }).toThrowError(AppError);

      try {
        pairingManager.authenticateToken(deviceToken);
      } catch (err) {
        expect((err as AppError).code).toBe(ErrorCodes.DEVICE_DISABLED);
        expect((err as AppError).statusCode).toBe(403);
      }
    });
  });

  describe('Device Lifecycle & Querying', () => {
    it('manages device enable, disable, unpair, and querying by code and ID', () => {
      const { code } = pairingManager.createPairingCode(5);
      const { id, deviceToken } = pairingManager.pairDevice(code, 'POS-01', 'Cashier 1', 'POS');

      const byCode = pairingManager.getDeviceByCode('POS-01');
      expect(byCode).toBeDefined();
      expect(byCode?.id).toBe(id);

      const byId = pairingManager.getDeviceById(id);
      expect(byId).toBeDefined();
      expect(byId?.device_code).toBe('POS-01');

      // Disable
      pairingManager.disableDevice(id);
      expect(pairingManager.getDeviceByCode('POS-01')?.status).toBe('DISABLED');

      // Enable
      pairingManager.enableDevice(id);
      expect(pairingManager.getDeviceByCode('POS-01')?.status).toBe('ACTIVE');

      // Unpair wipes token_hash
      pairingManager.unpairDevice('POS-01');
      const unpaired = db.prepare('SELECT token_hash, status FROM devices WHERE id = ?').get(id) as any;
      expect(unpaired.token_hash).toBeNull();
      expect(unpaired.status).toBe('DISABLED');

      // Token no longer authenticates
      expect(() => pairingManager.authenticateToken(deviceToken)).toThrow(AppError);
    });

    it('lists all paired devices in order', () => {
      const code1 = pairingManager.createPairingCode(5).code;
      pairingManager.pairDevice(code1, 'POS-01', 'Station 1', 'POS');

      const code2 = pairingManager.createPairingCode(5).code;
      pairingManager.pairDevice(code2, 'POS-02', 'Station 2', 'POS');

      const devices = pairingManager.listDevices();
      expect(devices.length).toBe(2);
      expect(devices.some(d => d.device_code === 'POS-01')).toBe(true);
      expect(devices.some(d => d.device_code === 'POS-02')).toBe(true);
    });
  });

  describe('Brute Force Prevention & Lockout Policy Integration', () => {
    it('locks out pairing attempts after 5 consecutive failures and applies backoff', () => {
      const clientAttemptKey = 'client-ip-192.168.1.100';
      const baseTime = 1000000;

      // Attempt 1: failure at baseTime
      expect(() => {
        pairingManager.pairDevice('000000', 'POS-01', 'Station 1', 'POS', {
          attemptKey: clientAttemptKey,
          now: baseTime
        });
      }).toThrowError(/Invalid pairing code/);

      // Attempt 2: failure at baseTime + 1000
      expect(() => {
        pairingManager.pairDevice('000000', 'POS-01', 'Station 1', 'POS', {
          attemptKey: clientAttemptKey,
          now: baseTime + 1000
        });
      }).toThrowError(/Invalid pairing code/);

      // Attempt 3: threshold 3 reached
      expect(() => {
        pairingManager.pairDevice('000000', 'POS-01', 'Station 1', 'POS', {
          attemptKey: clientAttemptKey,
          now: baseTime + 2000
        });
      }).toThrowError(/Invalid pairing code/);

      // Immediate attempt 4 without waiting for backoff triggers progressive delay error
      expect(() => {
        pairingManager.pairDevice('000000', 'POS-01', 'Station 1', 'POS', {
          attemptKey: clientAttemptKey,
          now: baseTime + 2050 // only 50ms elapsed, required 200ms
        });
      }).toThrowError(/Too many rapid pairing attempts/);

      // Attempt 4 after backoff delay
      expect(() => {
        pairingManager.pairDevice('000000', 'POS-01', 'Station 1', 'POS', {
          attemptKey: clientAttemptKey,
          now: baseTime + 2500
        });
      }).toThrowError(/Invalid pairing code/);

      // Attempt 5 (reaching maxFailedAttempts = 5)
      expect(() => {
        pairingManager.pairDevice('000000', 'POS-01', 'Station 1', 'POS', {
          attemptKey: clientAttemptKey,
          now: baseTime + 3500
        });
      }).toThrowError(/Invalid pairing code/);

      // Attempt 6: locked out
      try {
        pairingManager.pairDevice('123456', 'POS-01', 'Station 1', 'POS', {
          attemptKey: clientAttemptKey,
          now: baseTime + 4500
        });
        expect.fail('Should have been locked out');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        const appErr = err as AppError;
        expect(appErr.code).toBe(ErrorCodes.TOO_MANY_ATTEMPTS);
        expect(appErr.statusCode).toBe(429);
        expect(appErr.details).toHaveProperty('retryAfterMs');
      }
    });

    it('resets failure strikes upon successful pairing', () => {
      const clientAttemptKey = 'client-ip-192.168.1.101';
      const validCode = pairingManager.createPairingCode(5).code;

      // 2 failed attempts
      for (let i = 0; i < 2; i++) {
        expect(() => {
          pairingManager.pairDevice('000000', 'POS-01', 'Station 1', 'POS', {
            attemptKey: clientAttemptKey
          });
        }).toThrowError(/Invalid pairing code/);
      }

      // Successful pairing with valid code resets strikes
      const result = pairingManager.pairDevice(validCode, 'POS-01', 'Station 1', 'POS', {
        attemptKey: clientAttemptKey
      });
      expect(result.deviceToken).toBeDefined();

      // Subsequent pairing with another new code succeeds without lockout penalty
      const validCode2 = pairingManager.createPairingCode(5).code;
      const result2 = pairingManager.pairDevice(validCode2, 'POS-02', 'Station 2', 'POS', {
        attemptKey: clientAttemptKey
      });
      expect(result2.deviceToken).toBeDefined();
    });
  });
});
