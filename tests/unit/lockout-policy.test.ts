import { describe, it, expect } from 'vitest';
import { LockoutPolicy } from '../../src/domain/security/lockout-policy.js';
import { LockoutManager } from '../../src/infrastructure/security/lockout-manager.js';

describe('Security: LockoutPolicy & LockoutManager', () => {
  it('allows attempts when there are no prior failures', () => {
    const policy = new LockoutPolicy();
    const status = policy.check();

    expect(status.allowed).toBe(true);
    expect(status.isLocked).toBe(false);
    expect(status.failedAttempts).toBe(0);
    expect(status.remainingAttempts).toBe(5);
  });

  it('tracks failures and applies progressive backoff after threshold', () => {
    const policy = new LockoutPolicy({
      maxFailedAttempts: 5,
      lockoutDurationMs: 60000,
      backoffThreshold: 3,
      baseBackoffMs: 1000, // 1s
      attemptWindowMs: 60000
    });

    const now = 1000000;

    // Attempts 1 and 2: no backoff delay required
    const f1 = policy.recordFailure(now);
    expect(f1.allowed).toBe(true);
    expect(f1.failedAttempts).toBe(1);
    expect(f1.remainingAttempts).toBe(4);
    expect(f1.retryAfterMs).toBe(0);

    const f2 = policy.recordFailure(now + 100);
    expect(f2.allowed).toBe(true);
    expect(f2.failedAttempts).toBe(2);
    expect(f2.remainingAttempts).toBe(3);

    // Attempt 3: hits threshold (3), backoff = 1000ms * 2^0 = 1000ms
    const f3 = policy.recordFailure(now + 200);
    expect(f3.allowed).toBe(false);
    expect(f3.failedAttempts).toBe(3);
    expect(f3.remainingAttempts).toBe(2);
    expect(f3.retryAfterMs).toBe(1000);

    // Attempt 4: backoff = 1000ms * 2^1 = 2000ms
    const f4 = policy.recordFailure(now + 300);
    expect(f4.retryAfterMs).toBe(2000);
  });

  it('locks out the account upon reaching maxFailedAttempts', () => {
    const policy = new LockoutPolicy({
      maxFailedAttempts: 3,
      lockoutDurationMs: 900000, // 15 mins
      backoffThreshold: 2,
      baseBackoffMs: 1000,
      attemptWindowMs: 900000
    });

    const now = 5000000;
    policy.recordFailure(now);
    policy.recordFailure(now + 100);
    const finalFailure = policy.recordFailure(now + 200);

    expect(finalFailure.allowed).toBe(false);
    expect(finalFailure.isLocked).toBe(true);
    expect(finalFailure.remainingAttempts).toBe(0);
    expect(finalFailure.retryAfterMs).toBe(900000);

    // Subsequent checks while locked out must be blocked
    const checkWhileLocked = policy.check(now + 1000);
    expect(checkWhileLocked.allowed).toBe(false);
    expect(checkWhileLocked.isLocked).toBe(true);
    // lockedUntil is (now + 200) + 900000 = now + 900200. Check at (now + 1000) => 899200 ms
    expect(checkWhileLocked.retryAfterMs).toBe(899200);
  });

  it('automatically unlocks after lockout duration expires', () => {
    const lockoutDuration = 60000; // 1 minute
    const policy = new LockoutPolicy({
      maxFailedAttempts: 2,
      lockoutDurationMs: lockoutDuration,
      backoffThreshold: 1,
      baseBackoffMs: 500,
      attemptWindowMs: 60000
    });

    const now = 2000000;
    policy.recordFailure(now);
    const lockFailure = policy.recordFailure(now + 100);
    // Locked until (now + 100) + 60000 = now + 60100
    expect(lockFailure.isLocked).toBe(true);

    // After lockout duration expires: check at now + 100 + lockoutDuration + 1
    const checkAfterExpiry = policy.check(now + 100 + lockoutDuration + 1);
    expect(checkAfterExpiry.allowed).toBe(true);
    expect(checkAfterExpiry.isLocked).toBe(false);
    expect(checkAfterExpiry.failedAttempts).toBe(0);
  });

  it('resets failed attempts upon successful authentication', () => {
    const policy = new LockoutPolicy();
    const now = 1000000;
    policy.recordFailure(now);
    policy.recordFailure(now + 100);

    expect(policy.check(now + 200).failedAttempts).toBe(2);

    policy.recordSuccess();

    const afterSuccess = policy.check(now + 300);
    expect(afterSuccess.failedAttempts).toBe(0);
    expect(afterSuccess.remainingAttempts).toBe(5);
    expect(afterSuccess.allowed).toBe(true);
  });

  it('LockoutManager isolates policies per identity key', () => {
    const manager = new LockoutManager({
      maxFailedAttempts: 2,
      lockoutDurationMs: 60000,
      backoffThreshold: 1,
      baseBackoffMs: 500,
      attemptWindowMs: 60000
    });

    const now = 1000;
    manager.recordFailure('userA', now);
    manager.recordFailure('userA', now + 10);

    expect(manager.check('userA', now + 20).isLocked).toBe(true);
    // userB remains unaffected
    expect(manager.check('userB', now + 20).allowed).toBe(true);
    expect(manager.check('userB', now + 20).isLocked).toBe(false);
  });
});
