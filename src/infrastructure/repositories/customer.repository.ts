import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface CustomerRow {
  id: string;
  organization_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  tax_number: string | null;
  address: string | null;
  notes: string | null;
  credit_limit: number;
  allow_credit: number;
  current_balance: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface CustomerLedgerRow {
  id: string;
  organization_id: string;
  customer_id: string;
  entry_type: 'SALE_CHARGE' | 'PAYMENT' | 'RETURN_CREDIT' | 'ADJUSTMENT';
  direction: 'DEBIT' | 'CREDIT';
  amount: number;
  balance_after: number;
  source_type: 'SALE' | 'PAYMENT' | 'RETURN' | 'MANUAL_ADJUSTMENT';
  source_id: string;
  notes: string | null;
  created_at: string;
  created_by: string;
}

export interface CustomerPaymentRow {
  id: string;
  organization_id: string;
  branch_id: string;
  device_id: string;
  shift_id: string | null;
  customer_id: string;
  payment_method_id: string;
  amount: number;
  reference_number: string | null;
  notes: string | null;
  created_at: string;
  created_by: string;
}

export interface CreateCustomerDto {
  organizationId: string;
  name: string;
  phone?: string;
  email?: string;
  taxNumber?: string;
  address?: string;
  notes?: string;
  creditLimit?: number; // minor units (piastres)
  allowCredit?: boolean;
}

export interface UpdateCustomerDto {
  name?: string;
  phone?: string;
  email?: string;
  taxNumber?: string;
  address?: string;
  notes?: string;
  creditLimit?: number;
  allowCredit?: boolean;
  isActive?: boolean;
}

export class CustomerRepository {
  constructor(private readonly db: Database.Database) {}

  createCustomer(dto: CreateCustomerDto): CustomerRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    const creditLimit = dto.creditLimit ?? 0;
    const allowCredit = dto.allowCredit === false ? 0 : 1;

    this.db.prepare(`
      INSERT INTO customers (
        id, organization_id, name, phone, email, tax_number, address, notes,
        credit_limit, allow_credit, current_balance, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)
    `).run(
      id,
      dto.organizationId,
      dto.name,
      dto.phone || null,
      dto.email || null,
      dto.taxNumber || null,
      dto.address || null,
      dto.notes || null,
      creditLimit,
      allowCredit,
      now,
      now
    );

    return this.getCustomerById(id)!;
  }

  updateCustomer(id: string, dto: UpdateCustomerDto): CustomerRow | null {
    const current = this.getCustomerById(id);
    if (!current) return null;

    const now = new Date().toISOString();
    const name = dto.name !== undefined ? dto.name : current.name;
    const phone = dto.phone !== undefined ? dto.phone : current.phone;
    const email = dto.email !== undefined ? dto.email : current.email;
    const taxNumber = dto.taxNumber !== undefined ? dto.taxNumber : current.tax_number;
    const address = dto.address !== undefined ? dto.address : current.address;
    const notes = dto.notes !== undefined ? dto.notes : current.notes;
    const creditLimit = dto.creditLimit !== undefined ? dto.creditLimit : current.credit_limit;
    const allowCredit = dto.allowCredit !== undefined ? (dto.allowCredit ? 1 : 0) : current.allow_credit;
    const isActive = dto.isActive !== undefined ? (dto.isActive ? 1 : 0) : current.is_active;

    this.db.prepare(`
      UPDATE customers
      SET name = ?, phone = ?, email = ?, tax_number = ?, address = ?, notes = ?,
          credit_limit = ?, allow_credit = ?, is_active = ?, updated_at = ?
      WHERE id = ?
    `).run(name, phone, email, taxNumber, address, notes, creditLimit, allowCredit, isActive, now, id);

    return this.getCustomerById(id);
  }

  getCustomerById(id: string): CustomerRow | null {
    const row = this.db.prepare(`
      SELECT * FROM customers WHERE id = ?
    `).get(id) as CustomerRow | undefined;
    return row || null;
  }

  listCustomers(organizationId: string, filter?: { search?: string; isActive?: boolean }): CustomerRow[] {
    let sql = `SELECT * FROM customers WHERE organization_id = ?`;
    const params: any[] = [organizationId];

    if (filter?.isActive !== undefined) {
      sql += ` AND is_active = ?`;
      params.push(filter.isActive ? 1 : 0);
    }

    if (filter?.search) {
      sql += ` AND (name LIKE ? OR phone LIKE ?)`;
      params.push(`%${filter.search}%`, `%${filter.search}%`);
    }

    sql += ` ORDER BY name ASC`;
    return this.db.prepare(sql).all(...params) as CustomerRow[];
  }

  /**
   * Appends an immutable ledger entry and atomically recalculates/updates current_balance.
   */
  recordLedgerEntry(entry: {
    organizationId: string;
    customerId: string;
    entryType: 'SALE_CHARGE' | 'PAYMENT' | 'RETURN_CREDIT' | 'ADJUSTMENT';
    direction: 'DEBIT' | 'CREDIT';
    amount?: number;
    amountMinor?: number;
    sourceType?: 'SALE' | 'PAYMENT' | 'RETURN' | 'MANUAL_ADJUSTMENT';
    sourceId?: string;
    referenceId?: string;
    notes?: string;
    description?: string;
    createdBy?: string;
  }): { entry: CustomerLedgerRow; newBalance: number } {
    return this.db.transaction(() => {
      const customer = this.getCustomerById(entry.customerId);
      if (!customer) {
        throw new Error(`Customer not found: ${entry.customerId}`);
      }

      const amount = entry.amount ?? entry.amountMinor ?? 0;
      const delta = entry.direction === 'DEBIT' ? amount : -amount;
      const newBalance = customer.current_balance + delta;

      const entryId = generateUuid();
      const now = new Date().toISOString();
      const sourceType = entry.sourceType || 'MANUAL_ADJUSTMENT';
      const sourceId = entry.sourceId || entry.referenceId || entryId;
      const notes = entry.notes || entry.description || null;
      let createdBy = entry.createdBy;
      if (!createdBy) {
        const anyUser = this.db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string } | undefined;
        if (anyUser?.id) {
          createdBy = anyUser.id;
        } else {
          throw new AppError('createdBy user ID is required for ledger entry', ErrorCodes.VALIDATION_ERROR, 400);
        }
      }

      this.db.prepare(`
        INSERT INTO customer_ledger (
          id, organization_id, customer_id, entry_type, direction, amount,
          balance_after, source_type, source_id, notes, created_at, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        entryId,
        entry.organizationId,
        entry.customerId,
        entry.entryType,
        entry.direction,
        amount,
        newBalance,
        sourceType,
        sourceId,
        notes,
        now,
        createdBy
      );

      this.db.prepare(`
        UPDATE customers
        SET current_balance = ?, updated_at = ?
        WHERE id = ?
      `).run(newBalance, now, entry.customerId);

      const createdEntry = this.db.prepare(`
        SELECT * FROM customer_ledger WHERE id = ?
      `).get(entryId) as CustomerLedgerRow;

      return { entry: createdEntry, newBalance };
    }).immediate();
  }

  getLedger(customerId: string, limit: number = 100): CustomerLedgerRow[] {
    return this.db.prepare(`
      SELECT * FROM customer_ledger
      WHERE customer_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `).all(customerId, limit) as CustomerLedgerRow[];
  }

  recordCustomerPayment(dto: {
    organizationId: string;
    branchId: string;
    deviceId: string;
    shiftId?: string;
    customerId: string;
    paymentMethodId: string;
    amount: number;
    referenceNumber?: string;
    notes?: string;
    createdBy: string;
  }): CustomerPaymentRow {
    const id = generateUuid();
    const now = new Date().toISOString();

    this.db.prepare(`
      INSERT INTO customer_payments (
        id, organization_id, branch_id, device_id, shift_id, customer_id,
        payment_method_id, amount, reference_number, notes, created_at, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      dto.organizationId,
      dto.branchId,
      dto.deviceId,
      dto.shiftId || null,
      dto.customerId,
      dto.paymentMethodId,
      dto.amount,
      dto.referenceNumber || null,
      dto.notes || null,
      now,
      dto.createdBy
    );

    return this.db.prepare(`SELECT * FROM customer_payments WHERE id = ?`).get(id) as CustomerPaymentRow;
  }

  listCustomerPayments(customerId: string): CustomerPaymentRow[] {
    return this.db.prepare(`
      SELECT * FROM customer_payments
      WHERE customer_id = ?
      ORDER BY created_at DESC
    `).all(customerId) as CustomerPaymentRow[];
  }
}
