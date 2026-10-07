import { Migration } from './001_milestone0_baseline.js';

/**
 * Migration 007 — Financial & Ledger Immutability Triggers
 *
 * Enforces strict immutability rules per Architecture Section 34.12:
 * 1. Blocks unauthorized UPDATEs on closed/voided sales (monetary totals and document numbers are strictly immutable).
 * 2. Blocks UPDATE and DELETE on sale items associated with closed or voided sales.
 * 3. Blocks UPDATE and DELETE on payment ledger entries (financial ledger is append-only).
 */
export const migration007: Migration = {
  version: 7,
  name: '007_phase1_immutability_triggers',
  up(db) {
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS trg_closed_sales_no_update
      BEFORE UPDATE ON sales
      FOR EACH ROW
      WHEN OLD.status IN ('CLOSED', 'VOIDED') AND (
        OLD.subtotal != NEW.subtotal OR
        OLD.discount_total != NEW.discount_total OR
        OLD.tax_total != NEW.tax_total OR
        OLD.grand_total != NEW.grand_total OR
        OLD.document_number != NEW.document_number OR
        OLD.business_date != NEW.business_date OR
        OLD.branch_id != NEW.branch_id OR
        (OLD.status = 'VOIDED' AND NEW.status != 'VOIDED')
      )
      BEGIN
        SELECT RAISE(ABORT, 'Closed sales cannot be modified; monetary totals and document numbers are immutable');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_closed_sale_items_no_update
      BEFORE UPDATE ON sale_items
      FOR EACH ROW
      WHEN (SELECT status FROM sales WHERE id = OLD.sale_id) IN ('CLOSED', 'VOIDED')
      BEGIN
        SELECT RAISE(ABORT, 'Sale items on closed sales cannot be updated');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_closed_sale_items_no_delete
      BEFORE DELETE ON sale_items
      FOR EACH ROW
      WHEN (SELECT status FROM sales WHERE id = OLD.sale_id) IN ('CLOSED', 'VOIDED')
      BEGIN
        SELECT RAISE(ABORT, 'Sale items on closed sales cannot be deleted');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_payments_no_update
      BEFORE UPDATE ON payments
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'Payments cannot be updated; financial ledger is immutable');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_payments_no_delete
      BEFORE DELETE ON payments
      FOR EACH ROW
      BEGIN
        SELECT RAISE(ABORT, 'Payments cannot be deleted; financial ledger is immutable');
      END;
    `);
  }
};
