import { DatabaseConnection, DatabasePragmas } from '../../infrastructure/database/connection.js';
import { MigrationRunner } from '../../infrastructure/database/migration-runner.js';
import { AppConfig } from '../../core/config/app-config.js';
import { isInsideDirectory } from '../../core/config/paths.js';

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

export class HealthCheckService {
  private readonly dbConnection: DatabaseConnection;
  private readonly migrationRunner: MigrationRunner;
  private readonly config: AppConfig;

  constructor(dbConnection: DatabaseConnection, migrationRunner: MigrationRunner, config: AppConfig) {
    this.dbConnection = dbConnection;
    this.migrationRunner = migrationRunner;
    this.config = config;
  }

  public async execute(): Promise<HealthCheckResult> {
    const pragmas = this.dbConnection.verifyPragmas();
    const integrityCheck = this.dbConnection.runQuickCheck();
    const schemaVersion = this.migrationRunner.getCurrentVersion();
    const isOutside = !isInsideDirectory(this.dbConnection.path, this.config.paths.installDir);

    const isHealthy =
      integrityCheck === 'ok' &&
      pragmas.journalMode === 'wal' &&
      pragmas.foreignKeys &&
      pragmas.synchronous === 'FULL' &&
      isOutside;

    return {
      status: isHealthy ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      application: {
        name: 'POS Platform Host Runtime',
        version: this.config.version,
        mode: this.config.mode,
        uptimeSeconds: Math.floor(process.uptime()),
        nodeVersion: process.version,
        platform: process.platform
      },
      database: {
        status: 'connected',
        path: this.dbConnection.path,
        isOutsideInstallDir: isOutside,
        integrityCheck,
        schemaVersion,
        pragmas
      }
    };
  }
}
