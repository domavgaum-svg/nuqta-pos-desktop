import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';
import { resolveUserDataDir } from '../../core/config/paths.js';

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export type StorageBackend = 'electron-safe-storage' | 'aes-256-gcm-fallback';

export interface SecureStorageDiagnostics {
  backend: StorageBackend;
  isNativeEncryptionAvailable: boolean;
  platform: NodeJS.Platform;
  fallbackReason: string | null;
  storageDir: string;
  vaultPath: string;
  keyPath: string;
}

export interface SecureStorageOptions {
  storageDir?: string;
  keyFileName?: string;
  vaultFileName?: string;
  safeStorage?: SafeStorageLike | null;
  platform?: NodeJS.Platform;
  forceFallback?: boolean;
}

interface VaultEntry {
  native?: boolean;
  iv?: string; // hex for aes-gcm
  tag?: string; // hex for aes-gcm auth tag
  data: string; // base64 (if native) or hex (if aes-gcm)
  updatedAt: string;
}

interface VaultData {
  version: number;
  entries: Record<string, VaultEntry>;
}

export interface ISecureStorage {
  isEncryptionAvailable(): boolean;
  getBackend(): StorageBackend;
  getDiagnostics(): SecureStorageDiagnostics;
  getSecret(key: string): Promise<string | null>;
  setSecret(key: string, value: string): Promise<void>;
  deleteSecret(key: string): Promise<boolean>;
  hasSecret(key: string): Promise<boolean>;
  clear(): Promise<void>;
}

export class SecureStorage implements ISecureStorage {
  private readonly storageDir: string;
  private readonly keyPath: string;
  private readonly vaultPath: string;
  private readonly platform: NodeJS.Platform;
  private readonly safeStorage: SafeStorageLike | null;
  private readonly forceFallback: boolean;
  private masterKey: Buffer | null = null;

  constructor(options: SecureStorageOptions = {}) {
    const defaultSecurityDir = path.join(resolveUserDataDir(), 'security');
    this.storageDir = options.storageDir || defaultSecurityDir;
    this.keyPath = path.join(this.storageDir, options.keyFileName || '.secure_storage.key');
    this.vaultPath = path.join(this.storageDir, options.vaultFileName || 'secure_vault.json');
    this.platform = options.platform || process.platform;
    this.forceFallback = !!options.forceFallback;

    // Detect or inject Electron safeStorage
    if (options.safeStorage !== undefined) {
      this.safeStorage = options.safeStorage;
    } else {
      this.safeStorage = this.detectElectronSafeStorage();
    }

    this.ensureStorageDirectory();
  }

  private detectElectronSafeStorage(): SafeStorageLike | null {
    if (typeof process !== 'undefined' && process.versions && process.versions.electron) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron');
        if (electron && typeof electron === 'object' && electron.safeStorage) {
          return electron.safeStorage as SafeStorageLike;
        }
      } catch {
        // Fallback to AES-GCM outside Electron main
      }
    }
    return null;
  }

  private ensureStorageDirectory(): void {
    if (!fs.existsSync(this.storageDir)) {
      fs.mkdirSync(this.storageDir, { recursive: true });
    }
  }

  public isEncryptionAvailable(): boolean {
    if (this.forceFallback || !this.safeStorage) {
      return false;
    }
    try {
      return this.safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  public getBackend(): StorageBackend {
    return this.isEncryptionAvailable() ? 'electron-safe-storage' : 'aes-256-gcm-fallback';
  }

  public getFallbackReason(): string | null {
    if (this.isEncryptionAvailable()) {
      return null;
    }

    if (this.forceFallback) {
      return 'Fallback forced by configuration or testing policy.';
    }

    if (this.platform === 'linux') {
      return 'safeStorage encryption is unavailable on Linux (Secret Service API / GNOME Keyring / KWallet daemon is not running or accessible). Activated secure AES-256-GCM encrypted keyfile fallback outside database.';
    }

    return 'Native OS safeStorage encryption is unavailable in the current runtime environment. Activated secure AES-256-GCM encrypted keyfile fallback outside database.';
  }

  public getDiagnostics(): SecureStorageDiagnostics {
    return {
      backend: this.getBackend(),
      isNativeEncryptionAvailable: this.isEncryptionAvailable(),
      platform: this.platform,
      fallbackReason: this.getFallbackReason(),
      storageDir: this.storageDir,
      vaultPath: this.vaultPath,
      keyPath: this.keyPath
    };
  }

  private getOrCreateMasterKey(): Buffer {
    if (this.masterKey) {
      return this.masterKey;
    }

    if (fs.existsSync(this.keyPath)) {
      const existingKey = fs.readFileSync(this.keyPath);
      if (existingKey.length === 32) {
        this.masterKey = existingKey;
        return this.masterKey;
      }
    }

    // Generate fresh cryptographically secure 256-bit key
    const newKey = crypto.randomBytes(32);
    fs.writeFileSync(this.keyPath, newKey, { mode: 0o600 });
    this.masterKey = newKey;
    return this.masterKey;
  }

  private loadVault(): VaultData {
    if (!fs.existsSync(this.vaultPath)) {
      return { version: 1, entries: {} };
    }

    try {
      const raw = fs.readFileSync(this.vaultPath, 'utf-8');
      return JSON.parse(raw) as VaultData;
    } catch (err) {
      throw new AppError(
        `Failed to parse secure vault file: ${(err as Error).message}`,
        ErrorCodes.SECURE_STORAGE_ERROR,
        500
      );
    }
  }

  private saveVault(vault: VaultData): void {
    this.ensureStorageDirectory();
    const tempPath = `${this.vaultPath}.tmp-${Date.now()}-${crypto.randomInt(1000, 9999)}`;
    const content = JSON.stringify(vault, null, 2);

    fs.writeFileSync(tempPath, content, { mode: 0o600 });
    fs.renameSync(tempPath, this.vaultPath);
  }

  private encryptValue(plainText: string): VaultEntry {
    const now = new Date().toISOString();

    if (this.isEncryptionAvailable() && this.safeStorage) {
      const encryptedBuffer = this.safeStorage.encryptString(plainText);
      return {
        native: true,
        data: encryptedBuffer.toString('base64'),
        updatedAt: now
      };
    }

    // AES-256-GCM Fallback
    const key = this.getOrCreateMasterKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

    const encrypted = Buffer.concat([
      cipher.update(plainText, 'utf8'),
      cipher.final()
    ]);
    const tag = cipher.getAuthTag();

    return {
      native: false,
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      data: encrypted.toString('hex'),
      updatedAt: now
    };
  }

  private decryptEntry(entry: VaultEntry): string {
    if (entry.native) {
      if (!this.safeStorage || !this.isEncryptionAvailable()) {
        throw new AppError(
          'Cannot decrypt native secret: Electron safeStorage is unavailable in this environment',
          ErrorCodes.SECURE_STORAGE_ERROR,
          500
        );
      }
      try {
        const encryptedBuffer = Buffer.from(entry.data, 'base64');
        return this.safeStorage.decryptString(encryptedBuffer);
      } catch (err) {
        throw new AppError(
          `Failed to decrypt secret via native safeStorage: ${(err as Error).message}`,
          ErrorCodes.SECURE_STORAGE_ERROR,
          500
        );
      }
    }

    // AES-256-GCM Fallback decryption
    if (!entry.iv || !entry.tag) {
      throw new AppError(
        'Malformed vault entry: missing IV or auth tag',
        ErrorCodes.SECURE_STORAGE_ERROR,
        500
      );
    }

    const key = this.getOrCreateMasterKey();
    try {
      const iv = Buffer.from(entry.iv, 'hex');
      const tag = Buffer.from(entry.tag, 'hex');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);

      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(entry.data, 'hex')),
        decipher.final()
      ]);

      return decrypted.toString('utf8');
    } catch (err) {
      throw new AppError(
        `Secret decryption failed: ciphertext is corrupt or tampered with (${(err as Error).message})`,
        ErrorCodes.SECURE_STORAGE_ERROR,
        500
      );
    }
  }

  public async getSecret(key: string): Promise<string | null> {
    const vault = this.loadVault();
    const entry = vault.entries[key];
    if (!entry) {
      return null;
    }
    return this.decryptEntry(entry);
  }

  public async setSecret(key: string, value: string): Promise<void> {
    if (typeof key !== 'string' || !key.trim()) {
      throw new AppError('Secret key must be a non-empty string', ErrorCodes.VALIDATION_FAILED, 400);
    }
    if (typeof value !== 'string') {
      throw new AppError('Secret value must be a string', ErrorCodes.VALIDATION_FAILED, 400);
    }

    const vault = this.loadVault();
    vault.entries[key] = this.encryptValue(value);
    this.saveVault(vault);
  }

  public async deleteSecret(key: string): Promise<boolean> {
    const vault = this.loadVault();
    if (!vault.entries[key]) {
      return false;
    }
    delete vault.entries[key];
    this.saveVault(vault);
    return true;
  }

  public async hasSecret(key: string): Promise<boolean> {
    const vault = this.loadVault();
    return Object.prototype.hasOwnProperty.call(vault.entries, key);
  }

  public async clear(): Promise<void> {
    if (fs.existsSync(this.vaultPath)) {
      this.saveVault({ version: 1, entries: {} });
    }
  }

  // Synchronous convenience helpers
  public getSecretSync(key: string): string | null {
    const vault = this.loadVault();
    const entry = vault.entries[key];
    if (!entry) return null;
    return this.decryptEntry(entry);
  }

  public setSecretSync(key: string, value: string): void {
    if (typeof key !== 'string' || !key.trim()) {
      throw new AppError('Secret key must be a non-empty string', ErrorCodes.VALIDATION_FAILED, 400);
    }
    const vault = this.loadVault();
    vault.entries[key] = this.encryptValue(value);
    this.saveVault(vault);
  }

  public deleteSecretSync(key: string): boolean {
    const vault = this.loadVault();
    if (!vault.entries[key]) return false;
    delete vault.entries[key];
    this.saveVault(vault);
    return true;
  }

  public hasSecretSync(key: string): boolean {
    const vault = this.loadVault();
    return Object.prototype.hasOwnProperty.call(vault.entries, key);
  }
}
