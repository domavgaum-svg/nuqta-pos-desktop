import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';

export interface OrganizationRow {
  id: string;
  name: string;
  legal_name: string | null;
  tax_number: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  currency_code: string;
  timezone: string;
  business_day_start_time: string;
  fiscal_mode: 'OFF' | 'E_RECEIPT' | 'E_INVOICE';
  status: 'ACTIVE' | 'INACTIVE';
  created_at: string;
  updated_at: string;
}

export interface BranchRow {
  id: string;
  organization_id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  created_at: string;
  updated_at: string;
}

export interface DeviceRow {
  id: string;
  branch_id: string;
  device_code: string;
  name: string;
  device_type: 'HOST' | 'POS' | 'ADMIN' | 'KITCHEN';
  status: 'ACTIVE' | 'REVOKED' | 'DISABLED';
  paired_at: string | null;
  last_seen_at: string | null;
  last_seen_app_version: string | null;
  last_seen_protocol_version: string | null;
  token_hash: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserRow {
  id: string;
  organization_id: string;
  username: string;
  display_name: string;
  pin_hash: string | null;
  status: 'ACTIVE' | 'DISABLED';
  created_at: string;
  updated_at: string;
}

export interface PaymentMethodRow {
  id: string;
  organization_id: string;
  code: string;
  name: string;
  method_type: 'CASH' | 'CARD' | 'WALLET' | 'BANK' | 'CREDIT' | 'OTHER';
  is_active: number;
  created_at: string;
  updated_at: string;
}

export class OrganizationRepository {
  constructor(private readonly db: Database.Database) {}

  createOrganization(params: {
    name: string;
    legalName?: string | null;
    taxNumber?: string | null;
    currencyCode?: string;
    fiscalMode?: 'OFF' | 'E_RECEIPT' | 'E_INVOICE';
  }): OrganizationRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO organizations (
        id, name, legal_name, tax_number, currency_code, fiscal_mode, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      params.name,
      params.legalName || null,
      params.taxNumber || null,
      params.currencyCode || 'EGP',
      params.fiscalMode || 'OFF',
      now,
      now
    );

    return this.getOrganizationById(id)!;
  }

  getOrganizationById(id: string): OrganizationRow | null {
    const row = this.db.prepare(`SELECT * FROM organizations WHERE id = ?`).get(id) as OrganizationRow | undefined;
    return row || null;
  }

  updateOrganization(id: string, params: {
    name?: string;
    legalName?: string | null;
    taxNumber?: string | null;
    currencyCode?: string;
    fiscalMode?: 'OFF' | 'E_RECEIPT' | 'E_INVOICE';
  }): OrganizationRow | null {
    const updates: string[] = ['updated_at = ?'];
    const values: unknown[] = [new Date().toISOString()];

    if (params.name !== undefined) {
      updates.push('name = ?');
      values.push(params.name);
    }
    if (params.legalName !== undefined) {
      updates.push('legal_name = ?');
      values.push(params.legalName);
    }
    if (params.taxNumber !== undefined) {
      updates.push('tax_number = ?');
      values.push(params.taxNumber);
    }
    if (params.currencyCode !== undefined) {
      updates.push('currency_code = ?');
      values.push(params.currencyCode);
    }
    if (params.fiscalMode !== undefined) {
      updates.push('fiscal_mode = ?');
      values.push(params.fiscalMode);
    }

    values.push(id);
    this.db.prepare(`UPDATE organizations SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    return this.getOrganizationById(id);
  }

  createBranch(params: {
    organizationId: string;
    code: string;
    name: string;
    address?: string | null;
    phone?: string | null;
  }): BranchRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO branches (id, organization_id, code, name, address, phone, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, params.organizationId, params.code, params.name, params.address || null, params.phone || null, now, now);

    return this.db.prepare(`SELECT * FROM branches WHERE id = ?`).get(id) as BranchRow;
  }

  createDevice(params: {
    branchId: string;
    deviceCode: string;
    name: string;
    deviceType: 'HOST' | 'POS' | 'ADMIN' | 'KITCHEN';
    tokenHash?: string | null;
  }): DeviceRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO devices (id, branch_id, device_code, name, device_type, token_hash, paired_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      params.branchId,
      params.deviceCode,
      params.name,
      params.deviceType,
      params.tokenHash || null,
      params.tokenHash ? now : null,
      now,
      now
    );

    return this.db.prepare(`SELECT * FROM devices WHERE id = ?`).get(id) as DeviceRow;
  }

  createUser(params: {
    organizationId: string;
    username: string;
    displayName: string;
    pinHash?: string | null;
  }): UserRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO users (id, organization_id, username, display_name, pin_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, params.organizationId, params.username, params.displayName, params.pinHash || null, now, now);

    return this.db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as UserRow;
  }

  createPaymentMethod(params: {
    organizationId: string;
    code: string;
    name: string;
    methodType: 'CASH' | 'CARD' | 'WALLET' | 'BANK' | 'CREDIT' | 'OTHER';
  }): PaymentMethodRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO payment_methods (id, organization_id, code, name, method_type, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, params.organizationId, params.code, params.name, params.methodType, now, now);

    return this.db.prepare(`SELECT * FROM payment_methods WHERE id = ?`).get(id) as PaymentMethodRow;
  }

  getPaymentMethodById(id: string): PaymentMethodRow | null {
    const row = this.db.prepare(`SELECT * FROM payment_methods WHERE id = ?`).get(id) as PaymentMethodRow | undefined;
    return row || null;
  }

  listPaymentMethods(organizationId: string): PaymentMethodRow[] {
    return this.db.prepare(`
      SELECT * FROM payment_methods
      WHERE organization_id = ? AND is_active = 1
      ORDER BY code ASC
    `).all(organizationId) as PaymentMethodRow[];
  }
}
