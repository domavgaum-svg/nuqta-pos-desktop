import { describe, it, expect } from 'vitest';
import { IdempotencyHelper } from '../../src/domain/idempotency/idempotency.js';

describe('Domain: IdempotencyHelper (Deterministic canonical hashing)', () => {
  it('generates identical hash regardless of JSON key insertion order', () => {
    const payloadA = {
      requestId: 'req-1',
      items: [{ packagingId: 'pkg-1', qty: 2 }],
      total: 100
    };

    const payloadB = {
      total: 100,
      requestId: 'req-1',
      items: [{ packagingId: 'pkg-1', qty: 2 }]
    };

    const hashA = IdempotencyHelper.hashPayload(payloadA);
    const hashB = IdempotencyHelper.hashPayload(payloadB);

    expect(hashA).toBe(hashB);
    expect(hashA).toHaveLength(64);
  });

  it('generates different hash when payload changes', () => {
    const payloadA = { requestId: 'req-1', total: 100 };
    const payloadB = { requestId: 'req-1', total: 200 };

    expect(IdempotencyHelper.hashPayload(payloadA)).not.toBe(IdempotencyHelper.hashPayload(payloadB));
  });
});
