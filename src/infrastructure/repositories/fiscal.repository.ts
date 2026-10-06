import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';
import {
  FiscalDocumentStatus,
  FiscalSubmissionStatus,
  FiscalConfig,
  FiscalAuthorityType,
  FiscalEnvironment,
  FiscalQueueStats
} from '../../domain/fiscal/index.js';

export interface FiscalDocumentRow {
  id: string;
  organization_id: string;
  branch_id: string;
  sale_id: string;
  channel: 'E_RECEIPT' | 'E_INVOICE';
  document_kind: 'SALE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
  original_fiscal_document_id: string | null;
  status: FiscalDocumentStatus;
  internal_uuid: string;
  external_uuid: string | null;
  authority_document_number: string | null;
  seller_snapshot: string;
  buyer_snapshot: string;
  subtotal: number;
  discount_total: number;
  tax_total: number;
  grand_total: number;
  rounding_mode: string;
  rounding_delta: number;
  payload_version: string | null;
  payload_json: string | null;
  payload_hash: string | null;
  issued_at: string;
  submitted_at: string | null;
  accepted_at: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  created_at: string;
}

export interface FiscalDocumentItemRow {
  id: string;
  fiscal_document_id: string;
  sale_item_id: string;
  line_number: number;
  product_code_snapshot: string | null;
  product_name_snapshot: string;
  unit_code_snapshot: string;
  quantity: number;
  unit_price: number;
  discount_amount: number;
  net_amount: number;
  tax_amount: number;
  gross_amount: number;
}

export interface FiscalDocumentItemTaxRow {
  id: string;
  fiscal_document_item_id: string;
  tax_code_snapshot: string;
  tax_name_snapshot: string;
  rate_basis_points: number;
  tax_base: number;
  tax_amount: number;
  calculation_order: number;
}

export interface FiscalSubmissionRow {
  id: string;
  fiscal_document_id: string;
  attempt_number: number;
  status: FiscalSubmissionStatus;
  payload_hash: string;
  submitted_at: string | null;
  response_at: string | null;
  transport_status_code: number | null;
  retry_after_seconds: number | null;
  external_reference: string | null;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  next_attempt_at: string | null;
}

export interface FiscalOutboxEventRow {
  id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: string;
  status: 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
  attempt_count: number;
  available_at: string;
  last_error: string | null;
  created_at: string;
  processed_at: string | null;
}

export interface FiscalDocumentFullDetails {
  document: FiscalDocumentRow;
  items: (FiscalDocumentItemRow & { taxes: FiscalDocumentItemTaxRow[] })[];
  submissions: FiscalSubmissionRow[];
}

export class FiscalRepository {
  constructor(private readonly db: Database.Database) {}

  createFiscalDocument(params: {
    organizationId: string;
    branchId: string;
    saleId: string;
    channel: 'E_RECEIPT' | 'E_INVOICE';
    documentKind: 'SALE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
    originalFiscalDocumentId?: string | null;
    sellerSnapshot: unknown;
    buyerSnapshot: unknown;
    subtotal: number;
    discountTotal: number;
    taxTotal: number;
    grandTotal: number;
    roundingMode: string;
    roundingDelta: number;
    items?: Array<{
      saleItemId: string;
      lineNumber: number;
      productCode?: string | null;
      productName: string;
      unitCode: string;
      quantity: number;
      unitPrice: number;
      discountAmount: number;
      netAmount: number;
      taxAmount: number;
      grossAmount: number;
      taxes?: Array<{
        taxCode: string;
        taxName: string;
        rateBasisPoints: number;
        taxBase: number;
        taxAmount: number;
        calculationOrder?: number;
      }>;
    }>;
  }): FiscalDocumentRow {
    const id = generateUuid();
    const internalUuid = generateUuid();
    const now = new Date().toISOString();

    const insertDoc = this.db.prepare(`
      INSERT INTO fiscal_documents (
        id, organization_id, branch_id, sale_id, channel, document_kind,
        original_fiscal_document_id, status, internal_uuid, seller_snapshot,
        buyer_snapshot, subtotal, discount_total, tax_total, grand_total,
        rounding_mode, rounding_delta, issued_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertDoc.run(
      id,
      params.organizationId,
      params.branchId,
      params.saleId,
      params.channel,
      params.documentKind,
      params.originalFiscalDocumentId || null,
      internalUuid,
      JSON.stringify(params.sellerSnapshot),
      JSON.stringify(params.buyerSnapshot),
      params.subtotal,
      params.discountTotal,
      params.taxTotal,
      params.grandTotal,
      params.roundingMode,
      params.roundingDelta,
      now,
      now
    );

    // Populate fiscal items and item taxes if provided
    if (params.items && params.items.length > 0) {
      const insertItem = this.db.prepare(`
        INSERT INTO fiscal_document_items (
          id, fiscal_document_id, sale_item_id, line_number, product_code_snapshot,
          product_name_snapshot, unit_code_snapshot, quantity, unit_price,
          discount_amount, net_amount, tax_amount, gross_amount
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const insertItemTax = this.db.prepare(`
        INSERT INTO fiscal_document_item_taxes (
          id, fiscal_document_item_id, tax_code_snapshot, tax_name_snapshot,
          rate_basis_points, tax_base, tax_amount, calculation_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const item of params.items) {
        const itemId = generateUuid();
        insertItem.run(
          itemId,
          id,
          item.saleItemId,
          item.lineNumber,
          item.productCode || null,
          item.productName,
          item.unitCode,
          item.quantity,
          item.unitPrice,
          item.discountAmount,
          item.netAmount,
          item.taxAmount,
          item.grossAmount
        );

        if (item.taxes && item.taxes.length > 0) {
          for (const t of item.taxes) {
            insertItemTax.run(
              generateUuid(),
              itemId,
              t.taxCode,
              t.taxName,
              t.rateBasisPoints,
              t.taxBase,
              t.taxAmount,
              t.calculationOrder || 1
            );
          }
        }
      }
    }

    return this.db.prepare(`SELECT * FROM fiscal_documents WHERE id = ?`).get(id) as FiscalDocumentRow;
  }

  getById(id: string): FiscalDocumentRow | null {
    const row = this.db.prepare(`SELECT * FROM fiscal_documents WHERE id = ?`).get(id) as FiscalDocumentRow | undefined;
    return row || null;
  }

  getBySaleId(saleId: string): FiscalDocumentRow | null {
    const row = this.db.prepare(`SELECT * FROM fiscal_documents WHERE sale_id = ?`).get(saleId) as FiscalDocumentRow | undefined;
    return row || null;
  }

  getFiscalDocumentWithDetails(id: string): FiscalDocumentFullDetails | null {
    const document = this.getById(id);
    if (!document) return null;

    const itemRows = this.db.prepare(`
      SELECT * FROM fiscal_document_items WHERE fiscal_document_id = ? ORDER BY line_number ASC
    `).all(id) as FiscalDocumentItemRow[];

    const itemIds = itemRows.map(i => i.id);
    let allTaxes: FiscalDocumentItemTaxRow[] = [];
    if (itemIds.length > 0) {
      const placeholders = itemIds.map(() => '?').join(',');
      allTaxes = this.db.prepare(`
        SELECT * FROM fiscal_document_item_taxes WHERE fiscal_document_item_id IN (${placeholders}) ORDER BY calculation_order ASC
      `).all(...itemIds) as FiscalDocumentItemTaxRow[];
    }

    const items = itemRows.map(item => ({
      ...item,
      taxes: allTaxes.filter(t => t.fiscal_document_item_id === item.id)
    }));

    const submissions = this.db.prepare(`
      SELECT * FROM fiscal_submissions WHERE fiscal_document_id = ? ORDER BY attempt_number ASC
    `).all(id) as FiscalSubmissionRow[];

    return {
      document,
      items,
      submissions
    };
  }

  updateDocumentStatus(id: string, params: {
    status: FiscalDocumentStatus;
    externalUuid?: string | null;
    authorityDocumentNumber?: string | null;
    payloadVersion?: string | null;
    payloadJson?: string | null;
    payloadHash?: string | null;
    submittedAt?: string | null;
    acceptedAt?: string | null;
    rejectedAt?: string | null;
    rejectionReason?: string | null;
  }): void {
    const updates: string[] = ['status = ?'];
    const values: unknown[] = [params.status];

    if (params.externalUuid !== undefined) {
      updates.push('external_uuid = ?');
      values.push(params.externalUuid);
    }
    if (params.authorityDocumentNumber !== undefined) {
      updates.push('authority_document_number = ?');
      values.push(params.authorityDocumentNumber);
    }
    if (params.payloadVersion !== undefined) {
      updates.push('payload_version = ?');
      values.push(params.payloadVersion);
    }
    if (params.payloadJson !== undefined) {
      updates.push('payload_json = ?');
      values.push(params.payloadJson);
    }
    if (params.payloadHash !== undefined) {
      updates.push('payload_hash = ?');
      values.push(params.payloadHash);
    }
    if (params.submittedAt !== undefined) {
      updates.push('submitted_at = ?');
      values.push(params.submittedAt);
    }
    if (params.acceptedAt !== undefined) {
      updates.push('accepted_at = ?');
      values.push(params.acceptedAt);
    }
    if (params.rejectedAt !== undefined) {
      updates.push('rejected_at = ?');
      values.push(params.rejectedAt);
    }
    if (params.rejectionReason !== undefined) {
      updates.push('rejection_reason = ?');
      values.push(params.rejectionReason);
    }

    values.push(id);
    this.db.prepare(`UPDATE fiscal_documents SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  }

  createSubmission(params: {
    fiscalDocumentId: string;
    attemptNumber: number;
    status: FiscalSubmissionStatus;
    payloadHash: string;
    submittedAt?: string | null;
    responseAt?: string | null;
    transportStatusCode?: number | null;
    retryAfterSeconds?: number | null;
    externalReference?: string | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    nextAttemptAt?: string | null;
  }): FiscalSubmissionRow {
    const id = generateUuid();
    const now = new Date().toISOString();

    this.db.prepare(`
      INSERT INTO fiscal_submissions (
        id, fiscal_document_id, attempt_number, status, payload_hash,
        submitted_at, response_at, transport_status_code, retry_after_seconds,
        external_reference, error_code, error_message, created_at, next_attempt_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      params.fiscalDocumentId,
      params.attemptNumber,
      params.status,
      params.payloadHash,
      params.submittedAt || null,
      params.responseAt || null,
      params.transportStatusCode ?? null,
      params.retryAfterSeconds ?? null,
      params.externalReference || null,
      params.errorCode || null,
      params.errorMessage || null,
      now,
      params.nextAttemptAt || null
    );

    return this.db.prepare(`SELECT * FROM fiscal_submissions WHERE id = ?`).get(id) as FiscalSubmissionRow;
  }

  getSubmissions(fiscalDocumentId: string): FiscalSubmissionRow[] {
    return this.db.prepare(`
      SELECT * FROM fiscal_submissions WHERE fiscal_document_id = ? ORDER BY attempt_number ASC
    `).all(fiscalDocumentId) as FiscalSubmissionRow[];
  }

  getLatestSubmission(fiscalDocumentId: string): FiscalSubmissionRow | null {
    const row = this.db.prepare(`
      SELECT * FROM fiscal_submissions WHERE fiscal_document_id = ? ORDER BY attempt_number DESC LIMIT 1
    `).get(fiscalDocumentId) as FiscalSubmissionRow | undefined;
    return row || null;
  }

  listDocuments(filter: {
    organizationId: string;
    branchId?: string;
    status?: string;
    channel?: string;
    limit?: number;
    offset?: number;
  }): { documents: FiscalDocumentRow[]; total: number } {
    const conditions: string[] = ['organization_id = ?'];
    const params: unknown[] = [filter.organizationId];

    if (filter.branchId) {
      conditions.push('branch_id = ?');
      params.push(filter.branchId);
    }
    if (filter.status && filter.status !== 'ALL') {
      conditions.push('status = ?');
      params.push(filter.status);
    }
    if (filter.channel && filter.channel !== 'ALL') {
      conditions.push('channel = ?');
      params.push(filter.channel);
    }

    const whereClause = conditions.join(' AND ');
    const countRow = this.db.prepare(`SELECT COUNT(*) as count FROM fiscal_documents WHERE ${whereClause}`).get(...params) as { count: number };

    const limit = Math.min(filter.limit || 50, 200);
    const offset = filter.offset || 0;

    const documents = this.db.prepare(`
      SELECT * FROM fiscal_documents
      WHERE ${whereClause}
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset) as FiscalDocumentRow[];

    return {
      documents,
      total: countRow.count
    };
  }

  getQueueStats(organizationId?: string): FiscalQueueStats {
    const row = this.db.prepare(`
      SELECT
        COUNT(CASE WHEN status = 'PENDING' THEN 1 END) as pendingCount,
        COUNT(CASE WHEN status = 'PROCESSING' THEN 1 END) as processingCount,
        COUNT(CASE WHEN status = 'SUCCEEDED' THEN 1 END) as succeededCount,
        COUNT(CASE WHEN status = 'FAILED' THEN 1 END) as failedCount,
        MAX(processed_at) as lastProcessedAt
      FROM outbox_events
      WHERE event_type = 'FISCAL_SUBMIT'
    `).get() as {
      pendingCount: number;
      processingCount: number;
      succeededCount: number;
      failedCount: number;
      lastProcessedAt: string | null;
    };

    let totalDocuments = 0;
    if (organizationId) {
      const docCount = this.db.prepare(`
        SELECT COUNT(*) as count FROM fiscal_documents WHERE organization_id = ?
      `).get(organizationId) as { count: number };
      totalDocuments = docCount?.count || 0;
    } else {
      const docCount = this.db.prepare(`
        SELECT COUNT(*) as count FROM fiscal_documents
      `).get() as { count: number };
      totalDocuments = docCount?.count || 0;
    }

    return {
      pendingCount: row.pendingCount || 0,
      processingCount: row.processingCount || 0,
      succeededCount: row.succeededCount || 0,
      failedCount: row.failedCount || 0,
      totalDocuments,
      lastProcessedAt: row.lastProcessedAt || null
    };
  }

  // ─── OUTBOX INTEGRATION ──────────────────────────────────────────────────

  enqueueFiscalSubmission(fiscalDocumentId: string, saleId: string): string {
    const existing = this.db.prepare(`
      SELECT id FROM outbox_events WHERE event_type = 'FISCAL_SUBMIT' AND aggregate_id = ?
    `).get(fiscalDocumentId) as { id: string } | undefined;

    if (existing) {
      return existing.id;
    }

    const id = generateUuid();
    const now = new Date().toISOString();

    this.db.prepare(`
      INSERT INTO outbox_events (
        id, event_type, aggregate_type, aggregate_id, payload,
        status, attempt_count, available_at, created_at
      ) VALUES (?, 'FISCAL_SUBMIT', 'FISCAL_DOCUMENT', ?, ?, 'PENDING', 0, ?, ?)
    `).run(
      id,
      fiscalDocumentId,
      JSON.stringify({ fiscalDocumentId, saleId }),
      now,
      now
    );

    return id;
  }

  getPendingFiscalOutboxEvents(limit: number = 20): FiscalOutboxEventRow[] {
    const now = new Date().toISOString();
    return this.db.prepare(`
      SELECT * FROM outbox_events
      WHERE event_type = 'FISCAL_SUBMIT'
        AND status IN ('PENDING', 'FAILED')
        AND available_at <= ?
      ORDER BY available_at ASC
      LIMIT ?
    `).all(now, limit) as FiscalOutboxEventRow[];
  }

  markOutboxProcessing(id: string): void {
    this.db.prepare(`
      UPDATE outbox_events SET status = 'PROCESSING' WHERE id = ?
    `).run(id);
  }

  markOutboxSucceeded(id: string): void {
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE outbox_events
      SET status = 'SUCCEEDED', processed_at = ?, last_error = NULL
      WHERE id = ?
    `).run(now, id);
  }

  markOutboxFailed(id: string, error: string, nextAvailableAt: string): void {
    this.db.prepare(`
      UPDATE outbox_events
      SET status = 'FAILED',
          attempt_count = attempt_count + 1,
          last_error = ?,
          available_at = ?
      WHERE id = ?
    `).run(error, nextAvailableAt, id);
  }

  resetOutboxForRetry(fiscalDocumentId: string): void {
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE outbox_events
      SET status = 'PENDING',
          available_at = ?,
          last_error = NULL
      WHERE event_type = 'FISCAL_SUBMIT' AND aggregate_id = ?
    `).run(now, fiscalDocumentId);
  }

  // ─── FISCAL CONFIGURATION ────────────────────────────────────────────────

  getFiscalConfig(organizationId: string, branchId?: string | null): FiscalConfig | null {
    let row: any;
    if (branchId) {
      row = this.db.prepare(`
        SELECT * FROM fiscal_configs WHERE organization_id = ? AND branch_id = ?
      `).get(organizationId, branchId);
    }
    if (!row) {
      row = this.db.prepare(`
        SELECT * FROM fiscal_configs WHERE organization_id = ? AND branch_id IS NULL
      `).get(organizationId);
    }
    if (!row) {
      // Fallback: any config for org
      row = this.db.prepare(`
        SELECT * FROM fiscal_configs WHERE organization_id = ? LIMIT 1
      `).get(organizationId);
    }

    if (!row) return null;

    return {
      id: row.id,
      organizationId: row.organization_id,
      branchId: row.branch_id || null,
      authorityType: row.authority_type as FiscalAuthorityType,
      environment: row.environment as FiscalEnvironment,
      isEnabled: row.is_enabled === 1,
      taxpayerRin: row.taxpayer_rin || null,
      branchCode: row.branch_code || null,
      posSerialNumber: row.pos_serial_number || null,
      clientId: row.client_id || null,
      clientSecret: row.client_secret || null,
      apiBaseUrl: row.api_base_url || null,
      authToken: row.auth_token || null,
      tokenExpiresAt: row.token_expires_at || null,
      maxRetries: row.max_retries || 5,
      retryIntervalSeconds: row.retry_interval_seconds || 60,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  saveFiscalConfig(params: {
    organizationId: string;
    branchId?: string | null;
    authorityType?: FiscalAuthorityType;
    environment?: FiscalEnvironment;
    isEnabled?: boolean;
    taxpayerRin?: string | null;
    branchCode?: string | null;
    posSerialNumber?: string | null;
    clientId?: string | null;
    clientSecret?: string | null;
    apiBaseUrl?: string | null;
    maxRetries?: number;
    retryIntervalSeconds?: number;
  }): FiscalConfig {
    const existing = this.getFiscalConfig(params.organizationId, params.branchId);
    const now = new Date().toISOString();

    if (existing) {
      this.db.prepare(`
        UPDATE fiscal_configs SET
          authority_type = COALESCE(?, authority_type),
          environment = COALESCE(?, environment),
          is_enabled = COALESCE(?, is_enabled),
          taxpayer_rin = COALESCE(?, taxpayer_rin),
          branch_code = COALESCE(?, branch_code),
          pos_serial_number = COALESCE(?, pos_serial_number),
          client_id = COALESCE(?, client_id),
          client_secret = COALESCE(?, client_secret),
          api_base_url = COALESCE(?, api_base_url),
          max_retries = COALESCE(?, max_retries),
          retry_interval_seconds = COALESCE(?, retry_interval_seconds),
          updated_at = ?
        WHERE id = ?
      `).run(
        params.authorityType || null,
        params.environment || null,
        params.isEnabled !== undefined ? (params.isEnabled ? 1 : 0) : null,
        params.taxpayerRin ?? null,
        params.branchCode ?? null,
        params.posSerialNumber ?? null,
        params.clientId ?? null,
        params.clientSecret ?? null,
        params.apiBaseUrl ?? null,
        params.maxRetries ?? null,
        params.retryIntervalSeconds ?? null,
        now,
        existing.id
      );

      return this.getFiscalConfig(params.organizationId, params.branchId)!;
    }

    const id = generateUuid();
    this.db.prepare(`
      INSERT INTO fiscal_configs (
        id, organization_id, branch_id, authority_type, environment, is_enabled,
        taxpayer_rin, branch_code, pos_serial_number, client_id, client_secret,
        api_base_url, max_retries, retry_interval_seconds, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      params.organizationId,
      params.branchId || null,
      params.authorityType || 'MOCK',
      params.environment || 'MOCK',
      params.isEnabled !== undefined ? (params.isEnabled ? 1 : 0) : 1,
      params.taxpayerRin || null,
      params.branchCode || null,
      params.posSerialNumber || null,
      params.clientId || null,
      params.clientSecret || null,
      params.apiBaseUrl || null,
      params.maxRetries || 5,
      params.retryIntervalSeconds || 60,
      now,
      now
    );

    return this.getFiscalConfig(params.organizationId, params.branchId)!;
  }
}
