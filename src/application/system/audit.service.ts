import { AuditRepository, AuditLogRecord } from '../../infrastructure/repositories/audit.repository.js';
import { AuditChain } from '../../domain/audit/audit-chain.js';

export class AuditService {
  constructor(private readonly auditRepo: AuditRepository) {}

  logAction(params: {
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
    return this.auditRepo.append(params);
  }

  verifyChainIntegrity(): { isValid: boolean; failedAtSequence?: number } {
    const logs = this.auditRepo.getAll();
    return AuditChain.verifyChain(logs);
  }
}
