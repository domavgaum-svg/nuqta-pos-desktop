import { UserRepository, UserRow, RoleRow } from '../../infrastructure/repositories/user.repository.js';
import { RoleRepository, PermissionRow } from '../../infrastructure/repositories/role.repository.js';
import { Argon2PasswordHasher } from '../../infrastructure/security/argon2-password-hasher.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface UserSummaryDto {
  id: string;
  organizationId: string;
  username: string;
  displayName: string;
  hasPin: boolean;
  status: 'ACTIVE' | 'DISABLED';
  roles: RoleRow[];
  permissions: string[];
  createdAt: string;
  updatedAt: string;
}

export class IdentityService {
  constructor(
    private readonly userRepo: UserRepository,
    private readonly roleRepo: RoleRepository,
    private readonly passwordHasher: Argon2PasswordHasher
  ) {}

  public async createUser(dto: {
    organizationId: string;
    username: string;
    displayName: string;
    pin?: string;
    roleIds?: string[];
  }): Promise<UserSummaryDto> {
    const trimmedUsername = dto.username.trim().toLowerCase();
    if (!trimmedUsername) {
      throw new AppError('Username is required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    if (!dto.displayName.trim()) {
      throw new AppError('Display name is required', ErrorCodes.VALIDATION_FAILED, 400);
    }

    const existing = this.userRepo.getUserByUsername(dto.organizationId, trimmedUsername);
    if (existing) {
      throw new AppError(`Username "${trimmedUsername}" already exists`, ErrorCodes.CONFLICT, 409);
    }

    let pinHash: string | null = null;
    if (dto.pin) {
      this.validatePinPolicy(dto.pin);
      pinHash = await this.passwordHasher.hashPassword(dto.pin);
    }

    const user = this.userRepo.createUser({
      organizationId: dto.organizationId,
      username: trimmedUsername,
      displayName: dto.displayName.trim(),
      pinHash
    });

    if (dto.roleIds && dto.roleIds.length > 0) {
      for (const roleId of dto.roleIds) {
        this.userRepo.assignRole(user.id, roleId);
      }
    }

    return this.getUserSummary(user.id);
  }

  public async setUserPin(userId: string, pin: string): Promise<void> {
    const user = this.userRepo.getUserById(userId);
    if (!user) {
      throw new AppError(`User ${userId} not found`, ErrorCodes.NOT_FOUND, 404);
    }

    this.validatePinPolicy(pin);
    const pinHash = await this.passwordHasher.hashPassword(pin);
    this.userRepo.updatePinHash(userId, pinHash);
  }

  public async updateUser(
    userId: string,
    dto: {
      displayName?: string;
      status?: 'ACTIVE' | 'DISABLED';
      roleIds?: string[];
    }
  ): Promise<UserSummaryDto> {
    const user = this.userRepo.getUserById(userId);
    if (!user) {
      throw new AppError(`User ${userId} not found`, ErrorCodes.NOT_FOUND, 404);
    }

    this.userRepo.updateUser(userId, {
      displayName: dto.displayName,
      status: dto.status
    });

    if (dto.roleIds !== undefined) {
      this.userRepo.clearUserRoles(userId);
      for (const roleId of dto.roleIds) {
        this.userRepo.assignRole(userId, roleId);
      }
    }

    return this.getUserSummary(userId);
  }

  public async getUserSummary(userId: string): Promise<UserSummaryDto> {
    const user = this.userRepo.getUserById(userId);
    if (!user) {
      throw new AppError(`User ${userId} not found`, ErrorCodes.NOT_FOUND, 404);
    }

    const roles = this.userRepo.getUserRoles(userId);
    const permissions = this.roleRepo.getUserPermissions(userId);

    return {
      id: user.id,
      organizationId: user.organization_id,
      username: user.username,
      displayName: user.display_name,
      hasPin: !!user.pin_hash,
      status: user.status,
      roles,
      permissions,
      createdAt: user.created_at,
      updatedAt: user.updated_at
    };
  }

  public listUsers(organizationId: string): UserSummaryDto[] {
    const users = this.userRepo.listUsers(organizationId);
    return users.map(u => {
      const roles = this.userRepo.getUserRoles(u.id);
      const permissions = this.roleRepo.getUserPermissions(u.id);
      return {
        id: u.id,
        organizationId: u.organization_id,
        username: u.username,
        displayName: u.display_name,
        hasPin: !!u.pin_hash,
        status: u.status,
        roles,
        permissions,
        createdAt: u.created_at,
        updatedAt: u.updated_at
      };
    });
  }

  public createRole(dto: {
    organizationId: string;
    name: string;
    permissionCodes?: string[];
  }): RoleRow {
    const name = dto.name.trim();
    if (!name) {
      throw new AppError('Role name is required', ErrorCodes.VALIDATION_FAILED, 400);
    }

    const existing = this.roleRepo.getRoleByName(dto.organizationId, name);
    if (existing) {
      throw new AppError(`Role "${name}" already exists`, ErrorCodes.CONFLICT, 409);
    }

    const role = this.roleRepo.createRole({
      organizationId: dto.organizationId,
      name
    });

    if (dto.permissionCodes && dto.permissionCodes.length > 0) {
      const allPerms = this.roleRepo.listPermissions();
      const permMap = new Map(allPerms.map(p => [p.code, p.id]));
      const permIds = dto.permissionCodes
        .map(code => permMap.get(code))
        .filter((id): id is string => !!id);

      this.roleRepo.syncRolePermissions(role.id, permIds);
    }

    return role;
  }

  public listRoles(organizationId: string): (RoleRow & { permissions: PermissionRow[] })[] {
    const roles = this.roleRepo.listRoles(organizationId);
    return roles.map(r => ({
      ...r,
      permissions: this.roleRepo.getRolePermissions(r.id)
    }));
  }

  public listPermissions(): PermissionRow[] {
    return this.roleRepo.listPermissions();
  }

  public syncRolePermissions(roleId: string, permissionCodes: string[]): void {
    const role = this.roleRepo.getRoleById(roleId);
    if (!role) {
      throw new AppError(`Role ${roleId} not found`, ErrorCodes.NOT_FOUND, 404);
    }

    const allPerms = this.roleRepo.listPermissions();
    const permMap = new Map(allPerms.map(p => [p.code, p.id]));
    const permIds = permissionCodes
      .map(code => permMap.get(code))
      .filter((id): id is string => !!id);

    this.roleRepo.syncRolePermissions(roleId, permIds);
  }

  public hasPermission(userId: string, permissionCode: string): boolean {
    const user = this.userRepo.getUserById(userId);
    if (!user || user.status !== 'ACTIVE') {
      return false;
    }
    const permissions = this.roleRepo.getUserPermissions(userId);
    return permissions.includes(permissionCode) || permissions.includes('SETTINGS_MANAGE');
  }

  public getUserCount(organizationId?: string): number {
    if (!organizationId) {
      return this.userRepo.getTotalUserCount();
    }
    return this.userRepo.listUsers(organizationId).length;
  }

  public async setupOwner(dto: {
    organizationId?: string;
    username: string;
    displayName: string;
    pin: string;
  }): Promise<UserSummaryDto> {
    const totalCount = this.userRepo.getTotalUserCount();
    if (totalCount > 0) {
      throw new AppError('First-run setup has already been completed. Owner account already exists.', ErrorCodes.CONFLICT, 409);
    }
    const orgId = dto.organizationId || 'org_default';
    const adminRole = this.roleRepo.getRoleByName(orgId, 'Administrator');
    const roleIds = adminRole ? [adminRole.id] : [];
    return this.createUser({
      organizationId: orgId,
      username: dto.username,
      displayName: dto.displayName,
      pin: dto.pin,
      roleIds
    });
  }

  private validatePinPolicy(pin: string): void {
    if (!pin || typeof pin !== 'string') {
      throw new AppError('PIN must be a non-empty string', ErrorCodes.VALIDATION_FAILED, 400);
    }
    if (pin.length < 4 || pin.length > 32) {
      throw new AppError('PIN or password must be between 4 and 32 characters', ErrorCodes.VALIDATION_FAILED, 400);
    }
  }
}
