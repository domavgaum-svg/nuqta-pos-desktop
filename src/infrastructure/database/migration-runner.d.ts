import Database from 'better-sqlite3';
import { Migration } from './migrations/index.js';
export interface MigrationRecord {
    version: number;
    name: string;
    applied_at: string;
}
export declare class MigrationRunner {
    private readonly db;
    constructor(db: Database.Database);
    ensureMigrationsTable(): void;
    getAppliedMigrations(): MigrationRecord[];
    getCurrentVersion(): number;
    runPendingMigrations(migrations?: Migration[]): number;
}
//# sourceMappingURL=migration-runner.d.ts.map