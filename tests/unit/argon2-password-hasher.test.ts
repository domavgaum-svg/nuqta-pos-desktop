import { describe, it, expect } from 'vitest';
import { Argon2PasswordHasher } from '../../src/infrastructure/security/argon2-password-hasher.js';

describe('Security: Argon2PasswordHasher (Argon2id strict settings)', () => {
  it('enforces strict minimum requirements (19 MiB, 2 iterations, 1 parallelism)', () => {
    // Memory below 19 MiB (19456 KiB) must be rejected
    expect(() => new Argon2PasswordHasher({ memorySizeKiB: 10240 })).toThrow(/19 MiB/i);

    // Iterations below 2 must be rejected
    expect(() => new Argon2PasswordHasher({ iterations: 1 })).toThrow(/iteration count of at least 2/i);

    // Parallelism below 1 must be rejected
    expect(() => new Argon2PasswordHasher({ parallelism: 0 })).toThrow(/parallelism/i);
  });

  it('hashes a PIN with standard PHC Argon2id format and strict parameters', async () => {
    const hasher = new Argon2PasswordHasher();
    const pin = '1234';
    const hash = await hasher.hash(pin);

    // Verify format: $argon2id$v=19$m=19456,t=2,p=1$...
    expect(hash.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true);

    const parts = hash.split('$');
    expect(parts.length).toBeGreaterThanOrEqual(6);
    expect(parts[1]).toBe('argon2id');
    expect(parts[2]).toBe('v=19');
    expect(parts[3]).toBe('m=19456,t=2,p=1');
  });

  it('uses cryptographically random salts for each hash', async () => {
    const hasher = new Argon2PasswordHasher();
    const pin = '5678';
    const hash1 = await hasher.hash(pin);
    const hash2 = await hasher.hash(pin);

    expect(hash1).not.toBe(hash2); // Different salts produce different hashes
  });

  it('verifies correct passwords and rejects incorrect passwords', async () => {
    const hasher = new Argon2PasswordHasher();
    const pin = '9876';
    const hash = await hasher.hash(pin);

    const isMatch = await hasher.verify('9876', hash);
    expect(isMatch).toBe(true);

    const isWrong = await hasher.verify('0000', hash);
    expect(isWrong).toBe(false);
  });

  it('rejects empty password or malformed hash safely', async () => {
    const hasher = new Argon2PasswordHasher();
    expect(await hasher.verify('', '$argon2id$v=19$m=19456,t=2,p=1$invalid')).toBe(false);
    expect(await hasher.verify('1234', 'malformed_hash')).toBe(false);
    expect(await hasher.verify('1234', '')).toBe(false);
  });
});
