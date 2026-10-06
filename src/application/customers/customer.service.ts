import {
  CustomerRepository,
  CustomerRow,
  CustomerLedgerRow,
  CustomerPaymentRow,
  CreateCustomerDto,
  UpdateCustomerDto
} from '../../infrastructure/repositories/customer.repository.js';
import { ShiftRepository } from '../../infrastructure/repositories/shift.repository.js';
import { OrganizationRepository } from '../../infrastructure/repositories/organization.repository.js';
import { Money } from '../../domain/common/money.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface RecordCustomerPaymentInput {
  organizationId: string;
  branchId: string;
  deviceId: string;
  shiftId?: string;
  customerId: string;
  paymentMethodId: string;
  amountMinor: number;
  referenceNumber?: string;
  notes?: string;
  userId: string;
}

export interface AdjustCustomerBalanceInput {
  organizationId: string;
  customerId: string;
  amountMinor: number;
  direction: 'DEBIT' | 'CREDIT'; // DEBIT = increase debt, CREDIT = decrease debt
  notes?: string;
  reason?: string;
  userId: string;
}

export class CustomerService {
  constructor(
    private readonly customerRepo: CustomerRepository,
    private readonly orgRepo: OrganizationRepository,
    private readonly shiftRepo: ShiftRepository
  ) {}

  createCustomer(dto: CreateCustomerDto): CustomerRow {
    if (!dto.name || !dto.name.trim()) {
      throw new AppError('Customer name is required', ErrorCodes.VALIDATION_ERROR);
    }
    return this.customerRepo.createCustomer({
      ...dto,
      name: dto.name.trim()
    });
  }

  updateCustomer(id: string, dto: UpdateCustomerDto): CustomerRow {
    const updated = this.customerRepo.updateCustomer(id, dto);
    if (!updated) {
      throw new AppError(`Customer not found: ${id}`, ErrorCodes.NOT_FOUND);
    }
    return updated;
  }

  getCustomer(id: string): CustomerRow {
    const customer = this.customerRepo.getCustomerById(id);
    if (!customer) {
      throw new AppError(`Customer not found: ${id}`, ErrorCodes.NOT_FOUND);
    }
    return customer;
  }

  listCustomers(organizationId: string, filter?: { search?: string; isActive?: boolean }): CustomerRow[] {
    return this.customerRepo.listCustomers(organizationId, filter);
  }

  /**
   * Records a debt payment made by a customer.
   * 1. Records in customer_payments.
   * 2. Decreases customer balance in customer_ledger (direction: CREDIT).
   * 3. If payment method is CASH and shiftId is present, records cash movement into register drawer (CASH_IN).
   */
  recordCustomerPayment(input: RecordCustomerPaymentInput): {
    payment: CustomerPaymentRow;
    ledgerEntry: CustomerLedgerRow;
    newBalance: number;
    customer: CustomerRow;
  } {
    if (input.amountMinor <= 0) {
      throw new AppError('Payment amount must be greater than zero', ErrorCodes.VALIDATION_ERROR);
    }

    const customer = this.getCustomer(input.customerId);
    if (customer.is_active !== 1) {
      throw new AppError('Customer account is disabled', ErrorCodes.VALIDATION_ERROR);
    }

    const paymentMethod = this.orgRepo.getPaymentMethodById(input.paymentMethodId);
    if (!paymentMethod) {
      throw new AppError(`Payment method not found: ${input.paymentMethodId}`, ErrorCodes.VALIDATION_ERROR);
    }

    // 1. Record payment row
    const payment = this.customerRepo.recordCustomerPayment({
      organizationId: input.organizationId,
      branchId: input.branchId,
      deviceId: input.deviceId,
      shiftId: input.shiftId,
      customerId: input.customerId,
      paymentMethodId: input.paymentMethodId,
      amount: input.amountMinor,
      referenceNumber: input.referenceNumber,
      notes: input.notes,
      createdBy: input.userId
    });

    // 2. Post to customer ledger (CREDIT direction reduces debt)
    const { entry: ledgerEntry, newBalance } = this.customerRepo.recordLedgerEntry({
      organizationId: input.organizationId,
      customerId: input.customerId,
      entryType: 'PAYMENT',
      direction: 'CREDIT',
      amount: input.amountMinor,
      sourceType: 'PAYMENT',
      sourceId: payment.id,
      notes: input.notes || `Payment via ${paymentMethod.name}`,
      createdBy: input.userId
    });

    // 3. Update cash drawer if paid in CASH
    if (paymentMethod.method_type === 'CASH' && input.shiftId) {
      this.shiftRepo.recordCashMovement({
        branchId: input.branchId,
        deviceId: input.deviceId,
        shiftId: input.shiftId,
        userId: input.userId,
        movementType: 'CASH_IN',
        amount: new Money(input.amountMinor),
        sourceType: 'CUSTOMER_PAYMENT',
        sourceId: payment.id,
        notes: `Customer debt payment from ${customer.name}`,
        createdBy: input.userId
      });
    }

    const updatedCustomer = this.getCustomer(input.customerId);
    return { payment, ledgerEntry, newBalance, customer: updatedCustomer };
  }

  /**
   * Performs an administrative debt balance adjustment.
   */
  adjustBalance(input: AdjustCustomerBalanceInput): {
    ledgerEntry: CustomerLedgerRow;
    newBalance: number;
    customer: CustomerRow;
  } {
    if (input.amountMinor <= 0) {
      throw new AppError('Adjustment amount must be positive', ErrorCodes.VALIDATION_ERROR);
    }
    const customer = this.getCustomer(input.customerId);

    const { entry: ledgerEntry, newBalance } = this.customerRepo.recordLedgerEntry({
      organizationId: input.organizationId,
      customerId: input.customerId,
      entryType: 'ADJUSTMENT',
      direction: input.direction,
      amount: input.amountMinor,
      sourceType: 'MANUAL_ADJUSTMENT',
      sourceId: `adj_${Date.now()}`,
      notes: input.notes || input.reason || 'Administrative balance adjustment',
      createdBy: input.userId
    });

    const updatedCustomer = this.getCustomer(input.customerId);
    return { ledgerEntry, newBalance, customer: updatedCustomer };
  }

  getStatement(customerId: string, limit: number = 100): {
    customer: CustomerRow;
    ledger: CustomerLedgerRow[];
    payments: CustomerPaymentRow[];
    totalPayments: number;
  } {
    const customer = this.getCustomer(customerId);
    const ledger = this.customerRepo.getLedger(customerId, limit);
    const payments = this.customerRepo.listCustomerPayments(customerId);
    const totalPayments = payments.reduce((acc, p) => acc + p.amount, 0);
    return { customer, ledger, payments, totalPayments };
  }
}
