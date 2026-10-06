"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.HostRuntime = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const app_config_js_1 = require("../core/config/app-config.js");
const logger_js_1 = require("../core/logging/logger.js");
const connection_js_1 = require("../infrastructure/database/connection.js");
const migration_runner_js_1 = require("../infrastructure/database/migration-runner.js");
const health_check_service_js_1 = require("../application/system/health-check.service.js");
const persistence_test_service_js_1 = require("../application/system/persistence-test.service.js");
const server_js_1 = require("../transport/http/server.js");
class HostRuntime {
    config;
    dbConnection = null;
    migrationRunner = null;
    httpServer = null;
    isRunning = false;
    constructor(customConfig) {
        this.config = (0, app_config_js_1.loadAppConfig)(customConfig);
    }
    getConfig() {
        return this.config;
    }
    async start() {
        if (this.isRunning)
            return;
        // 1. Initialize logging
        (0, logger_js_1.initializeLogger)({ logDir: this.config.paths.logDir });
        const logger = (0, logger_js_1.getLogger)();
        logger.info({ version: this.config.version, mode: this.config.mode }, 'Starting POS Platform Host Runtime');
        // 2. Initialize Database & Pragmas
        this.dbConnection = new connection_js_1.DatabaseConnection(this.config.paths.dbPath);
        this.dbConnection.initialize();
        // 3. Run pending migrations
        this.migrationRunner = new migration_runner_js_1.MigrationRunner(this.dbConnection.rawDb);
        const schemaVersion = this.migrationRunner.runPendingMigrations();
        logger.info({ currentSchemaVersion: schemaVersion }, 'Database migrations completed');
        // 4. Instantiate Application Services
        const healthCheckService = new health_check_service_js_1.HealthCheckService(this.dbConnection, this.migrationRunner, this.config);
        const persistenceTestService = new persistence_test_service_js_1.PersistenceTestService(this.dbConnection);
        // 5. Create and Start HTTP Transport
        this.httpServer = (0, server_js_1.createHttpServer)({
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
        const actualPort = this.httpServer.server.address()?.port || port;
        this.config.host.port = actualPort;
        // 6. Write runtime info file so Host UI can discover the running Host Runtime
        const runtimeInfoPath = node_path_1.default.join(this.config.paths.userDataDir, 'runtime-info.json');
        node_fs_1.default.writeFileSync(runtimeInfoPath, JSON.stringify({
            pid: process.pid,
            port: actualPort,
            bindAddress,
            loopbackSecret: this.config.host.loopbackSecret,
            startedAt: new Date().toISOString(),
            version: this.config.version
        }, null, 2));
        this.isRunning = true;
        logger.info({
            port: actualPort,
            bindAddress,
            runtimeInfoPath
        }, 'Host Runtime successfully started and listening');
    }
    async stop() {
        if (!this.isRunning)
            return;
        const logger = (0, logger_js_1.getLogger)();
        logger.info('Stopping Host Runtime');
        // Remove runtime info
        try {
            const runtimeInfoPath = node_path_1.default.join(this.config.paths.userDataDir, 'runtime-info.json');
            if (node_fs_1.default.existsSync(runtimeInfoPath)) {
                node_fs_1.default.unlinkSync(runtimeInfoPath);
            }
        }
        catch (e) {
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
exports.HostRuntime = HostRuntime;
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
//# sourceMappingURL=runtime.js.map