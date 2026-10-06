import fastify, { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import { AppConfig } from '../../core/config/app-config.js';
import { getLogger } from '../../core/logging/logger.js';
import { LoopbackAuthenticator } from '../../infrastructure/security/loopback-auth.js';
import { DevicePairingManager, PairedDevice } from '../../infrastructure/security/device-pairing.js';
import { HealthCheckService } from '../../application/system/health-check.service.js';
import { PersistenceTestService } from '../../application/system/persistence-test.service.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface HttpServerDependencies {
  config: AppConfig;
  healthCheckService: HealthCheckService;
  persistenceTestService: PersistenceTestService;
  devicePairingManager: DevicePairingManager;
}

declare module 'fastify' {
  interface FastifyRequest {
    authenticatedDevice?: PairedDevice;
    isLoopbackHost?: boolean;
  }
}

export function createHttpServer(deps: HttpServerDependencies, serverOptions?: { https?: { cert: string; key: string } }): FastifyInstance {
  const logger = getLogger();
  const app = fastify({
    logger: false,
    ...(serverOptions?.https ? { https: serverOptions.https } : {})
  });

  const authenticator = new LoopbackAuthenticator(deps.config.host.loopbackSecret);

  // Enable CORS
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

  // Global Authentication & Authorization Hook
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const url = request.url;

    // Unprotected endpoints
    if (url === '/api/v1/health' || url === '/api/v1/devices/pair') {
      return;
    }

    const authHeader = (request.headers['authorization'] as string) || '';
    const loopbackHeader = request.headers['x-loopback-secret'] as string | undefined;

    // 1. If Bearer token is provided -> LAN Station authentication
    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7).trim();
      try {
        const device = deps.devicePairingManager.authenticateToken(token);
        request.authenticatedDevice = device;
        return;
      } catch (err) {
        if (err instanceof AppError) {
          reply.status(err.statusCode).send(err.toJSON());
          return reply;
        }
        throw err;
      }
    }

    // 2. Otherwise validate loopback secret
    try {
      authenticator.validateSecret(loopbackHeader);
      request.isLoopbackHost = true;
      return;
    } catch (err) {
      if (err instanceof AppError) {
        reply.status(err.statusCode).send(err.toJSON());
        return reply;
      }
      throw err;
    }
  });

  // 1. Health endpoint
  app.get('/api/v1/health', async () => {
    const health = await deps.healthCheckService.execute();
    return {
      ...health,
      network: {
        mode: deps.config.mode,
        lanAddress: deps.config.host.lanAddress,
        lanPort: deps.config.host.lanPort,
        tlsFingerprint: deps.config.host.tlsFingerprint
      }
    };
  });

  // 2. System Status endpoint (Protected)
  app.get('/api/v1/system/status', async (request) => {
    const health = await deps.healthCheckService.execute();
    return {
      ...health,
      caller: {
        isLoopbackHost: !!request.isLoopbackHost,
        deviceId: request.authenticatedDevice?.device_id || null,
        deviceName: request.authenticatedDevice?.device_name || null
      }
    };
  });

  // 3. Device Pairing: Generate Pairing Code (Host Admin only)
  app.post('/api/v1/devices/pairing-code', async (request) => {
    if (!request.isLoopbackHost) {
      throw new AppError('Only Host local admin can generate pairing codes', ErrorCodes.UNAUTHORIZED, 403);
    }
    const codeInfo = deps.devicePairingManager.createPairingCode(5);
    return {
      ...codeInfo,
      hostAddress: deps.config.host.lanAddress,
      lanPort: deps.config.host.lanPort,
      tlsFingerprint: deps.config.host.tlsFingerprint
    };
  });

  // 4. Device Pairing: Station submits code to pair (Unauthenticated endpoint)
  app.post('/api/v1/devices/pair', async (request: FastifyRequest<{
    Body: {
      pairingCode: string;
      deviceId: string;
      deviceName: string;
      deviceType: string;
    };
  }>, reply) => {
    const { pairingCode, deviceId, deviceName, deviceType } = request.body || {};
    if (!pairingCode || !deviceId || !deviceName) {
      throw new AppError('Missing required pairing parameters', ErrorCodes.VALIDATION_FAILED, 400);
    }

    const pairResult = deps.devicePairingManager.pairDevice(
      pairingCode,
      deviceId,
      deviceName,
      deviceType || 'CASHIER_STATION'
    );

    reply.status(201).send({
      success: true,
      deviceId: pairResult.deviceId,
      deviceToken: pairResult.deviceToken,
      tlsFingerprint: deps.config.host.tlsFingerprint
    });
  });

  // 5. Device Management: Revoke device (Host Admin only)
  app.post('/api/v1/devices/revoke', async (request: FastifyRequest<{ Body: { deviceId: string } }>) => {
    if (!request.isLoopbackHost) {
      throw new AppError('Only Host local admin can revoke devices', ErrorCodes.UNAUTHORIZED, 403);
    }
    const { deviceId } = request.body || {};
    if (!deviceId) {
      throw new AppError('deviceId is required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    const revoked = deps.devicePairingManager.revokeDevice(deviceId);
    return { success: revoked, deviceId };
  });

  // 6. Device Management: List paired devices
  app.get('/api/v1/devices', async () => {
    return { devices: deps.devicePairingManager.listDevices() };
  });

  // 7. Persistence test endpoints (Protected)
  app.post('/api/v1/test/persistence', async (request: FastifyRequest<{ Body: { value?: string } }>, reply) => {
    const value = request.body?.value;
    if (!value || typeof value !== 'string') {
      throw new AppError('Field "value" is required and must be a string', ErrorCodes.VALIDATION_FAILED, 400);
    }
    const record = deps.persistenceTestService.recordTestValue(value);
    reply.status(201).send({ success: true, record });
  });

  app.get('/api/v1/test/persistence', async () => {
    const records = deps.persistenceTestService.getAllTestValues();
    return { records };
  });

  return app;
}
