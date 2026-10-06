import Database from 'better-sqlite3';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';
import { generateUuid } from '../../domain/common/id.js';

export class SequenceRepository {
  constructor(private readonly db: Database.Database) {}

  /**
   * Atomically allocates the next official sequence number within the current transaction.
   * Format: PREFIX-000001 (e.g. INV-000001 or RET-000001)
   */
  allocateNextNumber(branchId: string, documentType: string, prefix: string = 'INV'): { sequenceNumber: number; formattedDocumentNumber: string } {
    const now = new Date().toISOString();

    // Ensure sequence row exists for branch and type
    this.db.prepare(`
      INSERT OR IGNORE INTO document_sequences (id, branch_id, document_type, prefix, current_number, created_at, updated_at)
      VALUES (?, ?, ?, ?, 0, ?, ?)
    `).run(generateUuid(), branchId, documentType, prefix, now, now);

    // Increment atomically
    this.db.prepare(`
      UPDATE document_sequences
      SET current_number = current_number + 1, updated_at = ?
      WHERE branch_id = ? AND document_type = ?
    `).run(now, branchId, documentType);

    const row = this.db.prepare(`
      SELECT current_number, prefix
      FROM document_sequences
      WHERE branch_id = ? AND document_type = ?
    `).get(branchId, documentType) as { current_number: number; prefix: string } | undefined;

    if (!row) {
      throw new AppError('Failed to allocate sequence number', ErrorCodes.SYSTEM_ERROR);
    }

    const formatted = `${row.prefix}-${row.current_number.toString().padStart(6, '0')}`;
    return {
      sequenceNumber: row.current_number,
      formattedDocumentNumber: formatted
    };
  }
}
