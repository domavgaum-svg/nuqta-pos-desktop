import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';
import { AuditChain, GENESIS_HASH, AuditEventPayload } from '../../domain/audit/audit-chain.js';

export interface AuditLogRecord extends AuditEventPayload {
  id: string;
  prevHash: string;
  eventHash: string;
}

export class AuditRepository {
  constructor(private readonly db: Database.Database) {}

  /**
   * Appends an immutable audit log entry with tamper-evident hash chaining.
   */
  append(params: {
    organizationId: string;
    branchId: string | null;
    deviceId: string | null;
    userId: string | null;
    action: string;
    entityType: string;
    entityId: string | null;
    beforeData?: unknown;
    afterData?: unknown;
    reason?: string | null;
  }): AuditLogRecord {
    const lastRow = this.db.prepare(`
      SELECT sequence_no, event_hash
      FROM audit_logs
      ORDER BY sequence_no DESC
      LIMIT 1
    `).get() as { sequence_no: number; event_hash: string } | undefined;

    const sequenceNo = lastRow ? lastRow.sequence_no + 1 : 1;
    const prevHash = lastRow ? lastRow.event_hash : GENESIS_HASH;
    const id = generateUuid();
    const createdAt = new Date().toISOString();

    const beforeStr = params.beforeData !== undefined ? JSON.stringify(params.beforeData) : null;
    const afterStr = params.afterData !== undefined ? JSON.stringify(params.afterData) : null;

    const payload: AuditEventPayload = {
      sequenceNo,
      organizationId: params.organizationId,
      branchId: params.branchId,
      deviceId: params.deviceId,
      userId: params.userId,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      beforeData: beforeStr,
      afterData: afterStr,
      reason: params.reason || null,
      createdAt
    };

    const eventHash = AuditChain.computeEventHash(payload, prevHash);

    this.db.prepare(`
      INSERT INTO audit_logs (
        id, sequence_no, organization_id, branch_id, device_id, user_id,
        action, entity_type, entity_id, before_data, after_data, reason,
        created_at, prev_hash, event_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      sequenceNo,
      payload.organizationId,
      payload.branchId,
      payload.deviceId,
      payload.userId,
      payload.action,
      payload.entityType,
      payload.entityId,
      payload.beforeData,
      payload.afterData,
      payload.reason,
      createdAt,
      prevHash,
      eventHash
    );

    return {
      id,
      ...payload,
      prevHash,
      eventHash
    };
  }

  /**
   * Fetches all audit records to verify chain integrity.
   */
  getAll(): AuditLogRecord[] {
    const rows = this.db.prepare(`
      SELECT
        id, sequence_no as sequenceNo, organization_id as organizationId,
        branch_id as branchId, device_id as deviceId, user_id as userId,
        action, entity_type as entityType, entity_id as entityId,
        before_data as beforeData, after_data as afterData, reason,
        created_at as createdAt, prev_hash as prevHash, event_hash as eventHash
      FROM audit_logs
      ORDER BY sequence_no ASC
    `).all() as AuditLogRecord[];

    return rows;
  }
}
