import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';
import { Money } from '../../domain/common/money.js';
import { Quantity } from '../../domain/common/quantity.js';
import { TaxComponentDefinition } from '../../domain/taxes/tax-types.js';

export interface CategoryRow {
  id: string;
  organization_id: string;
  parent_id: string | null;
  name: string;
  sort_order: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface ProductRow {
  id: string;
  organization_id: string;
  category_id: string | null;
  name: string;
  description: string | null;
  brand: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface ProductVariantRow {
  id: string;
  product_id: string;
  name: string;
  sku: string | null;
  base_unit_id: string;
  tax_category_id: string | null;
  fiscal_item_code: string | null;
  fiscal_gpc_code: string | null;
  negative_stock_policy: 'BLOCK' | 'WARN' | 'ALLOW';
  track_stock: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface VariantPackagingRow {
  id: string;
  variant_id: string;
  unit_id: string;
  factor_to_base: number;
  barcode: string | null;
  price: number; // minor units
  fiscal_unit_code: string | null;
  is_default: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface UnitRow {
  id: string;
  code: string;
  name: string;
  symbol: string;
  dimension: string;
  scale: number;
  is_system: number;
  is_active: number;
}

export interface PackagingDetails {
  packaging: VariantPackagingRow;
  variant: ProductVariantRow;
  product: ProductRow;
  unit: UnitRow;
  baseUnit: UnitRow;
  taxes: TaxComponentDefinition[];
}

export class CatalogRepository {
  constructor(private readonly db: Database.Database) {}

  createCategory(params: {
    organizationId: string;
    name: string;
    parentId?: string | null;
    sortOrder?: number;
  }): CategoryRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO categories (id, organization_id, parent_id, name, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, params.organizationId, params.parentId || null, params.name, params.sortOrder || 0, now, now);

    return this.db.prepare(`SELECT * FROM categories WHERE id = ?`).get(id) as CategoryRow;
  }

  createProduct(params: {
    organizationId: string;
    categoryId?: string | null;
    name: string;
    description?: string | null;
    brand?: string | null;
  }): ProductRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO products (id, organization_id, category_id, name, description, brand, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, params.organizationId, params.categoryId || null, params.name, params.description || null, params.brand || null, now, now);

    return this.db.prepare(`SELECT * FROM products WHERE id = ?`).get(id) as ProductRow;
  }

  createVariant(params: {
    productId: string;
    name: string;
    baseUnitId: string;
    sku?: string | null;
    taxCategoryId?: string | null;
    negativeStockPolicy?: 'BLOCK' | 'WARN' | 'ALLOW';
    trackStock?: boolean;
  }): ProductVariantRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO product_variants (
        id, product_id, name, sku, base_unit_id, tax_category_id,
        negative_stock_policy, track_stock, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      params.productId,
      params.name,
      params.sku || null,
      params.baseUnitId,
      params.taxCategoryId || null,
      params.negativeStockPolicy || 'BLOCK',
      params.trackStock !== false ? 1 : 0,
      now,
      now
    );

    return this.db.prepare(`SELECT * FROM product_variants WHERE id = ?`).get(id) as ProductVariantRow;
  }

  createPackaging(params: {
    variantId: string;
    unitId: string;
    factorToBase: number;
    priceMinor: number;
    barcode?: string | null;
    isDefault?: boolean;
  }): VariantPackagingRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO variant_packagings (
        id, variant_id, unit_id, factor_to_base, barcode, price, is_default, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      params.variantId,
      params.unitId,
      params.factorToBase,
      params.barcode || null,
      params.priceMinor,
      params.isDefault ? 1 : 0,
      now,
      now
    );

    return this.db.prepare(`SELECT * FROM variant_packagings WHERE id = ?`).get(id) as VariantPackagingRow;
  }

  createTaxCategory(params: {
    organizationId: string;
    code: string;
    name: string;
  }): { id: string; code: string; name: string } {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO tax_categories (id, organization_id, code, name, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, params.organizationId, params.code, params.name, now, now);
    return { id, code: params.code, name: params.name };
  }

  createTaxComponent(params: {
    taxCategoryId: string;
    code: string;
    name: string;
    rateBasisPoints: number;
    calculationOrder?: number;
    taxableBaseRule?: 'LINE_BASE' | 'LINE_BASE_PLUS_PREVIOUS_TAXES';
    isInclusive?: boolean;
  }): TaxComponentDefinition {
    const id = generateUuid();
    this.db.prepare(`
      INSERT INTO tax_components (
        id, tax_category_id, code, name, rate_basis_points,
        calculation_order, taxable_base_rule, is_inclusive
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      params.taxCategoryId,
      params.code,
      params.name,
      params.rateBasisPoints,
      params.calculationOrder || 1,
      params.taxableBaseRule || 'LINE_BASE',
      params.isInclusive ? 1 : 0
    );

    return {
      id,
      code: params.code,
      name: params.name,
      rateBasisPoints: params.rateBasisPoints,
      calculationOrder: params.calculationOrder || 1,
      taxableBaseRule: params.taxableBaseRule || 'LINE_BASE',
      isInclusive: !!params.isInclusive
    };
  }

  getUnitByCode(code: string): UnitRow | null {
    const row = this.db.prepare(`SELECT * FROM units WHERE code = ?`).get(code) as UnitRow | undefined;
    return row || null;
  }

  getUnitById(id: string): UnitRow | null {
    const row = this.db.prepare(`SELECT * FROM units WHERE id = ?`).get(id) as UnitRow | undefined;
    return row || null;
  }

  getPackagingDetails(packagingId: string): PackagingDetails | null {
    const pkg = this.db.prepare(`SELECT * FROM variant_packagings WHERE id = ?`).get(packagingId) as VariantPackagingRow | undefined;
    if (!pkg) return null;

    const variant = this.db.prepare(`SELECT * FROM product_variants WHERE id = ?`).get(pkg.variant_id) as ProductVariantRow;
    const product = this.db.prepare(`SELECT * FROM products WHERE id = ?`).get(variant.product_id) as ProductRow;
    const unit = this.getUnitById(pkg.unit_id)!;
    const baseUnit = this.getUnitById(variant.base_unit_id)!;

    let taxes: TaxComponentDefinition[] = [];
    if (variant.tax_category_id) {
      const taxRows = this.db.prepare(`
        SELECT id, code, name, rate_basis_points, calculation_order, taxable_base_rule, is_inclusive
        FROM tax_components
        WHERE tax_category_id = ? AND is_active = 1
        ORDER BY calculation_order ASC
      `).all(variant.tax_category_id) as Array<{
        id: string;
        code: string;
        name: string;
        rate_basis_points: number;
        calculation_order: number;
        taxable_base_rule: 'LINE_BASE' | 'LINE_BASE_PLUS_PREVIOUS_TAXES';
        is_inclusive: number;
      }>;

      taxes = taxRows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        rateBasisPoints: r.rate_basis_points,
        calculationOrder: r.calculation_order,
        taxableBaseRule: r.taxable_base_rule,
        isInclusive: r.is_inclusive === 1
      }));
    }

    return { packaging: pkg, variant, product, unit, baseUnit, taxes };
  }

  findByBarcode(barcode: string): PackagingDetails | null {
    const pkg = this.db.prepare(`
      SELECT * FROM variant_packagings WHERE barcode = ? AND is_active = 1
    `).get(barcode) as VariantPackagingRow | undefined;

    if (!pkg) return null;
    return this.getPackagingDetails(pkg.id);
  }

  listCategories(organizationId: string): CategoryRow[] {
    return this.db.prepare(`
      SELECT * FROM categories
      WHERE organization_id = ? AND is_active = 1
      ORDER BY sort_order ASC, name ASC
    `).all(organizationId) as CategoryRow[];
  }

  listSellableItems(params?: { organizationId?: string; categoryId?: string; search?: string }): PackagingDetails[] {
    let query = `
      SELECT vp.id FROM variant_packagings vp
      JOIN product_variants pv ON pv.id = vp.variant_id
      JOIN products p ON p.id = pv.product_id
      WHERE vp.is_active = 1 AND pv.is_active = 1 AND p.is_active = 1
    `;
    const sqlParams: unknown[] = [];

    if (params?.organizationId) {
      query += ` AND p.organization_id = ?`;
      sqlParams.push(params.organizationId);
    }

    if (params?.categoryId) {
      query += ` AND p.category_id = ?`;
      sqlParams.push(params.categoryId);
    }

    if (params?.search && params.search.trim()) {
      query += ` AND (p.name LIKE ? OR pv.name LIKE ? OR vp.barcode = ? OR pv.sku = ?)`;
      const term = `%${params.search.trim()}%`;
      sqlParams.push(term, term, params.search.trim(), params.search.trim());
    }

    query += ` ORDER BY p.name ASC, vp.is_default DESC LIMIT 100`;

    const rows = this.db.prepare(query).all(...sqlParams) as { id: string }[];
    return rows.map((r) => this.getPackagingDetails(r.id)!).filter(Boolean);
  }
}
