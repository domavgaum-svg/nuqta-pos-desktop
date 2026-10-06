import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';

export interface RoleRow {
  id: string;
  organization_id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface PermissionRow {
  id: string;
  code: string;
  description: string;
}

export class RoleRepository {
  constructor(private readonly db: Database.Database) {}

  public createRole(params: {
    id?: string;
    organizationId: string;
    name: string;
  }): RoleRow {
    const id = params.id || generateUuid();
    const now = new Date().toISOString();

    this.db.prepare(`
      INSERT INTO roles (id, organization_id, name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, params.organizationId, params.name.trim(), now, now);

    return this.getRoleById(id)!;
  }

  public getRoleById(id: string): RoleRow | null {
    const row = this.db.prepare(`SELECT * FROM roles WHERE id = ?`).get(id) as RoleRow | undefined;
    return row || null;
  }

  public getRoleByName(organizationId: string, name: string): RoleRow | null {
    const row = this.db.prepare(`
      SELECT * FROM roles WHERE organization_id = ? AND name = ?
    `).get(organizationId, name.trim()) as RoleRow | undefined;
    return row || null;
  }

  public updateRole(id: string, name: string): RoleRow {
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE roles SET name = ?, updated_at = ? WHERE id = ?
    `).run(name.trim(), now, id);

    return this.getRoleById(id)!;
  }

  public deleteRole(id: string): void {
    const tx = this.db.transaction(() => {
      this.db.prepare(`DELETE FROM role_permissions WHERE role_id = ?`).run(id);
      this.db.prepare(`DELETE FROM user_roles WHERE role_id = ?`).run(id);
      this.db.prepare(`DELETE FROM roles WHERE id = ?`).run(id);
    });
    tx.immediate();
  }

  public listRoles(organizationId: string): RoleRow[] {
    return this.db.prepare(`
      SELECT * FROM roles WHERE organization_id = ? ORDER BY name ASC
    `).all(organizationId) as RoleRow[];
  }

  public listPermissions(): PermissionRow[] {
    return this.db.prepare(`
      SELECT * FROM permissions ORDER BY code ASC
    `).all() as PermissionRow[];
  }

  public getPermissionByCode(code: string): PermissionRow | null {
    const row = this.db.prepare(`
      SELECT * FROM permissions WHERE code = ?
    `).get(code) as PermissionRow | undefined;
    return row || null;
  }

  public getRolePermissions(roleId: string): PermissionRow[] {
    return this.db.prepare(`
      SELECT p.* FROM permissions p
      INNER JOIN role_permissions rp ON rp.permission_id = p.id
      WHERE rp.role_id = ?
      ORDER BY p.code ASC
    `).all(roleId) as PermissionRow[];
  }

  public assignPermission(roleId: string, permissionId: string): void {
    this.db.prepare(`
      INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)
    `).run(roleId, permissionId);
  }

  public removePermission(roleId: string, permissionId: string): void {
    this.db.prepare(`
      DELETE FROM role_permissions WHERE role_id = ? AND permission_id = ?
    `).run(roleId, permissionId);
  }

  public syncRolePermissions(roleId: string, permissionIds: string[]): void {
    const tx = this.db.transaction(() => {
      this.db.prepare(`DELETE FROM role_permissions WHERE role_id = ?`).run(roleId);
      const insertStmt = this.db.prepare(`
        INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)
      `);
      for (const permId of permissionIds) {
        insertStmt.run(roleId, permId);
      }
    });
    tx.immediate();
  }

  public getUserPermissions(userId: string): string[] {
    const rows = this.db.prepare(`
      SELECT DISTINCT p.code FROM permissions p
      INNER JOIN role_permissions rp ON rp.permission_id = p.id
      INNER JOIN user_roles ur ON ur.role_id = rp.role_id
      WHERE ur.user_id = ?
      ORDER BY p.code ASC
    `).all(userId) as { code: string }[];

    return rows.map(r => r.code);
  }
}
