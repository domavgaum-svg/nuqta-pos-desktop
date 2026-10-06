export interface AppPaths {
    userDataDir: string;
    dataDir: string;
    logDir: string;
    backupDir: string;
    dbPath: string;
    installDir: string;
}
export declare function resolveInstallDir(): string;
export declare function resolveUserDataDir(): string;
export declare function isInsideDirectory(childPath: string, parentPath: string): boolean;
export declare function resolveAppPaths(): AppPaths;
//# sourceMappingURL=paths.d.ts.map