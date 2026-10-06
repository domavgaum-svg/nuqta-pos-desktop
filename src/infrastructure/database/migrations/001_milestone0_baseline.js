"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.migration001 = void 0;
exports.migration001 = {
    version: 1,
    name: '001_milestone0_baseline',
    up: (db) => {
        db.exec(`
      CREATE TABLE IF NOT EXISTS system_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS persistence_test (
        id TEXT PRIMARY KEY,
        test_value TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
    }
};
//# sourceMappingURL=001_milestone0_baseline.js.map