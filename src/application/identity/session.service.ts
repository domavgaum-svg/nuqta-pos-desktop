import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { SessionRepository, SessionRow, SessionDetailsRow, SessionStatus } from '../../infrastructure/repositories/session.repository.js';
import { UserRepository, UserRow } from '../../infrastructure/repositories/user.repository.js';
import { RoleRepository } from '../../infrastructure/repositories/role.repository.js';
import { Argon2PasswordHasher } from '../../infrastructure/security/argon2-password-hasher.js';
import { LockoutManager } from '../../infrastructure/security/lockout-manager.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface LoginResultDto {
  sessionToken: string;
  sessionId: string;
  user: {
    id: string;
    username: string;
    displayName: string;
  };
  deviceId: string;
  deviceCode: string;
  roles: string[];
  permissions: string[];
  expiresAt: string;
}

export interface AuthenticatedSessionDto {
  session: SessionRow;
  user: UserRow;
  permissions: string[];
  roles: string[];
}

export interface SessionServiceOptions {
  sessionTtlHours?: number;
  lockoutManager?: LockoutManager;
}

export class SessionService {
  private readonly sessionTtlMs: number;
  private readonly lockoutManager: LockoutManager;

  constructor(
    private readonly db: Database.Database,
    private readonly sessionRepo: SessionRepository,
    private readonly userRepo: UserRepository,
    private readonly roleRepo: RoleRepository,
    private readonly passwordHasher: Argon2PasswordHasher,
    options?: SessionServiceOptions
  ) {
    this.sessionTtlMs = (options?.sessionTtlHours || 12) * 60 * 60 * 1000; // Default 12 hours
    this.lockoutManager = options?.lockoutManager || new LockoutManager({
      maxFailedAttempts: 5,
      lockoutDurationMs: 15 * 60 * 1000,
      backoffThreshold: 3,
      baseBackoffMs: 1000,
      attemptWindowMs: 15 * 60 * 1000
    });
  }

  public async login(dto: {
    username: string;
    pin: string;
    deviceId: string; // Internal UUID or device_code
    organizationId?: string;
  }): Promise<LoginResultDto> {
    const trimmedUsername = dto.username.trim().toLowerCase();
    const lockoutKey = `login:${trimmedUsername}`;

    // 1. Lockout Check (Phase 2 Security Foundation)
    const lockoutEval = this.lockoutManager.check(lockoutKey);
    if (!lockoutEval.allowed) {
      if (lockoutEval.isLocked) {
        throw new AppError(
          `Account temporarily locked due to too many failed login attempts. Retry after ${Math.ceil(lockoutEval.retryAfterMs / 1000)} seconds.`,
          ErrorCodes.ACCOUNT_LOCKED,
          423,
          { retryAfterMs: lockoutEval.retryAfterMs }
        );
      }
      throw new AppError(
        `Too many rapid login attempts. Please wait ${Math.ceil(lockoutEval.retryAfterMs / 1000)} seconds.`,
        ErrorCodes.TOO_MANY_ATTEMPTS,
        429,
        { retryAfterMs: lockoutEval.retryAfterMs }
      );
    }

    // 2. Device Check: Station must be paired and ACTIVE
    const device = this.db.prepare(`
      SELECT d.id, d.device_code, d.status, b.organization_id
      FROM devices d
      JOIN branches b ON b.id = d.branch_id
      WHERE d.id = ? OR d.device_code = ?
    `).get(dto.deviceId, dto.deviceId) as { id: string; device_code: string; status: string; organization_id: string } | undefined;

    if (!device) {
      throw new AppError('Device not recognized or unpaired', ErrorCodes.DEVICE_NOT_PAIRED, 401);
    }
    if (device.status === 'REVOKED') {
      throw new AppError('Device has been revoked', ErrorCodes.DEVICE_REVOKED, 403);
    }
    if (device.status === 'DISABLED') {
      throw new AppError('Device is disabled', ErrorCodes.DEVICE_DISABLED, 403);
    }

    const orgId = dto.organizationId || device.organization_id;

    // 3. User Lookup
    const user = this.userRepo.getUserByUsername(orgId, trimmedUsername);
    if (!user) {
      this.lockoutManager.recordFailure(lockoutKey);
      throw new AppError('Invalid username or PIN', ErrorCodes.INVALID_CREDENTIALS, 401);
    }

    if (user.status !== 'ACTIVE') {
      throw new AppError('User account is disabled', ErrorCodes.USER_DISABLED, 403);
    }

    if (!user.pin_hash) {
      this.lockoutManager.recordFailure(lockoutKey);
      throw new AppError('User has no PIN configured', ErrorCodes.INVALID_CREDENTIALS, 401);
    }

    // 4. Verify PIN with Argon2id
    const isPinValid = await this.passwordHasher.verifyPassword(dto.pin, user.pin_hash);
    if (!isPinValid) {
      const failEval = this.lockoutManager.recordFailure(lockoutKey);
      if (failEval.isLocked) {
        throw new AppError(
          `Account locked. Exceeded maximum login attempts. Retry after ${Math.ceil(failEval.retryAfterMs / 1000)}s.`,
          ErrorCodes.ACCOUNT_LOCKED,
          423,
          { retryAfterMs: failEval.retryAfterMs }
        );
      }
      throw new AppError(
        `Invalid username or PIN. ${failEval.remainingAttempts} attempts remaining.`,
        ErrorCodes.INVALID_CREDENTIALS,
        401
      );
    }

    // Successful login - reset lockout
    this.lockoutManager.recordSuccess(lockoutKey);

    // 5. Generate high-entropy session token (32 bytes = 64 hex chars)
    const sessionToken = crypto.randomBytes(32).toString('hex');
    const sessionTokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');

    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.sessionTtlMs).toISOString();
    const nowIso = now.toISOString();

    const session = this.sessionRepo.createSession({
      userId: user.id,
      deviceId: device.id,
      sessionTokenHash,
      startedAt: nowIso,
      expiresAt,
      lastSeenAt: nowIso,
      status: 'ACTIVE'
    });

    const userRoles = this.userRepo.getUserRoles(user.id);
    const permissions = this.roleRepo.getUserPermissions(user.id);

    return {
      sessionToken,
      sessionId: session.id,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.display_name
      },
      deviceId: device.id,
      deviceCode: device.device_code,
      roles: userRoles.map(r => r.name),
      permissions,
      expiresAt
    };
  }

  public async authenticateSession(sessionToken: string): Promise<AuthenticatedSessionDto> {
    if (!sessionToken || typeof sessionToken !== 'string') {
      throw new AppError('Missing session token', ErrorCodes.UNAUTHORIZED, 401);
    }

    const tokenHash = crypto.createHash('sha256').update(sessionToken.trim()).digest('hex');
    const session = this.sessionRepo.getSessionByTokenHash(tokenHash);

    if (!session) {
      throw new AppError('Session not found or invalid', ErrorCodes.SESSION_NOT_FOUND, 401);
    }

    const now = new Date();

    // Check expiration
    if (now > new Date(session.expires_at)) {
      if (session.status === 'ACTIVE') {
        this.sessionRepo.updateStatus(session.id, 'EXPIRED', now.toISOString());
      }
      throw new AppError('Session has expired. Please log in again.', ErrorCodes.SESSION_EXPIRED, 401);
    }

    // Check status
    if (session.status === 'LOCKED') {
      throw new AppError('Session is locked. Enter PIN to unlock.', ErrorCodes.SESSION_LOCKED, 423);
    }
    if (session.status === 'REVOKED') {
      throw new AppError('Session has been revoked.', ErrorCodes.SESSION_REVOKED, 401);
    }
    if (session.status !== 'ACTIVE') {
      throw new AppError(`Session status is ${session.status}`, ErrorCodes.UNAUTHORIZED, 401);
    }

    // Update last seen
    const nowIso = now.toISOString();
    this.sessionRepo.updateLastSeen(session.id, nowIso);

    const user = this.userRepo.getUserById(session.user_id);
    if (!user || user.status !== 'ACTIVE') {
      throw new AppError('User account is inactive or disabled', ErrorCodes.USER_DISABLED, 403);
    }

    const roles = this.userRepo.getUserRoles(user.id).map(r => r.name);
    const permissions = this.roleRepo.getUserPermissions(user.id);

    return {
      session,
      user,
      roles,
      permissions
    };
  }

  public logout(sessionToken: string): void {
    const tokenHash = crypto.createHash('sha256').update(sessionToken.trim()).digest('hex');
    const session = this.sessionRepo.getSessionByTokenHash(tokenHash);
    if (session) {
      this.sessionRepo.updateStatus(session.id, 'LOGGED_OUT', new Date().toISOString());
    }
  }

  public lock(sessionToken: string): void {
    const tokenHash = crypto.createHash('sha256').update(sessionToken.trim()).digest('hex');
    const session = this.sessionRepo.getSessionByTokenHash(tokenHash);
    if (!session) {
      throw new AppError('Session not found', ErrorCodes.SESSION_NOT_FOUND, 401);
    }
    if (session.status !== 'ACTIVE') {
      throw new AppError(`Cannot lock session with status ${session.status}`, ErrorCodes.VALIDATION_FAILED, 400);
    }

    this.sessionRepo.updateStatus(session.id, 'LOCKED');
  }

  public async unlock(dto: { sessionToken: string; pin: string }): Promise<void> {
    const tokenHash = crypto.createHash('sha256').update(dto.sessionToken.trim()).digest('hex');
    const session = this.sessionRepo.getSessionByTokenHash(tokenHash);
    if (!session) {
      throw new AppError('Session not found', ErrorCodes.SESSION_NOT_FOUND, 401);
    }

    if (session.status !== 'LOCKED') {
      if (session.status === 'ACTIVE') return;
      throw new AppError(`Session cannot be unlocked from status ${session.status}`, ErrorCodes.UNAUTHORIZED, 401);
    }

    const user = this.userRepo.getUserById(session.user_id);
    if (!user || !user.pin_hash) {
      throw new AppError('User not found or has no PIN', ErrorCodes.INVALID_CREDENTIALS, 401);
    }

    const isPinValid = await this.passwordHasher.verifyPassword(dto.pin, user.pin_hash);
    if (!isPinValid) {
      throw new AppError('Invalid PIN for unlock', ErrorCodes.INVALID_CREDENTIALS, 401);
    }

    const now = new Date();
    this.sessionRepo.updateStatus(session.id, 'ACTIVE');
    this.sessionRepo.updateLastSeen(session.id, now.toISOString());
  }

  public async switchUser(dto: {
    currentSessionToken?: string;
    newUsername: string;
    newPin: string;
    deviceId: string;
  }): Promise<LoginResultDto> {
    if (dto.currentSessionToken) {
      try {
        this.logout(dto.currentSessionToken);
      } catch {
        // Ignored if current session already expired or logged out
      }
    }

    return this.login({
      username: dto.newUsername,
      pin: dto.newPin,
      deviceId: dto.deviceId
    });
  }

  public revokeSession(sessionId: string): void {
    const session = this.sessionRepo.getSessionById(sessionId);
    if (!session) {
      throw new AppError('Session not found', ErrorCodes.NOT_FOUND, 404);
    }
    this.sessionRepo.updateStatus(sessionId, 'REVOKED', new Date().toISOString());
  }

  public revokeAllUserSessions(userId: string): void {
    this.sessionRepo.revokeAllUserSessions(userId, new Date().toISOString());
  }

  public listActiveSessions(): SessionDetailsRow[] {
    return this.sessionRepo.listActiveSessions();
  }
}
