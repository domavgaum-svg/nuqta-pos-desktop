import Database from 'better-sqlite3';

export interface Migration {
  version: number;
  name: string;
  up: (db: Database.Database) => void;
}

export const migration001: Migration = {
  version: 1,
  name: '001_milestone0_baseline',
  up: (db: Database.Database) => {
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
