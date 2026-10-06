"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HealthCheckService = void 0;
const paths_js_1 = require("../../core/config/paths.js");
class HealthCheckService {
    dbConnection;
    migrationRunner;
    config;
    constructor(dbConnection, migrationRunner, config) {
        this.dbConnection = dbConnection;
        this.migrationRunner = migrationRunner;
        this.config = config;
    }
    async execute() {
        const pragmas = this.dbConnection.verifyPragmas();
        const integrityCheck = this.dbConnection.runQuickCheck();
        const schemaVersion = this.migrationRunner.getCurrentVersion();
        const isOutside = !(0, paths_js_1.isInsideDirectory)(this.dbConnection.path, this.config.paths.installDir);
        const isHealthy = integrityCheck === 'ok' &&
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
exports.HealthCheckService = HealthCheckService;
//# sourceMappingURL=health-check.service.js.map