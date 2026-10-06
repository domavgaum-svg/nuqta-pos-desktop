import { FastifyInstance } from 'fastify';
import { AppConfig } from '../../core/config/app-config.js';
import { HealthCheckService } from '../../application/system/health-check.service.js';
import { PersistenceTestService } from '../../application/system/persistence-test.service.js';
export interface HttpServerDependencies {
    config: AppConfig;
    healthCheckService: HealthCheckService;
    persistenceTestService: PersistenceTestService;
}
export declare function createHttpServer(deps: HttpServerDependencies): FastifyInstance;
//# sourceMappingURL=server.d.ts.map