import Database from 'better-sqlite3';
export interface Migration {
    version: number;
    name: string;
    up: (db: Database.Database) => void;
}
export declare const migration001: Migration;
//# sourceMappingURL=001_milestone0_baseline.d.ts.map