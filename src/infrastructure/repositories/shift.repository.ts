import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';
import { Money } from '../../domain/common/money.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface ShiftRow {
  id: string;
  branch_id: string;
  device_id: string;
  user_id: string;
  opening_cash: number;
  status: 'OPEN' | 'CLOSED';
  opened_at: string;
  business_date: string;
  expected_cash: number | null;
  actual_cash: number | null;
  difference: number | null;
  closed_at: string | null;
  closed_by: string | null;
}

export interface CashMovementRow {
  id: string;
  branch_id: string;
  device_id: string;
  shift_id: string;
  user_id: string;
  movement_type: string;
  amount: number;
  source_type: string | null;
  source_id: string | null;
  notes: string | null;
  created_at: string;
  created_by: string;
}

export class ShiftRepository {
  constructor(private readonly db: Database.Database) {}

  getActiveShift(deviceId: string): ShiftRow | null {
    const row = this.db.prepare(`
      SELECT * FROM shifts WHERE device_id = ? AND status = 'OPEN'
    `).get(deviceId) as ShiftRow | undefined;
    return row || null;
  }

  getShiftById(shiftId: string): ShiftRow | null {
    const row = this.db.prepare(`SELECT * FROM shifts WHERE id = ?`).get(shiftId) as ShiftRow | undefined;
    return row || null;
  }

  openShift(params: {
    branchId: string;
    deviceId: string;
    userId: string;
    openingCash: Money;
    businessDate: string;
  }): ShiftRow {
    const tx = this.db.transaction(() => {
      const existing = this.getActiveShift(params.deviceId);
      if (existing) {
        throw new AppError('An open shift already exists for this device', ErrorCodes.VALIDATION_ERROR);
      }

      const id = generateUuid();
      const now = new Date().toISOString();

      this.db.prepare(`
        INSERT INTO shifts (
          id, branch_id, device_id, user_id, opening_cash, status, opened_at, business_date
        ) VALUES (?, ?, ?, ?, ?, 'OPEN', ?, ?)
      `).run(
        id,
        params.branchId,
        params.deviceId,
        params.userId,
        params.openingCash.minorUnits,
        now,
        params.businessDate
      );

      // Record opening float cash movement
      this.recordCashMovement({
        branchId: params.branchId,
        deviceId: params.deviceId,
        shiftId: id,
        userId: params.userId,
        movementType: 'OPENING_FLOAT',
        amount: params.openingCash,
        notes: 'Initial register opening float',
        createdBy: params.userId
      });

      return this.getShiftById(id)!;
    });

    return tx.immediate();
  }

  recordCashMovement(params: {
    branchId: string;
    deviceId: string;
    shiftId: string;
    userId: string;
    movementType: 'OPENING_FLOAT' | 'SALE' | 'REFUND' | 'CASH_IN' | 'CASH_OUT' | 'EXPENSE' | 'ADJUSTMENT';
    amount: Money; // signed: positive increases drawer, negative decreases
    sourceType?: string | null;
    sourceId?: string | null;
    notes?: string | null;
    createdBy: string;
  }): CashMovementRow {
    const tx = this.db.transaction(() => {
      const id = generateUuid();
      const now = new Date().toISOString();

      this.db.prepare(`
        INSERT INTO cash_movements (
          id, branch_id, device_id, shift_id, user_id, movement_type,
          amount, source_type, source_id, notes, created_at, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        params.branchId,
        params.deviceId,
        params.shiftId,
        params.userId,
        params.movementType,
        params.amount.minorUnits,
        params.sourceType || null,
        params.sourceId || null,
        params.notes || null,
        now,
        params.createdBy
      );

      return this.db.prepare(`SELECT * FROM cash_movements WHERE id = ?`).get(id) as CashMovementRow;
    });

    return tx.immediate();
  }

  /**
   * Reconstructs expected cash balance directly from cash_movements ledger.
   * docs/data-model.md Section 13.2 & Section 19.9:
   * expected cash = opening float + cash sales + cash in - cash refunds - cash out - cash expenses
   */
  reconstructExpectedCash(shiftId: string): Money {
    const row = this.db.prepare(`
      SELECT COALESCE(SUM(amount), 0) as totalCash
      FROM cash_movements
      WHERE shift_id = ?
    `).get(shiftId) as { totalCash: number };

    return new Money(row.totalCash);
  }

  closeShift(params: {
    shiftId: string;
    actualCash: Money;
    closedBy: string;
  }): ShiftRow {
    const tx = this.db.transaction(() => {
      const shift = this.getShiftById(params.shiftId);
      if (!shift || shift.status !== 'OPEN') {
        throw new AppError('Shift is not open or not found', ErrorCodes.VALIDATION_ERROR);
      }

      const expectedCash = this.reconstructExpectedCash(params.shiftId);
      const difference = params.actualCash.subtract(expectedCash);
      const now = new Date().toISOString();

      this.db.prepare(`
        UPDATE shifts
        SET
          status = 'CLOSED',
          expected_cash = ?,
          actual_cash = ?,
          difference = ?,
          closed_at = ?,
          closed_by = ?
        WHERE id = ?
      `).run(
        expectedCash.minorUnits,
        params.actualCash.minorUnits,
        difference.minorUnits,
        now,
        params.closedBy,
        params.shiftId
      );

      return this.getShiftById(params.shiftId)!;
    });

    return tx.immediate();
  }
}
