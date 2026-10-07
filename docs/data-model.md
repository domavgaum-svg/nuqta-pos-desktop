# POS Platform — Data Model Specification

**Document:** `docs/data-model.md`  
**Status:** Draft for approval  
**Version:** 1.1  
**Depends on:** `docs/architecture.md` v1.1  
**Scope:** v1 core logical data model

> This document defines the logical data model before SQL implementation. It is the source of truth for entity names, relationships, historical snapshots, invariants, calculation contracts, and transaction boundaries. SQL DDL, indexes, triggers, migrations, and repositories must implement this model rather than redefine it.

> Rules marked **MUST / MUST NOT** are binding. Items marked **PROVISIONAL** are current proposals that must be confirmed before the physical schema and release are frozen.

---

# 1. Design Principles

The data model follows these rules:

1. SQLite is local to the Host only; stations never open the database file.
2. The Host is the authoritative source of transactional truth, numbering, and time.
3. Master data can change; closed transactional history cannot be rewritten.
4. Inventory and cash ledgers are append-only sources of truth.
5. Cached balances are derived data and MUST be rebuildable from their ledgers.
6. Money is stored as integers in minor currency units (piastres for EGP). No floating-point money.
7. Quantities are exact scaled integers; no floating-point quantities.
8. Inventory cost uses a separate fixed-point integer precision from money so sub-piastre unit costs can be represented exactly within the chosen cost scale.
9. IDs are UUIDs; human-readable document numbers are separate.
10. Historical sale/fiscal data uses snapshots so later master-data changes do not alter history.
11. All business calculations (totals, discounts, tax, rounding, COGS, weighted average cost) happen in the Domain layer and are persisted as authoritative results.
12. Multi-step operations use one database transaction.
13. Transaction-creating commands are idempotent.
14. Fiscal documents are separate from internal sales.
15. Core tables must not contain business-type-specific fields.
16. v1 supports one organization per Host database and one or more devices inside that business; branch structure is retained for multi-device and future growth.
17. v1 does not use a local database on each station. All transactional state is owned by the Host.
18. Normal receipts are presentation/printing documents, not fiscal documents. The Fiscal domain stores only tax-authority-facing documents.

---

# 2. Common Column Conventions

Unless a table explicitly says otherwise, Core entities use these conventions.

| Field | Logical type | Rule |
|---|---|---|
| `id` | UUID text | Primary key; UUID v7 preferred |
| `organization_id` | UUID text | FK to `organizations.id` where applicable |
| `branch_id` | UUID text | FK to `branches.id` where applicable |
| `device_id` | UUID text | FK to `devices.id` where applicable |
| `created_at` | UTC timestamp text | Host-authoritative |
| `updated_at` | UTC timestamp text | Master-data changes only |
| `created_by` | UUID text | FK to `users.id` where applicable |
| `is_active` | boolean/integer | Preferred lifecycle control for master data |

Additional conventions:

- Transactional timestamps are assigned by the Host.
- Transactional tables are not soft-deleted.
- `deleted_at` is not used for financial, stock, audit, payment, or fiscal history.
- JSON/structured text fields must use canonical serialization when they participate in hashes or idempotency payload hashes.

---

# 3. Numeric Representation

## 3.1 Money

All monetary values use integer minor currency units.

For EGP:

```text
1 EGP = 100 piastres
```

Examples:

```text
25.00 EGP = 2500
0.50 EGP  = 50
```

No binary floating-point value is allowed for money anywhere in the Domain, database mapping, or API contract.

---

## 3.2 Quantities

Quantities are exact scaled integers.

Each unit defines its decimal scale.

Example:

```text
Piece     scale = 0
Gram      scale = 0
Kilogram  scale = 3   (0.001 KG resolution)
Liter     scale = 3   (0.001 L resolution)
Milliliter scale = 0
```

A quantity is stored as its scaled integer representation in the selected selling unit.

Example:

```text
0.500 KG -> 500 when KG scale = 3
```

Inventory is always stored in the variant's base unit using its base-unit scale.

The conversion from a selected packaging to the base unit is exact and deterministic.

---

## 3.3 Inventory Cost Precision

Money and inventory cost are deliberately represented at different precision levels.

v1 uses a fixed cost scale:

```text
COST_SCALE = 1000 cost-subunits per piastre
```

Therefore:

```text
1 piastre = 1000 cost-subunits
1 EGP     = 100,000 cost-subunits
```

Inventory cost fields use this scaled integer representation:

- `unit_cost_scaled`
- `cost_total_scaled`
- `average_cost_scaled`
- `cogs_unit_cost_scaled`
- `cogs_total_scaled`

This avoids losing precision when a very cheap material is divided into small base units.

The Domain layer owns all division and rounding to the configured cost scale.

---

## 3.4 Tax Rates and Percentages

Tax rates are stored as exact integer basis points where practical.

```text
1.00% = 100 basis points
14.00% = 1400 basis points
```

No floating-point tax rate is used.

---

# 4. Data Domains

v1 Core contains:

```text
Organization & Access
Catalog & Pricing
Tax
Sales & Payments
Inventory
Shifts & Cash
Fiscal
Audit / Idempotency / Outbox
```

The following are outside the v1 Core schema and are intended as later modules:

```text
Customers & Credit Ledger
Suppliers & Purchasing
Stock Counts
Multiple Stock Locations
Promotions / Loyalty
Cafe Tables / Modifiers / Recipes / Kitchen
Batch / Expiry
Delivery
```

The customer module is intentionally deferred but is a high-priority next module for grocery/supermarket use cases.

Modules may extend Core through defined extension points. Core MUST NOT depend on module tables.

---

# 5. Organization & Business Context

## 5.1 `organizations`

Represents the business using the POS.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `name` | text | Display/business name |
| `legal_name` | text nullable | Legal name if applicable |
| `tax_number` | text nullable | Tax identifier if applicable |
| `phone` | text nullable | |
| `email` | text nullable | |
| `address` | text nullable | Business address |
| `currency_code` | text | Currency code; v1 expected `EGP` |
| `timezone` | text | Organization timezone |
| `business_day_start_time` | time | Working-day boundary |
| `fiscal_mode` | enum | `OFF`, `E_RECEIPT`, `E_INVOICE` |
| `status` | enum | `ACTIVE`, `INACTIVE` |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

### Rules

- One Host database represents one organization in v1.
- `fiscal_mode` is organization configuration.
- Fiscal credentials and private keys are never stored here.

---

## 5.2 `branches`

Represents a physical business branch.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK |
| `code` | text | Unique within organization |
| `name` | text | |
| `address` | text nullable | |
| `phone` | text nullable | |
| `status` | enum | `ACTIVE`, `INACTIVE` |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

### v1 rule

The schema is branch-aware from the beginning. Multi-branch cloud synchronization is outside v1.

---

## 5.3 `organization_modules`

Stores which optional modules are enabled for this organization. Module manifests and module code live in the application; this table stores per-organization activation state.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK |
| `module_code` | text | Stable module identifier from the module manifest |
| `version` | text | Installed/enabled module version |
| `enabled` | boolean | |
| `enabled_at` | timestamp nullable | |
| `disabled_at` | timestamp nullable | |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

### Rules

- A disabled module never deletes its historical data.
- Core code does not depend on module tables.
- The module manifest remains the authority for dependencies and required core version; this table records organization-level enablement.
- Unique key: `(organization_id, module_code)`.

---

## 5.4 `devices`

Represents a physical Host, POS, Admin, or Kitchen station.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | Internal PK |
| `branch_id` | UUID | FK |
| `device_code` | text | Human-readable unique code |
| `name` | text | Display name |
| `device_type` | enum | `HOST`, `POS`, `ADMIN`, `KITCHEN` |
| `status` | enum | `ACTIVE`, `REVOKED`, `DISABLED` |
| `paired_at` | timestamp nullable | |
| `last_seen_at` | timestamp nullable | Host-maintained |
| `last_seen_app_version` | text nullable | Diagnostic/compatibility info |
| `last_seen_protocol_version` | text nullable | Diagnostic/compatibility info |
| `token_hash` | text nullable | Device credential hash only |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

### Rules

- Device identity is separate from user identity.
- A station must be paired before it can access the Host.
- The Host is authoritative for device authorization.
- Plaintext device tokens are never stored in SQLite.

---

# 6. Users, Roles, Permissions, Sessions

## 6.1 `users`

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK |
| `username` | text | Unique within organization |
| `display_name` | text | |
| `pin_hash` | text nullable | Argon2id preferred; never plaintext |
| `status` | enum | `ACTIVE`, `DISABLED` |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

### Rules

- PINs are hashed with a strong password KDF.
- Account lockout/backoff is part of authentication policy.

---

## 6.2 `roles`

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK |
| `name` | text | Unique within organization |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

---

## 6.3 `permissions`

Static application permission catalog.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `code` | text | Globally unique code |
| `description` | text | |

Example codes:

```text
SALE_CREATE
SALE_DISCOUNT
SALE_VOID
SALE_RETURN
SHIFT_OPEN
SHIFT_CLOSE
CASH_IN
CASH_OUT
PRODUCT_CREATE
PRODUCT_EDIT
INVENTORY_ADJUST
REPORT_VIEW
PROFIT_VIEW
USER_MANAGE
SETTINGS_MANAGE
```

---

## 6.4 `user_roles`

Many-to-many relationship.

| Field | Type |
|---|---|
| `user_id` | UUID |
| `role_id` | UUID |

Primary key:

```text
(user_id, role_id)
```

---

## 6.5 `role_permissions`

Many-to-many relationship.

| Field | Type |
|---|---|
| `role_id` | UUID |
| `permission_id` | UUID |

Primary key:

```text
(role_id, permission_id)
```

---

## 6.6 `sessions`

Represents authenticated user sessions on paired devices.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `user_id` | UUID | FK |
| `device_id` | UUID | FK |
| `session_token_hash` | text | Hash only; plaintext token is never persisted |
| `started_at` | timestamp | Host time |
| `expires_at` | timestamp | |
| `last_seen_at` | timestamp | |
| `revoked_at` | timestamp nullable | |
| `status` | enum | `ACTIVE`, `LOCKED`, `EXPIRED`, `REVOKED`, `LOGGED_OUT` |

### Rules

- The Host authenticates both device credential and user session.
- Session tokens are never stored in plaintext.
- Session expiration and revocation are enforced by the Host.
- Sensitive operations may require re-authentication or manager approval.

---

# 7. Units and Product Catalog

## 7.1 `units`

Represents generic measurement units only.

Examples:

```text
piece
gram
kilogram
milliliter
liter
meter
```

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID nullable | NULL for system/global units |
| `code` | text | Stable machine code |
| `name` | text | Display name |
| `symbol` | text | |
| `dimension` | enum | `COUNT`, `MASS`, `VOLUME`, `LENGTH`, etc. |
| `scale` | integer | Decimal positions represented by scaled quantity |
| `is_system` | boolean | System/global vs custom |
| `is_active` | boolean | |

### Important rule

There is **no generic `unit_conversions` table** for commercial packaging.

A relation such as:

```text
Carton = 24 pieces
```

is product-specific and belongs to `variant_packagings`.

---

## 7.2 `categories`

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK |
| `parent_id` | UUID nullable | Self-reference |
| `name` | text | |
| `sort_order` | integer | |
| `is_active` | boolean | |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

---

## 7.3 `products`

Represents the conceptual/master product.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK |
| `category_id` | UUID nullable | FK |
| `name` | text | Base product name |
| `description` | text nullable | |
| `brand` | text nullable | |
| `is_active` | boolean | |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

### Rules

- Product does NOT own stock balance; variants do.
- Product does NOT own packaging conversion; variants/packagings do.
- Product does NOT contain cafe/clothing/pharmacy/electronics-specific fields.

---

## 7.4 `product_variants`

Represents the actual sellable/stock-managed variant.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `product_id` | UUID | FK |
| `name` | text | Variant name |
| `sku` | text nullable | Internal SKU |
| `base_unit_id` | UUID | FK to `units` |
| `tax_category_id` | UUID nullable | Default tax treatment for this sellable variant |
| `fiscal_item_code` | text nullable | Fiscal item code if applicable |
| `fiscal_gpc_code` | text nullable | Fiscal classification code if applicable |
| `negative_stock_policy` | enum | `BLOCK`, `WARN`, `ALLOW` |
| `track_stock` | boolean | Whether sales affect stock |
| `is_active` | boolean | |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

### Rules

- `track_stock` belongs to the variant, not the product.
- Batch/expiry tracking is intentionally not represented in Core v1. The future Batch/Expiry module owns those concepts.
- `negative_stock_policy = BLOCK` is the v1 default.
- `WARN`/`ALLOW` require an explicitly defined costing policy before being enabled in production.

---

## 7.5 `variant_packagings`

Defines product-specific selling packages/units.

Example:

```text
Variant: Cola 330ml
Base unit: Piece

Packaging:
- Piece   factor_to_base = 1
- Carton  factor_to_base = 24
```

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `variant_id` | UUID | FK |
| `unit_id` | UUID | FK |
| `factor_to_base` | integer | Exact positive multiplier into base units |
| `barcode` | text nullable | Unique within the Host database when present |
| `price` | integer | Current selling price in minor currency units |
| `fiscal_unit_code` | text nullable | Fiscal unit code if applicable |
| `is_default` | boolean | Default sale packaging |
| `is_active` | boolean | |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

### Rules

- `factor_to_base` is exact and integer in v1.
- The selected unit's scale is applied when converting scaled sale quantity to scaled base quantity.
- Commercial packaging conversion is always variant-specific.
- A packaging can have its own barcode and price.
- v1 uses one current direct price per packaging. Multiple price lists are deferred.

### Conversion contract

Conceptually:

```text
quantity_base_scaled
    = quantity_selling_scaled
    × factor_to_base
    × exact_unit_scale_conversion
```

The Domain layer performs the calculation with integer arithmetic only.

---

# 8. Tax Model

## 8.1 `tax_categories`

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK |
| `code` | text | Business/fiscal code |
| `name` | text | |
| `is_active` | boolean | |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

A category may contain multiple tax components.

---

## 8.2 `tax_components`

Defines an individual tax component within a tax category.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `tax_category_id` | UUID | FK |
| `code` | text | Stable tax code |
| `name` | text | |
| `rate_basis_points` | integer | Exact percentage rate |
| `calculation_order` | integer | Lower value executes first |
| `taxable_base_rule` | enum | `LINE_BASE`, `LINE_BASE_PLUS_PREVIOUS_TAXES` |
| `is_inclusive` | boolean | Whether tax is embedded in the selling price |
| `is_active` | boolean | |

### Rules

- Multiple taxes per sale line are supported.
- `calculation_order` is persisted in the sale snapshot.
- `taxable_base_rule` explicitly determines whether a component is applied to the line base alone or includes previously calculated taxes.
- Tax calculations are deterministic and occur in the Domain layer.
- SQL does not implement tax formulas.

---

# 9. Sales

## 9.1 `sales`

Represents the internal business transaction.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK |
| `branch_id` | UUID | FK |
| `device_id` | UUID | Device that completed/originated the transaction |
| `user_id` | UUID | User responsible for completion |
| `shift_id` | UUID nullable | Required for POS sales; nullable only for explicitly approved non-shift operations |
| `request_id` | UUID | Idempotency key; unique |
| `document_number` | text nullable | Official number only after close |
| `sale_type` | enum | `SALE`, `RETURN` |
| `original_sale_id` | UUID nullable | Required for `RETURN`; NULL for normal sale |
| `status` | enum | `DRAFT`, `HELD`, `CLOSED`, `VOIDED` |
| `subtotal` | integer | Before document-level discount and taxes |
| `discount_total` | integer | Sum of persisted line discount allocations |
| `tax_total` | integer | Sum of persisted line tax results |
| `grand_total` | integer | Final payable amount |
| `rounding_mode` | text | Persisted calculation policy identifier |
| `rounding_delta` | integer | Final documented rounding adjustment |
| `business_date` | date | Host-derived from organization timezone and day-start |
| `receipt_profile_snapshot` | text/structured JSON | Immutable receipt-facing seller/header data |
| `created_at` | timestamp | Host time |
| `closed_at` | timestamp nullable | Host time |
| `voided_at` | timestamp nullable | Host time |
| `created_by` | UUID | User creating the draft |

### Rules

- Draft and held sales have no official document number.
- Official document number is allocated only during close.
- Number allocation and sale close occur in the same DB transaction.
- Closed sales are immutable except for controlled status transitions such as voiding.
- A return references its original sale through `original_sale_id`.
- A normal sale has `original_sale_id = NULL`.
- Client-provided totals are never trusted; the Host recomputes all amounts.
- The receipt profile snapshot allows a reprint to reproduce the sale-era receipt header even if the current organization profile later changes.

---

## 9.2 `sale_items`

Each row is the historical commercial snapshot of a sold/returned line.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `sale_id` | UUID | FK |
| `line_number` | integer | Stable line order |
| `variant_id` | UUID | FK to original sellable variant |
| `packaging_id` | UUID | FK to original packaging identity |
| `original_sale_item_id` | UUID nullable | Required for a return line; NULL for original sale lines |
| `product_name_snapshot` | text | Immutable |
| `variant_name_snapshot` | text | Immutable |
| `sku_snapshot` | text nullable | Immutable |
| `barcode_snapshot` | text nullable | Barcode selected/used |
| `unit_id_snapshot` | UUID/text | Historical unit identity |
| `unit_name_snapshot` | text | Historical unit name |
| `quantity` | integer | Scaled quantity in selected selling unit |
| `quantity_in_base_units` | integer | Exact scaled base-unit effect |
| `unit_price` | integer | Historical selling price |
| `gross_line_amount` | integer | Before line discount/tax treatment |
| `discount_amount` | integer | Total discount allocated to this line |
| `taxable_amount` | integer | Persisted tax base |
| `tax_total` | integer | Sum of `sale_item_taxes.tax_amount` |
| `line_total` | integer | Final line amount |
| `cogs_unit_cost_scaled` | integer nullable | Weighted-average COGS assigned at sale/return time |
| `cogs_total_scaled` | integer nullable | Total COGS assigned to the line |
| `created_at` | timestamp | |

### Rules

- All values needed to reconstruct the closed line are snapshotted.
- A return line MUST reference an original sale line.
- A return cannot exceed the original sold quantity less cumulative prior returns.
- Original sale lines are never modified to record a return.
- `cogs_unit_cost_scaled` and `cogs_total_scaled` preserve historical COGS and make return/profit calculations independent from future stock-cost changes.

---

## 9.3 `sale_item_taxes`

Supports multiple tax components per line.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `sale_item_id` | UUID | FK |
| `tax_component_id` | UUID nullable | Source configuration identity |
| `tax_code_snapshot` | text | Historical tax code |
| `tax_name_snapshot` | text | Historical tax name |
| `rate_basis_points` | integer | Historical exact rate |
| `calculation_order` | integer | Historical order |
| `taxable_base_rule` | text | Historical rule |
| `is_inclusive` | boolean | Historical inclusion mode |
| `tax_base` | integer | Exact tax base |
| `tax_amount` | integer | Exact tax amount |
| `rounding_delta` | integer | Component rounding adjustment |

### Rules

- A line may have zero, one, or multiple tax components.
- Tax values are historical snapshots, never read back from current `tax_components` for a closed sale.
- The sum of persisted component amounts equals the line tax total.

---

# 10. Payments

## 10.1 `payment_methods`

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK |
| `code` | text | Stable business code |
| `name` | text | Display name |
| `method_type` | enum | `CASH`, `CARD`, `WALLET`, `BANK`, `CREDIT`, `OTHER` |
| `is_active` | boolean | |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

### v1 note

`CREDIT` should not be enabled as a production payment method until the Customer/Credit Ledger module is installed and its business rules are active.

---

## 10.2 `payments`

A sale may contain multiple payment rows.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `sale_id` | UUID | FK |
| `payment_method_id` | UUID | FK |
| `direction` | enum | `IN`, `OUT` | Collection for sale / refund for return |
| `amount_applied` | integer | Non-negative amount applied/refunded |
| `amount_received` | integer nullable | Customer tendered amount where applicable |
| `change_given` | integer nullable | Amount returned to customer |
| `net_cash_to_drawer` | integer | Cash impact from this payment |
| `reference_number` | text nullable | Terminal/wallet/bank reference |
| `last_four` | text nullable | Optional card last four digits only |
| `created_at` | timestamp | Host time |
| `created_by` | UUID | User |

### Payment rules

`amount_applied` is always non-negative. Direction determines whether money is collected or refunded.

For a normal sale (`direction = IN`) using cash:

```text
amount_received >= amount_applied
change_given = amount_received - amount_applied
net_cash_to_drawer = amount_applied
```

For a return/refund (`direction = OUT`) using cash:

```text
amount_received = NULL
change_given = 0
net_cash_to_drawer = -amount_applied
```

For non-cash methods:

```text
net_cash_to_drawer = 0
```

The payment direction must agree with the parent sale type: `SALE -> IN`, `RETURN -> OUT`.

Card numbers, CVV, track data, and equivalent sensitive payment credentials are never stored.

---

# 11. Inventory

## 11.1 `stock_movements`

Append-only source of truth for stock.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK |
| `branch_id` | UUID | FK |
| `variant_id` | UUID | FK |
| `movement_type` | enum | `OPENING`, `PURCHASE`, `SALE`, `RETURN`, `ADJUSTMENT`, `TRANSFER_IN`, `TRANSFER_OUT`, `DAMAGE`, `EXPIRED` |
| `quantity_base` | integer | Signed scaled base-unit quantity |
| `unit_cost_scaled` | integer nullable | Historical cost per base unit |
| `cost_total_scaled` | integer nullable | Total COGS/inventory-value effect |
| `source_type` | text | Source entity type |
| `source_id` | UUID | Source entity |
| `request_id` | UUID nullable | Command idempotency reference |
| `created_at` | timestamp | Host time |
| `created_by` | UUID | User |

### Rules

- Append-only.
- Historical movements are never edited or deleted.
- Corrections and reversals are new movements.
- A sale movement carries the COGS assigned at the moment of sale.
- A return movement for a linked return uses the original sale-line COGS for the returned quantity.
- `cost_total_scaled` follows the movement direction: positive for inventory entering stock, negative for inventory leaving stock.
- When stock quantity reaches zero, the cached average cost is set to NULL; the next cost-bearing receipt establishes the new average.

---

## 11.2 `stock_balances`

Performance cache maintained in the same transaction as the ledger.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `branch_id` | UUID | FK |
| `variant_id` | UUID | FK |
| `quantity_base` | integer | Current cached quantity |
| `average_cost_scaled` | integer nullable | Current weighted-average cost per base unit |
| `updated_at` | timestamp | Host time |

Unique key:

```text
(branch_id, variant_id)
```

### Rules

- This table is not the source of truth.
- It must be rebuildable from `stock_movements`.
- The balance and average-cost cache update occur in the same transaction as stock movements.

---

# 12. Inventory Cost Method

## 12.1 Method

**PROVISIONAL v1:** weighted average cost.

The moving average is updated on inventory receipts that carry cost.

Conceptually:

```text
new_average_cost =
    (old_quantity × old_average_cost
     + received_quantity × received_unit_cost)
    / (old_quantity + received_quantity)
```

All arithmetic uses the scaled integer cost representation.

---

## 12.2 Sales COGS

When a stock-tracked item is sold:

```text
current average cost
        ↓
assigned to sale line
        ↓
cogs_unit_cost_scaled
cogs_total_scaled
        ↓
stock movement
```

The assigned cost is stored on the sale line and movement. Future average-cost changes do not alter historical COGS.

---

## 12.3 Returns COGS

For a return linked to an original sale line:

> **The returned units reverse the COGS originally assigned to those units.**

Example:

```text
Original sale:
5 units × 20 EGP COGS

Later return:
2 units

Return COGS:
2 × original 20 EGP
```

The current stock average at the later return date does not replace the historical sale COGS for the reversal.

The returned inventory is nevertheless a cost-bearing inbound movement for the purpose of recalculating the current weighted-average stock cost:

```text
new_average_after_return =
    (current_quantity × current_average_cost
     + returned_quantity × original_cogs)
    / (current_quantity + returned_quantity)
```

---

## 12.4 Negative Stock

**PROVISIONAL v1 default:** `BLOCK`.

If negative stock is allowed later, the costing rule must explicitly define how COGS is created before a cost-bearing receipt exists. No implicit or ad-hoc negative-stock valuation is allowed.

---

# 13. Shifts & Cash

## 13.1 `shifts`

v1 provisional operating model: one active shift and one cash drawer per device.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `branch_id` | UUID | FK |
| `device_id` | UUID | FK |
| `user_id` | UUID | User opening the shift |
| `opening_cash` | integer | Opening float |
| `status` | enum | `OPEN`, `CLOSED` |
| `opened_at` | timestamp | Host time |
| `business_date` | date | Host-derived |
| `expected_cash` | integer nullable | Derived/cached closing result |
| `actual_cash` | integer nullable | Physical count entered at close |
| `difference` | integer nullable | `actual - expected` |
| `closed_at` | timestamp nullable | Host time |
| `closed_by` | UUID nullable | User |

### Rules

- Only one open shift per device.
- Shift close is transactional.
- Closed shift history is immutable except controlled correction operations.

---

## 13.2 `cash_movements`

Append-only source of truth for cash.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `branch_id` | UUID | FK |
| `device_id` | UUID | FK |
| `shift_id` | UUID | FK |
| `user_id` | UUID | User |
| `movement_type` | enum | `OPENING_FLOAT`, `SALE`, `REFUND`, `CASH_IN`, `CASH_OUT`, `EXPENSE`, `ADJUSTMENT` |
| `amount` | integer | Signed according to standardized convention |
| `source_type` | text nullable | Source entity |
| `source_id` | UUID nullable | Source entity ID |
| `notes` | text nullable | |
| `created_at` | timestamp | Host time |
| `created_by` | UUID | User |

### Expected cash

```text
opening float
+ cash sales
+ cash in
- cash refunds
- cash out
- cash expenses
= expected cash
```

### Rule

The sign convention is defined once by the Domain layer and must not vary by caller.

---

# 14. Document Numbering

## 14.1 `document_sequences`

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `branch_id` | UUID | FK |
| `document_type` | text | Example: `SALE` |
| `prefix` | text nullable | |
| `current_number` | integer | Last allocated official number |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

### Rules

1. Draft and held sales have no official document number.
2. The Host allocates the official number only when closing the sale.
3. Sequence update and sale close occur in the same database transaction.
4. If the transaction rolls back, the sequence update rolls back too.
5. A voided sale retains its official number.
6. **PROVISIONAL:** the default series is per branch.

---

# 15. Fiscal Domain

## 15.1 `fiscal_documents`

Represents an authority-facing fiscal document associated with an internal sale.

A normal non-fiscal receipt is NOT a row in this table.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `organization_id` | UUID | FK |
| `branch_id` | UUID | FK |
| `sale_id` | UUID | FK |
| `channel` | enum | `E_RECEIPT`, `E_INVOICE` | Authority/fiscal channel |
| `document_kind` | enum | `SALE`, `CREDIT_NOTE`, `DEBIT_NOTE` | Fiscal document business meaning |
| `original_fiscal_document_id` | UUID nullable | FK; source fiscal document for returns/corrections when applicable |
| `status` | enum | `DRAFT`, `PENDING`, `SUBMITTED`, `ACCEPTED`, `REJECTED`, `CANCELLED` |
| `internal_uuid` | UUID | Stable internal fiscal identity |
| `external_uuid` | text nullable | Authority-side identifier |
| `authority_document_number` | text nullable | Authority-side number when applicable |
| `seller_snapshot` | text/structured JSON | Immutable seller data used for fiscal submission |
| `buyer_snapshot` | text/structured JSON | Immutable buyer data used for fiscal submission |
| `subtotal` | integer | Snapshot |
| `discount_total` | integer | Snapshot |
| `tax_total` | integer | Snapshot |
| `grand_total` | integer | Snapshot |
| `rounding_mode` | text | Snapshot |
| `rounding_delta` | integer | Snapshot |
| `payload_version` | text nullable | Fiscal adapter payload version |
| `payload_json` | text/structured JSON nullable | Canonical payload prepared for submission |
| `payload_hash` | text nullable | Hash of canonical payload |
| `issued_at` | timestamp | Host time |
| `submitted_at` | timestamp nullable | |
| `accepted_at` | timestamp nullable | |
| `rejected_at` | timestamp nullable | |
| `rejection_reason` | text nullable | |
| `created_at` | timestamp | |

### Rules

- If organization `fiscal_mode = OFF`, no fiscal document is created for a normal sale.
- Fiscal documents are created from transaction snapshots.
- Current product/business/customer master data must never mutate an existing fiscal document.
- Fiscal submission is asynchronous.
- The same fiscal document identity is retained across retries.
- Authority-specific fields are added only when required by the verified fiscal adapter contract.

---

## 15.2 `fiscal_document_items`

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `fiscal_document_id` | UUID | FK |
| `sale_item_id` | UUID | FK |
| `line_number` | integer | |
| `product_code_snapshot` | text nullable | Fiscal code snapshot |
| `product_name_snapshot` | text | |
| `unit_code_snapshot` | text | |
| `quantity` | integer | Exact serialized quantity |
| `unit_price` | integer | Snapshot |
| `discount_amount` | integer | Allocated line discount |
| `net_amount` | integer | |
| `tax_amount` | integer | Sum of fiscal tax components |
| `gross_amount` | integer | |

---

## 15.3 `fiscal_document_item_taxes`

Stores tax components represented in the fiscal payload.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `fiscal_document_item_id` | UUID | FK |
| `tax_code_snapshot` | text | |
| `tax_name_snapshot` | text | |
| `rate_basis_points` | integer | |
| `tax_base` | integer | |
| `tax_amount` | integer | |
| `calculation_order` | integer | |

The table name intentionally reflects that these are item-level fiscal taxes.

---

## 15.4 `fiscal_submissions`

Persistent submission attempts for a fiscal document.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `fiscal_document_id` | UUID | FK |
| `attempt_number` | integer | Starts at 1 |
| `status` | enum | `PENDING`, `SENT`, `SUCCEEDED`, `FAILED` |
| `payload_hash` | text | Canonical payload integrity reference |
| `submitted_at` | timestamp nullable | |
| `response_at` | timestamp nullable | |
| `transport_status_code` | integer nullable | HTTP/transport status where applicable |
| `retry_after_seconds` | integer nullable | Used when authority supplies retry guidance |
| `external_reference` | text nullable | |
| `error_code` | text nullable | |
| `error_message` | text nullable | |
| `created_at` | timestamp | |
| `next_attempt_at` | timestamp nullable | Retry scheduling |

### Rules

- Retryable transport failures never roll back the internal sale.
- Retries keep the same fiscal document identity and payload hash.
- Authority-specific retry semantics are implemented by the Fiscal Adapter.

---

# 16. Idempotency

## 16.1 `idempotency_records`

Persistent record for transaction-creating client commands.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | Internal PK |
| `request_id` | UUID | Globally unique command ID |
| `device_id` | UUID nullable | Originating device |
| `session_id` | UUID nullable | Originating user session |
| `command_name` | text | Example: `completeSale` |
| `payload_hash` | text | Hash of canonical request payload |
| `result_status` | text | Result state |
| `result_reference_type` | text nullable | Created entity type |
| `result_reference_id` | UUID nullable | Created entity |
| `result_payload` | text/structured JSON | Original result returned to client |
| `created_at` | timestamp | Host time |

### Rules

- `request_id` is unique.
- Same `request_id` + same payload hash returns the original result.
- Same `request_id` + different payload hash is rejected.
- Records survive application restart.
- Retention lasts at least as long as a station could plausibly retry the command.
- Applies to sales, returns, payments, cash movements, stock adjustments, purchases, and other non-repeatable commands.

---

# 17. Outbox

## 17.1 `outbox_events`

Used for side effects that must execute after the database transaction commits.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `event_type` | text | Example: `RECEIPT_PRINT`, `KITCHEN_TICKET`, `FISCAL_SUBMIT` |
| `aggregate_type` | text | Source entity type |
| `aggregate_id` | UUID | Source entity |
| `payload` | text/structured JSON | Derived from stored business data |
| `status` | enum | `PENDING`, `PROCESSING`, `SUCCEEDED`, `FAILED` |
| `attempt_count` | integer | |
| `available_at` | timestamp | Next eligible processing time |
| `last_error` | text nullable | |
| `created_at` | timestamp | |
| `processed_at` | timestamp nullable | |

### Rules

- Outbox rows are created in the same transaction as their source business operation.
- External side effects run after commit.
- Printer failure never reverses a closed sale.
- Failed side effects remain retryable.
- Reprint is a new print command and does not modify sale history.

---

# 18. Audit

## 18.1 `audit_logs`

Append-only audit record with tamper-evident hash chaining.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `sequence_no` | integer | Monotonic audit sequence within the Host database |
| `organization_id` | UUID | FK |
| `branch_id` | UUID nullable | FK |
| `device_id` | UUID nullable | FK |
| `user_id` | UUID nullable | FK |
| `action` | text | Stable action code |
| `entity_type` | text | |
| `entity_id` | UUID nullable | |
| `before_data` | text/structured JSON nullable | Sanitized |
| `after_data` | text/structured JSON nullable | Sanitized |
| `reason` | text nullable | Required for selected sensitive actions |
| `created_at` | timestamp | Host time |
| `prev_hash` | text | Previous audit event hash; genesis uses fixed genesis value |
| `event_hash` | text | SHA-256 of canonical event content plus `prev_hash` |

### Rules

- Audit rows are append-only.
- `sequence_no` is unique and strictly increasing.
- The first audit record is a genesis event or references a fixed genesis value.
- `event_hash` is computed in the Domain/Application layer from canonical serialized event data.
- Database triggers or equivalent controls must reject unauthorized updates/deletes.
- Secrets are never included in audit payloads.

### Integrity model

The chain is **tamper-evident**, not by itself tamper-proof.

Future versions may periodically anchor the current `event_hash` outside the local database or sign it asymmetrically. External anchoring is outside v1.

---

# 19. Business Invariants

These are the core facts that must remain true regardless of UI or transport.

## 19.1 Organization and Scope

- Every operational transaction belongs to exactly one organization and branch.
- Every network-originated transaction identifies its device.
- User identity and device identity remain separate.

## 19.2 Product Identity

- Every active sellable variant has a valid base unit.
- Every active packaging references exactly one variant and one unit.
- Packaging `factor_to_base > 0`.
- Active barcodes are unique within the Host database.

## 19.3 Sale Closure

A sale can move to `CLOSED` only if:

- It has at least one line.
- All line identities are valid.
- Quantity and price calculations have been recomputed by the Host.
- All line taxes have been calculated and persisted.
- Document discount equals the sum of persisted line allocations.
- Tax total equals the sum of persisted line tax components.
- Grand total equals the Domain-calculated payable amount after documented rounding.
- Payment coverage satisfies the payment policy.
- Required stock effects have been validated and recorded.
- An official document number has been allocated.
- Required Fiscal document/outbox entries have been created according to organization fiscal mode.
- Audit and idempotency records are created before commit.

## 19.4 Payment

For a closed normal sale:

```text
sum(payment.amount_applied WHERE direction = IN) = sale.grand_total
sum(payment.amount_applied WHERE direction = OUT) = 0
```

For a closed return:

```text
sum(payment.amount_applied WHERE direction = OUT) = sale.grand_total
sum(payment.amount_applied WHERE direction = IN) = 0
```

For cash collection:

```text
received >= applied
change = received - applied
net_cash_to_drawer = applied
```

For cash refund:

```text
net_cash_to_drawer = -applied
```

## 19.5 Taxes

For every sale line:

```text
sale_item.tax_total = sum(sale_item_taxes.tax_amount)
```

And:

```text
sale.tax_total = sum(all sale_item_taxes.tax_amount)
```

Document totals must reconcile after the documented rounding policy.

## 19.6 Discount Allocation

For any document-level discount:

```text
sum(line.discount_amount) = sale.discount_total
```

No discount value may be lost or created by rounding.

## 19.7 Returns

A return:

- References an original sale.
- References original sale lines.
- Does not exceed sold quantity minus cumulative previous returns.
- Uses positive commercial amounts on the return document; reversal direction is represented by `sale_type`, payment direction, and ledger movement direction.
- Creates new stock/cash/fiscal effects.
- Never edits or deletes the original sale.
- Uses original assigned COGS for the returned quantity when reversing inventory cost.
- When fiscal mode requires it, produces a fiscal credit-note/correction document linked to the original fiscal document.

## 19.8 Inventory

For each `(branch, variant)`:

```text
stock_balances.quantity_base
=
reconstruct(stock_movements.quantity_base)
```

and the cached average cost must be rebuildable from cost-bearing movements according to the weighted-average policy.

## 19.9 Cash

For each open/closed shift:

```text
expected cash
=
reconstruct(cash_movements)
```

At close:

```text
difference = actual_cash - expected_cash
```

Negative = shortage. Positive = overage.

## 19.10 Fiscal

- A fiscal document exists only when the organization's fiscal mode requires it.
- A normal receipt is not stored as a fiscal document.
- A fiscal return/correction references the relevant original fiscal document when required by the fiscal adapter.
- Fiscal retries reuse the same fiscal document identity and payload hash.

## 19.11 Immutability

Historical ledger and fiscal submission rows cannot be directly updated or deleted.

Corrections create new records.

---

# 20. Transaction Boundaries

The primary transactional command is:

```text
completeSale(dto)
```

Conceptually:

```text
BEGIN IMMEDIATE

1. Authenticate session/device
2. Validate permission
3. Check idempotency request_id
4. Validate sale state
5. Resolve variant and packaging
6. Resolve current price and configuration
7. Validate stock policy
8. Recalculate quantities and amounts
9. Allocate document-level discount
10. Calculate taxes and rounding
11. Determine final totals
12. Validate payment coverage
13. Determine stock COGS / weighted-average effect
14. Allocate official document number
15. Create sale header + seller/receipt snapshot
16. Create sale items + commercial snapshots
17. Create sale item tax rows
18. Create payment rows
19. Create cash movements
20. Create stock movements
21. Update stock balances
22. Create fiscal document and submission outbox when required
23. Create audit record
24. Create receipt/kitchen outbox events
25. Persist idempotency result

COMMIT
```

Any required failure causes rollback.

Printing, fiscal HTTP submission, kitchen network printing, and other external effects occur only after commit.

---

# 21. Discount Allocation Algorithm

Document-level discounts must be distributed to sale lines so the fiscal representation reconciles.

**PROVISIONAL:** proportional allocation by eligible line amount.

Requirements:

1. Deterministic input ordering.
2. Exact integer arithmetic.
3. The sum of line allocations equals the requested document discount exactly.
4. Remainders are allocated deterministically without creating or losing money.
5. Ineligible lines (for example, explicitly excluded promotional lines if that feature exists) are not allocated document discount.
6. The persisted line allocation, not a later recalculation, is authoritative for the closed sale.

Edge cases that must be covered by tests:

```text
zero-value line
100% discounted line
multiple equal lines
single minor-unit remainder
very large document discount
```

---

# 22. Rounding Policy

Rounding is centralized in one Domain function and never independently implemented in UI/report code.

The sale persists:

```text
rounding_mode
rounding_delta
```

Tax component rows also persist their local rounding adjustment.

**PROVISIONAL:** per-line half-up rounding, with exact treatment of tax components and document-total reconciliation to be verified before fiscal release.

The implementation MUST distinguish at least:

```text
line amount rounding
line tax rounding
final document rounding
cost rounding
```

A future fiscal adapter may require a different policy; it must be represented as a versioned Domain calculation policy rather than hidden inside the integration code.

---

# 23. Void vs Return

## Void

**PROVISIONAL v1 policy:**

- Allowed only for a sale in the current shift.
- Requires the appropriate permission.
- Creates reversal effects rather than deleting history.
- Original official number remains assigned.

## Return

Used to reverse part or all of a completed sale when normal void conditions no longer apply.

A return has:

```text
sales.original_sale_id
sale_items.original_sale_item_id
```

and creates new stock/cash/fiscal effects as applicable.

No mechanism may delete or rewrite the original transactional history.

---

# 24. Fiscal vs Normal Receipt

The system distinguishes two concepts:

```text
Internal Sale
    |
    +--> Normal Receipt Print (when fiscal mode is OFF)
    |
    +--> Fiscal Document (when fiscal mode requires it)
```

A normal receipt is generated from stored sale data and receipt-profile snapshot.

A fiscal document is a separate immutable fiscal object with its own submission lifecycle.

This prevents the printing layer from becoming coupled to fiscal authority rules.

---

# 25. Product vs Stock Effect

Core v1 supports direct stock effects for normal retail products.

The Domain contract does not assume that every future business type consumes stock in the same way.

Example future module:

```text
Cafe Sale
   ↓
Recipe module
   ↓
Ingredient stock movements
```

Core tables must not receive recipe-specific fields to support this.

The Core can expose a sale-completion domain event/extension point for module stock handlers. Effects that must be atomic with sale completion run inside the same transaction.

---

# 26. Relationship Summary

```text
Organization
│
├── Branch
│   ├── Devices
│   │   └── Sessions
│   └── Shifts
│       └── Cash Movements
│
├── Organization Modules
│
├── Users
│   ├── Roles
│   │   └── Permissions
│   └── Sessions
│
├── Categories
│   └── Products
│       └── Variants
│           └── Variant Packagings
│
├── Tax Categories
│   └── Tax Components
│
├── Sales
│   ├── Sale Items
│   │   └── Sale Item Taxes
│   ├── Payments
│   └── Fiscal Document
│       ├── Fiscal Items
│       ├── Fiscal Item Taxes
│       └── Submission Attempts
│
├── Stock Movements
│   └── Stock Balances (cache)
│
├── Document Sequences
├── Idempotency Records
├── Outbox Events
└── Audit Logs
```

---

# 27. Core Table List — v1

The intended Core v1 tables are:

```text
organizations
branches
organization_modules
devices

users
roles
permissions
user_roles
role_permissions
sessions

units
categories
products
product_variants
variant_packagings

tax_categories
tax_components

payment_methods
sales
sale_items
sale_item_taxes
payments

stock_movements
stock_balances

shifts
cash_movements

document_sequences

fiscal_documents
fiscal_document_items
fiscal_document_item_taxes
fiscal_submissions

idempotency_records
outbox_events
audit_logs
```

No customer, supplier, purchase, stock-count, table, recipe, batch, expiry, promotion, or loyalty tables are part of the Core v1 schema.

---

# 28. Explicitly Removed / Deferred Concepts

## Removed from Core

```text
unit_conversions
products.is_stock_managed
product_variants.track_batch
product_variants.track_expiry
```

Reasons:

- Commercial packaging conversion is variant-specific and belongs in `variant_packagings`.
- Stock management belongs to the sellable variant, not the product master.
- Batch and expiry belong to a future dedicated module.

## Deferred to later modules

```text
price_lists
multiple historical/effective prices
customers
customer_ledger
suppliers
purchase_documents
purchase_items
supplier_ledger
stock_locations
stock_counts
promotions
loyalty
cafe_tables
modifiers
recipes
kitchen_tickets
batches
expiry tracking
delivery
```

The Customer/Credit module is expected to be an early post-v1 module for grocery/supermarket deployments.

---

# 29. Provisional Decisions (Confirmed & Finalized)

| Decision | Final Resolution | Status | Implemented Migration & Code |
|---|---|---|---|
| Inventory cost | Weighted average cost | **CONFIRMED** | Migration 002 `stock_levels.average_cost_scaled`, `src/domain/inventory/costing.ts` |
| Negative stock | `BLOCK` by default; prevents sales when stock is insufficient | **CONFIRMED** | `src/domain/inventory/inventory.repository.ts`, `tests/integration/pos-core-api.test.ts` |
| Rounding | Per-line, half-up with integer piastre precision | **CONFIRMED** | `src/domain/sales/sale-calculator.ts`, `tests/unit/money.test.ts` |
| Shift/drawer | One active shift and one cash drawer per device | **CONFIRMED** | Migration 002 unique index `idx_shifts_open_device`, `src/application/shifts/shift.service.ts` |
| Void window | Current shift only; manager approval required; reversal rows created | **CONFIRMED** | Migration 007 immutability triggers; `src/application/sales/sale.service.ts` |
| Document discount allocation | Proportional across eligible lines, deterministic largest-remainder | **CONFIRMED** | `src/domain/discounts/discount-allocator.ts`, `tests/unit/discount-property.test.ts` |
| Document series | Per branch atomic sequence | **CONFIRMED** | Migration 002 `document_sequences`, `src/infrastructure/repositories/sequence.repository.ts` |
| Direct pricing | One current price per packaging | **CONFIRMED** | Migration 002 `prices` table |
| Cost precision | 1000 cost-subunits per piastre | **CONFIRMED** | Migration 002 `stock_movements.unit_cost_scaled`, `src/domain/common/cost.ts` |
| Fiscal semantics | Unverified ETA e-Receipt schema; real ETA HSM signing and live submission are NOT implemented | **UNVERIFIED / DEFERRED** | `src/infrastructure/fiscal/eta-receipt.adapter.ts`. No official ETA document review was conducted; version "v1.2" claim is unverified. |

All architectural provisional decisions above have been finalized in migrations 001-007 and domain implementation. Real Egyptian Tax Authority (ETA) production signing and direct API submission remain UNVERIFIED and not implemented.


---

# 30. Required Database-Level Protections

The SQL implementation must include, where practical:

- `foreign_keys = ON`.
- Unique constraints for business identifiers.
- Check constraints for structurally invalid values.
- Composite uniqueness for scoped identifiers.
- Triggers or equivalent protection for immutable ledger/history rows.
- Conservative foreign-key delete actions; historical records must not disappear through parent deletion.
- Transactional updates for ledger and balance cache rows.
- Unique `request_id` for idempotency.
- Unique active barcode values.
- Unique active/valid shift constraint per device.

Complex business policies remain in the Domain layer, but structural integrity belongs in the database.

---

# 31. Required Index Categories

Exact index definitions will be specified in the SQL milestone, but the model requires fast lookup for at least:

```text
products by organization + active + name
variants by SKU
packagings by barcode
sales by document number
sales by branch + business_date
sales by branch + device + shift
sale items by sale_id
sale item taxes by sale_item_id
payments by sale_id
stock movements by branch + variant + created_at
stock balance by branch + variant
cash movements by shift + created_at
fiscal documents by sale_id
fiscal documents by status
fiscal submissions by fiscal_document_id + attempt
outbox events by status + available_at
idempotency records by request_id
sessions by session_token_hash + status
organization modules by organization + module_code
fiscal documents by original_fiscal_document_id
audit logs by sequence_no
```

Indexes must be derived from actual query patterns and must not create redundant duplicate indexes.

---

# 32. End-to-End Scenario Contract

The model must support this sequence without schema exceptions or ad-hoc tables:

```text
1. Create organization/branch/device/user
2. Create category
3. Create product
4. Create variant + base unit
5. Create packaging + barcode + price
6. Configure tax category/components
7. Create opening stock with cost
8. Open shift
9. Create sale
10. Scan/select packaging
11. Calculate price/discount/taxes
12. Accept mixed payment or cash with change
13. Close sale and allocate official number
14. Create stock movement + update stock balance
15. Create cash movement
16. Create normal receipt or fiscal document/outbox according to mode
17. Print from stored sale data
18. Close shift
19. Create partial return against original sale/line
20. Reverse stock/cash/fiscal effects as applicable
21. Verify ledgers and cached balances
22. Verify audit chain and idempotency behavior
```

A future Purchasing module will replace the opening-stock-only step with supplier/purchase receipt flows while reusing the same inventory ledger and weighted-average cost engine.

---

# 33. Required Test Scenarios Before SQL Is Considered Complete

At minimum:

### Sales

```text
single-item sale
multi-item sale
mixed payment
cash over-tender + change
exact cash
large discount
zero-tax item
multiple-tax item
inclusive-tax item
```

### Concurrency / Network

```text
two stations sell same item concurrently
duplicate request_id after lost response
same request_id with changed payload
station disconnected before response
station reconnects after Host restart
```

### Inventory

```text
opening stock
sale deduction
return restoration
weighted-average receipt
multiple receipts with different costs
negative stock blocked
stock balance rebuild
```

### Cash

```text
opening float
cash sale
cash refund
cash in
cash out
expense
shortage
overage
shift close
```

### Immutability / Audit

```text
attempt update ledger row
attempt delete ledger row
attempt modify closed sale
void sale
return sale
audit-chain verification after normal operation
```

### Fiscal

```text
fiscal mode OFF
fiscal mode E_RECEIPT
fiscal mode E_INVOICE
submission success
submission retry
submission rejection
same fiscal payload retry
```

### Migrations / Recovery

```text
fresh database
upgrade from previous schema
failed migration recovery
backup and restore
integrity_check after restore
```

---

# 34. Next Step: SQLite Schema Milestone

The next artifact is the physical SQLite schema for exactly this model.

The SQL milestone must produce:

1. An initial versioned migration.
2. Foreign keys and structural constraints.
3. Required indexes.
4. Immutable-history triggers where practical.
5. Seed data for system permissions and generic units.
6. Schema-version tracking.
7. Tests for constraints and business invariants.
8. A clean empty database that executes the End-to-End Scenario in section 31.

The SQL must not introduce tables or relationships that are not explained by this document unless the data model is revised first.

---

# 35. Change Policy

If a requirement conflicts with this document:

```text
Requirement
    ↓
Review data model
    ↓
Decide / mark provisional
    ↓
Update docs/data-model.md
    ↓
Implement SQL
```

AI coding tools and developers must not silently change the logical data model inside migrations, repositories, services, or UI code.

---

# 36. Revision History

- **1.1:** Added exact numeric/cost representation, return references, historical COGS snapshots, multiple-tax base rules, session token hash, receipt-profile snapshot, fiscal payload snapshot, fiscal retry metadata, hash-chained audit, business invariants, negative-stock costing guard, removed deferred/business-specific fields from Core, clarified normal receipt vs fiscal document, and tightened end-to-end/test contracts.
- **1.0:** Initial logical data model specification.
