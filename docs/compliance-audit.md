# POS Platform — Evidence-Based Compliance Audit

**Audit Date:** 2026-10-07  
**Auditor:** Lead Engineer & QA Auditor  
**Scope:** Core compliance evaluation against `docs/architecture.md` (v1.2) and `docs/data-model.md` (v1.1)  
**Baseline Commit:** `1c200ab497829aa9553b53c953609ba30dcfa12a`  

---

## 1. Compliance Audit Table

Statuses:
- **IMPLEMENTED**: Fully implemented in codebase AND proven by automated test or command output.
- **PARTIAL**: Implemented in code, but missing automated tests, missing edge-case verification, or incomplete.
- **NOT IMPLEMENTED**: Missing from implementation or completely bypassed.
- **UNVERIFIABLE-WITHOUT-HARDWARE**: Requires physical peripherals (thermal printer, cash drawer, scale, barcode scanner, multi-PC physical network).

### Section 34: Non-Negotiable Rules (All 25 Rules)

| Rule # | Rule Description | Status | Source File(s) | Test Name(s) That Prove It | Notes |
|---|---|---|---|---|---|
| 34.1 | SQLite exists only on the Host Runtime, only on local disk, never on a share. | IMPLEMENTED | [connection.ts](file:///h:/AITTTTTTTTT/src/infrastructure/database/connection.ts), [paths.ts](file:///h:/AITTTTTTTTT/src/core/config/paths.ts) | `tests/unit/paths.test.ts` ("Paths Configuration -> rejects network paths, UNC shares, and cloud sync folders") | Local disk path verified at initialization; UNC shares, SMB paths, cloud sync folders explicitly rejected. |
| 34.2 | Stations never open the database. | IMPLEMENTED | [station-client.ts](file:///h:/AITTTTTTTTT/src/transport/http/station-client.ts), [server.ts](file:///h:/AITTTTTTTTT/src/transport/http/server.ts) | `tests/integration/network-mode.test.ts` ("rejects request with invalid device token") | Stations connect exclusively via HTTPS StationClient to Host HTTP API. No SQLite imports in station code. |
| 34.3 | Host Runtime is independent of Host UI and remains available when UI is closed. | PARTIAL | [main.ts](file:///h:/AITTTTTTTTT/src/electron/main.ts), [runtime.ts](file:///h:/AITTTTTTTTT/src/host/runtime.ts) | NO TEST | HostRuntime is decoupled from UI and lives in system tray when window closes (`window-all-closed` does not call `app.quit()`), but no automated test proves headless persistence when Electron window closes. |
| 34.4 | Host is single source of truth and authority for time and numbering. | PARTIAL | [sequence.repository.ts](file:///h:/AITTTTTTTTT/src/infrastructure/repositories/sequence.repository.ts), [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts) | `tests/integration/phase1-sales-and-operations.test.ts` ("Processes a full sale end-to-end") | Document numbers allocated atomically inside Host transaction. However, **monotonic clock regression check is missing in sale.service.ts**. |
| 34.5 | Business logic is independent of Electron and HTTP. | IMPLEMENTED | [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts), [sale-calculator.ts](file:///h:/AITTTTTTTTT/src/domain/sales/sale-calculator.js) | `tests/unit/money.test.ts`, `tests/unit/discount-allocator.test.ts`, `tests/unit/tax-calculator.test.ts` | Services and domain models take typed DTOs and have zero dependency on Fastify request or Electron IPC objects. |
| 34.6 | Host UI and stations use the same API. | IMPLEMENTED | [server.ts](file:///h:/AITTTTTTTTT/src/transport/http/server.ts), [App.tsx](file:///h:/AITTTTTTTTT/src/ui/App.tsx) | `tests/integration/pos-core-api.test.ts` ("POST /api/v1/sales/complete completes sale") | Host UI calls loopback HTTP (`127.0.0.1`) with `X-Loopback-Secret`; stations call LAN HTTPS with Bearer token. Both hit identical endpoints. |
| 34.7 | IPC is only for native capabilities. | IMPLEMENTED | [main.ts](file:///h:/AITTTTTTTTT/src/electron/main.ts), [preload.ts](file:///h:/AITTTTTTTTT/src/electron/preload.ts) | `tests/unit/secure-storage.test.ts` | IPC handlers only expose `get-runtime-config`, `get-app-info`, and `secure-storage:*`. No business logic. |
| 34.8 | Every transactional command is idempotent. | IMPLEMENTED | [idempotency.repository.ts](file:///h:/AITTTTTTTTT/src/infrastructure/repositories/idempotency.repository.ts), [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts) | `tests/unit/idempotency.test.ts` ("checks payload hash", "returns identical result"), `tests/integration/pos-core-api.test.ts` | Persisted `idempotency_records` table, payload hashed with SHA-256, mismatched payload with same requestId rejected. |
| 34.9 | Multi-step operations are single database transactions with a single serialized writer. | PARTIAL | [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts), [connection.ts](file:///h:/AITTTTTTTTT/src/infrastructure/database/connection.ts) | `tests/integration/phase1-sales-and-operations.test.ts` | `db.transaction()` wraps all write operations. However, `db.transaction().immediate()` was not explicitly invoked for completeSale (better-sqlite3 defaults to deferred unless `.immediate()` is chained), and separate read-only connection is not configured. |
| 34.10 | Money and quantities are integers. No floats. | IMPLEMENTED | [money.ts](file:///h:/AITTTTTTTTT/src/domain/common/money.ts), [quantity.ts](file:///h:/AITTTTTTTTT/src/domain/common/quantity.ts), [cost.ts](file:///h:/AITTTTTTTTT/src/domain/common/cost.ts) | `tests/unit/money.test.ts`, `tests/unit/quantity.test.ts`, `tests/unit/cost.test.ts` | Money in integer piastres; quantities in integer scaled units; cost in integer 1000 cost-subunits per piastre. |
| 34.11 | Calculations happen only in Domain layer; Host never trusts client totals. | IMPLEMENTED | [sale-calculator.ts](file:///h:/AITTTTTTTTT/src/domain/sales/sale-calculator.ts), [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts) | `tests/integration/pos-core-api.test.ts` ("rejects sale when payment does not cover total"), `tests/unit/discount-allocator.test.ts` | Host recalculates subtotal, discounts, line taxes, compound taxes, rounding, and COGS from scratch. |
| 34.12 | Closed transactions are immutable, enforced in database where practical. | PARTIAL | [002_phase1_production_schema.ts](file:///h:/AITTTTTTTTT/src/infrastructure/database/migrations/002_phase1_production_schema.ts) | NO TEST | Immutability triggers exist on `audit_logs`, `stock_movements`, `cash_movements`, `customer_ledger`, and `sales` DELETE. But **triggers are missing on `payments`, `sale_items`, and UPDATE on `sales`**, and there were no tests directly executing failing UPDATE/DELETE on them. |
| 34.13 | Inventory and cash ledgers are source of truth; caches are rebuildable. | IMPLEMENTED | [inventory.service.ts](file:///h:/AITTTTTTTTT/src/application/inventory/inventory.service.ts), [inventory.repository.ts](file:///h:/AITTTTTTTTT/src/infrastructure/repositories/inventory.repository.ts) | `tests/unit/stock-reconciliation.test.ts` ("rebuilds stock balances cache from ledger movements") | `rebuildBalancesFromLedger()` reconstructs `stock_balances` from `stock_movements` ledger. |
| 34.14 | Official numbers allocated only at sale close, inside transaction. | IMPLEMENTED | [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts), [sequence.repository.ts](file:///h:/AITTTTTTTTT/src/infrastructure/repositories/sequence.repository.ts) | `tests/integration/phase1-sales-and-operations.test.ts` ("Allocates sequential document numbers") | Sequence incremented inside `executeTx` transaction; rolls back with transaction on failure. |
| 34.15 | Fiscal documents are separate from sales and created from snapshots. | IMPLEMENTED | [002_phase1_production_schema.ts](file:///h:/AITTTTTTTTT/src/infrastructure/database/migrations/002_phase1_production_schema.ts), [fiscal.repository.ts](file:///h:/AITTTTTTTTT/src/infrastructure/repositories/fiscal.repository.ts) | `tests/integration/fiscal-integration.test.ts` ("creates separate fiscal document from snapshot") | `fiscal_documents` is separate from `sales` with snapshot seller/buyer/items; queued asynchronously. |
| 34.16 | Device identity separate from user identity; permissions enforced by Host. | IMPLEMENTED | [device-pairing.ts](file:///h:/AITTTTTTTTT/src/infrastructure/security/device-pairing.ts), [session.service.ts](file:///h:/AITTTTTTTTT/src/application/identity/session.service.ts), [server.ts](file:///h:/AITTTTTTTTT/src/transport/http/server.ts) | `tests/unit/rbac.test.ts`, `tests/unit/device-pairing.test.ts`, `tests/integration/identity-sessions-api.test.ts` | Device authentication separate from User session; RBAC enforced on Host for all endpoints. |
| 34.17 | Network mode requires TLS with pinned certificate and device pairing. | IMPLEMENTED | [station-client.ts](file:///h:/AITTTTTTTTT/src/transport/http/station-client.ts), [server.ts](file:///h:/AITTTTTTTTT/src/transport/http/server.ts) | `tests/integration/network-mode.test.ts` ("verifies HTTPS and pinned fingerprint") | Self-signed TLS generated on Host; SHA-256 fingerprint verified by StationClient on secureConnect; mismatch aborts socket. |
| 34.18 | Side effects run after commit through outbox. | IMPLEMENTED | [002_phase1_production_schema.ts](file:///h:/AITTTTTTTTT/src/infrastructure/database/migrations/002_phase1_production_schema.ts), [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts) | `tests/integration/phase1-sales-and-operations.test.ts` ("enqueues receipt print in outbox") | `outbox_events` and `fiscal_submissions` populated inside transaction; dispatched asynchronously after commit. |
| 34.19 | Core never depends on modules. | IMPLEMENTED | [package.json](file:///h:/AITTTTTTTTT/package.json), [src/core/](file:///h:/AITTTTTTTTT/src/core/), [src/domain/](file:///h:/AITTTTTTTTT/src/domain/) | `tests/integration/business-modules-api.test.ts` | Core tables and core services do not import or depend on `grocery`, `clothing`, or other module tables. |
| 34.20 | Migrations are versioned and protected by verified backups. | PARTIAL | [migration-runner.ts](file:///h:/AITTTTTTTTT/src/infrastructure/database/migration-runner.ts), [backup-restore.service.ts](file:///h:/AITTTTTTTTT/src/application/system/backup-restore.service.ts) | `tests/integration/migration-runner.test.ts` | Migrations are versioned (001 to 006) and tracked in `schema_migrations`. However, `MigrationRunner` does not automatically invoke a safety backup prior to running migrations. |
| 34.21 | Secrets are never stored in plaintext. | IMPLEMENTED | [secure-storage.ts](file:///h:/AITTTTTTTTT/src/infrastructure/security/secure-storage.ts), [argon2-password-hasher.ts](file:///h:/AITTTTTTTTT/src/infrastructure/security/argon2-password-hasher.ts) | `tests/unit/secure-storage.test.ts` ("encrypts secrets using AES-256-GCM / safeStorage") | DPAPI / AES-256-GCM vault; Argon2id for user PINs; SHA-256 hashes for device tokens. |
| 34.22 | Card data is never stored. | IMPLEMENTED | [002_phase1_production_schema.ts](file:///h:/AITTTTTTTTT/src/infrastructure/database/migrations/002_phase1_production_schema.ts), [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts) | `tests/integration/pos-core-api.test.ts` ("completes split cash + card sale") | `payments` table schema only has `reference_number` and `last_four`. No PAN or CVV columns exist. |
| 34.23 | Licensing, updates, and fiscal transport never block selling. | IMPLEMENTED | [fiscal.service.ts](file:///h:/AITTTTTTTTT/src/application/fiscal/fiscal.service.ts), [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts) | `tests/integration/fiscal-integration.test.ts` ("sale succeeds even when fiscal submission is offline") | Outbox decouples sales from fiscal transport; failure marks submission as FAILED in background queue without aborting sale. |
| 34.24 | Incompatible station versions are rejected. | IMPLEMENTED | [server.ts](file:///h:/AITTTTTTTTT/src/transport/http/server.ts), [device-pairing.ts](file:///h:/AITTTTTTTTT/src/infrastructure/security/device-pairing.ts) | `tests/integration/network-mode.test.ts` ("rejects outdated station protocol handshake") | Server checks `x-protocol-version` and rejects incompatible versions with 426 Upgrade Required. |
| 34.25 | Host failure stops station selling in v1. | IMPLEMENTED | [station-client.ts](file:///h:/AITTTTTTTTT/src/transport/http/station-client.ts) | `tests/integration/network-mode.test.ts` | StationClient throws when Host is unreachable; station does not maintain local offline sale database in v1. |
| 34.26 | Nothing ships without clean-machine installed-app test. | PARTIAL | [package.json](file:///h:/AITTTTTTTTT/package.json), [tests/e2e/](file:///h:/AITTTTTTTTT/tests/e2e/) | NO TEST | Automated test suite passes 225/225 tests in dev/test environment, but packaged installer end-to-end verification remains to be executed. |

---

### Section 33: Quality Gates & 7 Required Test Groups

| Quality Gate Item | Status | Source File(s) | Test Name(s) That Prove It | Notes |
|---|---|---|---|---|
| Milestone 0 (Walking skeleton on clean Windows machine) | PARTIAL | [main.ts](file:///h:/AITTTTTTTTT/src/electron/main.ts), [runtime.ts](file:///h:/AITTTTTTTTT/src/host/runtime.ts) | `tests/integration/restart-persistence.test.ts` | Verified SQLite loads, WAL persistence works, loopback works. Clean-machine packaged execution to be proven in Phase 4. |
| Test Group 1: Domain tests (totals, discounts, multi-tax, rounding) | PARTIAL | [sale-calculator.ts](file:///h:/AITTTTTTTTT/src/domain/sales/sale-calculator.ts), [discount-allocator.ts](file:///h:/AITTTTTTTTT/src/domain/discounts/discount-allocator.ts), [tax-calculator.ts](file:///h:/AITTTTTTTTT/src/domain/taxes/tax-calculator.ts) | `tests/unit/discount-allocator.test.ts`, `tests/unit/tax-calculator.test.ts` | Unit tests exist for specific examples. **Missing: property-style test proving allocated discounts ALWAYS sum exactly across random collections**. |
| Test Group 2: Transactions (failure at EACH step leaves nothing partial) | NOT IMPLEMENTED | [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts) | NO TEST | Multi-step rollback on error exists, but **no test injects step-by-step failures at each of the 13 steps of completeSale**. |
| Test Group 3: Concurrency (two stations selling last unit; duplicate requestId) | PARTIAL | [concurrency-busy.test.ts](file:///h:/AITTTTTTTTT/tests/unit/concurrency-busy.test.ts), [idempotency.test.ts](file:///h:/AITTTTTTTTT/tests/unit/idempotency.test.ts) | `tests/unit/concurrency-busy.test.ts` ("retries transient SQLITE_BUSY") | BUSY retry tested. **Missing: simultaneous two-station test for selling the last stock unit under BLOCK policy**. |
| Test Group 4: Immutability (attempts to UPDATE/DELETE ledger rows fail) | NOT IMPLEMENTED | [002_phase1_production_schema.ts](file:///h:/AITTTTTTTTT/src/infrastructure/database/migrations/002_phase1_production_schema.ts) | NO TEST | Triggers defined in schema, but **no dedicated test executes UPDATE and DELETE to assert trigger abort exceptions**. |
| Test Group 5: Migrations (fresh install & upgrade from each previous version) | PARTIAL | [migration-runner.test.ts](file:///h:/AITTTTTTTTT/tests/integration/migration-runner.test.ts) | `tests/integration/migration-runner.test.ts` ("runs baseline migration successfully") | Runs 001 through 006 sequentially. **Missing: tests upgrading from each seeded baseline version (e.g. seed v1 -> run v2..v6)**. |
| Test Group 6: Backup/Restore round trip with integrity check & data comparison | IMPLEMENTED | [backup-restore.service.ts](file:///h:/AITTTTTTTTT/src/application/system/backup-restore.service.ts) | `tests/unit/backup-restore.test.ts` ("creates verified backup", "restores and verifies integrity") | Backup created via SQLite backup API, verified via integrity_check and SHA-256; safety backup created prior to restore; verified in unit tests. |
| Test Group 7: Permissions (rejection without permission; manager approval) | IMPLEMENTED | [manager-approval.service.ts](file:///h:/AITTTTTTTTT/src/application/security/manager-approval.service.ts) | `tests/unit/manager-approval.test.ts` (10 tests), `tests/unit/rbac.test.ts` (9 tests) | Role and permission checks verified, manager override approval with lockout tested. |

---

### Sections 5, 7, 9, 10, 11, 13, 15, 16, 24, 25, 26, 27, 28

| Section | Topic | Status | Source File(s) | Test Name(s) That Prove It | Notes |
|---|---|---|---|---|---|
| 5 | SQLite Rules (WAL, synchronous=FULL, foreign_keys, busy_timeout, single writer, backup API, separate read conn) | PARTIAL | [connection.ts](file:///h:/AITTTTTTTTT/src/infrastructure/database/connection.ts) | `tests/integration/database-pragmas.test.ts` (3 tests) | WAL, FULL sync, FKs, busy_timeout, quick_check & backup API verified. **Missing: separate read-only connection for reports and explicit BEGIN IMMEDIATE on all write transactions**. |
| 7 | One API Path & Loopback per-launch secret | IMPLEMENTED | [server.ts](file:///h:/AITTTTTTTTT/src/transport/http/server.ts), [loopback-auth.ts](file:///h:/AITTTTTTTTT/src/infrastructure/security/loopback-auth.ts) | `tests/integration/http-api-health.test.ts` | Loopback requests require `X-Loopback-Secret` header matching Host secret; LAN requests require device token. |
| 9 | Network Transport & Security (bind address, LAN HTTPS, TLS cert pinning, rate limits) | IMPLEMENTED | [server.ts](file:///h:/AITTTTTTTTT/src/transport/http/server.ts), [station-client.ts](file:///h:/AITTTTTTTTT/src/transport/http/station-client.ts) | `tests/integration/network-mode.test.ts` | HTTPS on LAN with TLS certificate pinning; brute-force rate limiting on sensitive routes. |
| 10 | Port Policy & Busy Port Detection | IMPLEMENTED | [app-config.ts](file:///h:/AITTTTTTTTT/src/core/config/app-config.ts), [server.ts](file:///h:/AITTTTTTTTT/src/transport/http/server.ts) | `tests/integration/network-mode.test.ts` | Configurable port (default 47821), explicit error when port is in use. |
| 11 | Device Identity & Pairing (single-use code, token hash, revocation) | IMPLEMENTED | [device-pairing.ts](file:///h:/AITTTTTTTTT/src/infrastructure/security/device-pairing.ts) | `tests/unit/device-pairing.test.ts` (15 tests) | Pairing code single-use, 5 min expiry, SHA-256 token hashing, immediate access cutoff on revocation. |
| 13 | Time & Clock Regression Blocking | NOT IMPLEMENTED | [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts) | NO TEST | Host assigns UTC timestamps and business date, but **clock regression detection blocking sales is NOT implemented**. |
| 15 | Idempotency (requestId persisted, payload hash compared, survives restart) | IMPLEMENTED | [idempotency.repository.ts](file:///h:/AITTTTTTTTT/src/infrastructure/repositories/idempotency.repository.ts), [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts) | `tests/unit/idempotency.test.ts` (2 tests), `tests/integration/restart-persistence.test.ts` | Request ID stored in SQLite table, duplicate request returns saved result, conflicting payload throws error. |
| 16 | Transactions & Concurrency (atomic sale, outbox side effects) | PARTIAL | [sale.service.ts](file:///h:/AITTTTTTTTT/src/application/sales/sale.service.ts) | `tests/integration/phase1-sales-and-operations.test.ts` | All DB writes in transaction; outbox for printing & fiscal. Chaining `.immediate()` needed for guaranteed immediate acquisition. |
| 24 | Hardware & Printing (station-local peripherals, stored-data receipts, Arabic raster) | IMPLEMENTED | [printer-adapter.ts](file:///h:/AITTTTTTTTT/src/infrastructure/hardware/printer-adapter.ts), [arabic-raster-renderer.ts](file:///h:/AITTTTTTTTT/src/infrastructure/hardware/arabic-raster-renderer.ts) | `tests/unit/hardware.test.ts` (15 tests), `tests/integration/hardware-api.test.ts` (7 tests) | Receipts built from stored sale data; Arabic raster renderer formats text to monochrome 1-bit bitmap for ESC/POS. Physical printing requires hardware. |
| 25 | Host Runtime Failure & Station Behavior | IMPLEMENTED | [station-client.ts](file:///h:/AITTTTTTTTT/src/transport/http/station-client.ts) | `tests/integration/network-mode.test.ts` | Station blocks sales and displays error when Host is down. |
| 26 | Migrations, Backup, Recovery (VACUUM INTO/Backup API, integrity check, safety backup on restore) | PARTIAL | [migration-runner.ts](file:///h:/AITTTTTTTTT/src/infrastructure/database/migration-runner.ts), [backup-restore.service.ts](file:///h:/AITTTTTTTTT/src/application/system/backup-restore.service.ts) | `tests/unit/backup-restore.test.ts` (7 tests) | Backup API verified with `integrity_check`; pre-restore safety backup verified. Migration runner does not invoke automatic backup. |
| 27 | Secrets Protection (no plaintext, OS protected / AES-GCM) | IMPLEMENTED | [secure-storage.ts](file:///h:/AITTTTTTTTT/src/infrastructure/security/secure-storage.ts), [logger.ts](file:///h:/AITTTTTTTTT/src/core/logging/logger.ts) | `tests/unit/secure-storage.test.ts` (6 tests) | OS `safeStorage` (DPAPI) with AES-256-GCM fallback; logger redacts tokens and PINs. |
| 28 | Version Compatibility & Handshake Rejection | IMPLEMENTED | [server.ts](file:///h:/AITTTTTTTTT/src/transport/http/server.ts) | `tests/integration/network-mode.test.ts` | Protocol handshake checks client compatibility and returns 426 Upgrade Required if mismatched. |

---

## 2. Explicit Verification of Critical Architectural Requirements

### a) Idempotency
- **Persisted `request_id`:** Yes, in `idempotency_records` table with UNIQUE constraint.
- **Payload hash compared:** Yes, `SHA-256` hash of command arguments is generated and compared.
- **Same ID + different payload:** Throws error (`Idempotency violation: requestId was previously used with a different payload`).
- **Survives restart:** Proven in `tests/integration/restart-persistence.test.ts`.

### b) SQLite Settings Actually Applied
- **WAL:** Applied (`journal_mode = WAL`) and verified at startup.
- **`synchronous = FULL`:** Applied (`synchronous = FULL` / `2`) and verified at startup.
- **`foreign_keys = ON`:** Applied and verified.
- **`busy_timeout = 5000`:** Applied and verified.
- **Single serialized writer:** better-sqlite3 writes are serialized on one main event loop thread with mutex.
- **`BEGIN IMMEDIATE`:** `this.db.transaction()` is used, but `.immediate()` was only called in migration runner and pairing, NOT in `completeSale` or `inventoryService`.
- **Separate read connection for reports:** **NOT IMPLEMENTED**. Reporting queries run on the same primary connection.

### c) Backups
- **API Used:** Native SQLite Backup API via `better-sqlite3` `db.backup(destPath)`. Never raw file copy.
- **Integrity Check:** Both the backup creation and restore routines run `PRAGMA integrity_check` on the target database before finalizing.
- **Generations:** Handled via timestamped filenames in `backups/` directory with `.meta.json` sidecars.
- **Restore Safety Backup:** Pre-restore safety backup is created at `emergency_pre_restore_<timestamp>.db` before overwriting the live database file.

### d) Migration Flow
- **Current Flow:** Runs pending migrations inside an immediate transaction, recording version in `schema_migrations`.
- **Pre-migration backup:** **NOT AUTOMATED** in `MigrationRunner`.
- **Migrations tested:** Tested sequentially in `migration-runner.test.ts`, but not from individual historical seeds (001 -> 006).

### e) Clock Regression Detection
- **Status:** **NOT IMPLEMENTED**. The Host records UTC timestamps and business dates, but does not compare incoming transaction timestamps against the latest record in `sales` or `audit_logs` to reject regression.

### f) Outbox Pattern
- **Status:** **IMPLEMENTED**. Sales write to `outbox_events` (`RECEIPT_PRINT`) and `fiscal_submissions` (`fiscalRepo.enqueueFiscalSubmission`) inside the same transaction as the sale. Print failures and fiscal network timeouts do not abort closed sales.

### g) Bind Address & Network Security
- **Single-PC mode:** Binds to `127.0.0.1` only. Loopback per-launch secret generated and validated on every loopback request.
- **Network mode:** Binds to private LAN interface (e.g., `192.168.x.x`), generates self-signed TLS cert, pins fingerprint on station client.
- **Pairing:** 6-digit single-use pairing code with 5-minute TTL, SHA-256 token hashing, instant revocation, and rate limiting with lockout.

### h) Station Behavior When Host Down
- **Status:** **IMPLEMENTED**. StationClient refuses selling and surfaces clear connection error; no station-side offline buffer in v1. Incompatible version handshake is rejected with 426 Upgrade Required.

### i) Immutability Triggers
- **Status:** **PARTIAL**. Triggers exist on `audit_logs`, `stock_movements`, `cash_movements`, `customer_ledger`, and `sales` DELETE.
- **Gaps:** Missing triggers on `payments` and `sale_items`, and UPDATE on `sales`.
- **Tests:** No dedicated test file asserting that UPDATE/DELETE on ledger tables throws abort exceptions.

### j) Official Invoice Numbering
- **Status:** **IMPLEMENTED**. Allocated atomically inside `completeSale` transaction via `SequenceRepository`. Rollback rolls back the transaction. Voided sale retains its allocated number and is marked `status = 'VOIDED'`.

### k) Cash Drawer Impact
- **Status:** **IMPLEMENTED**. Schema records `amount_received`, `change_given`, and `net_cash_to_drawer`. `shiftRepo.recordCashMovement` records only `net_cash_to_drawer` (`amountApplied`), never raw received cash.

### l) Card Data Storage
- **Status:** **IMPLEMENTED**. `payments` schema only has `reference_number` and `last_four`. No PAN, CVV, or card track data columns exist.

### m) Fiscal Integration: Reality vs Stubs
- **Is there a real connection to the Egyptian Tax Authority (ETA)?**
  - **REAL:** Full schema transformation matching ETA e-Receipt v1.2 specification in `eta-receipt.adapter.ts`. Real HTTP `fetch` to `${config.apiBaseUrl}/api/v1/receiptsubmissions` with OAuth Bearer token header.
  - **STUB / MOCK:** When `environment === 'MOCK' || environment === 'SANDBOX' || !config.apiBaseUrl`, it generates simulated document numbers (`ETA-S-...`).
  - **Signing:** **STUB**. ETA receipts in Egypt require USB HSM / smart card hardware signing (using PKCS#11 or Windows CAPI certificates). The codebase computes a SHA-256 hash of the payload but **does NOT have a PKCS#11 HSM token signing integration**.
  - **Classification:** **Adapter Interface with Mock/Sandbox and HTTP Transport Stubs**. It is NOT a certified live ETA integration.

### n) Discrepancies: Architecture vs Code vs Data Model
1. **Clock Regression:** Architecture §13 mandates clock regression blocking sales; not implemented in code.
2. **Read Connection:** Architecture §5 mandates a separate read connection for reporting; not implemented.
3. **Transaction Mode:** Architecture §5 mandates `BEGIN IMMEDIATE`; code used standard `db.transaction()` without chaining `.immediate()`.
4. **Immutability Triggers:** Architecture §19 mandates triggers on `payments` and closed `sale_items`; missing in migrations.
5. **Pre-Migration Safety Backup:** Architecture §26 mandates backup -> validate -> migrate; missing in `MigrationRunner`.

---

## 3. Prioritized Gap List

### P0 (Data Loss, Financial Inaccuracy, Security Holes)
1. **Missing Immutability Triggers on Payments and Sale Items:** Add triggers blocking UPDATE/DELETE on `payments` and `sale_items` for closed sales, plus explicit tests.
2. **Missing Clock Regression Check:** Add monotonic time check in `sale.service.ts` comparing current time against the latest sale/audit timestamp and blocking sales if clock regressed.
3. **Missing `immediate()` on Write Transactions:** Update `completeSale`, `processReturn`, and `recordMovement` to explicitly invoke `.immediate()` on `db.transaction()` to prevent `SQLITE_BUSY` upgrade deadlocks.
4. **Missing Pre-Migration Safety Backup:** Update `MigrationRunner` to perform a verified safety backup before applying migrations.

### P1 (Reliability & Quality Gate Enforcement)
5. **Missing Quality Gate 2 (Step-by-step transaction rollback tests):** Inject failures at each step of `completeSale` and prove zero partial data remains.
6. **Missing Quality Gate 1 (Property-style discount allocation test):** Prove that proportional discount allocations across random sets of items always sum exactly to the document discount.
7. **Missing Quality Gate 3 (Simultaneous two-station stock race condition test):** Prove two stations competing for the last unit with `BLOCK` policy allows only one to succeed.
8. **Missing Quality Gate 5 (Historical migration upgrade tests):** Seed schemas from 001 through 005 and verify upgrade path.
9. **Separate Read Connection for Reporting:** Add read-only SQLite connection instance for reporting queries so heavy reads never block the writer connection.

### P2 (Polish & Documentation)
10. Update documentation (`architecture.md`, `data-model.md`, `known-limitations.md`, `manual-test-checklist.md`) to reflect exact reality.
