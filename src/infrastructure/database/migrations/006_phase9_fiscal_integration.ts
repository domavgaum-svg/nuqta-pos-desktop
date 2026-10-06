import { Migration } from './001_milestone0_baseline.js';

/**
 * Phase 9 — Fiscal Integration Schema
 *
 * Configures fiscal authority credentials, environments,
 * and supporting indexes for outbox-driven fiscal submissions.
 */
export const migration006: Migration = {
  version: 6,
  name: '006_phase9_fiscal_integration',
  up(db) {
    db.exec(`
      -- 1. Fiscal Configuration Table
      CREATE TABLE IF NOT EXISTS fiscal_configs (
        id                      TEXT PRIMARY KEY,
        organization_id         TEXT NOT NULL REFERENCES organizations(id),
        branch_id               TEXT REFERENCES branches(id),
        authority_type          TEXT NOT NULL CHECK(authority_type IN ('MOCK', 'ETA', 'ZATCA')) DEFAULT 'MOCK',
        environment             TEXT NOT NULL CHECK(environment IN ('MOCK', 'SANDBOX', 'PRODUCTION')) DEFAULT 'MOCK',
        is_enabled              INTEGER NOT NULL DEFAULT 1 CHECK(is_enabled IN (0, 1)),
        taxpayer_rin            TEXT,                          -- Tax Registration Number / RIN
        branch_code             TEXT,                          -- Fiscal activity/branch code
        pos_serial_number       TEXT,                          -- Registered POS device serial
        client_id               TEXT,                          -- API Client ID / Key
        client_secret           TEXT,                          -- API Secret / Token
        api_base_url            TEXT,                          -- Base endpoint URL
        auth_token              TEXT,                          -- Cached OAuth / Session token
        token_expires_at        TEXT,                          -- Token expiry timestamp
        max_retries             INTEGER NOT NULL DEFAULT 5,    -- Max automatic submission attempts
        retry_interval_seconds  INTEGER NOT NULL DEFAULT 60,   -- Base retry backoff interval
        created_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        updated_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        UNIQUE(organization_id, branch_id)
      );

      -- 2. Performance & Query Indexes
      CREATE INDEX IF NOT EXISTS idx_fiscal_configs_org ON fiscal_configs(organization_id, branch_id);
      CREATE INDEX IF NOT EXISTS idx_fiscal_submissions_doc ON fiscal_submissions(fiscal_document_id);
      CREATE INDEX IF NOT EXISTS idx_fiscal_submissions_status ON fiscal_submissions(status);
      CREATE INDEX IF NOT EXISTS idx_fiscal_docs_branch_created ON fiscal_documents(branch_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_fiscal_docs_channel_status ON fiscal_documents(channel, status);
    `);
  }
};
