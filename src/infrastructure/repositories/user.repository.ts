import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';

export interface UserRow {
  id: string;
  organization_id: string;
  username: string;
  display_name: string;
  pin_hash: string | null;
  status: 'ACTIVE' | 'DISABLED';
  created_at: string;
  updated_at: string;
}

export interface RoleRow {
  id: string;
  organization_id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export class UserRepository {
  constructor(private readonly db: Database.Database) {}

  public createUser(params: {
    id?: string;
    organizationId: string;
    username: string;
    displayName: string;
    pinHash?: string | null;
    status?: 'ACTIVE' | 'DISABLED';
  }): UserRow {
    const id = params.id || generateUuid();
    const now = new Date().toISOString();
    const status = params.status || 'ACTIVE';

    this.db.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, pin_hash, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      params.organizationId,
      params.username.trim(),
      params.displayName.trim(),
      params.pinHash || null,
      status,
      now,
      now
    );

    return this.getUserById(id)!;
  }

  public getUserById(id: string): UserRow | null {
    const row = this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as UserRow | undefined;
    return row || null;
  }

  public getUserByUsername(organizationId: string, username: string): UserRow | null {
    const row = this.db.prepare(`
      SELECT * FROM users WHERE organization_id = ? AND username = ?
    `).get(organizationId, username.trim()) as UserRow | undefined;
    return row || null;
  }

  public updateUser(
    id: string,
    params: {
      displayName?: string;
      status?: 'ACTIVE' | 'DISABLED';
    }
  ): UserRow {
    const user = this.getUserById(id);
    if (!user) {
      throw new Error(`User with ID ${id} not found`);
    }

    const displayName = params.displayName !== undefined ? params.displayName.trim() : user.display_name;
    const status = params.status !== undefined ? params.status : user.status;
    const now = new Date().toISOString();

    this.db.prepare(`
      UPDATE users SET display_name = ?, status = ?, updated_at = ? WHERE id = ?
    `).run(displayName, status, now, id);

    return this.getUserById(id)!;
  }

  public updatePinHash(id: string, pinHash: string): void {
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE users SET pin_hash = ?, updated_at = ? WHERE id = ?
    `).run(pinHash, now, id);
  }

  public listUsers(organizationId: string): UserRow[] {
    return this.db.prepare(`
      SELECT * FROM users WHERE organization_id = ? ORDER BY username ASC
    `).all(organizationId) as UserRow[];
  }

  public getTotalUserCount(): number {
    const row = this.db.prepare(`SELECT count(*) as count FROM users`).get() as { count: number };
    return row ? row.count : 0;
  }

  public getUserRoles(userId: string): RoleRow[] {
    return this.db.prepare(`
      SELECT r.* FROM roles r
      INNER JOIN user_roles ur ON ur.role_id = r.id
      WHERE ur.user_id = ?
      ORDER BY r.name ASC
    `).all(userId) as RoleRow[];
  }

  public assignRole(userId: string, roleId: string): void {
    this.db.prepare(`
      INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)
    `).run(userId, roleId);
  }

  public removeRole(userId: string, roleId: string): void {
    this.db.prepare(`
      DELETE FROM user_roles WHERE user_id = ? AND role_id = ?
    `).run(userId, roleId);
  }

  public clearUserRoles(userId: string): void {
    this.db.prepare(`DELETE FROM user_roles WHERE user_id = ?`).run(userId);
  }
}
