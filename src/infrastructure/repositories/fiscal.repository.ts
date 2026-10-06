import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';

export interface FiscalDocumentRow {
  id: string;
  organization_id: string;
  branch_id: string;
  sale_id: string;
  channel: 'E_RECEIPT' | 'E_INVOICE';
  document_kind: 'SALE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
  original_fiscal_document_id: string | null;
  status: 'DRAFT' | 'PENDING' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED';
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
  created_at: string;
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
  }): FiscalDocumentRow {
    const id = generateUuid();
    const internalUuid = generateUuid();
    const now = new Date().toISOString();

    this.db.prepare(`
      INSERT INTO fiscal_documents (
        id, organization_id, branch_id, sale_id, channel, document_kind,
        original_fiscal_document_id, status, internal_uuid, seller_snapshot,
        buyer_snapshot, subtotal, discount_total, tax_total, grand_total,
        rounding_mode, rounding_delta, issued_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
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

    return this.db.prepare(`SELECT * FROM fiscal_documents WHERE id = ?`).get(id) as FiscalDocumentRow;
  }

  getBySaleId(saleId: string): FiscalDocumentRow | null {
    const row = this.db.prepare(`SELECT * FROM fiscal_documents WHERE sale_id = ?`).get(saleId) as FiscalDocumentRow | undefined;
    return row || null;
  }
}
