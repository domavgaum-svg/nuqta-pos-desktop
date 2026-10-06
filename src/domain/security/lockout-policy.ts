export interface LockoutPolicyOptions {
  maxFailedAttempts: number; // e.g. 5 attempts
  lockoutDurationMs: number; // e.g. 15 minutes (900,000 ms)
  backoffThreshold: number; // e.g. 3 attempts before delays kick in
  baseBackoffMs: number; // e.g. 1,000 ms
  attemptWindowMs: number; // e.g. 15 minutes window
}

export const DEFAULT_LOCKOUT_POLICY: LockoutPolicyOptions = {
  maxFailedAttempts: 5,
  lockoutDurationMs: 15 * 60 * 1000, // 15 minutes
  backoffThreshold: 3,
  baseBackoffMs: 1000, // 1 second base backoff
  attemptWindowMs: 15 * 60 * 1000 // 15 minutes sliding window
};

export interface LockoutEvaluation {
  allowed: boolean;
  isLocked: boolean;
  failedAttempts: number;
  remainingAttempts: number;
  retryAfterMs: number;
}

export class LockoutPolicy {
  private failedAttempts: number = 0;
  private firstFailureTime: number = 0;
  private lastFailureTime: number = 0;
  private lockedUntil: number = 0;

  constructor(private readonly options: LockoutPolicyOptions = DEFAULT_LOCKOUT_POLICY) {}

  /**
   * Checks whether an attempt is currently permitted.
   */
  check(now: number = Date.now()): LockoutEvaluation {
    this.cleanExpired(now);

    if (this.lockedUntil > now) {
      const remainingMs = this.lockedUntil - now;
      return {
        allowed: false,
        isLocked: true,
        failedAttempts: this.failedAttempts,
        remainingAttempts: 0,
        retryAfterMs: remainingMs
      };
    }

    // Check progressive backoff delay
    const requiredDelay = this.calculateBackoffDelay();
    if (requiredDelay > 0 && this.lastFailureTime > 0) {
      const elapsedSinceLast = now - this.lastFailureTime;
      if (elapsedSinceLast < requiredDelay) {
        return {
          allowed: false,
          isLocked: false,
          failedAttempts: this.failedAttempts,
          remainingAttempts: Math.max(0, this.options.maxFailedAttempts - this.failedAttempts),
          retryAfterMs: requiredDelay - elapsedSinceLast
        };
      }
    }

    return {
      allowed: true,
      isLocked: false,
      failedAttempts: this.failedAttempts,
      remainingAttempts: Math.max(0, this.options.maxFailedAttempts - this.failedAttempts),
      retryAfterMs: 0
    };
  }

  /**
   * Records a failed attempt and updates lockout/backoff state.
   */
  recordFailure(now: number = Date.now()): LockoutEvaluation {
    this.cleanExpired(now);

    if (this.failedAttempts === 0) {
      this.firstFailureTime = now;
    }

    this.failedAttempts += 1;
    this.lastFailureTime = now;

    if (this.failedAttempts >= this.options.maxFailedAttempts) {
      this.lockedUntil = now + this.options.lockoutDurationMs;
      return {
        allowed: false,
        isLocked: true,
        failedAttempts: this.failedAttempts,
        remainingAttempts: 0,
        retryAfterMs: this.options.lockoutDurationMs
      };
    }

    const backoffDelay = this.calculateBackoffDelay();
    return {
      allowed: backoffDelay === 0,
      isLocked: false,
      failedAttempts: this.failedAttempts,
      remainingAttempts: this.options.maxFailedAttempts - this.failedAttempts,
      retryAfterMs: backoffDelay
    };
  }

  /**
   * Clears failure state upon a successful authentication.
   */
  recordSuccess(): void {
    this.failedAttempts = 0;
    this.firstFailureTime = 0;
    this.lastFailureTime = 0;
    this.lockedUntil = 0;
  }

  /**
   * Exponential backoff delay for attempts between backoffThreshold and maxFailedAttempts.
   * e.g., for threshold = 3, attempt 3 gives 1s, attempt 4 gives 2s.
   */
  private calculateBackoffDelay(): number {
    if (this.failedAttempts < this.options.backoffThreshold) {
      return 0;
    }
    const exponent = this.failedAttempts - this.options.backoffThreshold;
    return this.options.baseBackoffMs * Math.pow(2, exponent);
  }

  private cleanExpired(now: number): void {
    // If lockout duration has elapsed, clear lockout
    if (this.lockedUntil > 0 && now >= this.lockedUntil) {
      this.recordSuccess();
      return;
    }

    // If sliding failure window has elapsed without hitting full lockout, reset attempts
    if (
      this.lockedUntil === 0 &&
      this.firstFailureTime > 0 &&
      now - this.lastFailureTime > this.options.attemptWindowMs
    ) {
      this.recordSuccess();
    }
  }
}
