import Database from 'better-sqlite3';

export interface SupplierRow {
  id: string;
  organization_id: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  tax_number: string | null;
  address: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export class SupplierRepository {
  constructor(private readonly db: Database.Database) {}

  create(supplier: SupplierRow): void {
    this.db.prepare(`
      INSERT INTO suppliers (
        id, organization_id, name, contact_name, phone, email, tax_number, address, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      supplier.id,
      supplier.organization_id,
      supplier.name,
      supplier.contact_name,
      supplier.phone,
      supplier.email,
      supplier.tax_number,
      supplier.address,
      supplier.is_active,
      supplier.created_at,
      supplier.updated_at
    );
  }

  update(id: string, updates: Partial<Omit<SupplierRow, 'id' | 'organization_id' | 'created_at'>>): void {
    const fields: string[] = [];
    const values: unknown[] = [];

    if (updates.name !== undefined) {
      fields.push('name = ?');
      values.push(updates.name);
    }
    if (updates.contact_name !== undefined) {
      fields.push('contact_name = ?');
      values.push(updates.contact_name);
    }
    if (updates.phone !== undefined) {
      fields.push('phone = ?');
      values.push(updates.phone);
    }
    if (updates.email !== undefined) {
      fields.push('email = ?');
      values.push(updates.email);
    }
    if (updates.tax_number !== undefined) {
      fields.push('tax_number = ?');
      values.push(updates.tax_number);
    }
    if (updates.address !== undefined) {
      fields.push('address = ?');
      values.push(updates.address);
    }
    if (updates.is_active !== undefined) {
      fields.push('is_active = ?');
      values.push(updates.is_active);
    }

    fields.push('updated_at = ?');
    values.push(new Date().toISOString());

    values.push(id);

    this.db.prepare(`
      UPDATE suppliers
      SET ${fields.join(', ')}
      WHERE id = ?
    `).run(...values);
  }

  findById(id: string): SupplierRow | null {
    const row = this.db.prepare(`
      SELECT * FROM suppliers WHERE id = ?
    `).get(id) as SupplierRow | undefined;
    return row || null;
  }

  list(organizationId: string, onlyActive: boolean = false): SupplierRow[] {
    const sql = onlyActive
      ? 'SELECT * FROM suppliers WHERE organization_id = ? AND is_active = 1 ORDER BY name ASC'
      : 'SELECT * FROM suppliers WHERE organization_id = ? ORDER BY name ASC';
    return this.db.prepare(sql).all(organizationId) as SupplierRow[];
  }
}
