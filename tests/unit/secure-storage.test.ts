import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  SecureStorage,
  SafeStorageLike,
  SecureStorageDiagnostics
} from '../../src/infrastructure/security/secure-storage.js';
import { StationCredentialStore } from '../../src/infrastructure/security/station-credential-store.js';
import { ErrorCodes } from '../../src/core/errors/codes.js';
import { AppError } from '../../src/core/errors/app-error.js';

describe('Unit: SecureStorage & Linux Fallback Check', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-sec-store-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  describe('Native Electron safeStorage Backend', () => {
    it('uses native safeStorage when encryption is available', async () => {
      // Mock Electron safeStorage
      const mockSafeStorage: SafeStorageLike = {
        isEncryptionAvailable: () => true,
        encryptString: (plainText: string) => Buffer.from(`mock-encrypted:${plainText}`, 'utf-8'),
        decryptString: (encrypted: Buffer) => {
          const str = encrypted.toString('utf-8');
          if (!str.startsWith('mock-encrypted:')) {
            throw new Error('Bad mock ciphertext');
          }
          return str.replace('mock-encrypted:', '');
        }
      };

      const storage = new SecureStorage({
        storageDir: tempDir,
        safeStorage: mockSafeStorage,
        platform: 'win32'
      });

      expect(storage.isEncryptionAvailable()).toBe(true);
      expect(storage.getBackend()).toBe('electron-safe-storage');
      expect(storage.getFallbackReason()).toBeNull();

      const diagnostics = storage.getDiagnostics();
      expect(diagnostics.backend).toBe('electron-safe-storage');
      expect(diagnostics.isNativeEncryptionAvailable).toBe(true);

      // Store and retrieve secret
      await storage.setSecret('device_token', 'token-abc-123456');
      expect(await storage.hasSecret('device_token')).toBe(true);

      const retrieved = await storage.getSecret('device_token');
      expect(retrieved).toBe('token-abc-123456');

      // Verify vault file was created with native flag
      const vaultPath = path.join(tempDir, 'secure_vault.json');
      expect(fs.existsSync(vaultPath)).toBe(true);
      const vaultData = JSON.parse(fs.readFileSync(vaultPath, 'utf-8'));
      expect(vaultData.entries['device_token'].native).toBe(true);
    });
  });

  describe('Linux Fallback Check and AES-256-GCM Encrypted Fallback', () => {
    it('detects Linux without desktop keyring and activates AES-256-GCM fallback', async () => {
      // Mock Linux environment where safeStorage.isEncryptionAvailable returns false
      const mockLinuxSafeStorage: SafeStorageLike = {
        isEncryptionAvailable: () => false,
        encryptString: () => {
          throw new Error('Secret service unavailable');
        },
        decryptString: () => {
          throw new Error('Secret service unavailable');
        }
      };

      const storage = new SecureStorage({
        storageDir: tempDir,
        safeStorage: mockLinuxSafeStorage,
        platform: 'linux'
      });

      expect(storage.isEncryptionAvailable()).toBe(false);
      expect(storage.getBackend()).toBe('aes-256-gcm-fallback');

      const fallbackReason = storage.getFallbackReason();
      expect(fallbackReason).toContain('safeStorage encryption is unavailable on Linux');
      expect(fallbackReason).toContain('GNOME Keyring / KWallet');

      const diagnostics = storage.getDiagnostics();
      expect(diagnostics.backend).toBe('aes-256-gcm-fallback');
      expect(diagnostics.platform).toBe('linux');
      expect(diagnostics.isNativeEncryptionAvailable).toBe(false);
    });

    it('stores, encrypts, and decrypts secrets with AES-256-GCM master key', async () => {
      const storage = new SecureStorage({
        storageDir: tempDir,
        forceFallback: true,
        platform: 'linux'
      });

      await storage.setSecret('device_token', 'secret-token-linux-98765');
      await storage.setSecret('tls_fingerprint', 'AA:BB:CC:DD:EE:FF');

      // Check existence
      expect(await storage.hasSecret('device_token')).toBe(true);
      expect(await storage.hasSecret('tls_fingerprint')).toBe(true);
      expect(await storage.hasSecret('non_existent')).toBe(false);

      // Check values
      expect(await storage.getSecret('device_token')).toBe('secret-token-linux-98765');
      expect(await storage.getSecret('tls_fingerprint')).toBe('AA:BB:CC:DD:EE:FF');
      expect(await storage.getSecret('non_existent')).toBeNull();

      // Verify master key was written outside SQLite database
      const keyPath = path.join(tempDir, '.secure_storage.key');
      expect(fs.existsSync(keyPath)).toBe(true);
      const masterKey = fs.readFileSync(keyPath);
      expect(masterKey.length).toBe(32); // 256 bits

      // Verify vault file contains AES-GCM metadata (IV, tag, ciphertext) and NO plaintext
      const vaultPath = path.join(tempDir, 'secure_vault.json');
      const rawVault = fs.readFileSync(vaultPath, 'utf-8');
      expect(rawVault).not.toContain('secret-token-linux-98765');

      const parsedVault = JSON.parse(rawVault);
      const entry = parsedVault.entries['device_token'];
      expect(entry.native).toBe(false);
      expect(entry.iv).toBeDefined();
      expect(entry.tag).toBeDefined();
      expect(entry.data).toBeDefined();
    });

    it('survives restarts by reloading existing master key and vault', async () => {
      const storage1 = new SecureStorage({
        storageDir: tempDir,
        forceFallback: true
      });

      await storage1.setSecret('station_pin_hash', 'argon2id$mocked$hash');

      // Create new instance simulating process restart
      const storage2 = new SecureStorage({
        storageDir: tempDir,
        forceFallback: true
      });

      const restored = await storage2.getSecret('station_pin_hash');
      expect(restored).toBe('argon2id$mocked$hash');
    });

    it('fails securely and detects tampering when ciphertext is modified', async () => {
      const storage = new SecureStorage({
        storageDir: tempDir,
        forceFallback: true
      });

      await storage.setSecret('sensitive_key', 'super-secret-value');

      // Tamper with the vault file ciphertext
      const vaultPath = path.join(tempDir, 'secure_vault.json');
      const vault = JSON.parse(fs.readFileSync(vaultPath, 'utf-8'));
      const originalData = vault.entries['sensitive_key'].data;
      // Flip characters in the ciphertext
      const lastTwo = originalData.slice(-2);
      const replacement = lastTwo === 'ff' ? '00' : 'ff';
      const tamperedData = originalData.substring(0, originalData.length - 2) + replacement;
      vault.entries['sensitive_key'].data = tamperedData;
      fs.writeFileSync(vaultPath, JSON.stringify(vault), 'utf-8');

      // Attempting to read tampered secret must fail
      await expect(storage.getSecret('sensitive_key')).rejects.toThrow(
        /Secret decryption failed: ciphertext is corrupt or tampered with/
      );
    });

    it('handles delete, clear, and validation rules', async () => {
      const storage = new SecureStorage({
        storageDir: tempDir,
        forceFallback: true
      });

      await storage.setSecret('k1', 'v1');
      await storage.setSecret('k2', 'v2');

      expect(await storage.deleteSecret('k1')).toBe(true);
      expect(await storage.deleteSecret('k1')).toBe(false);
      expect(await storage.getSecret('k1')).toBeNull();
      expect(await storage.getSecret('k2')).toBe('v2');

      await storage.clear();
      expect(await storage.hasSecret('k2')).toBe(false);
      expect(await storage.getSecret('k2')).toBeNull();

      // Validation
      await expect(storage.setSecret('', 'v')).rejects.toThrow(/Secret key must be a non-empty string/);
    });
  });

  describe('StationCredentialStore', () => {
    it('saves, loads, updates, and clears station credentials', async () => {
      const secureStorage = new SecureStorage({
        storageDir: tempDir,
        forceFallback: true
      });
      const credStore = new StationCredentialStore(secureStorage);

      expect(await credStore.hasCredentials()).toBe(false);
      expect(await credStore.load()).toBeNull();

      const testCreds = {
        deviceId: 'POS-01',
        deviceCode: 'POS-01',
        deviceName: 'Front Register 1',
        deviceType: 'POS' as const,
        deviceToken: 'token-station-test-12345',
        hostAddress: '192.168.1.50',
        hostPort: 47821,
        pinnedFingerprint: 'A1:B2:C3:D4:E5:F6',
        pairedAt: new Date().toISOString()
      };

      await credStore.save(testCreds);
      expect(await credStore.hasCredentials()).toBe(true);

      const loaded = await credStore.load();
      expect(loaded).toEqual(testCreds);

      // Update token
      await credStore.updateToken('new-token-station-67890');
      const updated = await credStore.load();
      expect(updated?.deviceToken).toBe('new-token-station-67890');

      // Clear
      await credStore.clear();
      expect(await credStore.hasCredentials()).toBe(false);
      expect(await credStore.load()).toBeNull();
    });

    it('rejects incomplete credentials', async () => {
      const credStore = new StationCredentialStore(new SecureStorage({ storageDir: tempDir, forceFallback: true }));
      await expect(
        credStore.save({
          deviceId: '',
          deviceCode: 'POS-01',
          deviceName: 'POS',
          deviceType: 'POS',
          deviceToken: '',
          hostAddress: '',
          hostPort: 47821,
          pinnedFingerprint: '',
          pairedAt: ''
        })
      ).rejects.toThrow(/Incomplete station credentials/);
    });
  });
});
