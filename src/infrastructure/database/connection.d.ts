import Database from 'better-sqlite3';
export interface DatabasePragmas {
    journalMode: string;
    foreignKeys: boolean;
    busyTimeout: number;
    synchronous: string | number;
}
export declare class DatabaseConnection {
    private db;
    private readonly dbPath;
    constructor(dbPath: string);
    get rawDb(): Database.Database;
    get path(): string;
    initialize(): void;
    private applyPragmas;
    verifyPragmas(): DatabasePragmas;
    runQuickCheck(): string;
    runIntegrityCheck(): string;
    backup(destinationPath: string): Promise<void>;
    close(): void;
}
//# sourceMappingURL=connection.d.ts.map