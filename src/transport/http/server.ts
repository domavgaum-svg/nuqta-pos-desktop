import fastify, { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import { AppConfig } from '../../core/config/app-config.js';
import { getLogger } from '../../core/logging/logger.js';
import { LoopbackAuthenticator } from '../../infrastructure/security/loopback-auth.js';
import { HealthCheckService } from '../../application/system/health-check.service.js';
import { PersistenceTestService } from '../../application/system/persistence-test.service.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface HttpServerDependencies {
  config: AppConfig;
  healthCheckService: HealthCheckService;
  persistenceTestService: PersistenceTestService;
}

export function createHttpServer(deps: HttpServerDependencies): FastifyInstance {
  const logger = getLogger();
  const app = fastify({
    logger: false
  });

  const authenticator = new LoopbackAuthenticator(deps.config.host.loopbackSecret);

  // Enable CORS for loopback / local renderer
  app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Loopback-Secret']
  });

  // Global Error Handler
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      reply.status(error.statusCode).send(error.toJSON());
      return;
    }

    const err = error as Error;
    logger.error({ err, url: request.url }, 'Unhandled error in HTTP transport');
    reply.status(500).send({
      error: {
        code: ErrorCodes.INTERNAL_ERROR,
        message: err.message || 'Internal Server Error'
      }
    });
  });

  // Loopback Auth Hook
  // Allow health endpoint without secret for initial handshake, or require secret for all?
  // Architecture Doc Section 7: "the shell generates a random per-launch secret, shares it only with its own renderer, and the API rejects requests without it."
  // For unauthenticated health probe from localhost, we can permit /api/v1/health with basic info or check header.
  // Let's protect sensitive / state routes with authenticator, while allowing GET /api/v1/health to verify connectivity.
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    // If request is to health endpoint, allow it
    if (request.url === '/api/v1/health') {
      return;
    }

    // Single-PC mode loopback protection
    const secret = (request.headers['x-loopback-secret'] as string) || '';
    try {
      authenticator.validateSecret(secret);
    } catch (err) {
      if (err instanceof AppError) {
        reply.status(err.statusCode).send(err.toJSON());
        return reply;
      }
      throw err;
    }
  });

  // Health endpoint
  app.get('/api/v1/health', async () => {
    return await deps.healthCheckService.execute();
  });

  // Detailed system status endpoint (protected)
  app.get('/api/v1/system/status', async () => {
    return await deps.healthCheckService.execute();
  });

  // Persistence test endpoint (write)
  app.post('/api/v1/test/persistence', async (request: FastifyRequest<{ Body: { value?: string } }>, reply: FastifyReply) => {
    const value = request.body?.value;
    if (!value || typeof value !== 'string') {
      throw new AppError('Field "value" is required and must be a string', ErrorCodes.VALIDATION_FAILED, 400);
    }
    const record = deps.persistenceTestService.recordTestValue(value);
    reply.status(201).send({ success: true, record });
  });

  // Persistence test endpoint (read all)
  app.get('/api/v1/test/persistence', async () => {
    const records = deps.persistenceTestService.getAllTestValues();
    return { records };
  });

  return app;
}
