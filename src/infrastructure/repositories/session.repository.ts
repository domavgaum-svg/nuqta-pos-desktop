import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';

export type SessionStatus = 'ACTIVE' | 'LOCKED' | 'EXPIRED' | 'REVOKED' | 'LOGGED_OUT';

export interface SessionRow {
  id: string;
  user_id: string;
  device_id: string;
  session_token_hash: string;
  started_at: string;
  expires_at: string;
  last_seen_at: string;
  revoked_at: string | null;
  status: SessionStatus;
}

export interface SessionDetailsRow extends SessionRow {
  username: string;
  display_name: string;
  device_code: string;
  device_name: string;
}

export class SessionRepository {
  constructor(private readonly db: Database.Database) {}

  public createSession(params: {
    id?: string;
    userId: string;
    deviceId: string;
    sessionTokenHash: string;
    startedAt: string;
    expiresAt: string;
    lastSeenAt?: string;
    status?: SessionStatus;
  }): SessionRow {
    const id = params.id || generateUuid();
    const lastSeenAt = params.lastSeenAt || params.startedAt;
    const status = params.status || 'ACTIVE';

    this.db.prepare(`
      INSERT INTO sessions (
        id, user_id, device_id, session_token_hash, started_at, expires_at, last_seen_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      params.userId,
      params.deviceId,
      params.sessionTokenHash,
      params.startedAt,
      params.expiresAt,
      lastSeenAt,
      status
    );

    return this.getSessionById(id)!;
  }

  public getSessionById(id: string): SessionRow | null {
    const row = this.db.prepare(`SELECT * FROM sessions WHERE id = ?`).get(id) as SessionRow | undefined;
    return row || null;
  }

  public getSessionByTokenHash(tokenHash: string): SessionRow | null {
    const row = this.db.prepare(`
      SELECT * FROM sessions WHERE session_token_hash = ?
    `).get(tokenHash) as SessionRow | undefined;
    return row || null;
  }

  public getSessionDetailsById(id: string): SessionDetailsRow | null {
    const row = this.db.prepare(`
      SELECT s.*, u.username, u.display_name, d.device_code, d.name as device_name
      FROM sessions s
      INNER JOIN users u ON u.id = s.user_id
      INNER JOIN devices d ON d.id = s.device_id
      WHERE s.id = ?
    `).get(id) as SessionDetailsRow | undefined;
    return row || null;
  }

  public updateStatus(id: string, status: SessionStatus, revokedAt?: string | null): void {
    if (revokedAt !== undefined) {
      this.db.prepare(`
        UPDATE sessions SET status = ?, revoked_at = ? WHERE id = ?
      `).run(status, revokedAt, id);
    } else {
      this.db.prepare(`
        UPDATE sessions SET status = ? WHERE id = ?
      `).run(status, id);
    }
  }

  public updateLastSeen(id: string, lastSeenAt: string, expiresAt?: string): void {
    if (expiresAt) {
      this.db.prepare(`
        UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?
      `).run(lastSeenAt, expiresAt, id);
    } else {
      this.db.prepare(`
        UPDATE sessions SET last_seen_at = ? WHERE id = ?
      `).run(lastSeenAt, id);
    }
  }

  public listActiveSessions(deviceId?: string): SessionDetailsRow[] {
    if (deviceId) {
      return this.db.prepare(`
        SELECT s.*, u.username, u.display_name, d.device_code, d.name as device_name
        FROM sessions s
        INNER JOIN users u ON u.id = s.user_id
        INNER JOIN devices d ON d.id = s.device_id
        WHERE s.device_id = ? AND s.status = 'ACTIVE'
        ORDER BY s.started_at DESC
      `).all(deviceId) as SessionDetailsRow[];
    }

    return this.db.prepare(`
      SELECT s.*, u.username, u.display_name, d.device_code, d.name as device_name
      FROM sessions s
      INNER JOIN users u ON u.id = s.user_id
      INNER JOIN devices d ON d.id = s.device_id
      WHERE s.status IN ('ACTIVE', 'LOCKED')
      ORDER BY s.started_at DESC
    `).all() as SessionDetailsRow[];
  }

  public listUserSessions(userId: string): SessionRow[] {
    return this.db.prepare(`
      SELECT * FROM sessions WHERE user_id = ? ORDER BY started_at DESC
    `).all(userId) as SessionRow[];
  }

  public revokeAllUserSessions(userId: string, revokedAt?: string): void {
    const now = revokedAt || new Date().toISOString();
    this.db.prepare(`
      UPDATE sessions SET status = 'REVOKED', revoked_at = ?
      WHERE user_id = ? AND status IN ('ACTIVE', 'LOCKED')
    `).run(now, userId);
  }

  public revokeAllDeviceSessions(deviceId: string, revokedAt?: string): void {
    const now = revokedAt || new Date().toISOString();
    this.db.prepare(`
      UPDATE sessions SET status = 'REVOKED', revoked_at = ?
      WHERE device_id = ? AND status IN ('ACTIVE', 'LOCKED')
    `).run(now, deviceId);
  }
}
