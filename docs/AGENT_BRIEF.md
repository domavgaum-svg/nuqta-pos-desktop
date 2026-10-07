# Agent Brief (read this first, every session)

Project: offline-first POS platform (grocery / supermarket / cafe).
Authoritative docs: `docs/architecture.md`, `docs/data-model.md`, `docs/compliance-audit.md`.
Work state is tracked in `docs/session-state.md` (update it after every phase).

## Rules

- No new features or modules until the core passes the audit.
- Do not swap core technologies (SQLite library, Electron, framework) without asking the owner.
- Never weaken, skip, or delete tests to make them pass.
- Never touch the real data directory. Tests and E2E use a temporary `POS_DATA_DIR`.
- Never edit an existing migration. Schema changes are a new migration.
- Actor identity comes only from the authenticated session. No hardcoded users, roles, or default passwords.
- Never claim "done" or "compliant" without a file path, a test name, and command output.
- Commit after each logical step. Do not leave the working tree dirty at the end of a session.
- If `npm` is missing, use `node node_modules/<tool>`. Do not modify PATH to point at other tools' runtimes.
- Report failures first, not last.

## Current plan (in order)

1. **Security P0:** remove `body.createdBy`, `receivedBy`, `reconciledBy`, `userId` and the `'usr_admin'` fallback in `src/transport/http/server.ts`. Remove the fabricated `usr_admin` user in `src/ui/App.tsx`. No session means 401. Tests: every non-public route returns 401 without a session (list generated from registered routes); the actor is recorded from the session, not the body; a cashier gets 403 on manager-only routes; first-run setup is disabled once an owner exists.
2. Create `docs/session-state.md`. Delete `scripts/check-routes.cjs`, `scripts/extract-ui-routes.cjs`, `scripts/test-route-coverage.cjs`.
3. Run typecheck and the full test suite. Report real counts.
4. Build the installer. Install silently into a temp location with a temp `POS_DATA_DIR`. Launch the INSTALLED app (never copy `win-unpacked` over the install directory). Run the 12-step E2E with screenshots in `docs/e2e/`.
5. Phase 5, network mode: pairing code, TLS pinning, revocation, concurrent stations, idempotency, host down, version mismatch.
6. Update docs. Create `docs/known-limitations.md` and `docs/manual-test-checklist.md`.
7. Final report, failures first.
