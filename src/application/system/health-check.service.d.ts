import { DatabaseConnection, DatabasePragmas } from '../../infrastructure/database/connection.js';
import { MigrationRunner } from '../../infrastructure/database/migration-runner.js';
import { AppConfig } from '../../core/config/app-config.js';
export interface HealthCheckResult {
    status: 'healthy' | 'degraded' | 'unhealthy';
    timestamp: string;
    application: {
        name: string;
        version: string;
        mode: string;
        uptimeSeconds: number;
        nodeVersion: string;
        platform: string;
    };
    database: {
        status: 'connected' | 'error';
        path: string;
        isOutsideInstallDir: boolean;
        integrityCheck: string;
        schemaVersion: number;
        pragmas: DatabasePragmas;
    };
}
export declare class HealthCheckService {
    private readonly dbConnection;
    private readonly migrationRunner;
    private readonly config;
    constructor(dbConnection: DatabaseConnection, migrationRunner: MigrationRunner, config: AppConfig);
    execute(): Promise<HealthCheckResult>;
}
//# sourceMappingURL=health-check.service.d.ts.map