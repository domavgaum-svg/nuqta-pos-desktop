import { ShiftRepository, ShiftRow, CashMovementRow } from '../../infrastructure/repositories/shift.repository.js';
import { Money } from '../../domain/common/money.js';

export class ShiftService {
  constructor(private readonly shiftRepo: ShiftRepository) {}

  openShift(params: {
    branchId: string;
    deviceId: string;
    userId: string;
    openingCash: Money;
    businessDate: string;
  }): ShiftRow {
    return this.shiftRepo.openShift(params);
  }

  getActiveShift(deviceId: string): ShiftRow | null {
    return this.shiftRepo.getActiveShift(deviceId);
  }

  getShiftById(shiftId: string): ShiftRow | null {
    return this.shiftRepo.getShiftById(shiftId);
  }

  recordCashMovement(params: {
    branchId: string;
    deviceId: string;
    shiftId: string;
    userId: string;
    movementType: 'OPENING_FLOAT' | 'SALE' | 'REFUND' | 'CASH_IN' | 'CASH_OUT' | 'EXPENSE' | 'ADJUSTMENT';
    amount: Money;
    notes?: string | null;
    createdBy: string;
  }): CashMovementRow {
    return this.shiftRepo.recordCashMovement(params);
  }

  reconstructExpectedCash(shiftId: string): Money {
    return this.shiftRepo.reconstructExpectedCash(shiftId);
  }

  closeShift(params: {
    shiftId: string;
    actualCash: Money;
    closedBy: string;
  }): ShiftRow {
    return this.shiftRepo.closeShift(params);
  }
}
