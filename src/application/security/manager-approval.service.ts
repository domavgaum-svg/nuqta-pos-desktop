import { UserRepository } from '../../infrastructure/repositories/user.repository.js';
import { RoleRepository } from '../../infrastructure/repositories/role.repository.js';
import { Argon2PasswordHasher } from '../../infrastructure/security/argon2-password-hasher.js';
import { LockoutManager } from '../../infrastructure/security/lockout-manager.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface ManagerApprovalRequestDto {
  organizationId: string;
  managerUsername: string;
  managerPin: string;
  targetAction: string; // e.g. 'SALE_VOID', 'SALE_DISCOUNT', 'CASH_OUT', 'INVENTORY_ADJUST', 'SETTINGS_MANAGE'
  requiredPermission?: string;
  reason?: string;
}

export interface ManagerApprovalGrant {
  approved: boolean;
  managerId: string;
  managerUsername: string;
  managerName: string;
  targetAction: string;
  approvedAt: string;
  reason?: string;
}

export class ManagerApprovalService {
  private readonly lockoutManager: LockoutManager;

  constructor(
    private readonly userRepo: UserRepository,
    private readonly roleRepo: RoleRepository,
    private readonly passwordHasher: Argon2PasswordHasher,
    lockoutManager?: LockoutManager
  ) {
    this.lockoutManager = lockoutManager || new LockoutManager({
      maxFailedAttempts: 5,
      lockoutDurationMs: 15 * 60 * 1000,
      backoffThreshold: 3,
      baseBackoffMs: 1000,
      attemptWindowMs: 15 * 60 * 1000
    });
  }

  public async verifyApproval(dto: ManagerApprovalRequestDto): Promise<ManagerApprovalGrant> {
    const trimmedUsername = dto.managerUsername.trim().toLowerCase();
    const lockoutKey = `approval:${trimmedUsername}`;

    // 1. Lockout check
    const lockoutEval = this.lockoutManager.check(lockoutKey);
    if (!lockoutEval.allowed) {
      if (lockoutEval.isLocked) {
        throw new AppError(
          `Manager account locked. Retry after ${Math.ceil(lockoutEval.retryAfterMs / 1000)} seconds.`,
          ErrorCodes.ACCOUNT_LOCKED,
          423,
          { retryAfterMs: lockoutEval.retryAfterMs }
        );
      }
      throw new AppError(
        `Too many rapid approval attempts. Please wait ${Math.ceil(lockoutEval.retryAfterMs / 1000)} seconds.`,
        ErrorCodes.TOO_MANY_ATTEMPTS,
        429,
        { retryAfterMs: lockoutEval.retryAfterMs }
      );
    }

    // 2. Fetch manager user
    const manager = this.userRepo.getUserByUsername(dto.organizationId, trimmedUsername);
    if (!manager) {
      this.lockoutManager.recordFailure(lockoutKey);
      throw new AppError('Manager credentials invalid', ErrorCodes.INVALID_CREDENTIALS, 401);
    }

    if (manager.status !== 'ACTIVE') {
      throw new AppError('Manager account is disabled', ErrorCodes.USER_DISABLED, 403);
    }

    if (!manager.pin_hash) {
      this.lockoutManager.recordFailure(lockoutKey);
      throw new AppError('Manager has no PIN configured', ErrorCodes.INVALID_CREDENTIALS, 401);
    }

    // 3. Verify Manager PIN via Argon2id
    const isPinValid = await this.passwordHasher.verifyPassword(dto.managerPin, manager.pin_hash);
    if (!isPinValid) {
      const failEval = this.lockoutManager.recordFailure(lockoutKey);
      if (failEval.isLocked) {
        throw new AppError(
          `Manager account locked. Exceeded maximum approval attempts. Retry after ${Math.ceil(failEval.retryAfterMs / 1000)}s.`,
          ErrorCodes.ACCOUNT_LOCKED,
          423,
          { retryAfterMs: failEval.retryAfterMs }
        );
      }
      throw new AppError(
        `Invalid manager PIN. ${failEval.remainingAttempts} attempts remaining.`,
        ErrorCodes.INVALID_CREDENTIALS,
        401
      );
    }

    // 4. Permission check
    const requiredPerm = dto.requiredPermission || dto.targetAction;
    const permissions = this.roleRepo.getUserPermissions(manager.id);
    const hasPermission = permissions.includes(requiredPerm) || permissions.includes('SETTINGS_MANAGE');

    if (!hasPermission) {
      throw new AppError(
        `User "${manager.display_name}" does not possess manager permission for ${requiredPerm}`,
        ErrorCodes.FORBIDDEN,
        403
      );
    }

    // Reset lockout strikes on success
    this.lockoutManager.recordSuccess(lockoutKey);

    return {
      approved: true,
      managerId: manager.id,
      managerUsername: manager.username,
      managerName: manager.display_name,
      targetAction: dto.targetAction,
      approvedAt: new Date().toISOString(),
      reason: dto.reason
    };
  }
}
