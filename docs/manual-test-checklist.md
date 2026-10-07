# POS Platform — Manual Acceptance Testing Checklist

**Document Version:** 1.1  
**Target Environment:** Clean Windows 10/11 x64 Machine with Physical Peripherals  
**Target Build:** `release/POS Platform Setup 0.1.0.exe`  
**Notice on Fiscal Integration:** Real Egyptian Tax Authority (ETA) PKCS#11 hardware signing and live submission are NOT implemented and unverified.

This checklist provides step-by-step procedures for QA engineers, field technicians, and store managers verifying the POS Platform with real hardware.

---

## 1. Installation & First-Run Wizard

| # | Test Case | Action | Expected Result | Pass/Fail |
|---|---|---|---|---|
| 1.1 | Silent / Clean Install | Run installer on machine without previous POS install. | App installs to `%LOCALAPPDATA%\Programs\pos-platform\POS Platform.exe` without administrative prompts. | [ ] |
| 1.2 | First-Run Detection | Launch application. | App displays First-Run Setup Wizard (`/api/v1/system/first-run-status` returns `needsSetup: true`). | [ ] |
| 1.3 | Owner Account Setup | Complete wizard: enter Legal Name, Tax ID, Currency (EGP), Owner Username, and 4-6 digit PIN. | Account is created, initial organization is seeded, and wizard locked out permanently from re-runs. | [ ] |
| 1.4 | Setup Lockdown Verification | Attempt to access setup URL or call `/api/v1/system/setup-owner` after owner exists. | Returns `409 Conflict` (`Setup already completed`). | [ ] |

---

## 2. Hardware Peripherals Verification

| # | Test Case | Action | Expected Result | Pass/Fail |
|---|---|---|---|---|
| 2.1 | USB/LAN Thermal Printer | Connect 80mm ESC/POS printer; configure in Settings -> Hardware. | Test print produces clean receipt with Arabic headers rendered as high-contrast monochrome raster. | [ ] |
| 2.2 | Cash Drawer Kick | Complete a cash sale or trigger manual drawer kick. | RJ11 pulse opens the cash drawer smoothly. | [ ] |
| 2.3 | USB Barcode Scanner | Scan standard EAN-13 barcode on POS screen. | Product is identified within 100ms and added to the cart without manual keyboard focus requirement. | [ ] |
| 2.4 | Weighted Barcode Scanner | Scan in-store scale barcode prefixed with `99` (e.g. `9912345005001` for 0.500 kg). | POS decodes product code and scaled weight (500g), computing line total accurately. | [ ] |
| 2.5 | Paper Out Handling | Disconnect paper roll; attempt to complete sale. | Sale closes successfully in database; printing job remains in outbox and notifies cashier with non-blocking error. | [ ] |

---

## 3. Shift Management & Cash Drawer Reconciliation

| # | Test Case | Action | Expected Result | Pass/Fail |
|---|---|---|---|---|
| 3.1 | Shift Opening | Log in as cashier; open shift with 500.00 EGP float. | Shift status changes to `OPEN`; opening cash is recorded in cash ledger. | [ ] |
| 3.2 | Cash Drawer Balance | Conduct cash sales and refunds during the shift. | System accurately tracks net cash impact in drawer (amounts applied minus change). | [ ] |
| 3.3 | Shift Close with Variance | Count drawer cash with intentional discrepancy (-10.00 EGP shortage). | Closing shift displays actual vs expected variance (-10.00 EGP) and logs variance in shift report. | [ ] |
| 3.4 | Shift Summary Print | Print shift Z-report at closing. | Receipt prints total sales, tax summary, payment breakdown, and cash discrepancy with Arabic labels. | [ ] |

---

## 4. Sales, Returns & Void Financial Invariants

| # | Test Case | Action | Expected Result | Pass/Fail |
|---|---|---|---|---|
| 4.1 | Cash Sale with Change | Scan item (50.00 EGP); tender 100.00 EGP cash. | Grand total 57.00 EGP (inc. 14% VAT); change due 43.00 EGP; official invoice number allocated. | [ ] |
| 4.2 | Split Payment Sale | Tender 28.00 EGP cash and 29.00 EGP on debit card. | Multiple payment rows recorded; card reference captured; drawer cash updated by cash portion only (28.00 EGP). | [ ] |
| 4.3 | Proportional Split Refund | Process return against split-tender sale. | System refunds cash and card proportionally using largest-remainder algorithm. Never pays card portion out of cash drawer. | [ ] |
| 4.4 | Void on Returned Sale Rejection | Attempt to void a sale that already has partial or full returns. | System rejects void with 400 Bad Request (`A sale with returns cannot be voided`). | [ ] |
| 4.5 | Return on Voided Sale Rejection | Attempt to process a return against a voided sale. | System rejects return with 400 Bad Request (`A voided sale cannot be returned`). | [ ] |
| 4.6 | Over-Return Rejection | Attempt to return more quantity than originally purchased (minus prior returns). | System blocks transaction with validation error. | [ ] |
| 4.7 | Void Authorization & Reversal | Cashier attempts void (denied 403); manager provides PIN override. | Cashier void denied; manager voids sale, status becomes `VOIDED`, drawer cash reversed, stock restored. | [ ] |
| 4.8 | Receipt Reprint Marking | Reprint a closed customer receipt. | Receipt prints with clear **نسخة / COPY** watermark and copy flag. | [ ] |

---

## 5. Security & Access Control

| # | Test Case | Action | Expected Result | Pass/Fail |
|---|---|---|---|---|
| 5.1 | Cashier Permission Restrictions | As cashier, attempt to access User Management, Inventory Adjustments, or System Backups. | Access is denied with `403 Forbidden` (`FORBIDDEN_RESOURCE` / `SALE_VOID required`). | [ ] |
| 5.2 | Lockout Policy | Enter incorrect PIN 5 consecutive times on login screen. | Account is locked for 5 minutes; lockout timer displayed on screen. | [ ] |
| 5.3 | Unauthenticated Request Rejection | Access non-public API endpoints without `X-Session-Token`. | Returns `401 Unauthorized` (`Active user session required`). | [ ] |
| 5.4 | Clock Regression Protection | Set system clock backward by 1 day; attempt to complete a sale. | System detects backward clock jump and halts transaction with `ERR_CLOCK_REGRESSION_DETECTED`. | [ ] |

---

## 6. Multi-Station Network Mode (Host + Cashier Stations)

| # | Test Case | Action | Expected Result | Pass/Fail |
|---|---|---|---|---|
| 6.1 | Private LAN Binding | Enable Network Mode in Host Settings. | Host binds to private LAN IP with HTTPS and displays 6-digit pairing code and SHA-256 TLS fingerprint. | [ ] |
| 6.2 | Station Pairing | Enter Host IP and pairing code on second PC running Station app. | Station verifies Host TLS fingerprint, saves encrypted device token, and pairs successfully. | [ ] |
| 6.3 | Concurrent Station Sales | Execute simultaneous sales from two cashier stations. | Host serializes writes via `BEGIN IMMEDIATE`; both sales complete with sequential invoice numbers. | [ ] |
| 6.4 | Host Disconnection | Disconnect network cable on Host during station operation. | Station displays clear "Host unreachable" message; station does not allow offline unsynced selling. | [ ] |
| 6.5 | Device Revocation | Revoke cashier station from Host management console. | Station token is revoked immediately; next station request returns `403 Device Revoked`. | [ ] |
| 6.6 | Protocol Version Incompatibility | Connect station with outdated protocol version. | Host rejects handshake with `426 Upgrade Required`. | [ ] |

---

## 7. Backup, Disaster Recovery & Uninstallation

| # | Test Case | Action | Expected Result | Pass/Fail |
|---|---|---|---|---|
| 7.1 | Online Live Backup | Click "Create Backup" in Admin Console while store is active. | SQLite native backup creates timestamped `.db` file in `backups/`; passes `PRAGMA integrity_check`. | [ ] |
| 7.2 | Backup Restore | Add test record; restore previous backup. | Pre-restore safety backup is created; state reverts to backup point without corruption. | [ ] |
| 7.3 | Power Failure / Restart | Kill application process abruptly; restart. | SQLite WAL mode recovers database cleanly without data loss; login required on reopen. | [ ] |
| 7.4 | Silent Uninstallation Data Safety | Run uninstaller. | Program files removed from `%LOCALAPPDATA%\Programs\pos-platform`; user database, backups, and encryption keys in `POS_DATA_DIR` remain intact. | [ ] |
