# POS Platform — Architecture Decisions

**Document:** `docs/architecture.md`
**Status:** Draft for approval (supersedes v1.1)
**Version:** 1.2
**Scope:** Core architecture for the first production-ready POS platform

Rules marked **MUST / MUST NOT** are binding. Items marked **PROVISIONAL** are current proposals that are not final until confirmed (see section 36).

---

## 1. Purpose

The system is a POS platform for small and mid-size retail and food businesses (grocery, supermarket, cafe, and similar). It is:

* A local desktop application, fully functional without Internet access.
* Able to run on one PC or on several PCs inside the same business.
* Built around one authoritative **Host** device.
* Based on SQLite stored locally on the Host only.
* Extensible later (cloud, sync, more business types) without coupling business logic to any infrastructure.

AI coding tools and developers MUST follow this document and MUST NOT invent alternative architecture unless this document is revised first (section 38).

---

## 2. Product Modes

One application, one codebase, two operating modes:

```text
Single-PC Mode:   one PC = Host + POS

Network Mode:     Host PC
                     |-- POS Station 1
                     |-- POS Station 2
                     |-- Admin Station
                     |-- Kitchen Station
```

Business logic is identical in both modes. The differences are only the API bind address, TLS, and device pairing (sections 9 to 11). A single-PC installation can become a network installation without reinstalling or migrating data.

One Host database serves **one organization** in v1. Tables still carry `organization_id` and `branch_id` so the schema is ready for more later.

---

## 3. Local-First Principle

Internet access is NOT required for normal operation. These MUST work offline: product lookup, barcode scanning, sales, payments, returns, shifts, cash movements, inventory, printing, local reports, and user authentication.

Internet may be used in future versions for cloud backup, remote reporting, multi-branch sync, updates, licensing, and fiscal submission. Internet MUST NOT become a dependency for selling. A failed license check, update check, or fiscal submission MUST NEVER block a sale.

---

## 4. Host

In network mode one PC is the Host. It is the single source of truth.

```text
Host Runtime
├── Local API
├── Application Services
├── Domain Logic
├── SQLite database (local disk only)
├── Backup engine
├── Fiscal queue / outbox
└── Host-side integrations

Host UI
└── Client of the Host Local API
```

The Host Runtime is responsible for business operations, database access, transactions, invoice numbering, inventory and cash consistency, the fiscal queue, audit logging, session and device validation, backup, and recovery. The Host Runtime MUST remain available independently of the Host UI; closing or restarting the Host UI MUST NOT stop the Local API or database runtime.

"Server" in this document means the local Host Runtime only. There is no requirement for dedicated hardware, a VPS, or an external backend. A normal Windows PC can be the Host. The Host Runtime MUST start automatically with Windows and MUST NOT depend on an administrator or cashier keeping the Host UI open.

The Host Runtime MAY be implemented initially as a background process launched at Windows startup, but the architecture MUST keep the runtime independent from the desktop UI so it can later be packaged as a Windows Service without changing the Application or Domain layers.

---

## 5. SQLite Rules

1. SQLite exists ONLY on the Host. Stations MUST NEVER open the database file.
2. The database file MUST be on the Host's local disk. It MUST NOT be placed on SMB shares, Windows shared folders, NAS paths, or folders synced by OneDrive, Google Drive, or Dropbox. It MUST NOT live inside the installation directory.
3. Required settings: `journal_mode=WAL`, `foreign_keys=ON`, a `busy_timeout`, and **`synchronous=FULL`**. For financial data, durability is chosen over speed.
4. **Single writer.** All write transactions are serialized through one writer connection or queue and use `BEGIN IMMEDIATE`. Reports and heavy reads use separate read-only connections (or a worker) so they never block selling.
5. Database integrity is checked at startup and during maintenance (`PRAGMA integrity_check`, or `quick_check` at startup).
6. Backups MUST use the SQLite online backup API or `VACUUM INTO`. Copying the live `.db` file (with WAL active) is forbidden.

---

## 6. Layering and Independence

```text
UI  (POS / Admin / Kitchen / Reports)
 |
Transport  (HTTP over loopback or LAN; Electron IPC for native only)
 |
Application Layer  (completeSale, openShift, processReturn, ...)
 |
Domain Layer  (Sales, Inventory, Cash, Fiscal, Tax, Pricing)
 |
Infrastructure  (SQLite, Backup, Hardware adapters, LAN)
```

* Application and Domain code MUST NOT depend on Electron, IPC, HTTP request objects, route handlers, WebSockets, or browser APIs.
* Business operations are plain functions/services, for example `completeSale(dto)`, `openShift(dto)`, `closeShift(dto)`, `processReturn(dto)`, `recordCashMovement(dto)`, `adjustStock(dto)`.
* **Calculations (totals, discounts, tax, rounding) happen only in the Domain layer.** The UI displays results and never decides money amounts. The Host recomputes everything and never trusts totals sent by a client.
* Transport adapters only translate requests into service calls. Input is validated at the transport boundary with a schema (for example zod); domain invariants are enforced again in the domain.

---

## 7. One API Path

All UIs, including the Host's own UI, talk to the same application API. On the Host this goes through loopback.

```text
Host UI    -> loopback HTTP -> Local API -> Application Services
Station UI -> LAN HTTPS     -> Local API -> Application Services
```

There MUST NOT be two implementations of the same operation (no `completeSaleViaIPC` plus `completeSaleViaHTTP`).

The loopback API is not "safe by default". Another process on the same PC could call it. Therefore, in Single-PC mode the shell generates a random per-launch secret, shares it only with its own renderer, and the API rejects requests without it.

---

## 8. Electron IPC Rule

IPC is reserved for native capabilities: local printing, cash drawer, native file dialogs, folder selection, OS integration, window management, and OS-protected secret storage.

IPC MUST NOT contain business logic. The renderer runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox` enabled, and a minimal preload API.

---

## 9. Network Transport and Security

* The application exposes one API protocol through two transport modes:
  * **Loopback:** HTTP is allowed only on `127.0.0.1` for the Host UI and other local clients on the Host PC.
  * **LAN:** HTTPS is required for all remote stations.
* The LAN API is NOT exposed to the public Internet.
* **Bind address.** Single-PC mode binds to `127.0.0.1` only. Network mode binds only to private-LAN interfaces. The app warns when it detects a public or unexpected interface.
* **TLS (required in network mode).** The Host generates a self-signed certificate. Its fingerprint is delivered to the station during pairing and pinned. Plain HTTP is allowed only on loopback.
* The LAN is not trusted by itself. Every request is authenticated with a device credential plus a user session, and authorization is always enforced on the Host.
* Pairing attempts and login attempts are rate-limited.

---

## 10. Port Policy

* Single-PC mode may use a random free loopback port.
* Network mode uses a fixed default port that is configurable and identical for all stations. The Host screen shows its address clearly (for example `192.168.1.10:47821`).
* The Host SHOULD have a stable LAN IP (DHCP reservation or static).
* Automatic discovery (mDNS or similar) is a convenience. Manual entry of Host IP and port MUST always be supported.
* If the chosen port is busy, the Host shows a clear error and lets the admin change it. It does not fail silently.

---

## 11. Device Identity and Pairing

Every installation has a unique Device ID (`HOST-01`, `POS-01`, `ADMIN-01`, `KITCHEN-01`). A device is NOT a user.

Pairing:

```text
Host generates a single-use, short-lived pairing code (valid for minutes)
Station enters Host address + code
Host verifies, registers the device, returns a device token and the TLS fingerprint
Station stores the token in OS-protected storage
Host stores only a hash of the token
```

An admin can revoke a device. A revoked device loses access at the next request.

---

## 12. Users, Sessions, Permissions

```text
Device -> User Session -> User -> Role -> Permissions
```

Permissions come from the authenticated user and role. Optional device profiles can restrict the UI (for example a kitchen screen), but they never grant permissions.

Sessions support login, logout, expiry, manual lock, user switching, and revocation. Sensitive actions (void, large discount, cash adjustment, stock adjustment, sensitive settings) may require re-authentication or manager approval.

PINs are low-entropy, so they are hashed with a strong KDF (Argon2id, scrypt, or bcrypt), use lockout or exponential backoff after failures, and are valid only on an already paired device.

---

## 13. Time

* The Host clock is authoritative. Client timestamps are never trusted for numbering, completion time, shifts, audit, fiscal, or ordering.
* Timestamps are stored in UTC. Each sale, shift, and cash record also stores a **business date** computed from the organization's timezone and working-day start hour.
* The Host detects a clock that moved backwards relative to the last recorded transaction. Selling is blocked until an authorized user resolves it, because numbering and fiscal documents depend on monotonic time.

---

## 14. Numeric Representation

* **Money** is stored as integers in minor units (piastres). No floats, anywhere.
* **Quantities** are stored as scaled integers in the base unit's smallest step (for example grams, or milli-units), with the scale defined per unit.
* **Tax rates and percentages** are stored as integer basis points or exact decimal strings.
* **Rounding** is done by one central function. The rounding mode and level (per line or per document) are recorded on the sale. PROVISIONAL: per line, half-up, subject to fiscal verification.
* **IDs** are UUIDs (preferably time-ordered, v7). Human-readable document numbers are separate from IDs.

---

## 15. Idempotency

Every client command that can create a transaction carries a unique `request_id` (UUID). The Host stores, in a persistent table: `request_id`, command name, a hash of the payload, the result, and the timestamp.

* Same `request_id` and same payload: the Host returns the original result and creates nothing new.
* Same `request_id` with a different payload: rejected as an error.
* Records survive restarts and are retained at least as long as a station could plausibly retry.

Applies to sales, returns, payments, cash movements, stock adjustments, purchases, and every other non-repeatable command.

---

## 16. Transactions and Concurrency

A multi-step business operation is one database transaction.

```text
Complete Sale
BEGIN IMMEDIATE
  validate cart, prices, stock (respecting each variant's negative-stock policy)
  recompute totals and taxes in the domain
  allocate official document number
  create sale, sale items, item taxes, payments
  create cash movements, stock movements, update stock balances
  create fiscal document + outbox entry
  create audit entry
COMMIT      (any failure -> ROLLBACK, nothing partial)
```

Two stations selling the same item at the same moment are safe because writes are serialized and each transaction sees the real balance.

Side effects that are not part of the database (printing, kitchen tickets, fiscal submission, notifications) run AFTER commit through an **outbox** table, so a printer or network failure never rolls back or blocks a closed sale.

---

## 17. Inventory

`stock_movements` is the source of truth (append-only). `stock_balances` is a maintained cache, updated in the same transaction and rebuildable from the ledger with a maintenance command.

Movement types include OPENING, PURCHASE, SALE, RETURN, ADJUSTMENT, TRANSFER_IN, TRANSFER_OUT, DAMAGE, and EXPIRED. Selling a product never silently changes stock unless that business module (for example recipes) is enabled and defines it.

Cost method: PROVISIONAL, weighted average cost.

---

## 18. Cash and Payments

`cash_movements` is the source of truth for cash (append-only). Expected cash is derived: opening float + cash sales + cash in - cash refunds - cash out - cash expenses. Actual count minus expected equals the difference (negative is a shortage).

A sale may have multiple payments. For cash, the system records `amount_received`, `change_given`, and `net_cash_to_drawer`. The drawer is never increased by the raw received amount.

The system **never stores card numbers or CVV**. Card payments go through external terminals; only a reference and optionally the last four digits are stored.

Shift and drawer model: PROVISIONAL, one shift and one drawer per device, with branch totals aggregated for management.

---

## 19. Immutability

Closed transactional documents are immutable. Corrections happen through new documents: returns, voids (where permitted), and correction entries. Each reverses its effects (stock, cash, fiscal) with new records.

Immutability is enforced in the database where practical: triggers block `UPDATE` and `DELETE` on ledger and history tables (`stock_movements`, `cash_movements`, `audit_logs`, `payments`, closed sale items). A closed sale header allows only controlled status transitions. Master data uses `is_active`; transactional tables have no soft delete.

---

## 20. Invoice Numbering

Drafts and held sales get no official number. The Host allocates the official number inside the same transaction that closes the sale. If the transaction rolls back, the number is not consumed, so there are no gaps. A voided sale keeps its number and is marked void. The sequence is per branch by default; per-device series are possible through the sequence model and must be decided before release. Fiscal numbering requirements, if different, are handled in the fiscal layer.

---

## 21. Void vs Return

* **Void:** allowed only for a sale in the current shift, with the required permission, creating reversal records. PROVISIONAL.
* **Return:** reverses part or all of a completed sale, references the original lines, and never exceeds the quantity originally sold.

Neither deletes history.

---

## 22. Fiscal Layer

Fiscal documents are separate from internal sales.

```text
Sale -> Fiscal Document -> Fiscal Queue (outbox) -> Fiscal Adapter -> Authority (ETA or other)
```

* Internal sale completion is independent of fiscal transport state. The Fiscal Adapter is responsible for enforcing the applicable current authority requirements; fiscal transport failure MUST NOT be treated as an implicit legal exemption.
* Fiscal states: DRAFT, PENDING, SUBMITTED, ACCEPTED, REJECTED, CANCELLED.
* The fiscal document is created in the same transaction as the sale, from snapshots (seller, buyer, items, taxes) so later master-data changes cannot alter it.
* Submission is asynchronous, retries keep the same document identity, and every attempt and error is stored.
* Operating mode is configured per business: off (normal receipt), e-Receipt, or e-Invoice.
* Product records carry the fields fiscal documents may need (item codes, unit codes, tax categories) from the start, even if unused.
* Current official ETA specifications MUST be reviewed at integration time. No fiscal assumption is hardcoded into the core.

---

## 23. Modules and Configuration

The platform is a **core plus optional modules**.

* **Core:** products, units, barcodes, pricing, sales, payments, inventory, shifts, cash, users and permissions, audit, fiscal, reports, printing, backup.
* **Modules (examples):** customers and credit ledger, suppliers and purchasing, stock counts, promotions, cafe (tables, modifiers, recipes, kitchen), batches and expiry, weighing, loyalty, delivery.

Rules:

1. Core MUST NOT import from any module. Modules depend on core only (and explicitly declared module dependencies).
2. A module ships a manifest (id, version, required core version, dependencies, permissions it adds), its own migrations and tables (prefixed), its services, and its UI.
3. Modules extend core through defined extension points: domain events (for example `SaleCompleted`). Handlers that must be atomic with the sale run inside its transaction. Side effects run after commit through the outbox.
4. Never add business-type-specific columns to core tables (no cafe fields on `products`).
5. Terms: **Configuration** changes core behavior (currency, negative stock, receipt language). **Module** adds capabilities. **Feature flags** switch capabilities on or off per business. Disabling a module never deletes its data.
6. A first-run business-type preset (grocery, supermarket, cafe, other) only pre-selects modules and sample data. It can be changed later.
7. The selling screen has two presentations over the same services: **scan mode** (barcode-first) and **touch mode** (grid with modifiers).

---

## 24. Hardware and Printing

**Peripheral ownership is station-local by default.** A physical station owns the peripherals directly connected to it: barcode scanner, thermal printer, cash drawer, and local scale. The Host MUST NOT become the default owner of a cashier station's USB/local peripherals.

Domain code depends only on abstractions (`PrinterService`, `CashDrawerService`, `BarcodeScannerService`, `ScaleService`); manufacturer-specific code lives in infrastructure adapters. Network kitchen printers may be driven by the Host because they are shared/network resources rather than a cashier station's local USB hardware.

* Receipts are generated from **stored data** as a structured receipt document, not from UI state, so reprints are identical and marked as copies.
* Thermal printers handle Arabic inconsistently across models and code pages. The default for Arabic is rendering the receipt to an image (raster) and printing that. ESC/POS text is an option for printers that support it.
* A print failure never undoes a closed sale. Jobs are queued, retried, and re-printable.
* Opening the drawer without a sale ("no sale") needs a permission and an audit entry.

---

## 25. Host Runtime Failure and Startup

In v1, stations do NOT sell when the Host Runtime is unreachable. They show a clear status and disable selling. This is intentional. Emergency station-side offline selling is deferred.

The Host Runtime is independent from the Host UI. Closing, logging out of, or restarting the Host UI MUST NOT stop the Local API or SQLite runtime.

Mitigations: the Host Runtime starts automatically with Windows; Windows sleep/hibernate on the Host is disabled or controlled; a UPS is recommended; backups are frequent; crash recovery is tested.

The Host UI is a client of the Host Local API and may start at user login. It MUST NOT be the process on which the availability of the Host Runtime depends.

Graceful runtime shutdown: warn if stations are connected or shifts are open, finish in-flight transactions, checkpoint the WAL, then exit.

Startup order: database health check, migration check, API start, then report Host Runtime ready. The Host UI may then connect to the API.

---

## 26. Migrations, Backup, Recovery

**Migrations** are versioned. Before any upgrade: backup, validate the backup, run the migration, validate the database, mark complete. A failed migration is explicit and recoverable and never leaves a silently broken database. Every migration is tested from every previous released schema version.

**Backups are mandatory:**

* Automatic, with multiple generations, plus manual backup and restore.
* Created with the SQLite backup API or `VACUUM INTO`, then verified (`integrity_check` on the copy).
* The destination is configurable (second drive, USB). Because a backup is a verified copy, it may be placed in a synced folder, but the live database may not.
* Backups contain sensitive business data. Optional passphrase encryption is supported. Fiscal secrets are never included in plaintext.
* Restore first takes a safety backup of the current database.

---

## 27. Secrets

Fiscal credentials, certificates, device tokens, and TLS keys are never stored in plain settings files, the plain database, source control, or plaintext backups. They use OS-protected storage (for example Electron `safeStorage` / DPAPI) or encrypted storage with a key held outside the database. Logs never contain PINs, tokens, or secrets.

---

## 28. Version Compatibility

On connection, a station performs a handshake: protocol version, application version, and API compatibility version. The Host is the authority. Incompatible stations are rejected with a clear "update required" message. A newer client MUST NOT run unsupported commands against an older Host. The Host is updated first; only the Host runs database migrations.

---

## 29. Localization

Arabic (RTL) is the default and English is supported. All UI strings and receipt text use translation keys. The numeral system (Arabic-Indic or Western) is a setting. Currency, date format, and timezone come from the organization profile. Business names, logos, and receipt headers come from the business profile, never from code.

---

## 30. Logging and Diagnostics

Structured logs with rotation are written on the Host and each station. Errors have stable codes. Support can export a diagnostic bundle (versions, schema version, recent logs, integrity check result) that contains no secrets and no customer card data.

---

## 31. Licensing

Out of scope for detailed design in v1, with one constraint: license validation MUST work offline (for example a signed license file), MUST have a grace period, and MUST NEVER block selling in the middle of a shift.

---

## 32. Technology Direction

```text
Desktop shell   Electron
Frontend        React + TypeScript
Database        SQLite
Domain/App      TypeScript
Local API       HTTP (loopback and LAN)
Native          Electron IPC
Validation      Schema-validated inputs at the API boundary
Tests           Unit + integration + end-to-end
```

The SQLite library and the API style (REST with schemas, or typed RPC) are finalized in Milestone 0 (section 33), but must satisfy every rule here.

---

## 33. Quality Gates

**Milestone 0 (before any feature work):** a walking skeleton that proves the stack on a **clean Windows machine without development tools**: install from the installer, start the Host, native SQLite module loads, loopback API works, data survives restart, uninstall leaves user data intact. Native-module packaging (rebuild and unpack from the archive) is verified here.

Required automated tests:

* Domain tests for totals, discounts, tax, and rounding with fixed expected values.
* Transaction tests: failure at each step leaves no partial data.
* Concurrency tests: two stations selling the same stock; duplicate `request_id`.
* Immutability tests: attempts to update or delete ledger rows fail.
* Migration tests from each previous schema version.
* Backup and restore round trip with integrity check.
* Permission tests: every command is rejected without the required permission.

A feature is not done until the packaged, installed application has been run through its main flow.

---

## 34. Non-Negotiable Rules

1. SQLite exists only on the Host Runtime, only on local disk, never on a share.
2. Stations never open the database.
3. The Host Runtime is independent of the Host UI and remains available when the UI is closed.
4. The Host is the single source of truth and the authority for time and numbering.
5. Business logic is independent of Electron and HTTP.
6. Host UI and stations use the same API.
7. IPC is only for native capabilities.
8. Every transactional command is idempotent.
9. Multi-step operations are single database transactions with a single serialized writer.
10. Money and quantities are integers. No floats.
11. Calculations happen only in the Domain layer; the Host never trusts client totals.
12. Closed transactions are immutable, enforced in the database where practical.
13. Inventory and cash ledgers are the source of truth; caches are rebuildable.
14. Official numbers are allocated only at sale close, inside the transaction.
15. Fiscal documents are separate from sales and created from snapshots.
16. Device identity is separate from user identity; permissions are enforced by the Host.
17. Network mode requires TLS with a pinned certificate and device pairing.
18. Side effects run after commit through an outbox.
19. Core never depends on modules.
20. Migrations are versioned and protected by verified backups.
21. Secrets are never stored in plaintext.
22. Card data is never stored.
23. Licensing, updates, and fiscal transport never block selling.
24. Incompatible station versions are rejected.
25. Host failure stops station selling in v1.
26. Nothing ships without a clean-machine installed-app test.

---

## 35. Guidance for AI Coding Tools

1. Read `docs/architecture.md` before any architectural change, and `docs/data-model.md` before any database change.
2. Preserve layer boundaries; never put business logic in UI components, IPC handlers, or route handlers.
3. Add a versioned migration for every schema change.
4. Use application services and database transactions for every business operation.
5. Never silently change business semantics to make a feature easier.
6. Document any architectural exception before implementing it.
7. Do not report a task complete without running the checks in section 33.
8. Do not modify the user's real application data directory during automated tests. Use a temporary data path and clean up.

---

## 36. Provisional Decisions (Confirmed & Finalized)

| Decision | Proposal / Decision | Status | Implementation Reference |
|---|---|---|---|
| Cost method | Weighted average cost | **CONFIRMED** | `src/domain/inventory/costing.ts`, migration 002 `stock_levels.average_cost_scaled` (1000 cost-subunits per piastre) |
| Rounding | Per line, half-up integer piastre rounding with remainder reconciliation | **CONFIRMED** | `src/domain/sales/sale-calculator.ts`, tested in `tests/unit/money.test.ts` |
| Shift/drawer | One active shift and one cash drawer per station device | **CONFIRMED** | Migration 002 unique index `idx_shifts_open_device`, `src/application/shifts/shift.service.ts` |
| Void window | Same shift only, requiring manager approval (`SALE_VOID`) | **CONFIRMED** | Enforced in `sale.service.ts`, tested in `tests/integration/pos-core-api.test.ts` & E2E Step 9/10 |
| Document discount | Distributed proportionally across lines via largest-remainder method | **CONFIRMED** | `src/domain/discounts/discount-allocator.ts`, tested in `tests/unit/discount-property.test.ts` |
| Multiple taxes per line | Supported through separated tax definitions and calculation rules | **CONFIRMED** | Migration 002 `item_taxes` table, `src/domain/taxes/tax-calculator.ts` |
| Document number series | Per branch atomic sequence | **CONFIRMED** | Migration 002 `document_sequences` table, `src/infrastructure/repositories/sequence.repository.ts` |
| Host runtime | Background runtime decoupled from UI; UI is an authenticated API client | **CONFIRMED** | `src/host/runtime.ts`, `src/electron/main.ts`, tested in E2E Step 13 & 14 |
| API style and SQLite library | Fastify HTTP API + better-sqlite3 with WAL and synchronous=FULL | **CONFIRMED** | `src/transport/http/server.ts`, `src/infrastructure/database/connection.ts` |
| Station discovery | Manual host IP/port entry with 6-digit pairing code and TLS cert pinning in v1 (mDNS deferred) | **CHANGED** | `src/infrastructure/security/device-pairing.ts`, `src/transport/http/station-client.ts` |
| Fiscal e-Receipt Integration | Unverified schema model & mock adapter; real ETA PKCS#11 hardware signing and live submission deferred | **UNVERIFIED / DEFERRED** | `src/infrastructure/fiscal/eta-receipt.adapter.ts`. Real ETA signing is not implemented. |


---

## 37. Future Cloud Extension

Cloud is outside v1. The architecture must not prevent it: the Application and Domain layers stay transport-independent, and a future remote transport or sync layer is added beside the local one without rewriting business rules.

---

## 38. Architecture Change Policy

If a requirement conflicts with this document: raise it, review it, update this document, then implement. AI tools MUST NOT bypass this process.

---

## 39. Revision History

* **1.2:** Separated Host Runtime from Host UI; made the runtime independent and automatically started with Windows; clarified one API path with HTTP on loopback and HTTPS on LAN; formalized station-local peripheral ownership; clarified fiscal transport wording; updated Host failure/startup rules and non-negotiable rules.
* **1.1:** Added numeric representation, concurrency and single-writer rule, durability settings, safe backup method, TLS pinning and bind-address rules, loopback authentication, idempotency payload checks, outbox, clock-regression handling, module system, printing and Arabic receipts, secrets, localization, logging, licensing constraint, quality gates and Milestone 0, provisional decisions table. Updated the non-negotiable rules.
* **1.0:** Initial architecture decisions.
