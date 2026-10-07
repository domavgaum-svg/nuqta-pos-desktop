import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface IdempotencyRecord {
  id: string;
  requestId: string;
  deviceId: string | null;
  sessionId: string | null;
  commandName: string;
  payloadHash: string;
  resultStatus: string;
  resultReferenceType: string | null;
  resultReferenceId: string | null;
  resultPayload: string;
  createdAt: string;
}

export class IdempotencyRepository {
  constructor(private readonly db: Database.Database) {}

  /**
   * Checks if a command with this requestId has already been processed.
   * If yes:
   *   - If payloadHash matches, returns the existing cached result.
   *   - If payloadHash differs, throws IDEMPOTENCY_CONFLICT error.
   * If no, returns null.
   */
  findAndValidate(requestId: string, payloadHash: string): IdempotencyRecord | null {
    const row = this.db.prepare(`
      SELECT
        id, request_id as requestId, device_id as deviceId, session_id as sessionId,
        command_name as commandName, payload_hash as payloadHash,
        result_status as resultStatus, result_reference_type as resultReferenceType,
        result_reference_id as resultReferenceId, result_payload as resultPayload,
        created_at as createdAt
      FROM idempotency_records
      WHERE request_id = ?
    `).get(requestId) as IdempotencyRecord | undefined;

    if (!row) return null;

    if (row.payloadHash !== payloadHash) {
      throw new AppError(
        `Idempotency violation: requestId '${requestId}' was previously used with a different payload`,
        ErrorCodes.VALIDATION_ERROR,
        400
      );
    }

    return row;
  }

  /**
   * Saves the execution result for an idempotent command.
   */
  save(record: {
    requestId: string;
    deviceId?: string | null;
    sessionId?: string | null;
    commandName: string;
    payloadHash: string;
    resultStatus: string;
    resultReferenceType?: string | null;
    resultReferenceId?: string | null;
    resultPayload: unknown;
  }): IdempotencyRecord {
    const id = generateUuid();
    const createdAt = new Date().toISOString();
    const serializedPayload = JSON.stringify(record.resultPayload);

    this.db.prepare(`
      INSERT INTO idempotency_records (
        id, request_id, device_id, session_id, command_name, payload_hash,
        result_status, result_reference_type, result_reference_id, result_payload, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      record.requestId,
      record.deviceId || null,
      record.sessionId || null,
      record.commandName,
      record.payloadHash,
      record.resultStatus,
      record.resultReferenceType || null,
      record.resultReferenceId || null,
      serializedPayload,
      createdAt
    );

    return {
      id,
      requestId: record.requestId,
      deviceId: record.deviceId || null,
      sessionId: record.sessionId || null,
      commandName: record.commandName,
      payloadHash: record.payloadHash,
      resultStatus: record.resultStatus,
      resultReferenceType: record.resultReferenceType || null,
      resultReferenceId: record.resultReferenceId || null,
      resultPayload: serializedPayload,
      createdAt
    };
  }
}
