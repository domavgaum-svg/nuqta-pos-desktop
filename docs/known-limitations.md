# POS Platform — Known Limitations & Operational Boundaries

**Version:** 0.1.0  
**Date:** 2026-10-07  
**Scope:** Core POS Host Runtime, Network Stations, and Business Modules

This document details known limitations, architectural boundaries, and hardware dependencies in the POS Platform codebase as evaluated against `docs/architecture.md` and `docs/compliance-audit.md`.

---

## 1. Physical Hardware & Peripheral Verification

1. **Thermal ESC/POS Printers & Raster Rendering:**
   - **Implemented:** Full ESC/POS command formatting, Arabic monochrome 1-bit raster graphics rendering via canvas, receipt templates (sales, refunds, reprints with copy markers, shift reports).
   - **Limitation:** Verification in automated environments uses simulated drivers and memory streams. Physical testing on ESC/POS thermal printers (Epson, Bixolon, Xprinter) over USB, Serial, or LAN requires physical peripheral connection.
2. **Cash Drawers:**
   - **Implemented:** RJ11 pin-kick pulse generation (ESC/POS `0x1B 0x70`) routed via receipt printer.
   - **Limitation:** Physical drawer kick and microswitch status sensing require live printer hardware attached.
3. **Weight Scales & Barcode Scanners:**
   - **Implemented:** Weighted barcode parsing (EAN-13 in-store prefix `99` with weight / price encoding) and HID keyboard emulation wedge input.
   - **Limitation:** Continuous RS-232 serial scale protocols (e.g. CAS, Toledo) require physical serial interface hardware.

---

## 2. Fiscal Integration (Egyptian Tax Authority - ETA)

1. **Schema & Transport:**
   - **Implemented:** Full schema transformation matching ETA e-Receipt v1.2 specification (`eta-receipt.adapter.ts`), UUID tracking, and asynchronous outbox submission queue.
   - **Limitation (Hardware Signing):** Live production submission to ETA in Egypt requires a physical USB HSM smart card (PKCS#11 token) issued by accredited certification authorities (e.g. Egypt Trust, Misr Sign). The current implementation calculates a SHA-256 digital digest stub for sandbox and simulation mode, but does not bundle a native PKCS#11 C-library driver. Production live certification requires connecting the client-side HSM signing middleware.

---

## 3. Network Architecture & Station Offline Boundaries

1. **Single Host Authority (Rule 34.25):**
   - **Design Boundary:** In Version 1.0, the Host machine is the sole database authority. Stations connect to the Host over LAN HTTPS with TLS certificate fingerprint pinning.
   - **Limitation:** If the Host runtime fails, crashes, or the local network disconnects, stations immediately halt new sales operations (HTTP connection error surfaced on station). Stations do not maintain a local offline SQLite database or sync journal in v1.0.
2. **Single Serialized Writer:**
   - **Design Boundary:** SQLite runs strictly on the Host machine in WAL mode with `BEGIN IMMEDIATE` serialization. High-volume multi-station environments share the Host's serialized writer queue.

---

## 4. Reporting & Database Connections

1. **Shared SQLite Connection:**
   - **Limitation:** Management reports and analytics queries execute on the primary SQLite database connection. For very large datasets spanning hundreds of thousands of historical sales, heavy reporting queries may briefly contest read locks with the write thread despite WAL mode. A dedicated read-only connection for background analytics is scheduled for a future release.
2. **Pre-Migration Safety Backups:**
   - **Implemented:** Full online database backup API (`/api/v1/system/backups`) using SQLite native Backup API with SHA-256 checksums and `PRAGMA integrity_check`.
   - **Limitation:** `MigrationRunner` executes pending schema migrations within an immediate transaction, but does not automatically execute a physical file backup prior to running migrations unless triggered via the backup API.

---

## 5. Platform & Operating System Compatibility

1. **Primary Platform:**
   - Windows 10/11 x64 is the primary tested and supported deployment target.
   - NSIS one-click per-user installer installs into `%LOCALAPPDATA%\Programs\pos-platform`.
2. **Credential Vault:**
   - Uses Windows DPAPI via Electron `safeStorage`. Non-Windows platforms or environments where DPAPI is unavailable fall back to AES-256-GCM encryption with an application-managed key in `security/`.
