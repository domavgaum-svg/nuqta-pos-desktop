import Database from 'better-sqlite3';
import { generateUuid } from '../../domain/common/id.js';

// ─── Row Types ───────────────────────────────────────────────────────────────

export interface ClothingAttributeDefinitionRow {
  id: string;
  organization_id: string;
  name: string;
  display_name_ar: string;
  sort_order: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface ClothingAttributeValueRow {
  id: string;
  attribute_id: string;
  value: string;
  display_name_ar: string;
  sort_order: number;
  is_active: number;
  created_at: string;
}

export interface ClothingVariantAttributeRow {
  id: string;
  variant_id: string;
  attribute_id: string;
  attribute_value_id: string;
  created_at: string;
}

/** Fully resolved attribute with its definition and value details */
export interface ResolvedVariantAttribute {
  id: string;
  variant_id: string;
  attribute_id: string;
  attribute_name: string;
  attribute_name_ar: string;
  attribute_value_id: string;
  attribute_value: string;
  attribute_value_ar: string;
}

// ─── Repository ──────────────────────────────────────────────────────────────

export class ClothingModuleRepository {
  constructor(private readonly db: Database.Database) {}

  // ── Attribute Definitions ─────────────────────────────────────────────────

  listAttributeDefinitions(organizationId: string): ClothingAttributeDefinitionRow[] {
    return this.db.prepare(`
      SELECT * FROM clth_attribute_definitions
      WHERE organization_id = ? AND is_active = 1
      ORDER BY sort_order ASC, name ASC
    `).all(organizationId) as ClothingAttributeDefinitionRow[];
  }

  getAttributeDefinitionById(id: string): ClothingAttributeDefinitionRow | null {
    const row = this.db.prepare(
      `SELECT * FROM clth_attribute_definitions WHERE id = ?`
    ).get(id) as ClothingAttributeDefinitionRow | undefined;
    return row ?? null;
  }

  createAttributeDefinition(params: {
    organizationId: string;
    name: string;
    displayNameAr: string;
    sortOrder?: number;
  }): ClothingAttributeDefinitionRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO clth_attribute_definitions
        (id, organization_id, name, display_name_ar, sort_order, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, params.organizationId, params.name, params.displayNameAr, params.sortOrder ?? 0, now, now);
    return this.getAttributeDefinitionById(id)!;
  }

  updateAttributeDefinition(id: string, params: Partial<{
    name: string;
    displayNameAr: string;
    sortOrder: number;
    isActive: boolean;
  }>): ClothingAttributeDefinitionRow {
    const now = new Date().toISOString();
    const updates: string[] = ['updated_at = ?'];
    const values: unknown[] = [now];

    if (params.name !== undefined) { updates.push('name = ?'); values.push(params.name); }
    if (params.displayNameAr !== undefined) { updates.push('display_name_ar = ?'); values.push(params.displayNameAr); }
    if (params.sortOrder !== undefined) { updates.push('sort_order = ?'); values.push(params.sortOrder); }
    if (params.isActive !== undefined) { updates.push('is_active = ?'); values.push(params.isActive ? 1 : 0); }

    values.push(id);
    this.db.prepare(`UPDATE clth_attribute_definitions SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    return this.getAttributeDefinitionById(id)!;
  }

  // ── Attribute Values ──────────────────────────────────────────────────────

  listAttributeValues(attributeId: string): ClothingAttributeValueRow[] {
    return this.db.prepare(`
      SELECT * FROM clth_attribute_values
      WHERE attribute_id = ? AND is_active = 1
      ORDER BY sort_order ASC, value ASC
    `).all(attributeId) as ClothingAttributeValueRow[];
  }

  getAttributeValueById(id: string): ClothingAttributeValueRow | null {
    const row = this.db.prepare(
      `SELECT * FROM clth_attribute_values WHERE id = ?`
    ).get(id) as ClothingAttributeValueRow | undefined;
    return row ?? null;
  }

  createAttributeValue(params: {
    attributeId: string;
    value: string;
    displayNameAr: string;
    sortOrder?: number;
  }): ClothingAttributeValueRow {
    const id = generateUuid();
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO clth_attribute_values
        (id, attribute_id, value, display_name_ar, sort_order, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?)
    `).run(id, params.attributeId, params.value, params.displayNameAr, params.sortOrder ?? 0, now);
    return this.getAttributeValueById(id)!;
  }

  updateAttributeValue(id: string, params: Partial<{
    value: string;
    displayNameAr: string;
    sortOrder: number;
    isActive: boolean;
  }>): ClothingAttributeValueRow {
    const updates: string[] = [];
    const values: unknown[] = [];

    if (params.value !== undefined) { updates.push('value = ?'); values.push(params.value); }
    if (params.displayNameAr !== undefined) { updates.push('display_name_ar = ?'); values.push(params.displayNameAr); }
    if (params.sortOrder !== undefined) { updates.push('sort_order = ?'); values.push(params.sortOrder); }
    if (params.isActive !== undefined) { updates.push('is_active = ?'); values.push(params.isActive ? 1 : 0); }

    if (updates.length === 0) return this.getAttributeValueById(id)!;

    values.push(id);
    this.db.prepare(`UPDATE clth_attribute_values SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    return this.getAttributeValueById(id)!;
  }

  // ── Variant Attribute Links ───────────────────────────────────────────────

  /**
   * Returns all attribute values assigned to a variant, with resolved attribute metadata.
   */
  getVariantAttributes(variantId: string): ResolvedVariantAttribute[] {
    return this.db.prepare(`
      SELECT
        va.id,
        va.variant_id,
        va.attribute_id,
        ad.name AS attribute_name,
        ad.display_name_ar AS attribute_name_ar,
        va.attribute_value_id,
        av.value AS attribute_value,
        av.display_name_ar AS attribute_value_ar
      FROM clth_variant_attributes va
      JOIN clth_attribute_definitions ad ON ad.id = va.attribute_id
      JOIN clth_attribute_values av ON av.id = va.attribute_value_id
      WHERE va.variant_id = ?
      ORDER BY ad.sort_order ASC
    `).all(variantId) as ResolvedVariantAttribute[];
  }

  /**
   * Sets (upserts) an attribute value on a variant.
   * One attribute can have one value per variant (unique constraint).
   */
  setVariantAttribute(params: {
    variantId: string;
    attributeId: string;
    attributeValueId: string;
  }): ClothingVariantAttributeRow {
    // Check if a link exists for this variant+attribute
    const existing = this.db.prepare(`
      SELECT * FROM clth_variant_attributes
      WHERE variant_id = ? AND attribute_id = ?
    `).get(params.variantId, params.attributeId) as ClothingVariantAttributeRow | undefined;

    const now = new Date().toISOString();

    if (existing) {
      this.db.prepare(`
        UPDATE clth_variant_attributes
        SET attribute_value_id = ?
        WHERE id = ?
      `).run(params.attributeValueId, existing.id);
      return this.db.prepare(
        `SELECT * FROM clth_variant_attributes WHERE id = ?`
      ).get(existing.id) as ClothingVariantAttributeRow;
    }

    const id = generateUuid();
    this.db.prepare(`
      INSERT INTO clth_variant_attributes
        (id, variant_id, attribute_id, attribute_value_id, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, params.variantId, params.attributeId, params.attributeValueId, now);

    return this.db.prepare(
      `SELECT * FROM clth_variant_attributes WHERE id = ?`
    ).get(id) as ClothingVariantAttributeRow;
  }

  removeVariantAttribute(variantId: string, attributeId: string): void {
    this.db.prepare(`
      DELETE FROM clth_variant_attributes
      WHERE variant_id = ? AND attribute_id = ?
    `).run(variantId, attributeId);
  }

  /**
   * Find all variants for a product that have clothing attributes assigned.
   * Useful for the POS to show Size/Color selection picker when a generic
   * product is selected.
   */
  listVariantsWithAttributes(productId: string): Array<{
    variantId: string;
    variantName: string;
    attributes: ResolvedVariantAttribute[];
  }> {
    // Get variants for the product that have at least one attribute set
    const variants = this.db.prepare(`
      SELECT DISTINCT pv.id AS variant_id, pv.name AS variant_name
      FROM product_variants pv
      JOIN clth_variant_attributes va ON va.variant_id = pv.id
      WHERE pv.product_id = ? AND pv.is_active = 1
      ORDER BY pv.name ASC
    `).all(productId) as Array<{ variant_id: string; variant_name: string }>;

    return variants.map(v => ({
      variantId: v.variant_id,
      variantName: v.variant_name,
      attributes: this.getVariantAttributes(v.variant_id)
    }));
  }
}
