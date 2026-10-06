import crypto from 'node:crypto';

export const GENESIS_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

export interface AuditEventPayload {
  sequenceNo: number;
  organizationId: string;
  branchId: string | null;
  deviceId: string | null;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeData: string | null; // Canonical JSON
  afterData: string | null; // Canonical JSON
  reason: string | null;
  createdAt: string;
}

export class AuditChain {
  /**
   * Computes the SHA-256 event hash for an audit record, chaining it to the prev_hash.
   */
  static computeEventHash(payload: AuditEventPayload, prevHash: string): string {
    const canonicalPayload = JSON.stringify({
      sequenceNo: payload.sequenceNo,
      organizationId: payload.organizationId,
      branchId: payload.branchId,
      deviceId: payload.deviceId,
      userId: payload.userId,
      action: payload.action,
      entityType: payload.entityType,
      entityId: payload.entityId,
      beforeData: payload.beforeData,
      afterData: payload.afterData,
      reason: payload.reason,
      createdAt: payload.createdAt,
      prevHash
    });

    return crypto.createHash('sha256').update(canonicalPayload, 'utf8').digest('hex');
  }

  /**
   * Verifies the integrity of a contiguous chain of audit logs.
   * Returns true if every link is mathematically valid, false if tampering is detected.
   */
  static verifyChain(
    logs: Array<AuditEventPayload & { prevHash: string; eventHash: string }>
  ): { isValid: boolean; failedAtSequence?: number } {
    if (logs.length === 0) return { isValid: true };

    let expectedPrevHash = logs[0].prevHash;

    for (const log of logs) {
      if (log.prevHash !== expectedPrevHash) {
        return { isValid: false, failedAtSequence: log.sequenceNo };
      }

      const calculated = AuditChain.computeEventHash(log, log.prevHash);
      if (calculated !== log.eventHash) {
        return { isValid: false, failedAtSequence: log.sequenceNo };
      }

      expectedPrevHash = log.eventHash;
    }

    return { isValid: true };
  }
}
