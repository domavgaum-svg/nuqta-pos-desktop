import crypto from 'node:crypto';

export class IdempotencyHelper {
  /**
   * Computes a canonical SHA-256 hash of any request payload.
   * Sorts object keys recursively to guarantee deterministic output.
   */
  static hashPayload(payload: unknown): string {
    const canonicalString = IdempotencyHelper.canonicalStringify(payload);
    return crypto.createHash('sha256').update(canonicalString, 'utf8').digest('hex');
  }

  private static canonicalStringify(obj: unknown): string {
    if (obj === null || typeof obj !== 'object') {
      return JSON.stringify(obj);
    }
    if (Array.isArray(obj)) {
      return '[' + obj.map((item) => IdempotencyHelper.canonicalStringify(item)).join(',') + ']';
    }
    const keys = Object.keys(obj as Record<string, unknown>).sort();
    const pairs = keys.map(
      (k) => `${JSON.stringify(k)}:${IdempotencyHelper.canonicalStringify((obj as Record<string, unknown>)[k])}`
    );
    return '{' + pairs.join(',') + '}';
  }
}
