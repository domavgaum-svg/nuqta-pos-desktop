import fs from 'node:fs';
import path from 'node:path';
import { loadAppConfig, AppConfig } from '../core/config/app-config.js';
import { initializeLogger, getLogger } from '../core/logging/logger.js';
import { DatabaseConnection } from '../infrastructure/database/connection.js';
import { MigrationRunner } from '../infrastructure/database/migration-runner.js';
import { HealthCheckService } from '../application/system/health-check.service.js';
import { PersistenceTestService } from '../application/system/persistence-test.service.js';
import { createHttpServer } from '../transport/http/server.js';
import { FastifyInstance } from 'fastify';

export class HostRuntime {
  private config: AppConfig;
  private dbConnection: DatabaseConnection | null = null;
  private migrationRunner: MigrationRunner | null = null;
  private httpServer: FastifyInstance | null = null;
  private isRunning: boolean = false;

  constructor(customConfig?: Partial<AppConfig>) {
    this.config = loadAppConfig(customConfig);
  }

  public getConfig(): AppConfig {
    return this.config;
  }

  public async start(): Promise<void> {
    if (this.isRunning) return;

    // 1. Initialize logging
    initializeLogger({ logDir: this.config.paths.logDir });
    const logger = getLogger();
    logger.info({ version: this.config.version, mode: this.config.mode }, 'Starting POS Platform Host Runtime');

    // 2. Initialize Database & Pragmas
    this.dbConnection = new DatabaseConnection(this.config.paths.dbPath);
    this.dbConnection.initialize();

    // 3. Run pending migrations
    this.migrationRunner = new MigrationRunner(this.dbConnection.rawDb);
    const schemaVersion = this.migrationRunner.runPendingMigrations();
    logger.info({ currentSchemaVersion: schemaVersion }, 'Database migrations completed');

    // 4. Instantiate Application Services
    const healthCheckService = new HealthCheckService(this.dbConnection, this.migrationRunner, this.config);
    const persistenceTestService = new PersistenceTestService(this.dbConnection);

    // 5. Create and Start HTTP Transport
    this.httpServer = createHttpServer({
      config: this.config,
      healthCheckService,
      persistenceTestService
    });

    const bindAddress = this.config.host.bindAddress;
    const port = this.config.host.port;

    await this.httpServer.listen({
      port,
      host: bindAddress
    });

    const actualPort = (this.httpServer.server.address() as { port: number })?.port || port;
    this.config.host.port = actualPort;

    // 6. Write runtime info file so Host UI can discover the running Host Runtime
    const runtimeInfoPath = path.join(this.config.paths.userDataDir, 'runtime-info.json');
    fs.writeFileSync(
      runtimeInfoPath,
      JSON.stringify(
        {
          pid: process.pid,
          port: actualPort,
          bindAddress,
          loopbackSecret: this.config.host.loopbackSecret,
          startedAt: new Date().toISOString(),
          version: this.config.version
        },
        null,
        2
      )
    );

    this.isRunning = true;
    logger.info(
      {
        port: actualPort,
        bindAddress,
        runtimeInfoPath
      },
      'Host Runtime successfully started and listening'
    );
  }

  public async stop(): Promise<void> {
    if (!this.isRunning) return;
    const logger = getLogger();
    logger.info('Stopping Host Runtime');

    // Remove runtime info
    try {
      const runtimeInfoPath = path.join(this.config.paths.userDataDir, 'runtime-info.json');
      if (fs.existsSync(runtimeInfoPath)) {
        fs.unlinkSync(runtimeInfoPath);
      }
    } catch (e) {
      // ignore
    }

    if (this.httpServer) {
      await this.httpServer.close();
      this.httpServer = null;
    }

    if (this.dbConnection) {
      this.dbConnection.close();
      this.dbConnection = null;
    }

    this.isRunning = false;
    logger.info('Host Runtime stopped cleanly');
  }
}

// Standalone execution entry point
if (process.argv[1] && (process.argv[1].endsWith('runtime.js') || process.argv[1].endsWith('runtime.ts'))) {
  const runtime = new HostRuntime();
  runtime.start().catch((err) => {
    console.error('Fatal Host Runtime startup error:', err);
    process.exit(1);
  });

  const shutdown = async () => {
    console.log('Received shutdown signal, shutting down Host Runtime...');
    await runtime.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
