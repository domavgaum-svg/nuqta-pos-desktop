import { ISecureStorage, SecureStorage } from './secure-storage.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface StationCredentials {
  deviceId: string;
  deviceCode: string;
  deviceName: string;
  deviceType: 'HOST' | 'POS' | 'ADMIN' | 'KITCHEN';
  deviceToken: string;
  hostAddress: string;
  hostPort: number;
  pinnedFingerprint: string;
  pairedAt: string;
}

export class StationCredentialStore {
  private readonly storage: ISecureStorage;
  private readonly storageKey: string;

  constructor(storage?: ISecureStorage, storageKey: string = 'station:credentials') {
    this.storage = storage || new SecureStorage();
    this.storageKey = storageKey;
  }

  public getStorage(): ISecureStorage {
    return this.storage;
  }

  public async save(creds: StationCredentials): Promise<void> {
    if (!creds.deviceId || !creds.deviceToken || !creds.hostAddress || !creds.pinnedFingerprint) {
      throw new AppError('Incomplete station credentials', ErrorCodes.VALIDATION_FAILED, 400);
    }
    const serialized = JSON.stringify(creds);
    await this.storage.setSecret(this.storageKey, serialized);
  }

  public async load(): Promise<StationCredentials | null> {
    const raw = await this.storage.getSecret(this.storageKey);
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw) as StationCredentials;
    } catch {
      throw new AppError(
        'Failed to parse stored station credentials from secure storage',
        ErrorCodes.SECURE_STORAGE_ERROR,
        500
      );
    }
  }

  public async clear(): Promise<void> {
    await this.storage.deleteSecret(this.storageKey);
  }

  public async hasCredentials(): Promise<boolean> {
    return this.storage.hasSecret(this.storageKey);
  }

  public async updateToken(deviceToken: string): Promise<void> {
    const current = await this.load();
    if (!current) {
      throw new AppError('No credentials found to update', ErrorCodes.NOT_FOUND, 404);
    }
    current.deviceToken = deviceToken;
    await this.save(current);
  }
}
