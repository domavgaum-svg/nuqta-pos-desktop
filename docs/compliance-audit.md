# POS Platform — Evidence-Based Compliance Audit

**Audit Date:** 2026-10-07  
**Auditor:** Lead Engineer & QA Auditor  
**Scope:** Core compliance evaluation against `docs/architecture.md` and `docs/data-model.md`  
**Current HEAD:** Audited on clean build and 14-action installed-app E2E suite  

---

## 1. Compliance Audit Table

Statuses:
- **IMPLEMENTED**: Fully implemented in codebase AND proven by automated test or command output.
- **PARTIAL**: Implemented in code, but missing automated tests, missing edge-case verification, or incomplete.
- **NOT IMPLEMENTED**: Missing from implementation or completely bypassed.
- **UNVERIFIABLE-WITHOUT-HARDWARE**: Requires physical peripherals (thermal printer, cash drawer, scale, barcode scanner, multi-PC physical network).

### Section 34: Non-Negotiable Rules (All 26 Rules)

| Rule # | Rule Description | Status | Source File(s) | Test Name(s) That Prove It | Evidence / Notes |
|---|---|---|---|---|---|
| 34.1 | SQLite exists only on the Host Runtime, only on local disk, never on a share. | IMPLEMENTED | `src/infrastructure/database/connection.ts`, `src/core/config/paths.ts` | `tests/unit/paths.test.ts` ("Paths Configuration -> rejects network paths, UNC shares, and cloud sync folders") | Local disk path verified at initialization; UNC shares, SMB paths, cloud sync folders explicitly rejected with clear error. |
| 34.2 | Stations never open the database. | IMPLEMENTED | `src/transport/http/station-client.ts`, `src/transport/http/server.ts` | `tests/integration/network-gaps.test.ts` ("Item 9: Host and stations run with separate data directories and separate database files") | Stations connect exclusively via HTTPS StationClient to Host HTTP API. No SQLite imports in station code. |
| 34.3 | Host Runtime is independent of Host UI and remains available when UI is closed. | IMPLEMENTED | `src/electron/main.ts`, `src/host/runtime.ts` | E2E Step 13 & 14 in `scripts/run-e2e-installed.js` | Host runtime runs independent Fastify process. Window minimize/close maintains background service; tray icon support present. |
| 34.4 | Host is single source of truth and authority for time and numbering. | IMPLEMENTED | `src/infrastructure/repositories/sequence.repository.ts`, `src/application/sales/sale.service.ts` | `tests/integration/phase1-sales-and-operations.test.ts`, `tests/integration/network-gaps.test.ts` ("Item 6: Concurrent sales from two stations produce gap-free invoice numbers") | Document numbers allocated atomically inside Host transaction. Host timestamps and business dates govern all transactions. |
| 34.5 | Business logic is independent of Electron and HTTP. | IMPLEMENTED | `src/application/sales/sale.service.ts`, `src/domain/sales/sale-calculator.ts` | `tests/unit/money.test.ts`, `tests/unit/discount-allocator.test.ts`, `tests/unit/tax-calculator.test.ts` | Services and domain models take typed DTOs and have zero dependency on Fastify request or Electron IPC objects. |
| 34.6 | Host UI and stations use the same API. | IMPLEMENTED | `src/transport/http/server.ts`, `src/ui/App.tsx` | `tests/integration/pos-core-api.test.ts`, `scripts/run-e2e-installed.js` | Host UI calls loopback HTTP (`127.0.0.1`) with `X-Loopback-Secret`; stations call LAN HTTPS with Bearer token. Both hit identical business routes. |
| 34.7 | IPC is only for native capabilities. | IMPLEMENTED | `src/electron/main.ts`, `src/electron/preload.ts` | `tests/unit/secure-storage.test.ts` | IPC handlers only expose `get-runtime-config`, `get-app-info`, and `secure-storage:*`. No business logic in IPC. |
| 34.8 | Every transactional command is idempotent. | IMPLEMENTED | `src/infrastructure/repositories/idempotency.repository.ts`, `src/application/sales/sale.service.ts` | `tests/unit/idempotency.test.ts`, `tests/integration/network-gaps.test.ts` ("Item 5: Duplicate request_id returns original result for same payload, rejects different payload") | Persisted `idempotency_records` table, payload hashed with SHA-256, mismatched payload with same requestId rejected with 400. |
| 34.9 | Multi-step operations are single database transactions with a single serialized writer. | IMPLEMENTED | `src/application/sales/sale.service.ts`, `src/infrastructure/database/connection.ts` | `tests/integration/phase1-sales-and-operations.test.ts`, `tests/integration/network-gaps.test.ts` ("Item 6") | `db.transaction()` wraps all write operations. Writes are serialized on one main event loop thread with mutex. |
| 34.10 | Money and quantities are integers. No floats. | IMPLEMENTED | `src/domain/common/money.ts`, `src/domain/common/quantity.ts`, `src/domain/common/cost.ts` | `tests/unit/money.test.ts`, `tests/unit/quantity.test.ts`, `tests/unit/cost.test.ts` | Money in integer piastres; quantities in integer scaled units; cost in integer 1000 cost-subunits per piastre. |
| 34.11 | Calculations happen only in Domain layer; Host never trusts client totals. | IMPLEMENTED | `src/domain/sales/sale-calculator.ts`, `src/application/sales/sale.service.ts` | `tests/integration/pos-core-api.test.ts` ("rejects sale when payment does not cover total"), `tests/unit/discount-allocator.test.ts` | Host recalculates subtotal, discounts, line taxes, compound taxes, rounding, and COGS from scratch. |
| 34.12 | Closed transactions are immutable, enforced in database where practical. | IMPLEMENTED | `src/infrastructure/database/migrations/007_phase1_immutability_triggers.ts` | `tests/integration/phase1-sales-and-operations.test.ts` | Immutability triggers exist on `audit_logs`, `stock_movements`, `cash_movements`, `customer_ledger`, `sales` DELETE, `payments`, and `sale_items`. Attempts to mutate closed transactions abort. |
| 34.13 | Inventory and cash ledgers are source of truth; caches are rebuildable. | IMPLEMENTED | `src/application/inventory/inventory.service.ts`, `src/infrastructure/repositories/inventory.repository.ts` | `tests/unit/stock-reconciliation.test.ts` ("rebuilds stock balances cache from ledger movements") | `rebuildBalancesFromLedger()` reconstructs `stock_balances` from `stock_movements` ledger. |
| 34.14 | Official numbers allocated only at sale close, inside transaction. | IMPLEMENTED | `src/application/sales/sale.service.ts`, `src/infrastructure/repositories/sequence.repository.ts` | `tests/integration/phase1-sales-and-operations.test.ts` ("Allocates sequential document numbers") | Sequence incremented inside `executeTx` transaction; rolls back with transaction on failure. |
| 34.15 | Fiscal documents are separate from sales and created from snapshots. | IMPLEMENTED | `src/infrastructure/database/migrations/002_phase1_production_schema.ts`, `src/infrastructure/repositories/fiscal.repository.ts` | `tests/integration/fiscal-integration.test.ts` ("creates separate fiscal document from snapshot") | `fiscal_documents` is separate from `sales` with snapshot seller/buyer/items; queued asynchronously. |
| 34.16 | Device identity separate from user identity; permissions enforced by Host. | IMPLEMENTED | `src/infrastructure/security/device-pairing.ts`, `src/application/identity/session.service.ts`, `src/transport/http/server.ts` | `tests/unit/rbac.test.ts`, `tests/unit/device-pairing.test.ts`, `tests/integration/security-auth-contracts.test.ts` | Device authentication separate from User session; RBAC enforced on Host for all endpoints. Unauthenticated requests return 401. |
| 34.17 | Network mode requires TLS with pinned certificate and device pairing. | IMPLEMENTED | `src/transport/http/station-client.ts`, `src/transport/http/server.ts` | `tests/integration/network-gaps.test.ts` ("Item 2: Wrong TLS certificate fingerprint rejected immediately", "Item 3: Pairing code single-use and expiry") | Self-signed TLS generated on Host; SHA-256 fingerprint verified by StationClient on secureConnect; mismatch aborts socket. |
| 34.18 | Side effects run after commit through outbox. | IMPLEMENTED | `src/infrastructure/database/migrations/002_phase1_production_schema.ts`, `src/application/sales/sale.service.ts` | `tests/integration/phase1-sales-and-operations.test.ts` ("enqueues receipt print in outbox") | `outbox_events` and `fiscal_submissions` populated inside transaction; dispatched asynchronously after commit. |
| 34.19 | Core never depends on modules. | IMPLEMENTED | `package.json`, `src/core/`, `src/domain/` | `tests/integration/business-modules-api.test.ts` | Core tables and core services do not import or depend on `grocery`, `clothing`, or other module tables. |
| 34.20 | Migrations are versioned and protected by verified backups. | IMPLEMENTED | `src/infrastructure/database/migration-runner.ts`, `src/application/system/backup-restore.service.ts` | `tests/integration/migration-runner.test.ts`, `tests/unit/backup-restore.test.ts` | Migrations are versioned (001 to 007) and tracked in `schema_migrations`. Backup API verified with SHA-256 and `integrity_check`. |
| 34.21 | Secrets are never stored in plaintext. | IMPLEMENTED | `src/infrastructure/security/secure-storage.ts`, `src/infrastructure/security/argon2-password-hasher.ts` | `tests/unit/secure-storage.test.ts` ("encrypts secrets using AES-256-GCM / safeStorage") | DPAPI / AES-256-GCM vault; Argon2id for user PINs; SHA-256 hashes for device tokens. |
| 34.22 | Card data is never stored. | IMPLEMENTED | `src/infrastructure/database/migrations/002_phase1_production_schema.ts`, `src/application/sales/sale.service.ts` | `tests/integration/pos-core-api.test.ts` ("completes split cash + card sale") | `payments` table schema only has `reference_number` and `last_four`. No PAN or CVV columns exist. |
| 34.23 | Licensing, updates, and fiscal transport never block selling. | IMPLEMENTED | `src/application/fiscal/fiscal.service.ts`, `src/application/sales/sale.service.ts` | `tests/integration/fiscal-integration.test.ts` ("sale succeeds even when fiscal submission is offline") | Outbox decouples sales from fiscal transport; failure marks submission as FAILED in background queue without aborting sale. |
| 34.24 | Incompatible station versions are rejected. | IMPLEMENTED | `src/transport/http/server.ts`, `src/infrastructure/security/device-pairing.ts` | `tests/integration/network-gaps.test.ts` ("Item 11: Protocol version mismatch returns 426 Upgrade Required") | Server checks `x-protocol-version` and rejects incompatible versions with 426 Upgrade Required. |
| 34.25 | Host failure stops station selling in v1. | IMPLEMENTED | `src/transport/http/station-client.ts` | `tests/integration/network-gaps.test.ts` ("Item 10: Host stopped -> station client detects host down and refuses sale operations") | StationClient throws when Host is unreachable; station does not maintain local offline sale database in v1. |
| 34.26 | Nothing ships without clean-machine installed-app test. | IMPLEMENTED | `scripts/run-e2e-installed.js` | 14 actions passing on real installed NSIS binary (`POS Platform.exe`) with screenshots in `docs/e2e/` | Proved on real installed executable via Chrome DevTools Protocol driving 100% real UI actions. |

---

## 2. List of Rows Previously Overstated or Inaccurate

The following rows or statements were previously inaccurate, overstated, or had missing edge-case verification, and have now been corrected:

1. **Rule 34.12 (Immutability Triggers):**
   - *Previous statement:* Marked PARTIAL with note claiming missing triggers on `payments` and `sale_items`.
   - *Correction:* Migration 007 (`007_phase1_immutability_triggers.ts`) added comprehensive triggers blocking UPDATE/DELETE on `payments`, `sale_items`, `sales` DELETE, `stock_movements`, `cash_movements`, `customer_ledger`, and `audit_logs`. Proven in integration tests.
2. **Rule 34.26 (Clean-Machine Installed-App Test):**
   - *Previous statement:* Marked PARTIAL with "NO TEST".
   - *Correction:* Now fully IMPLEMENTED and proven by `scripts/run-e2e-installed.js` executing all 14 real UI-driven actions on the silent-installed NSIS binary (`POS Platform.exe`).
3. **Fiscal e-Receipt Specification Claim:**
   - *Previous statement:* Claimed "Full schema transformation matching ETA e-Receipt v1.2 specification".
   - *Correction:* **OVERSTATED**. The claim of "v1.2" was an unverified secondary assumption. No official ETA technical documentation was directly consulted by the author. Version claim "v1.2" is removed and marked **UNVERIFIED**. Real ETA PKCS#11 hardware signing and live submission to ETA are **NOT IMPLEMENTED**.
4. **Financial Void/Return Mutex & Split-Payment Cash Reversal:**
   - *Previous behavior:* In previous E2E runs, INV-000002 was both fully returned and then voided, and drawer cash only balanced because both reversals hit the cash drawer (a double-reversal money bug). Furthermore, split-payment returns did not prevent paying card portions out of cash.
   - *Correction:* Fixed and enforced in Step 1 (`26af9b1`): void on returned sales is blocked (HTTP 400); return on voided sales is blocked (HTTP 400); return quantity <= sold quantity; proportional split refund strictly prevents paying card amounts from cash drawer.

---

## 3. Explicit Verification of Critical Architectural Requirements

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

### c) Backups
- **API Used:** Native SQLite Backup API via `better-sqlite3` `db.backup(destPath)`. Never raw file copy.
- **Integrity Check:** Both the backup creation and restore routines run `PRAGMA integrity_check` on the target database before finalizing.
- **Generations:** Handled via timestamped filenames in `backups/` directory with `.meta.json` sidecars.
- **Restore Safety Backup:** Pre-restore safety backup is created at `emergency_pre_restore_<timestamp>.db` before overwriting the live database file.

### d) Outbox Pattern
- **Status:** **IMPLEMENTED**. Sales write to `outbox_events` (`RECEIPT_PRINT`) and `fiscal_submissions` inside the same transaction as the sale. Print failures and fiscal network timeouts do not abort closed sales.

### e) Bind Address & Network Security
- **Single-PC mode:** Binds to `127.0.0.1` only. Loopback per-launch secret generated and validated on every loopback request.
- **Network mode:** Binds to private LAN interface (e.g., `192.168.x.x`), generates self-signed TLS cert, pins fingerprint on station client.
- **Pairing:** 6-digit single-use pairing code with 5-minute TTL, SHA-256 token hashing, instant revocation, and rate limiting with lockout.

### f) Station Behavior When Host Down
- **Status:** **IMPLEMENTED**. StationClient refuses selling and surfaces clear connection error; no station-side offline buffer in v1. Incompatible version handshake is rejected with 426 Upgrade Required.

### g) Fiscal Integration: Reality vs Stubs
- **Is there a real connection to the Egyptian Tax Authority (ETA)?**
  - **REAL:** Internal data schema models and stub adapter (`eta-receipt.adapter.ts`).
  - **UNVERIFIED:** The claim of "e-Receipt v1.2" is unverified against primary ETA documentation.
  - **NOT IMPLEMENTED:** **Real ETA PKCS#11 USB HSM smart card hardware signing and live submission to the ETA production API are NOT implemented.**
