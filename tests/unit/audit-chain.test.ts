import { describe, it, expect } from 'vitest';
import { AuditChain, GENESIS_HASH, AuditEventPayload } from '../../src/domain/audit/audit-chain.js';

describe('Domain: AuditChain (Tamper-evident hash chaining)', () => {
  it('chains events sequentially from genesis hash', () => {
    const event1: AuditEventPayload = {
      sequenceNo: 1,
      organizationId: 'org-1',
      branchId: 'br-1',
      deviceId: 'dev-1',
      userId: 'user-1',
      action: 'SALE_COMPLETED',
      entityType: 'SALE',
      entityId: 'sale-1',
      beforeData: null,
      afterData: JSON.stringify({ total: 1000 }),
      reason: null,
      createdAt: '2026-10-06T10:00:00.000Z'
    };

    const hash1 = AuditChain.computeEventHash(event1, GENESIS_HASH);
    expect(hash1).toHaveLength(64); // SHA-256 hex length

    const event2: AuditEventPayload = {
      sequenceNo: 2,
      organizationId: 'org-1',
      branchId: 'br-1',
      deviceId: 'dev-1',
      userId: 'user-1',
      action: 'CASH_IN',
      entityType: 'SHIFT',
      entityId: 'shift-1',
      beforeData: null,
      afterData: JSON.stringify({ amount: 500 }),
      reason: 'Register top-up',
      createdAt: '2026-10-06T10:05:00.000Z'
    };

    const hash2 = AuditChain.computeEventHash(event2, hash1);
    expect(hash2).toHaveLength(64);

    const chain = [
      { ...event1, prevHash: GENESIS_HASH, eventHash: hash1 },
      { ...event2, prevHash: hash1, eventHash: hash2 }
    ];

    const verification = AuditChain.verifyChain(chain);
    expect(verification.isValid).toBe(true);
  });

  it('detects tampering in audit log chain', () => {
    const event1: AuditEventPayload = {
      sequenceNo: 1,
      organizationId: 'org-1',
      branchId: null,
      deviceId: null,
      userId: null,
      action: 'INIT',
      entityType: 'SYSTEM',
      entityId: null,
      beforeData: null,
      afterData: null,
      reason: null,
      createdAt: '2026-10-06T10:00:00.000Z'
    };
    const hash1 = AuditChain.computeEventHash(event1, GENESIS_HASH);

    const event2: AuditEventPayload = {
      sequenceNo: 2,
      organizationId: 'org-1',
      branchId: null,
      deviceId: null,
      userId: null,
      action: 'VOID',
      entityType: 'SALE',
      entityId: 'sale-99',
      beforeData: null,
      afterData: null,
      reason: null,
      createdAt: '2026-10-06T10:01:00.000Z'
    };
    const hash2 = AuditChain.computeEventHash(event2, hash1);

    // Tamper with event 1's action
    const tamperedChain = [
      { ...event1, action: 'TAMPERED_ACTION', prevHash: GENESIS_HASH, eventHash: hash1 },
      { ...event2, prevHash: hash1, eventHash: hash2 }
    ];

    const verification = AuditChain.verifyChain(tamperedChain);
    expect(verification.isValid).toBe(false);
    expect(verification.failedAtSequence).toBe(1);
  });
});
