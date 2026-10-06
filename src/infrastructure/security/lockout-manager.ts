import { LockoutPolicy, LockoutPolicyOptions, DEFAULT_LOCKOUT_POLICY, LockoutEvaluation } from '../../domain/security/lockout-policy.js';

export class LockoutManager {
  private readonly policies: Map<string, LockoutPolicy> = new Map();

  constructor(private readonly defaultOptions: LockoutPolicyOptions = DEFAULT_LOCKOUT_POLICY) {}

  private getOrCreate(key: string): LockoutPolicy {
    let policy = this.policies.get(key);
    if (!policy) {
      policy = new LockoutPolicy(this.defaultOptions);
      this.policies.set(key, policy);
    }
    return policy;
  }

  check(key: string, now?: number): LockoutEvaluation {
    return this.getOrCreate(key).check(now);
  }

  recordFailure(key: string, now?: number): LockoutEvaluation {
    return this.getOrCreate(key).recordFailure(now);
  }

  recordSuccess(key: string): void {
    const policy = this.policies.get(key);
    if (policy) {
      policy.recordSuccess();
    }
  }

  reset(key: string): void {
    this.policies.delete(key);
  }

  clearAll(): void {
    this.policies.clear();
  }
}
