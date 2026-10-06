import crypto from 'node:crypto';
import { argon2id } from 'hash-wasm';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface Argon2Config {
  memorySizeKiB: number; // minimum 19 MiB = 19456 KiB
  iterations: number; // minimum 2
  parallelism: number; // 1
  saltLength: number; // 16 bytes
  hashLength: number; // 32 bytes
}

export const DEFAULT_ARGON2ID_CONFIG: Argon2Config = {
  memorySizeKiB: 19456, // 19 MiB
  iterations: 2,
  parallelism: 1,
  saltLength: 16,
  hashLength: 32
};

export class Argon2PasswordHasher {
  private readonly config: Argon2Config;

  constructor(config: Partial<Argon2Config> = {}) {
    this.config = {
      ...DEFAULT_ARGON2ID_CONFIG,
      ...config
    };

    if (this.config.memorySizeKiB < 19456) {
      throw new AppError(
        'Argon2id configuration must use a minimum of 19 MiB (19456 KiB) of memory',
        ErrorCodes.CONFIG_ERROR
      );
    }
    if (this.config.iterations < 2) {
      throw new AppError(
        'Argon2id configuration must use an iteration count of at least 2',
        ErrorCodes.CONFIG_ERROR
      );
    }
    if (this.config.parallelism < 1) {
      throw new AppError(
        'Argon2id configuration parallelism must be at least 1',
        ErrorCodes.CONFIG_ERROR
      );
    }
  }

  /**
   * Hashes a PIN or password using Argon2id with strict parameters.
   * Returns standard PHC encoded format: $argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
   */
  async hash(plainText: string): Promise<string> {
    if (!plainText) {
      throw new AppError('Password/PIN cannot be empty', ErrorCodes.VALIDATION_ERROR);
    }

    const salt = crypto.randomBytes(this.config.saltLength);

    const encoded = await argon2id({
      password: plainText,
      salt,
      iterations: this.config.iterations,
      memorySize: this.config.memorySizeKiB,
      parallelism: this.config.parallelism,
      hashLength: this.config.hashLength,
      outputType: 'encoded'
    });

    return encoded;
  }

  /**
   * Verifies a plainText PIN or password against a stored PHC encoded Argon2id hash.
   * Uses timing-safe buffer comparison to prevent timing attacks.
   */
  async verify(plainText: string, encodedHash: string): Promise<boolean> {
    if (!plainText || !encodedHash) {
      return false;
    }

    try {
      // Parse PHC format: $argon2id$v=19$m=19456,t=2,p=1$<salt-base64>$<hash-base64>
      const parts = encodedHash.split('$');
      if (parts.length < 6 || parts[1] !== 'argon2id') {
        return false;
      }

      const paramsPart = parts[3];
      const saltBase64 = parts[4];

      const params: Record<string, number> = {};
      for (const pair of paramsPart.split(',')) {
        const [k, v] = pair.split('=');
        if (k && v) {
          params[k] = parseInt(v, 10);
        }
      }

      if (!params.m || !params.t || !params.p) {
        return false;
      }

      const salt = Buffer.from(saltBase64, 'base64');

      const recomputedEncoded = await argon2id({
        password: plainText,
        salt,
        iterations: params.t,
        memorySize: params.m,
        parallelism: params.p,
        hashLength: this.config.hashLength,
        outputType: 'encoded'
      });

      // Constant-time comparison between stored and recomputed encoded hashes
      const aBuf = Buffer.from(encodedHash, 'utf8');
      const bBuf = Buffer.from(recomputedEncoded, 'utf8');

      if (aBuf.length !== bBuf.length) {
        return false;
      }

      return crypto.timingSafeEqual(aBuf, bBuf);
    } catch {
      return false;
    }
  }

  async hashPassword(plainText: string): Promise<string> {
    return this.hash(plainText);
  }

  async verifyPassword(plainText: string, encodedHash: string): Promise<boolean> {
    return this.verify(plainText, encodedHash);
  }
}
