import fs from 'node:fs';
import path from 'node:path';
import { loadAppConfig, AppConfig } from '../core/config/app-config.js';
import { initializeLogger, getLogger } from '../core/logging/logger.js';
import { DatabaseConnection } from '../infrastructure/database/connection.js';
import { MigrationRunner } from '../infrastructure/database/migration-runner.js';
import { DevicePairingManager } from '../infrastructure/security/device-pairing.js';
import { ensureHostTlsCredentials, TlsCredentials } from '../infrastructure/security/tls.js';
import { HealthCheckService } from '../application/system/health-check.service.js';
import { PersistenceTestService } from '../application/system/persistence-test.service.js';
import { createHttpServer } from '../transport/http/server.js';
import { FastifyInstance } from 'fastify';

export class HostRuntime {
  private config: AppConfig;
  private dbConnection: DatabaseConnection | null = null;
  private migrationRunner: MigrationRunner | null = null;
  private devicePairingManager: DevicePairingManager | null = null;
  private loopbackServer: FastifyInstance | null = null;
  private lanServer: FastifyInstance | null = null;
  private isRunning: boolean = false;
  private tlsCredentials: TlsCredentials | null = null;

  constructor(customConfig?: Partial<AppConfig>) {
    this.config = loadAppConfig(customConfig);
  }

  public getConfig(): AppConfig {
    return this.config;
  }

  public getDevicePairingManager(): DevicePairingManager {
    if (!this.devicePairingManager) {
      throw new Error('DevicePairingManager not initialized');
    }
    return this.devicePairingManager;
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

    // 4. Initialize Device Pairing Manager
    this.devicePairingManager = new DevicePairingManager(this.dbConnection.rawDb);

    // 5. Instantiate Application Services
    const healthCheckService = new HealthCheckService(this.dbConnection, this.migrationRunner, this.config);
    const persistenceTestService = new PersistenceTestService(this.dbConnection);

    // 6. Handle TLS in Network Mode
    if (this.config.mode === 'network') {
      this.tlsCredentials = await ensureHostTlsCredentials(
        this.config.paths.securityDir,
        this.config.host.lanAddress
      );
      this.config.host.tlsFingerprint = this.tlsCredentials.fingerprint;
    }

    // 7. Start Loopback HTTP Server (for local Host UI)
    this.loopbackServer = createHttpServer({
      config: this.config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager: this.devicePairingManager
    });

    await this.loopbackServer.listen({
      port: this.config.host.port,
      host: this.config.host.bindAddress // 127.0.0.1
    });

    const actualLoopbackPort = (this.loopbackServer.server.address() as { port: number })?.port || this.config.host.port;
    this.config.host.port = actualLoopbackPort;

    // 8. If Network Mode, start LAN HTTPS Server
    if (this.config.mode === 'network' && this.tlsCredentials) {
      this.lanServer = createHttpServer(
        {
          config: this.config,
          healthCheckService,
          persistenceTestService,
          devicePairingManager: this.devicePairingManager
        },
        {
          https: {
            cert: this.tlsCredentials.cert,
            key: this.tlsCredentials.key
          }
        }
      );

      await this.lanServer.listen({
        port: this.config.host.lanPort,
        host: this.config.host.lanAddress
      });

      const actualLanPort = (this.lanServer.server.address() as { port: number })?.port || this.config.host.lanPort;
      this.config.host.lanPort = actualLanPort;

      logger.info(
        {
          lanAddress: this.config.host.lanAddress,
          lanPort: actualLanPort,
          tlsFingerprint: this.tlsCredentials.fingerprint
        },
        'LAN HTTPS server listening with pinned self-signed certificate'
      );
    }

    // 9. Write runtime info file so Host UI / local tools can discover runtime
    const runtimeInfoPath = path.join(this.config.paths.userDataDir, 'runtime-info.json');
    fs.writeFileSync(
      runtimeInfoPath,
      JSON.stringify(
        {
          pid: process.pid,
          mode: this.config.mode,
          port: actualLoopbackPort,
          bindAddress: this.config.host.bindAddress,
          lanAddress: this.config.host.lanAddress,
          lanPort: this.config.host.lanPort,
          loopbackSecret: this.config.host.loopbackSecret,
          tlsFingerprint: this.config.host.tlsFingerprint || null,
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
        loopbackPort: actualLoopbackPort,
        mode: this.config.mode
      },
      'Host Runtime successfully started'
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

    if (this.lanServer) {
      await this.lanServer.close();
      this.lanServer = null;
    }

    if (this.loopbackServer) {
      await this.loopbackServer.close();
      this.loopbackServer = null;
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
