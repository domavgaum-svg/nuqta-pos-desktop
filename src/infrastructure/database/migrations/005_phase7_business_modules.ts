import { Migration } from './001_milestone0_baseline.js';

/**
 * Phase 7 — Business Module Extension Tables
 *
 * Per architecture rule 4 (arch.md §23 rule 4) and data-model.md §15:
 * "Never add business-type-specific columns to core tables."
 *
 * Tables in this migration use module-namespaced prefixes:
 *   groc_*  — Grocery / Supermarket module
 *   clth_*  — Clothing module
 *
 * Core tables (products, product_variants, variant_packagings) are NOT modified.
 * Modules extend core through isolated tables with FK references to core rows.
 */
export const migration005: Migration = {
  version: 5,
  name: '005_phase7_business_modules',
  up(db) {
    // ─── GROCERY MODULE ──────────────────────────────────────────────────────

    /**
     * groc_weighted_barcode_formats
     * Configures parsing rules for weighted/price-embedded barcodes.
     *
     * Standard weighted barcodes encode weight or price in the barcode string.
     * Common formats (EAN-13):
     *   - Type W (weight): prefix (2 digits) + item_code (5 digits) + weight_grams (5 digits, scaled) + check
     *   - Type P (price): prefix (2 digits) + item_code (5 digits) + price_minor (5 digits) + check
     *
     * Example (Egyptian supermarkets):
     *   Prefix "21" + 5-digit product code + 5-digit weight (grams × 3 decimal places) + check
     *
     * The parser uses these records to extract:
     *   - Which variant packaging is matched (via product_code embedded in barcode)
     *   - The actual quantity or price override
     */
    db.exec(`
      CREATE TABLE IF NOT EXISTS groc_weighted_barcode_formats (
        id                  TEXT PRIMARY KEY,
        organization_id     TEXT NOT NULL REFERENCES organizations(id),
        name                TEXT NOT NULL,
        prefix              TEXT NOT NULL,              -- 2-char barcode prefix (e.g., "21", "22")
        barcode_length      INTEGER NOT NULL DEFAULT 13, -- typically EAN-13
        item_code_start     INTEGER NOT NULL DEFAULT 2, -- 0-indexed start of item code field
        item_code_length    INTEGER NOT NULL DEFAULT 5,
        value_start         INTEGER NOT NULL DEFAULT 7, -- 0-indexed start of embedded value field
        value_length        INTEGER NOT NULL DEFAULT 5,
        value_type          TEXT NOT NULL DEFAULT 'WEIGHT', -- WEIGHT | PRICE
        value_scale         INTEGER NOT NULL DEFAULT 3, -- decimal places (e.g. 3 = value / 1000 = kg)
        is_active           INTEGER NOT NULL DEFAULT 1,
        created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE(organization_id, prefix)
      );
    `);

    /**
     * groc_product_batches
     * Tracks batch/lot numbers and expiry dates for inventory-receiving events.
     *
     * Core stock_movements records the quantity change.
     * This table records the batch metadata linked to those stock movements.
     * A single receiving movement may create multiple batch records if product
     * was received in multiple lot numbers.
     *
     * Core tables are NOT touched — batch/expiry is a module extension.
     */
    db.exec(`
      CREATE TABLE IF NOT EXISTS groc_product_batches (
        id                  TEXT PRIMARY KEY,
        organization_id     TEXT NOT NULL REFERENCES organizations(id),
        branch_id           TEXT NOT NULL REFERENCES branches(id),
        variant_id          TEXT NOT NULL REFERENCES product_variants(id),
        stock_movement_id   TEXT NOT NULL REFERENCES stock_movements(id), -- receiving movement that created this batch
        batch_number        TEXT NOT NULL,              -- Lot / batch number from supplier
        expiry_date         TEXT,                       -- ISO date (YYYY-MM-DD), null if no expiry
        received_quantity   INTEGER NOT NULL,           -- Scaled base-unit quantity
        remaining_quantity  INTEGER NOT NULL,           -- Current available quantity in this batch
        unit_cost_scaled    INTEGER,                    -- Cost per base unit at time of receipt
        notes               TEXT,
        created_by          TEXT NOT NULL REFERENCES users(id),
        created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      );

      CREATE INDEX IF NOT EXISTS idx_groc_batches_variant_branch
        ON groc_product_batches(branch_id, variant_id, expiry_date);

      CREATE INDEX IF NOT EXISTS idx_groc_batches_expiry
        ON groc_product_batches(organization_id, expiry_date)
        WHERE expiry_date IS NOT NULL;
    `);

    // ─── CLOTHING MODULE ─────────────────────────────────────────────────────

    /**
     * clth_attribute_definitions
     * Organization-level attribute definitions for clothing variants.
     * Examples: "Size", "Color", "Material", "Fit"
     *
     * Core product_variants.name captures the combined display name.
     * This table records the structured attribute data behind each variant.
     */
    db.exec(`
      CREATE TABLE IF NOT EXISTS clth_attribute_definitions (
        id              TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id),
        name            TEXT NOT NULL,   -- e.g., "Size", "Color"
        display_name_ar TEXT NOT NULL,   -- Arabic label for this attribute
        sort_order      INTEGER NOT NULL DEFAULT 0,
        is_active       INTEGER NOT NULL DEFAULT 1,
        created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE(organization_id, name)
      );
    `);

    /**
     * clth_attribute_values
     * Predefined values for each attribute definition.
     * Examples: Size → [XS, S, M, L, XL, XXL], Color → [Red, Blue, Black]
     */
    db.exec(`
      CREATE TABLE IF NOT EXISTS clth_attribute_values (
        id              TEXT PRIMARY KEY,
        attribute_id    TEXT NOT NULL REFERENCES clth_attribute_definitions(id),
        value           TEXT NOT NULL,   -- e.g., "M", "Red"
        display_name_ar TEXT NOT NULL,   -- Arabic display value
        sort_order      INTEGER NOT NULL DEFAULT 0,
        is_active       INTEGER NOT NULL DEFAULT 1,
        created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE(attribute_id, value)
      );

      CREATE INDEX IF NOT EXISTS idx_clth_attr_values_attr
        ON clth_attribute_values(attribute_id, sort_order);
    `);

    /**
     * clth_variant_attributes
     * Links a product_variant to one or more clothing attribute values.
     * This is the core extension point: variant → attribute values (M, Red, etc.)
     *
     * Architecture note: product_variants table is NOT modified.
     * This module table holds all clothing-specific metadata.
     */
    db.exec(`
      CREATE TABLE IF NOT EXISTS clth_variant_attributes (
        id                TEXT PRIMARY KEY,
        variant_id        TEXT NOT NULL REFERENCES product_variants(id),
        attribute_id      TEXT NOT NULL REFERENCES clth_attribute_definitions(id),
        attribute_value_id TEXT NOT NULL REFERENCES clth_attribute_values(id),
        created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE(variant_id, attribute_id)
      );

      CREATE INDEX IF NOT EXISTS idx_clth_variant_attrs_variant
        ON clth_variant_attributes(variant_id);

      CREATE INDEX IF NOT EXISTS idx_clth_variant_attrs_value
        ON clth_variant_attributes(attribute_value_id);
    `);

    // ─── Seed default weighted barcode formats for Egyptian grocery standard ─

    // Standard EAN-13 weighted barcode common in Egyptian supermarkets:
    // Prefix "21" → weight-embedded (position 7-11, scale 3 → grams with 3 decimal places)
    // Prefix "22" → price-embedded (position 7-11, scale 2 → piasters)
    // Prefix "23" → weight-embedded alternative

    // We seed these only if an organization exists
    const org = db.prepare(`SELECT id FROM organizations LIMIT 1`).get() as { id: string } | undefined;
    if (org) {
      const now = new Date().toISOString();
      const genId = () => {
        // Deterministic-ish ID using timestamp for seeding
        return `fmt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      };

      const existingFormats = db.prepare(
        `SELECT COUNT(*) as cnt FROM groc_weighted_barcode_formats WHERE organization_id = ?`
      ).get(org.id) as { cnt: number };

      if (existingFormats.cnt === 0) {
        const insertFmt = db.prepare(`
          INSERT INTO groc_weighted_barcode_formats
            (id, organization_id, name, prefix, barcode_length, item_code_start, item_code_length,
             value_start, value_length, value_type, value_scale, is_active, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        `);

        insertFmt.run(genId(), org.id, 'EGY Weight (21x)', '21', 13, 2, 5, 7, 5, 'WEIGHT', 3, now, now);
        insertFmt.run(genId(), org.id, 'EGY Price (22x)', '22', 13, 2, 5, 7, 5, 'PRICE', 2, now, now);
        insertFmt.run(genId(), org.id, 'EGY Weight Alt (23x)', '23', 13, 2, 5, 7, 5, 'WEIGHT', 3, now, now);
      }

      // Seed default clothing attribute definitions
      const existingAttrs = db.prepare(
        `SELECT COUNT(*) as cnt FROM clth_attribute_definitions WHERE organization_id = ?`
      ).get(org.id) as { cnt: number };

      if (existingAttrs.cnt === 0) {
        const insertAttr = db.prepare(`
          INSERT INTO clth_attribute_definitions
            (id, organization_id, name, display_name_ar, sort_order, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);

        const sizeAttrId = `attr_size_${Date.now()}`;
        const colorAttrId = `attr_color_${Date.now() + 1}`;

        insertAttr.run(sizeAttrId, org.id, 'Size', 'المقاس', 0, now, now);
        insertAttr.run(colorAttrId, org.id, 'Color', 'اللون', 1, now, now);

        const insertVal = db.prepare(`
          INSERT INTO clth_attribute_values
            (id, attribute_id, value, display_name_ar, sort_order, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `);

        // Standard sizes
        const sizes = [
          { v: 'XS', ar: 'إكس إس', i: 0 },
          { v: 'S', ar: 'صغير', i: 1 },
          { v: 'M', ar: 'وسط', i: 2 },
          { v: 'L', ar: 'كبير', i: 3 },
          { v: 'XL', ar: 'إكس إل', i: 4 },
          { v: 'XXL', ar: 'إكس إكس إل', i: 5 },
          { v: '3XL', ar: 'ثري إكس إل', i: 6 },
        ];
        sizes.forEach(s => insertVal.run(`val_sz_${s.i}_${Date.now()}`, sizeAttrId, s.v, s.ar, s.i, now));

        // Common colors
        const colors = [
          { v: 'Black', ar: 'أسود', i: 0 },
          { v: 'White', ar: 'أبيض', i: 1 },
          { v: 'Red', ar: 'أحمر', i: 2 },
          { v: 'Blue', ar: 'أزرق', i: 3 },
          { v: 'Navy', ar: 'كحلي', i: 4 },
          { v: 'Green', ar: 'أخضر', i: 5 },
          { v: 'Yellow', ar: 'أصفر', i: 6 },
          { v: 'Grey', ar: 'رمادي', i: 7 },
          { v: 'Brown', ar: 'بني', i: 8 },
          { v: 'Beige', ar: 'بيج', i: 9 },
        ];
        colors.forEach(c => insertVal.run(`val_cl_${c.i}_${Date.now()}`, colorAttrId, c.v, c.ar, c.i, now));
      }
    }
  }
};
