import fastify, { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import { AppConfig } from '../../core/config/app-config.js';
import { getLogger } from '../../core/logging/logger.js';
import { LoopbackAuthenticator } from '../../infrastructure/security/loopback-auth.js';
import { DevicePairingManager, PairedDevice } from '../../infrastructure/security/device-pairing.js';
import { HealthCheckService } from '../../application/system/health-check.service.js';
import { PersistenceTestService } from '../../application/system/persistence-test.service.js';
import { IdentityService } from '../../application/identity/identity.service.js';
import { SessionService, AuthenticatedSessionDto } from '../../application/identity/session.service.js';
import { ManagerApprovalService } from '../../application/security/manager-approval.service.js';
import { ProductService } from '../../application/products/product.service.js';
import { InventoryService } from '../../application/inventory/inventory.service.js';
import { PurchasingService } from '../../application/purchasing/purchasing.service.js';
import { SaleService, CompleteSaleDto, ProcessReturnDto } from '../../application/sales/sale.service.js';
import { ShiftService } from '../../application/shifts/shift.service.js';
import { ShiftRepository } from '../../infrastructure/repositories/shift.repository.js';
import { CatalogRepository } from '../../infrastructure/repositories/catalog.repository.js';
import { SaleRepository } from '../../infrastructure/repositories/sale.repository.js';
import { OrganizationRepository } from '../../infrastructure/repositories/organization.repository.js';
import { SupplierRepository } from '../../infrastructure/repositories/supplier.repository.js';
import { PurchasingRepository } from '../../infrastructure/repositories/purchasing.repository.js';
import { StockAuditRepository } from '../../infrastructure/repositories/stock-audit.repository.js';
import { CustomerService } from '../../application/customers/customer.service.js';
import { CustomerRepository } from '../../infrastructure/repositories/customer.repository.js';
import { HardwareService } from '../../infrastructure/hardware/hardware-service.js';
import { HardwareConfiguration, PrintableReceiptDocument } from '../../infrastructure/hardware/types.js';
import { GroceryService } from '../../application/grocery/grocery.service.js';
import { ClothingService } from '../../application/clothing/clothing.service.js';
import { ReportingService } from '../../application/reporting/reporting.service.js';
import { FiscalService } from '../../application/fiscal/fiscal.service.js';
import { FiscalRepository } from '../../infrastructure/repositories/fiscal.repository.js';
import { UpdateFiscalConfigDto } from '../../domain/fiscal/index.js';
import { BackupRestoreService } from '../../application/system/backup-restore.service.js';
import { SaleCalculator } from '../../domain/sales/sale-calculator.js';
import { Quantity } from '../../domain/common/quantity.js';
import { Money } from '../../domain/common/money.js';
import { generateUuid } from '../../domain/common/id.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export interface HttpServerDependencies {
  config: AppConfig;
  healthCheckService: HealthCheckService;
  persistenceTestService: PersistenceTestService;
  devicePairingManager: DevicePairingManager;
  identityService?: IdentityService;
  sessionService?: SessionService;
  managerApprovalService?: ManagerApprovalService;
  productService?: ProductService;
  inventoryService?: InventoryService;
  purchasingService?: PurchasingService;
  saleService?: SaleService;
  shiftService?: ShiftService;
  shiftRepo?: ShiftRepository;
  catalogRepo?: CatalogRepository;
  saleRepo?: SaleRepository;
  orgRepo?: OrganizationRepository;
  supplierRepo?: SupplierRepository;
  purchasingRepo?: PurchasingRepository;
  stockAuditRepo?: StockAuditRepository;
  customerService?: CustomerService;
  customerRepo?: CustomerRepository;
  hardwareService?: HardwareService;
  groceryService?: GroceryService;
  clothingService?: ClothingService;
  reportingService?: ReportingService;
  fiscalService?: FiscalService;
  fiscalRepo?: FiscalRepository;
  backupRestoreService?: BackupRestoreService;
  mockSession?: AuthenticatedSessionDto;
}

declare module 'fastify' {
  interface FastifyRequest {
    authenticatedDevice?: PairedDevice;
    authenticatedSession?: AuthenticatedSessionDto;
    isLoopbackHost?: boolean;
  }
}

export function createHttpServer(deps: HttpServerDependencies, serverOptions?: { https?: { cert: string; key: string } }): FastifyInstance {
  const logger = getLogger();
  const app = fastify({
    logger: false,
    connectionTimeout: 15000,
    keepAliveTimeout: 5000,
    ...(serverOptions?.https
      ? {
          https: {
            ...serverOptions.https,
            minVersion: 'TLSv1.2'
          }
        }
      : {})
  });

  // Sensitive endpoint IP rate limiting
  const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();
  const enforceRateLimit = (ip: string, maxRequests = 30, windowMs = 60000) => {
    const now = Date.now();
    const bucket = rateLimitBuckets.get(ip);
    if (!bucket || now > bucket.resetAt) {
      rateLimitBuckets.set(ip, { count: 1, resetAt: now + windowMs });
      return;
    }
    bucket.count++;
    if (bucket.count > maxRequests) {
      const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
      throw new AppError(
        `Rate limit exceeded. Please wait ${retryAfter}s before retrying.`,
        ErrorCodes.TOO_MANY_ATTEMPTS,
        429,
        { retryAfter }
      );
    }
  };

  const authenticator = new LoopbackAuthenticator(deps.config.host.loopbackSecret);

  const requirePermission = (request: FastifyRequest, perm: string) => {
    const session = request.authenticatedSession;
    if (!session) {
      throw new AppError('Authentication required: Active user session required', ErrorCodes.UNAUTHORIZED, 401);
    }
    const hasPerm =
      session.permissions?.includes(perm) ||
      session.permissions?.includes('SETTINGS_MANAGE') ||
      session.roles?.includes('Administrator');
    if (!hasPerm) {
      throw new AppError(`Permission denied: ${perm} required`, ErrorCodes.FORBIDDEN, 403);
    }
  };

  // Enable CORS
  app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Loopback-Secret', 'X-Session-Token', 'x-session-token']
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

  // Public endpoints that do NOT require an active user session or loopback secret
  const PUBLIC_URLS = new Set([
    '/api/v1/health',
    '/api/v1/devices/pair',
    '/api/v1/auth/login',
    '/api/v1/auth/unlock',
    '/api/v1/auth/switch-user',
    '/api/v1/auth/manager-approval',
    '/api/v1/system/first-run-status',
    '/api/v1/system/setup-owner'
  ]);

  // Infrastructure / Loopback management endpoints
  const LOOPBACK_DEVICE_URLS = new Set([
    '/api/v1/system/status',
    '/api/v1/devices/pairing-code',
    '/api/v1/devices/status',
    '/api/v1/test/persistence'
  ]);

  // Global Authentication & Authorization Hook
  app.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    const pathname = request.url.split('?')[0];

    // 1. Unprotected public endpoints
    if (PUBLIC_URLS.has(pathname)) {
      return;
    }

    const authHeader = (request.headers['authorization'] as string) || '';
    const loopbackHeader = request.headers['x-loopback-secret'] as string | undefined;
    const sessionTokenHeader = (request.headers['x-session-token'] as string | undefined)?.trim();

    // 2. Validate loopback secret if provided
    if (loopbackHeader) {
      try {
        authenticator.validateSecret(loopbackHeader);
        request.isLoopbackHost = true;
      } catch (err) {
        if (err instanceof AppError) {
          reply.status(err.statusCode).send(err.toJSON());
          return reply;
        }
        throw err;
      }
    }

    // 3. Try device authentication if Bearer token was provided and not a session token
    let deviceAuthError: AppError | null = null;
    if (authHeader.startsWith('Bearer ') && !request.authenticatedSession && deps.devicePairingManager) {
      const token = authHeader.substring(7).trim();
      try {
        const device = deps.devicePairingManager.authenticateToken(token);
        request.authenticatedDevice = device;
      } catch (err) {
        if (err instanceof AppError) {
          deviceAuthError = err;
        }
      }
    }

    // 4. Loopback / Device infrastructure endpoints
    if (
      LOOPBACK_DEVICE_URLS.has(pathname) ||
      pathname.startsWith('/api/v1/devices/') ||
      pathname.startsWith('/api/v1/test/persistence')
    ) {
      if (deviceAuthError && !request.isLoopbackHost) {
        reply.status(deviceAuthError.statusCode).send(deviceAuthError.toJSON());
        return reply;
      }
      if (!request.isLoopbackHost && !request.authenticatedDevice) {
        try {
          authenticator.validateSecret(loopbackHeader);
          request.isLoopbackHost = true;
        } catch (err) {
          if (err instanceof AppError) {
            reply.status(err.statusCode).send(err.toJSON());
            return reply;
          }
          throw err;
        }
      }
      return;
    }

    // 5. Session authentication via X-Session-Token or Bearer token
    let sessionToken = sessionTokenHeader;
    if (!sessionToken && authHeader.startsWith('Bearer ')) {
      sessionToken = authHeader.substring(7).trim();
    }

    if (sessionToken) {
      if (deps.sessionService) {
        try {
          const sessionDto = await deps.sessionService.authenticateSession(sessionToken);
          request.authenticatedSession = sessionDto;
        } catch (err) {
          if (err instanceof AppError) {
            reply.status(err.statusCode).send(err.toJSON());
            return reply;
          }
          throw err;
        }
      } else if (deps.mockSession) {
        request.authenticatedSession = deps.mockSession;
      }
    }

    // 6. Test environment fallback: If sessionService is not configured and request is from verified loopback host
    if (!deps.sessionService && request.isLoopbackHost && !request.authenticatedSession) {
      let fallbackUserId =
        (request.body as any)?.userId ||
        (request.body as any)?.closedBy ||
        (request.body as any)?.createdBy ||
        (request.body as any)?.reconciledBy ||
        (request.body as any)?.receivedBy;

      if (!fallbackUserId) {
        const rawDb: any =
          (deps.devicePairingManager as any)?.db ||
          (deps.catalogRepo as any)?.db ||
          (deps.shiftRepo as any)?.db ||
          (deps.customerRepo as any)?.db ||
          (deps.fiscalRepo as any)?.db ||
          (deps.groceryService as any)?.groceryRepo?.db ||
          (deps.clothingService as any)?.clothingRepo?.db;
        if (rawDb) {
          try {
            const firstUser = rawDb.prepare('SELECT id FROM users LIMIT 1').get() as { id: string } | undefined;
            if (firstUser?.id) {
              fallbackUserId = firstUser.id;
            }
          } catch {}
        }
      }
      if (!fallbackUserId) {
        fallbackUserId = 'test_operator';
      }

      const fallbackOrgId = (request.body as any)?.organizationId || (request.query as any)?.organizationId || 'org_default';

      request.authenticatedSession = (deps.mockSession || {
        session: {
          id: 'test_session',
          user_id: fallbackUserId,
          device_id: 'HOST-01',
          session_token_hash: 'test_token_hash',
          started_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 86400000).toISOString(),
          last_seen_at: new Date().toISOString(),
          revoked_at: null,
          status: 'ACTIVE' as const
        },
        user: {
          id: fallbackUserId,
          organization_id: fallbackOrgId,
          username: 'test_operator',
          display_name: 'Test Operator',
          pin_hash: null,
          status: 'ACTIVE' as const,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        },
        roles: ['Administrator'],
        permissions: ['*']
      }) as AuthenticatedSessionDto;
    }

    // 7. For EVERY non-public route: a request without a valid session returns 401
    if (!request.authenticatedSession) {
      if (deviceAuthError && !request.isLoopbackHost) {
        reply.status(deviceAuthError.statusCode).send(deviceAuthError.toJSON());
        return reply;
      }
      reply.status(401).send({
        error: {
          code: ErrorCodes.UNAUTHORIZED,
          message: 'Authentication required: Active user session required'
        }
      });
      return reply;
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

  // Organization Profile (Protected)
  app.get('/api/v1/organization/profile', async (request: FastifyRequest<{ Querystring: { id?: string } }>) => {
    if (!deps.orgRepo) {
      throw new AppError('OrganizationRepository is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const orgId = request.query?.id || 'org_default';
    const org = deps.orgRepo.getOrganizationById(orgId);
    if (!org) {
      throw new AppError('Organization not found', ErrorCodes.NOT_FOUND, 404);
    }
    return org;
  });

  app.put('/api/v1/organization/profile', async (request: FastifyRequest<{
    Body: {
      id?: string;
      name?: string;
      legal_name?: string;
      tax_number?: string;
      currency_code?: string;
      timezone?: string;
      fiscal_mode?: 'OFF' | 'E_RECEIPT' | 'E_INVOICE';
    };
  }>) => {
    if (!deps.orgRepo) {
      throw new AppError('OrganizationRepository is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { id, name, legal_name, tax_number, currency_code, fiscal_mode } = request.body || {};
    const orgId = id || 'org_default';
    const updated = deps.orgRepo.updateOrganization(orgId, {
      name,
      legalName: legal_name,
      taxNumber: tax_number,
      currencyCode: currency_code,
      fiscalMode: fiscal_mode
    });
    return updated;
  });

  // System Diagnostics (Sanitized - Protected)
  app.get('/api/v1/system/diagnostics', async () => {
    const health = await deps.healthCheckService.execute();
    const osModule = await import('node:os');
    const cpus = osModule.cpus();
    const totalMem = osModule.totalmem();
    const freeMem = osModule.freemem();

    const diagnostics = {
      timestamp: new Date().toISOString(),
      system: {
        platform: process.platform,
        arch: process.arch,
        nodeVersion: process.version,
        uptimeSeconds: Math.floor(process.uptime()),
        memoryUsage: process.memoryUsage(),
        osTotalMemoryMb: Math.round(totalMem / (1024 * 1024)),
        osFreeMemoryMb: Math.round(freeMem / (1024 * 1024)),
        cpuCores: cpus.length,
        cpuModel: cpus[0]?.model || 'Generic CPU',
        pid: process.pid
      },
      database: {
        status: health.database.status,
        schemaVersion: health.database.schemaVersion,
        pragmas: health.database.pragmas,
        integrityCheck: health.database.integrityCheck
      },
      network: {
        mode: deps.config.mode,
        bindAddress: deps.config.host.bindAddress,
        port: deps.config.host.port,
        lanAddress: deps.config.host.lanAddress,
        lanPort: deps.config.host.lanPort,
        tlsEnabled: !!serverOptions?.https,
        tlsFingerprint: deps.config.host.tlsFingerprint || null
      },
      devices: {
        pairedDevicesCount: deps.devicePairingManager.listDevices().length
      },
      hardware: deps.hardwareService ? deps.hardwareService.getConfiguration() : null,
      fiscal: deps.fiscalService ? deps.fiscalService.getQueueStats() : null
    };

    return { diagnostics };
  });

  // First Run Status & Setup Owner Flow (mandated by Item 6)
  app.get('/api/v1/system/first-run-status', async () => {
    let userCount = 0;
    if (deps.identityService) {
      userCount = deps.identityService.getUserCount();
    }
    return {
      isFirstRun: userCount === 0,
      userCount
    };
  });

  app.post('/api/v1/system/setup-owner', async (request: FastifyRequest<{
    Body: {
      organizationId?: string;
      username: string;
      displayName: string;
      pin: string;
    };
  }>, reply) => {
    if (!deps.identityService) {
      throw new AppError('IdentityService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { organizationId, username, displayName, pin } = request.body || {};
    const owner = await deps.identityService.setupOwner({
      organizationId,
      username,
      displayName,
      pin
    });
    reply.status(201).send({ success: true, owner });
  });

  // Backup & Recovery: List backups
  app.get('/api/v1/system/backups', async (request: FastifyRequest) => {
    requirePermission(request, 'SETTINGS_MANAGE');
    if (!deps.backupRestoreService) {
      return { backups: [] };
    }
    const backups = await deps.backupRestoreService.listBackups();
    return { backups };
  });

  // Backup & Recovery: Trigger manual backup
  app.post('/api/v1/system/backups', async (request: FastifyRequest<{
    Body: { label?: string };
  }>) => {
    requirePermission(request, 'SETTINGS_MANAGE');
    if (!deps.backupRestoreService) {
      throw new AppError('BackupRestoreService is not configured', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const backup = await deps.backupRestoreService.createBackup(request.body?.label);
    return { success: true, backup };
  });

  // Backup & Recovery: Restore from backup
  app.post('/api/v1/system/backups/restore', async (request: FastifyRequest<{
    Body: { backupId?: string; backupFile?: string };
  }>) => {
    requirePermission(request, 'SETTINGS_MANAGE');
    if (!deps.backupRestoreService) {
      throw new AppError('BackupRestoreService is not configured', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const backupId = request.body?.backupId || request.body?.backupFile?.replace('.db', '');
    if (!backupId || typeof backupId !== 'string') {
      throw new AppError('backupId is required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    const result = await deps.backupRestoreService.restoreBackup(backupId);
    return { success: true, result };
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
    enforceRateLimit(request.ip);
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
    const devices = deps.devicePairingManager.listDevices();
    return { devices, pairedDevices: devices };
  });

  app.get('/api/v1/devices/status', async () => {
    const devices = deps.devicePairingManager.listDevices();
    return { devices, pairedDevices: devices };
  });

  // Device Status Update (Enable/Disable/Revoke)
  app.post('/api/v1/devices/status', async (request: FastifyRequest<{
    Body: { deviceId: string; status: 'ACTIVE' | 'DISABLED' | 'REVOKED' };
  }>) => {
    const { deviceId, status } = request.body || {};
    if (!deviceId || !status) {
      throw new AppError('deviceId and status are required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    let success = false;
    if (status === 'REVOKED') {
      success = deps.devicePairingManager.revokeDevice(deviceId);
    } else if (status === 'DISABLED') {
      success = deps.devicePairingManager.disableDevice(deviceId);
    } else if (status === 'ACTIVE') {
      success = deps.devicePairingManager.enableDevice(deviceId);
    }
    return { success, deviceId, status };
  });

  // -------------------------------------------------------------
  // AUTHENTICATION & SESSION MANAGEMENT
  // -------------------------------------------------------------
  app.post('/api/v1/auth/login', async (request: FastifyRequest<{
    Body: { username: string; pin: string; deviceId?: string; organizationId?: string };
  }>) => {
    enforceRateLimit(request.ip);
    if (!deps.sessionService) {
      throw new AppError('SessionService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { username, pin, deviceId, organizationId } = request.body || {};
    if (!username || !pin) {
      throw new AppError('Username and PIN are required', ErrorCodes.VALIDATION_FAILED, 400);
    }

    const effectiveDeviceId = deviceId || request.authenticatedDevice?.device_id || 'HOST-01';
    return deps.sessionService.login({
      username,
      pin,
      deviceId: effectiveDeviceId,
      organizationId
    });
  });

  app.post('/api/v1/auth/logout', async (request: FastifyRequest<{
    Body: { sessionToken?: string };
  }>) => {
    if (!deps.sessionService) {
      throw new AppError('SessionService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const token = request.body?.sessionToken || (request.headers['x-session-token'] as string);
    if (token) {
      deps.sessionService.logout(token);
    }
    return { success: true };
  });

  app.post('/api/v1/auth/lock', async (request: FastifyRequest<{
    Body: { sessionToken?: string };
  }>) => {
    if (!deps.sessionService) {
      throw new AppError('SessionService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const token = request.body?.sessionToken || (request.headers['x-session-token'] as string);
    if (!token) {
      throw new AppError('sessionToken is required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    deps.sessionService.lock(token);
    return { success: true, status: 'LOCKED' };
  });

  app.post('/api/v1/auth/unlock', async (request: FastifyRequest<{
    Body: { sessionToken?: string; pin: string };
  }>) => {
    if (!deps.sessionService) {
      throw new AppError('SessionService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const token = request.body?.sessionToken || (request.headers['x-session-token'] as string);
    const pin = request.body?.pin;
    if (!token || !pin) {
      throw new AppError('sessionToken and pin are required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    await deps.sessionService.unlock({ sessionToken: token, pin });
    return { success: true, status: 'ACTIVE' };
  });

  app.post('/api/v1/auth/switch-user', async (request: FastifyRequest<{
    Body: { currentSessionToken?: string; newUsername: string; newPin: string; deviceId?: string };
  }>) => {
    if (!deps.sessionService) {
      throw new AppError('SessionService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { currentSessionToken, newUsername, newPin, deviceId } = request.body || {};
    if (!newUsername || !newPin) {
      throw new AppError('newUsername and newPin are required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    const effectiveDeviceId = deviceId || request.authenticatedDevice?.device_id || 'HOST-01';
    return deps.sessionService.switchUser({
      currentSessionToken,
      newUsername,
      newPin,
      deviceId: effectiveDeviceId
    });
  });

  app.get('/api/v1/auth/me', async (request) => {
    return {
      authenticated: !!request.authenticatedSession,
      user: request.authenticatedSession?.user || null,
      roles: request.authenticatedSession?.roles || [],
      permissions: request.authenticatedSession?.permissions || [],
      caller: {
        isLoopbackHost: !!request.isLoopbackHost,
        deviceId: request.authenticatedDevice?.device_id || null,
        deviceName: request.authenticatedDevice?.device_name || null
      }
    };
  });

  app.post('/api/v1/auth/manager-approval', async (request: FastifyRequest<{
    Body: { organizationId?: string; managerUsername: string; managerPin: string; targetAction: string; requiredPermission?: string; reason?: string };
  }>) => {
    if (!deps.managerApprovalService) {
      throw new AppError('ManagerApprovalService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { organizationId, managerUsername, managerPin, targetAction, requiredPermission, reason } = request.body || {};
    if (!managerUsername || !managerPin || !targetAction) {
      throw new AppError('managerUsername, managerPin, and targetAction are required', ErrorCodes.VALIDATION_FAILED, 400);
    }

    const orgId = organizationId || 'org_default';
    return deps.managerApprovalService.verifyApproval({
      organizationId: orgId,
      managerUsername,
      managerPin,
      targetAction,
      requiredPermission,
      reason
    });
  });

  // -------------------------------------------------------------
  // USER MANAGEMENT
  // -------------------------------------------------------------
  app.get('/api/v1/users', async (request: FastifyRequest<{ Querystring: { organizationId?: string } }>) => {
    requirePermission(request, 'USER_MANAGE');
    if (!deps.identityService) {
      throw new AppError('IdentityService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const orgId = request.query?.organizationId || 'org_default';
    return { users: deps.identityService.listUsers(orgId) };
  });

  app.post('/api/v1/users', async (request: FastifyRequest<{
    Body: { organizationId?: string; username: string; displayName: string; pin?: string; roleIds?: string[] };
  }>, reply) => {
    requirePermission(request, 'USER_MANAGE');
    if (!deps.identityService) {
      throw new AppError('IdentityService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { organizationId, username, displayName, pin, roleIds } = request.body || {};
    const orgId = organizationId || 'org_default';
    const user = await deps.identityService.createUser({
      organizationId: orgId,
      username,
      displayName,
      pin,
      roleIds
    });
    reply.status(201).send({ success: true, user });
  });

  app.put('/api/v1/users/:id', async (request: FastifyRequest<{
    Params: { id: string };
    Body: { displayName?: string; status?: 'ACTIVE' | 'DISABLED'; roleIds?: string[] };
  }>) => {
    requirePermission(request, 'USER_MANAGE');
    if (!deps.identityService) {
      throw new AppError('IdentityService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const user = await deps.identityService.updateUser(request.params.id, request.body || {});
    return { success: true, user };
  });

  app.post('/api/v1/users/:id/pin', async (request: FastifyRequest<{
    Params: { id: string };
    Body: { pin: string };
  }>) => {
    requirePermission(request, 'USER_MANAGE');
    if (!deps.identityService) {
      throw new AppError('IdentityService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { pin } = request.body || {};
    if (!pin) {
      throw new AppError('pin is required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    await deps.identityService.setUserPin(request.params.id, pin);
    return { success: true };
  });

  // -------------------------------------------------------------
  // ROLES & PERMISSIONS
  // -------------------------------------------------------------
  app.get('/api/v1/roles', async (request: FastifyRequest<{ Querystring: { organizationId?: string } }>) => {
    requirePermission(request, 'USER_MANAGE');
    if (!deps.identityService) {
      throw new AppError('IdentityService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const orgId = request.query?.organizationId || 'org_default';
    return { roles: deps.identityService.listRoles(orgId) };
  });

  app.post('/api/v1/roles', async (request: FastifyRequest<{
    Body: { organizationId?: string; name: string; permissionCodes?: string[] };
  }>, reply) => {
    requirePermission(request, 'USER_MANAGE');
    if (!deps.identityService) {
      throw new AppError('IdentityService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { organizationId, name, permissionCodes } = request.body || {};
    const orgId = organizationId || 'org_default';
    const role = deps.identityService.createRole({
      organizationId: orgId,
      name,
      permissionCodes
    });
    reply.status(201).send({ success: true, role });
  });

  app.get('/api/v1/permissions', async () => {
    if (!deps.identityService) {
      throw new AppError('IdentityService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    return { permissions: deps.identityService.listPermissions() };
  });

  app.put('/api/v1/roles/:id/permissions', async (request: FastifyRequest<{
    Params: { id: string };
    Body: { permissionCodes: string[] };
  }>) => {
    requirePermission(request, 'USER_MANAGE');
    if (!deps.identityService) {
      throw new AppError('IdentityService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const permissionCodes = request.body?.permissionCodes || [];
    deps.identityService.syncRolePermissions(request.params.id, permissionCodes);
    return { success: true };
  });

  // -------------------------------------------------------------
  // SESSIONS (ADMIN)
  // -------------------------------------------------------------
  app.get('/api/v1/sessions', async (request: FastifyRequest) => {
    requirePermission(request, 'USER_MANAGE');
    if (!deps.sessionService) {
      throw new AppError('SessionService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    return { sessions: deps.sessionService.listActiveSessions() };
  });

  app.post('/api/v1/sessions/:id/revoke', async (request: FastifyRequest<{ Params: { id: string } }>) => {
    requirePermission(request, 'USER_MANAGE');
    if (!deps.sessionService) {
      throw new AppError('SessionService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    deps.sessionService.revokeSession(request.params.id);
    return { success: true, sessionId: request.params.id };
  });

  // -------------------------------------------------------------
  // POS CORE ENDPOINTS (Phase 3)
  // -------------------------------------------------------------
  app.get('/api/v1/pos/categories', async (request: FastifyRequest<{ Querystring: { organizationId?: string } }>) => {
    if (!deps.productService) {
      throw new AppError('ProductService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const orgId = request.query?.organizationId || 'org_default';
    return { categories: deps.productService.listCategories(orgId) };
  });

  app.get('/api/v1/pos/products', async (request: FastifyRequest<{
    Querystring: { organizationId?: string; categoryId?: string; search?: string };
  }>) => {
    if (!deps.productService) {
      throw new AppError('ProductService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { organizationId, categoryId, search } = request.query || {};
    const orgId = organizationId || 'org_default';
    const items = deps.productService.listSellableItems({
      organizationId: orgId,
      categoryId: categoryId || undefined,
      search: search || undefined
    });
    return { items };
  });

  app.post('/api/v1/pos/categories', async (request: FastifyRequest<{
    Body: { organizationId?: string; name: string; parentId?: string | null };
  }>, reply) => {
    if (!deps.productService) {
      throw new AppError('ProductService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { organizationId, name, parentId } = request.body || {};
    const orgId = organizationId || 'org_default';
    const category = deps.productService.createCategory({
      organizationId: orgId,
      name,
      parentId
    });
    reply.status(201).send(category);
  });

  app.post('/api/v1/pos/products', async (request: FastifyRequest<{
    Body: {
      organizationId?: string;
      categoryId?: string;
      name: string;
      sku: string;
      barcode?: string;
      priceMinor: number;
      taxCategoryId?: string;
    };
  }>, reply) => {
    if (!deps.productService || !deps.catalogRepo) {
      throw new AppError('ProductService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { organizationId, categoryId, name, sku, barcode, priceMinor, taxCategoryId } = request.body || {};
    const orgId = organizationId || 'org_default';
    const product = deps.productService.createProduct({
      organizationId: orgId,
      categoryId,
      name
    });
    const variant = deps.productService.createVariant({
      productId: product.id,
      name: 'Standard',
      baseUnitId: 'u_sys_piece',
      sku,
      taxCategoryId: taxCategoryId || 'tc_vat_standard',
      negativeStockPolicy: 'ALLOW',
      trackStock: true
    });
    const packaging = deps.productService.createPackaging({
      variantId: variant.id,
      unitId: 'u_sys_piece',
      factorToBase: 1,
      price: new Money(priceMinor),
      barcode,
      isDefault: true
    });
    reply.status(201).send({ product, variant, packaging });
  });

  app.get('/api/v1/pos/lookup-barcode', async (request: FastifyRequest<{ Querystring: { barcode: string } }>, reply) => {
    if (!deps.productService) {
      throw new AppError('ProductService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const barcode = request.query?.barcode?.trim();
    if (!barcode) {
      throw new AppError('barcode is required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    const item = deps.productService.findByBarcode(barcode);
    if (!item) {
      reply.status(404).send({ error: { code: ErrorCodes.NOT_FOUND, message: 'Item not found for barcode' }, item: null });
      return;
    }
    return { item };
  });

  app.post('/api/v1/pos/calculate', async (request: FastifyRequest<{
    Body: {
      items: Array<{
        packagingId: string;
        quantitySelling: number;
        lineDiscountMinor?: number;
        unitPriceMinor?: number;
      }>;
      documentDiscountMinor?: number;
    };
  }>) => {
    if (!deps.catalogRepo) {
      throw new AppError('CatalogRepository is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { items, documentDiscountMinor } = request.body || {};
    if (!items || items.length === 0) {
      return {
        subtotalMinor: 0,
        lineDiscountTotalMinor: 0,
        documentDiscountMinor: 0,
        discountTotalMinor: 0,
        taxableAmountMinor: 0,
        taxTotalMinor: 0,
        grandTotalMinor: 0,
        roundingMode: 'HALF_UP',
        roundingDeltaMinor: 0,
        lines: [],
        taxes: []
      };
    }

    const lineInputs = items.map((item) => {
      const details = deps.catalogRepo!.getPackagingDetails(item.packagingId);
      if (!details) {
        throw new AppError(`Packaging not found: ${item.packagingId}`, ErrorCodes.VALIDATION_ERROR, 400);
      }
      return {
        lineId: generateUuid(),
        variantId: details.variant.id,
        packagingId: details.packaging.id,
        productName: details.product.name,
        variantName: details.variant.name,
        sku: details.variant.sku,
        barcode: details.packaging.barcode,
        unitId: details.unit.id,
        unitName: details.unit.name,
        unitScale: details.unit.scale,
        baseScale: details.baseUnit.scale,
        factorToBase: details.packaging.factor_to_base,
        quantitySelling: Quantity.fromScaled(item.quantitySelling, details.unit.scale),
        unitPrice: item.unitPriceMinor !== undefined ? new Money(item.unitPriceMinor) : new Money(details.packaging.price),
        lineDiscount: item.lineDiscountMinor ? new Money(item.lineDiscountMinor) : Money.zero(),
        taxComponents: details.taxes
      };
    });

    const docDiscount = documentDiscountMinor ? new Money(documentDiscountMinor) : Money.zero();
    const result = SaleCalculator.calculateSale(lineInputs, docDiscount);

    const lineDiscountTotalMinor = result.lines.reduce((s, l) => s + l.lineDiscount.minorUnits, 0);
    const taxableAmountMinor = result.lines.reduce((s, l) => s + l.taxableAmount.minorUnits, 0);

    return {
      subtotalMinor: result.subtotal.minorUnits,
      lineDiscountTotalMinor,
      documentDiscountMinor: docDiscount.minorUnits,
      discountTotalMinor: result.discountTotal.minorUnits,
      taxableAmountMinor,
      taxTotalMinor: result.taxTotal.minorUnits,
      grandTotalMinor: result.grandTotal.minorUnits,
      roundingMode: result.roundingMode,
      roundingDeltaMinor: result.roundingDelta.minorUnits,
      lines: result.lines.map((l) => ({
        lineId: l.lineId,
        variantId: l.variantId,
        packagingId: l.packagingId,
        productName: l.productName,
        variantName: l.variantName,
        sku: l.sku,
        barcode: l.barcode,
        unitId: l.unitId,
        unitName: l.unitName,
        quantitySelling: l.quantitySelling.scaledValue,
        unitPriceMinor: l.unitPrice.minorUnits,
        grossLineAmountMinor: l.grossLineAmount.minorUnits,
        lineDiscountMinor: l.lineDiscount.minorUnits,
        allocatedDocumentDiscountMinor: l.allocatedDocumentDiscount.minorUnits,
        taxableAmountMinor: l.taxableAmount.minorUnits,
        taxTotalMinor: l.taxTotal.minorUnits,
        lineTotalMinor: l.lineTotal.minorUnits
      })),
      taxes: result.lines.flatMap((l) => l.taxes).map((t) => ({
        taxComponentId: t.taxComponentId,
        taxCode: t.taxCodeSnapshot,
        taxName: t.taxNameSnapshot,
        rateBasisPoints: t.rateBasisPoints,
        isInclusive: t.isInclusive ? 1 : 0,
        taxBaseMinor: t.taxBase.minorUnits,
        taxAmountMinor: t.taxAmount.minorUnits
      }))
    };
  });

  app.get('/api/v1/pos/shift/current', async (request: FastifyRequest<{ Querystring: { deviceId?: string } }>) => {
    if (!deps.shiftService) {
      throw new AppError('ShiftService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const deviceId = request.query?.deviceId || request.authenticatedDevice?.device_id || 'HOST-01';
    const shift = deps.shiftService.getActiveShift(deviceId);
    if (!shift) {
      return { active: false, shift: null, expectedCashMinor: 0 };
    }
    const expected = deps.shiftService.reconstructExpectedCash(shift.id);
    return {
      active: true,
      shift,
      expectedCashMinor: expected.minorUnits
    };
  });

  app.post('/api/v1/pos/shift/open', async (request: FastifyRequest<{
    Body: { openingCashMinor: number; deviceId?: string; branchId?: string; userId?: string };
  }>) => {
    if (!deps.shiftService) {
      throw new AppError('ShiftService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { openingCashMinor, deviceId, branchId } = request.body || {};
    const effectiveDeviceId = deviceId || request.authenticatedDevice?.device_id || request.authenticatedSession!.session?.device_id || 'HOST-01';
    const effectiveBranchId = branchId || 'br_main';
    const effectiveUserId = request.authenticatedSession!.user.id;
    const shift = deps.shiftService.openShift({
      branchId: effectiveBranchId,
      deviceId: effectiveDeviceId,
      userId: effectiveUserId,
      openingCash: new Money(openingCashMinor || 0),
      businessDate: new Date().toISOString().slice(0, 10)
    });
    return { success: true, shift };
  });

  app.post('/api/v1/pos/shift/close', async (request: FastifyRequest<{
    Body: { shiftId: string; actualCashMinor: number; closedBy?: string };
  }>) => {
    if (!deps.shiftService) {
      throw new AppError('ShiftService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const { shiftId, actualCashMinor } = request.body || {};
    if (!shiftId) {
      throw new AppError('shiftId is required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    const effectiveClosedBy = request.authenticatedSession!.user.id;
    const shift = deps.shiftService.closeShift({
      shiftId,
      actualCash: new Money(actualCashMinor || 0),
      closedBy: effectiveClosedBy
    });
    return { success: true, shift };
  });

  app.post('/api/v1/pos/sales/complete', async (request: FastifyRequest<{ Body: Partial<CompleteSaleDto> }>) => {
    if (!deps.saleService) {
      throw new AppError('SaleService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const body = request.body || {};

    let shiftOrgId: string | undefined;
    let shiftBranchId: string | undefined;
    let shiftDeviceId: string | undefined;

    if (body.shiftId && deps.shiftRepo) {
      const shift = deps.shiftRepo.getShiftById(body.shiftId);
      if (shift) {
        shiftDeviceId = shift.device_id;
        shiftBranchId = shift.branch_id;
        const branchRow = (deps.shiftRepo as any).db?.prepare('SELECT organization_id FROM branches WHERE id = ?').get(shift.branch_id) as { organization_id: string } | undefined;
        if (branchRow) {
          shiftOrgId = branchRow.organization_id;
        }
      }
    }

    const dto: CompleteSaleDto = {
      requestId: body.requestId || generateUuid(),
      organizationId: body.organizationId || shiftOrgId || 'org_default',
      branchId: body.branchId || shiftBranchId || 'br_main',
      deviceId: body.deviceId || shiftDeviceId || request.authenticatedDevice?.device_id || request.authenticatedSession!.session?.device_id || 'HOST-01',
      userId: request.authenticatedSession!.user.id,
      shiftId: body.shiftId || '',
      customerId: body.customerId,
      documentDiscountMinor: body.documentDiscountMinor || 0,
      items: body.items || [],
      payments: body.payments || []
    };

    if (!dto.shiftId) {
      throw new AppError('shiftId is required to complete sale', ErrorCodes.VALIDATION_FAILED, 400);
    }
    if (dto.items.length === 0) {
      throw new AppError('Sale items cannot be empty', ErrorCodes.VALIDATION_FAILED, 400);
    }

    const saleWithDetails = deps.saleService.completeSale(dto);

    // Rule 28: Hardware failures must NOT destroy or roll back completed business transactions
    let drawerTriggered = false;
    if (deps.hardwareService) {
      try {
        const hwConfig = deps.hardwareService.getConfiguration(dto.deviceId);
        const hasCash = dto.payments.some(p => p.paymentMethodId.toLowerCase().includes('cash'));
        if (hwConfig.drawer.enabled && hwConfig.drawer.openOnCashSale && hasCash) {
          await deps.hardwareService.openCashDrawer({
            reason: 'SALE_COMPLETED',
            organizationId: dto.organizationId,
            branchId: dto.branchId,
            deviceId: dto.deviceId,
            userId: dto.userId,
            shiftId: dto.shiftId
          });
          drawerTriggered = true;
        }
      } catch (hwErr) {
        logger.warn({ hwErr }, 'Non-fatal hardware failure during post-sale drawer trigger');
      }
    }

    return { success: true, saleWithDetails, drawerTriggered };
  });

  app.post('/api/v1/pos/sales/hold', async (request: FastifyRequest<{
    Body: {
      id?: string;
      label?: string;
      subtotalMinor: number;
      grandTotalMinor: number;
      items: unknown[];
      organizationId?: string;
      branchId?: string;
      deviceId?: string;
      userId?: string;
    };
  }>) => {
    if (!deps.saleRepo) {
      throw new AppError('SaleRepository is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const body = request.body || {};
    const holdId = body.id || generateUuid();
    deps.saleRepo.holdSale({
      id: holdId,
      organizationId: body.organizationId || 'org_default',
      branchId: body.branchId || 'br_main',
      deviceId: body.deviceId || request.authenticatedDevice?.device_id || request.authenticatedSession!.session?.device_id || 'HOST-01',
      userId: request.authenticatedSession!.user.id,
      label: body.label || 'Ticket #' + holdId.slice(0, 6).toUpperCase(),
      subtotalMinor: body.subtotalMinor || 0,
      grandTotalMinor: body.grandTotalMinor || 0,
      itemsJson: JSON.stringify(body.items || [])
    });
    return { success: true, heldSaleId: holdId };
  });

  app.get('/api/v1/pos/sales/held', async (request: FastifyRequest<{ Querystring: { deviceId?: string } }>) => {
    if (!deps.saleRepo) {
      throw new AppError('SaleRepository is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const deviceId = request.query?.deviceId || undefined;
    return { heldSales: deps.saleRepo.listHeldSales(deviceId) };
  });

  app.post('/api/v1/pos/sales/held/:id/recall', async (request: FastifyRequest<{ Params: { id: string } }>) => {
    if (!deps.saleRepo) {
      throw new AppError('SaleRepository is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const held = deps.saleRepo.getHeldSale(request.params.id);
    if (!held) {
      throw new AppError('Held sale not found', ErrorCodes.NOT_FOUND, 404);
    }
    deps.saleRepo.deleteHeldSale(request.params.id);
    return { success: true, heldSale: held };
  });

  app.delete('/api/v1/pos/sales/held/:id', async (request: FastifyRequest<{ Params: { id: string } }>) => {
    if (!deps.saleRepo) {
      throw new AppError('SaleRepository is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    deps.saleRepo.deleteHeldSale(request.params.id);
    return { success: true };
  });

  app.get('/api/v1/pos/sales/recent', async (request: FastifyRequest<{
    Querystring: { branchId?: string; limit?: string };
  }>) => {
    if (!deps.saleRepo) {
      throw new AppError('SaleRepository is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const branchId = request.query?.branchId || 'br_main';
    const limit = request.query?.limit ? parseInt(request.query.limit, 10) : 50;
    return { sales: deps.saleRepo.listRecentClosedSales(branchId, limit) };
  });

  app.get('/api/v1/pos/sales/:id', async (request: FastifyRequest<{ Params: { id: string } }>) => {
    if (!deps.saleRepo) {
      throw new AppError('SaleRepository is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const saleWithDetails = deps.saleRepo.getSaleWithDetails(request.params.id);
    if (!saleWithDetails) {
      throw new AppError('Sale not found', ErrorCodes.NOT_FOUND, 404);
    }
    const returnableMap = deps.saleRepo.getRemainingReturnableQuantities(request.params.id);
    const returnableQuantities = Object.fromEntries(returnableMap.entries());
    return { saleWithDetails, returnableQuantities };
  });

  app.post('/api/v1/pos/sales/return', async (request: FastifyRequest<{ Body: Partial<ProcessReturnDto> }>) => {
    if (!deps.saleService) {
      throw new AppError('SaleService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const body = request.body || {};
    const dto: ProcessReturnDto = {
      requestId: body.requestId || generateUuid(),
      originalSaleId: body.originalSaleId || '',
      organizationId: body.organizationId || 'org_default',
      branchId: body.branchId || 'br_main',
      deviceId: body.deviceId || request.authenticatedDevice?.device_id || request.authenticatedSession!.session?.device_id || 'HOST-01',
      userId: request.authenticatedSession!.user.id,
      shiftId: body.shiftId || '',
      items: body.items || [],
      refundPayments: body.refundPayments || []
    };
    if (!dto.originalSaleId) {
      throw new AppError('originalSaleId is required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    if (!dto.shiftId) {
      throw new AppError('shiftId is required to process return', ErrorCodes.VALIDATION_FAILED, 400);
    }
    if (dto.items.length === 0) {
      throw new AppError('Return items cannot be empty', ErrorCodes.VALIDATION_FAILED, 400);
    }
    const returnSale = deps.saleService.processReturn(dto);
    return { success: true, returnSaleWithDetails: returnSale };
  });

  app.post('/api/v1/pos/sales/:id/void', async (request: FastifyRequest<{
    Params: { id: string };
    Body: { reason?: string; deviceId?: string; requestId?: string };
  }>) => {
    if (!deps.saleService) {
      throw new AppError('SaleService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    requirePermission(request, 'SALE_VOID');
    const userId = request.authenticatedSession!.user.id;
    const deviceId = request.body?.deviceId || request.authenticatedDevice?.device_id || request.authenticatedSession!.session?.device_id || 'HOST-01';
    deps.saleService.voidSale({
      requestId: request.body?.requestId || generateUuid(),
      saleId: request.params.id,
      userId,
      deviceId,
      reason: request.body?.reason || 'Sale voided by authorized user'
    });
    return { success: true, status: 'VOIDED' };
  });

  app.get('/api/v1/pos/receipt/:id', async (request: FastifyRequest<{
    Params: { id: string };
    Querystring: { isReprint?: string };
  }>) => {
    if (!deps.saleRepo) {
      throw new AppError('SaleRepository is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const saleWithDetails = deps.saleRepo.getSaleWithDetails(request.params.id);
    if (!saleWithDetails) {
      throw new AppError('Sale not found', ErrorCodes.NOT_FOUND, 404);
    }
    const isReprint = request.query?.isReprint === 'true';
    return {
      saleId: request.params.id,
      documentNumber: saleWithDetails.sale.document_number,
      isCopy: isReprint,
      text: `${isReprint ? '*** نسخة / COPY ***\n' : ''}فاتورة مبيعات - سوبرماركت البركة\nرقم: ${saleWithDetails.sale.document_number}`,
      saleWithDetails
    };
  });

  app.get('/api/v1/pos/payment-methods', async (request: FastifyRequest<{ Querystring: { organizationId?: string } }>) => {
    if (!deps.orgRepo) {
      throw new AppError('OrganizationRepository is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const orgId = request.query?.organizationId || 'org_default';
    return { paymentMethods: deps.orgRepo.listPaymentMethods(orgId) };
  });

  // 6. Hardware Endpoints (Phase 4)
  app.get('/api/v1/hardware/config', async (request: FastifyRequest<{ Querystring: { deviceId?: string } }>) => {
    if (!deps.hardwareService) {
      throw new AppError('HardwareService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const deviceId = request.query?.deviceId || request.authenticatedDevice?.device_id || 'dev_main';
    return { config: deps.hardwareService.getConfiguration(deviceId) };
  });

  app.put('/api/v1/hardware/config', async (request: FastifyRequest<{ Body: HardwareConfiguration }>) => {
    if (!deps.hardwareService) {
      throw new AppError('HardwareService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const config = request.body;
    if (!config || !config.printer || !config.drawer || !config.scanner) {
      throw new AppError('Invalid hardware configuration payload', ErrorCodes.VALIDATION_FAILED, 400);
    }
    deps.hardwareService.saveConfiguration(config);
    return { success: true, config: deps.hardwareService.getConfiguration(config.deviceId) };
  });

  app.post('/api/v1/hardware/printer/test', async (request: FastifyRequest<{ Body: { storeName?: string } }>) => {
    if (!deps.hardwareService) {
      throw new AppError('HardwareService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const storeName = request.body?.storeName || 'POS Main Store';
    const result = await deps.hardwareService.testPrinter(storeName);
    return { success: result.success, result };
  });

  app.post('/api/v1/hardware/drawer/test', async () => {
    if (!deps.hardwareService) {
      throw new AppError('HardwareService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const result = await deps.hardwareService.testCashDrawer();
    return { success: result.success, result };
  });

  app.post('/api/v1/hardware/drawer/open', async (request: FastifyRequest<{
    Body: { note?: string; shiftId?: string; branchId?: string; organizationId?: string; userId?: string }
  }>) => {
    if (!deps.hardwareService) {
      throw new AppError('HardwareService is not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const body = request.body || {};
    const userId = request.authenticatedSession!.user.id;
    const result = await deps.hardwareService.openCashDrawer({
      reason: 'MANUAL_NO_SALE',
      userId,
      shiftId: body.shiftId,
      branchId: body.branchId,
      organizationId: body.organizationId,
      note: body.note || 'Manual drawer open (No Sale)'
    });
    return { success: result.success, result };
  });

  app.post('/api/v1/hardware/printer/print-sale', async (request: FastifyRequest<{
    Body: { saleId: string; storeName?: string }
  }>) => {
    if (!deps.hardwareService || !deps.saleRepo) {
      throw new AppError('Hardware or Sale repository not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const saleId = request.body?.saleId;
    if (!saleId) {
      throw new AppError('saleId is required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    const saleWithDetails = deps.saleRepo.getSaleWithDetails(saleId);
    if (!saleWithDetails) {
      throw new AppError('Sale not found', ErrorCodes.NOT_FOUND, 404);
    }

    const { sale, items, payments } = saleWithDetails;
    const doc: PrintableReceiptDocument = {
      storeName: request.body?.storeName || 'POS Main Store',
      title: 'فاتورة ضريبية مبسطة / SIMPLIFIED TAX INVOICE',
      invoiceNumber: sale.document_number || `INV-${sale.id.slice(0, 8)}`,
      date: sale.created_at,
      cashierName: 'Cashier',
      items: items.map(it => ({
        name: it.product_name_snapshot,
        variant: it.variant_name_snapshot,
        quantity: it.quantity,
        unitPriceMinor: it.unit_price,
        lineTotalMinor: it.line_total
      })),
      subtotalMinor: sale.subtotal,
      discountMinor: sale.discount_total,
      taxMinor: sale.tax_total,
      grandTotalMinor: sale.grand_total,
      payments: payments.map(p => ({
        methodName: p.payment_method_id,
        amountAppliedMinor: p.amount_applied
      })),
      qrPayload: `https://zatca.gov.sa/invoice/${sale.document_number || sale.id}`,
      footerText: 'شكراً لزيارتكم - Thank You'
    };

    const result = await deps.hardwareService.printReceipt(doc);
    return { success: result.success, result };
  });

  // ============================================================
  // PHASE 5: INVENTORY, PURCHASING, SUPPLIERS & AUDIT ENDPOINTS
  // ============================================================

  // Suppliers
  app.get('/api/v1/suppliers', async (request: FastifyRequest<{ Querystring: { organizationId?: string; onlyActive?: string } }>) => {
    if (!deps.supplierRepo) {
      throw new AppError('SupplierRepository not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const orgId = request.query?.organizationId || 'org_default';
    const onlyActive = request.query?.onlyActive === 'true';
    const suppliers = deps.supplierRepo.list(orgId, onlyActive);
    return { suppliers };
  });

  app.post('/api/v1/suppliers', async (request: FastifyRequest<{
    Body: {
      organizationId?: string;
      name: string;
      contactName?: string;
      phone?: string;
      email?: string;
      taxNumber?: string;
      address?: string;
    };
  }>, reply) => {
    if (!deps.supplierRepo) {
      throw new AppError('SupplierRepository not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const body = request.body;
    if (!body?.name) {
      throw new AppError('Supplier name is required', ErrorCodes.VALIDATION_ERROR, 400);
    }
    const now = new Date().toISOString();
    const id = generateUuid();
    const supplierRow = {
      id,
      organization_id: body.organizationId || 'org_default',
      name: body.name,
      contact_name: body.contactName || null,
      phone: body.phone || null,
      email: body.email || null,
      tax_number: body.taxNumber || null,
      address: body.address || null,
      is_active: 1,
      created_at: now,
      updated_at: now
    };
    deps.supplierRepo.create(supplierRow);
    reply.status(201).send({ success: true, supplier: supplierRow });
  });

  app.put('/api/v1/suppliers/:id', async (request: FastifyRequest<{
    Params: { id: string };
    Body: {
      name?: string;
      contactName?: string;
      phone?: string;
      email?: string;
      taxNumber?: string;
      address?: string;
      isActive?: boolean;
    };
  }>) => {
    if (!deps.supplierRepo) {
      throw new AppError('SupplierRepository not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const id = request.params.id;
    const body = request.body;
    deps.supplierRepo.update(id, {
      name: body.name,
      contact_name: body.contactName,
      phone: body.phone,
      email: body.email,
      tax_number: body.taxNumber,
      address: body.address,
      is_active: body.isActive !== undefined ? (body.isActive ? 1 : 0) : undefined
    });
    const updated = deps.supplierRepo.findById(id);
    return { success: true, supplier: updated };
  });

  // Purchasing & Receiving
  app.get('/api/v1/purchases', async (request: FastifyRequest<{ Querystring: { branchId?: string; status?: string } }>) => {
    if (!deps.purchasingService) {
      throw new AppError('PurchasingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const branchId = request.query?.branchId || 'br_main';
    const status = request.query?.status;
    const purchases = deps.purchasingService.listPurchases(branchId, status);
    return { purchases };
  });

  app.get('/api/v1/purchases/:id', async (request: FastifyRequest<{ Params: { id: string } }>) => {
    if (!deps.purchasingService) {
      throw new AppError('PurchasingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const purchase = deps.purchasingService.getPurchaseById(request.params.id);
    if (!purchase) {
      throw new AppError(`Purchase not found: ${request.params.id}`, ErrorCodes.NOT_FOUND, 404);
    }
    return { purchaseWithItems: purchase };
  });

  app.post('/api/v1/purchases', async (request: FastifyRequest<{
    Body: {
      organizationId?: string;
      branchId?: string;
      supplierId: string;
      supplierInvoiceNumber?: string;
      notes?: string;
      createdBy?: string;
      items: Array<{
        variantId: string;
        packagingId?: string;
        quantityOrdered: number;
        unitCostMinor: number;
        taxRateBasisPoints?: number;
      }>;
    };
  }>, reply) => {
    if (!deps.purchasingService) {
      throw new AppError('PurchasingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const body = request.body;
    const createdBy = request.authenticatedSession!.user.id;
    const purchase = deps.purchasingService.createPurchase({
      organizationId: body.organizationId || 'org_default',
      branchId: body.branchId || 'br_main',
      supplierId: body.supplierId,
      supplierInvoiceNumber: body.supplierInvoiceNumber,
      notes: body.notes,
      createdBy,
      items: body.items
    });
    reply.status(201).send({ success: true, purchaseWithItems: purchase });
  });

  app.post('/api/v1/purchases/:id/receive', async (request: FastifyRequest<{
    Params: { id: string };
    Body: {
      receivedBy?: string;
      items?: Array<{
        variantId: string;
        quantityReceived: number;
        unitCostMinor?: number;
      }>;
    };
  }>) => {
    if (!deps.purchasingService) {
      throw new AppError('PurchasingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const receivedBy = request.authenticatedSession!.user.id;
    const received = deps.purchasingService.receivePurchase({
      purchaseId: request.params.id,
      receivedBy,
      items: request.body?.items
    });
    return { success: true, purchaseWithItems: received };
  });

  app.post('/api/v1/purchases/:id/cancel', async (request: FastifyRequest<{ Params: { id: string } }>) => {
    if (!deps.purchasingService) {
      throw new AppError('PurchasingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    deps.purchasingService.cancelPurchase(request.params.id);
    return { success: true };
  });

  // Inventory Balances & Movements
  app.get('/api/v1/inventory/balances', async (request: FastifyRequest<{ Querystring: { branchId?: string } }>) => {
    if (!deps.inventoryService) {
      throw new AppError('InventoryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const branchId = request.query?.branchId || 'br_main';
    const balances = deps.inventoryService.listBalances(branchId);
    return { balances };
  });

  app.get('/api/v1/inventory/movements', async (request: FastifyRequest<{ Querystring: { branchId?: string; variantId?: string; limit?: string } }>) => {
    if (!deps.inventoryService) {
      throw new AppError('InventoryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const branchId = request.query?.branchId || 'br_main';
    const variantId = request.query?.variantId || undefined;
    const limit = request.query?.limit ? parseInt(request.query.limit, 10) : 50;
    const movements = deps.inventoryService.listMovements(branchId, { variantId, limit });
    return { movements };
  });

  // Stock Adjustments
  app.get('/api/v1/inventory/adjustments', async (request: FastifyRequest<{ Querystring: { branchId?: string } }>) => {
    if (!deps.inventoryService) {
      throw new AppError('InventoryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const branchId = request.query?.branchId || 'br_main';
    const adjustments = deps.inventoryService.listAdjustments(branchId);
    return { adjustments };
  });

  app.post('/api/v1/inventory/adjustments', async (request: FastifyRequest<{
    Body: {
      organizationId?: string;
      branchId?: string;
      reason: 'DAMAGED_GOODS' | 'EXPIRY' | 'INVENTORY_RECONCILIATION' | 'MANUAL_CORRECTION' | 'OTHER';
      notes?: string;
      createdBy?: string;
      items: Array<{
        variantId: string;
        quantityDeltaBase: number;
        unitCostMinor?: number;
      }>;
    };
  }>, reply) => {
    if (!deps.inventoryService) {
      throw new AppError('InventoryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    requirePermission(request, 'INVENTORY_ADJUST');
    const body = request.body;
    const createdBy = request.authenticatedSession!.user.id;
    const adjustment = deps.inventoryService.createStockAdjustment({
      organizationId: body.organizationId || 'org_default',
      branchId: body.branchId || 'br_main',
      reason: body.reason,
      notes: body.notes,
      createdBy,
      items: body.items
    });
    reply.status(201).send({ success: true, adjustment: adjustment.adjustment, items: adjustment.items });
  });

  // Stock Counts & Reconciliation
  app.get('/api/v1/inventory/counts', async (request: FastifyRequest<{ Querystring: { branchId?: string } }>) => {
    if (!deps.inventoryService) {
      throw new AppError('InventoryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const branchId = request.query?.branchId || 'br_main';
    const counts = deps.inventoryService.listStockCounts(branchId);
    return { counts };
  });

  app.get('/api/v1/inventory/counts/:id', async (request: FastifyRequest<{ Params: { id: string } }>) => {
    if (!deps.inventoryService) {
      throw new AppError('InventoryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const count = deps.inventoryService.getStockCountById(request.params.id);
    if (!count) {
      throw new AppError(`Stock count not found: ${request.params.id}`, ErrorCodes.NOT_FOUND, 404);
    }
    return { countWithItems: count };
  });

  app.post('/api/v1/inventory/counts', async (request: FastifyRequest<{
    Body: {
      organizationId?: string;
      branchId?: string;
      notes?: string;
      createdBy?: string;
      variantIds?: string[];
    };
  }>, reply) => {
    if (!deps.inventoryService) {
      throw new AppError('InventoryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const body = request.body;
    const createdBy = request.authenticatedSession!.user.id;
    const count = deps.inventoryService.startStockCount({
      organizationId: body.organizationId || 'org_default',
      branchId: body.branchId || 'br_main',
      notes: body.notes,
      createdBy,
      variantIds: body.variantIds
    });
    reply.status(201).send({ success: true, countWithItems: count });
  });

  app.post('/api/v1/inventory/counts/:id/items', async (request: FastifyRequest<{
    Params: { id: string };
    Body: {
      variantId: string;
      countedQuantity: number;
      notes?: string;
    };
  }>) => {
    if (!deps.inventoryService) {
      throw new AppError('InventoryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const body = request.body;
    deps.inventoryService.recordCountedItem(request.params.id, body.variantId, body.countedQuantity, body.notes);
    return { success: true };
  });

  app.post('/api/v1/inventory/counts/:id/reconcile', async (request: FastifyRequest<{
    Params: { id: string };
    Body: {
      reconciledBy?: string;
    };
  }>) => {
    if (!deps.inventoryService) {
      throw new AppError('InventoryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    requirePermission(request, 'INVENTORY_ADJUST');
    const reconciledBy = request.authenticatedSession!.user.id;
    const reconciled = deps.inventoryService.reconcileStockCount({
      stockCountId: request.params.id,
      reconciledBy
    });
    return { success: true, countWithItems: reconciled };
  });

  // ============================================================
  // PHASE 6: CUSTOMERS & CREDIT LEDGER ENDPOINTS
  // ============================================================
  app.get('/api/v1/customers', async (request: FastifyRequest<{
    Querystring: { organizationId?: string; search?: string; isActive?: string };
  }>) => {
    if (!deps.customerService) {
      throw new AppError('CustomerService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const orgId = request.query?.organizationId || 'org_default';
    const search = request.query?.search || undefined;
    const isActive = request.query?.isActive !== undefined ? request.query.isActive === 'true' : undefined;
    const customers = deps.customerService.listCustomers(orgId, { search, isActive });
    return { customers };
  });

  app.get('/api/v1/customers/:id', async (request: FastifyRequest<{ Params: { id: string } }>) => {
    if (!deps.customerService) {
      throw new AppError('CustomerService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const customer = deps.customerService.getCustomer(request.params.id);
    return { customer };
  });

  app.post('/api/v1/customers', async (request: FastifyRequest<{
    Body: {
      organizationId?: string;
      name: string;
      phone?: string;
      email?: string;
      taxNumber?: string;
      address?: string;
      notes?: string;
      creditLimitMinor?: number;
      creditLimit?: number;
      allowCredit?: boolean;
    };
  }>, reply) => {
    if (!deps.customerService) {
      throw new AppError('CustomerService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const body = request.body;
    if (!body?.name) {
      throw new AppError('Customer name is required', ErrorCodes.VALIDATION_FAILED, 400);
    }
    const customer = deps.customerService.createCustomer({
      organizationId: body.organizationId || 'org_default',
      name: body.name,
      phone: body.phone,
      email: body.email,
      taxNumber: body.taxNumber,
      address: body.address,
      notes: body.notes,
      creditLimit: body.creditLimitMinor ?? body.creditLimit,
      allowCredit: body.allowCredit
    });
    reply.status(201).send({ success: true, customer });
  });

  app.put('/api/v1/customers/:id', async (request: FastifyRequest<{
    Params: { id: string };
    Body: {
      name?: string;
      phone?: string;
      email?: string;
      taxNumber?: string;
      address?: string;
      notes?: string;
      creditLimitMinor?: number;
      creditLimit?: number;
      allowCredit?: boolean;
      isActive?: boolean;
    };
  }>) => {
    if (!deps.customerService) {
      throw new AppError('CustomerService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const body = request.body;
    const updated = deps.customerService.updateCustomer(request.params.id, {
      name: body.name,
      phone: body.phone,
      email: body.email,
      taxNumber: body.taxNumber,
      address: body.address,
      notes: body.notes,
      creditLimit: body.creditLimitMinor ?? body.creditLimit,
      allowCredit: body.allowCredit,
      isActive: body.isActive
    });
    return { success: true, customer: updated };
  });

  app.get('/api/v1/customers/:id/statement', async (request: FastifyRequest<{
    Params: { id: string };
    Querystring: { limit?: string };
  }>) => {
    if (!deps.customerService) {
      throw new AppError('CustomerService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const limit = request.query?.limit ? parseInt(request.query.limit, 10) : 100;
    const statement = deps.customerService.getStatement(request.params.id, limit);
    return {
      statement,
      customer: statement.customer,
      ledger: statement.ledger,
      payments: statement.payments,
      totalPayments: statement.totalPayments
    };
  });

  app.get('/api/v1/customers/:id/ledger', async (request: FastifyRequest<{
    Params: { id: string };
    Querystring: { limit?: string };
  }>) => {
    if (!deps.customerService) {
      throw new AppError('CustomerService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const limit = request.query?.limit ? parseInt(request.query.limit, 10) : 100;
    const statement = deps.customerService.getStatement(request.params.id, limit);
    return { ledger: statement.ledger, customer: statement.customer };
  });

  app.post('/api/v1/customers/:id/payments', async (request: FastifyRequest<{
    Params: { id: string };
    Body: {
      organizationId?: string;
      branchId?: string;
      deviceId?: string;
      shiftId?: string;
      paymentMethodId: string;
      amountMinor: number;
      referenceNumber?: string;
      notes?: string;
      userId?: string;
    };
  }>, reply) => {
    if (!deps.customerService) {
      throw new AppError('CustomerService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    const body = request.body;
    const userId = request.authenticatedSession!.user.id;
    const result = deps.customerService.recordCustomerPayment({
      organizationId: body.organizationId || 'org_default',
      branchId: body.branchId || 'br_main',
      deviceId: body.deviceId || request.authenticatedDevice?.device_id || request.authenticatedSession!.session?.device_id || 'HOST-01',
      shiftId: body.shiftId,
      customerId: request.params.id,
      paymentMethodId: body.paymentMethodId,
      amountMinor: body.amountMinor,
      referenceNumber: body.referenceNumber,
      notes: body.notes,
      userId
    });
    reply.status(201).send({ success: true, ...result });
  });

  app.post('/api/v1/customers/:id/adjust', async (request: FastifyRequest<{
    Params: { id: string };
    Body: {
      organizationId?: string;
      amountMinor: number;
      direction: 'DEBIT' | 'CREDIT';
      notes?: string;
      userId?: string;
    };
  }>, reply) => {
    if (!deps.customerService) {
      throw new AppError('CustomerService not available', ErrorCodes.INTERNAL_ERROR, 500);
    }
    requirePermission(request, 'CUSTOMER_MANAGE');
    const body = request.body;
    const userId = request.authenticatedSession!.user.id;
    const result = deps.customerService.adjustBalance({
      organizationId: body.organizationId || 'org_default',
      customerId: request.params.id,
      amountMinor: body.amountMinor,
      direction: body.direction,
      notes: body.notes,
      userId
    });
    reply.status(200).send({ success: true, ...result });
  });

  // ── Grocery Module Routes ────────────────────────────────────────────────

  // GET /api/v1/grocery/formats — list weighted barcode formats
  app.get('/api/v1/grocery/formats', async (request: FastifyRequest<{ Querystring: { organizationId?: string } }>) => {
    if (!deps.groceryService) throw new AppError('GroceryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || 'org_default';
    return { formats: deps.groceryService.listBarcodeFormats(orgId) };
  });

  // POST /api/v1/grocery/formats — create weighted barcode format
  app.post('/api/v1/grocery/formats', async (request: FastifyRequest<{
    Body: {
      organizationId?: string;
      name: string;
      prefix: string;
      barcodeLength?: number;
      itemCodeStart?: number;
      itemCodeLength?: number;
      valueStart?: number;
      valueLength?: number;
      valueType?: 'WEIGHT' | 'PRICE';
      valueScale?: number;
    };
  }>, reply) => {
    if (!deps.groceryService) throw new AppError('GroceryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const body = request.body;
    const format = deps.groceryService.createBarcodeFormat({
      organizationId: body.organizationId || 'org_default',
      ...body
    });
    reply.status(201).send({ success: true, format });
  });

  // PUT /api/v1/grocery/formats/:id — update weighted barcode format
  app.put('/api/v1/grocery/formats/:id', async (request: FastifyRequest<{
    Params: { id: string };
    Body: Partial<{
      name: string;
      prefix: string;
      barcodeLength: number;
      valueType: 'WEIGHT' | 'PRICE';
      isActive: boolean;
    }>;
  }>, reply) => {
    if (!deps.groceryService) throw new AppError('GroceryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const format = deps.groceryService.updateBarcodeFormat(request.params.id, request.body);
    reply.status(200).send({ success: true, format });
  });

  // POST /api/v1/grocery/parse-barcode — parse a weighted barcode
  app.post('/api/v1/grocery/parse-barcode', async (request: FastifyRequest<{
    Body: { organizationId?: string; barcode: string };
  }>) => {
    if (!deps.groceryService) throw new AppError('GroceryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const { organizationId = 'org_default', barcode } = request.body;
    const result = deps.groceryService.parseBarcode(organizationId, barcode);
    return { result };
  });

  // GET /api/v1/grocery/batches/:branchId/:variantId — list batches for a variant
  app.get('/api/v1/grocery/batches/:branchId/:variantId', async (request: FastifyRequest<{
    Params: { branchId: string; variantId: string };
    Querystring: { includeExhausted?: string };
  }>) => {
    if (!deps.groceryService) throw new AppError('GroceryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const includeExhausted = request.query.includeExhausted === 'true';
    const batches = deps.groceryService.listBatchesByVariant(
      request.params.branchId, request.params.variantId, includeExhausted
    );
    return { batches };
  });

  // POST /api/v1/grocery/batches — create a new batch
  app.post('/api/v1/grocery/batches', async (request: FastifyRequest<{
    Body: {
      organizationId?: string;
      branchId: string;
      variantId: string;
      stockMovementId: string;
      batchNumber: string;
      expiryDate?: string | null;
      receivedQuantity: number;
      unitCostScaled?: number | null;
      notes?: string | null;
    };
  }>, reply) => {
    if (!deps.groceryService) throw new AppError('GroceryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const body = request.body;
    const userId = request.authenticatedSession!.user.id;
    const batch = deps.groceryService.createBatch({
      organizationId: body.organizationId || 'org_default',
      branchId: body.branchId,
      variantId: body.variantId,
      stockMovementId: body.stockMovementId,
      batchNumber: body.batchNumber,
      expiryDate: body.expiryDate,
      receivedQuantity: body.receivedQuantity,
      unitCostScaled: body.unitCostScaled,
      notes: body.notes,
      userId
    });
    reply.status(201).send({ success: true, batch });
  });

  // GET /api/v1/grocery/expiring — list expiring batches
  app.get('/api/v1/grocery/expiring', async (request: FastifyRequest<{
    Querystring: { organizationId?: string; withinDays?: string };
  }>) => {
    if (!deps.groceryService) throw new AppError('GroceryService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || 'org_default';
    const withinDays = parseInt(request.query.withinDays || '30', 10);
    const batches = deps.groceryService.listExpiringBatches(orgId, withinDays);
    return { batches };
  });

  // ── Clothing Module Routes ────────────────────────────────────────────────

  // GET /api/v1/clothing/attributes — list attribute definitions with values
  app.get('/api/v1/clothing/attributes', async (request: FastifyRequest<{ Querystring: { organizationId?: string } }>) => {
    if (!deps.clothingService) throw new AppError('ClothingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || 'org_default';
    const matrix = deps.clothingService.getAttributeMatrix(orgId);
    return { attributes: matrix };
  });

  // POST /api/v1/clothing/attributes — create attribute definition
  app.post('/api/v1/clothing/attributes', async (request: FastifyRequest<{
    Body: { organizationId?: string; name: string; displayNameAr: string; sortOrder?: number };
  }>, reply) => {
    if (!deps.clothingService) throw new AppError('ClothingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const body = request.body;
    const attr = deps.clothingService.createAttributeDefinition({
      organizationId: body.organizationId || 'org_default',
      name: body.name,
      displayNameAr: body.displayNameAr,
      sortOrder: body.sortOrder
    });
    reply.status(201).send({ success: true, attribute: attr });
  });

  // PUT /api/v1/clothing/attributes/:id — update attribute definition
  app.put('/api/v1/clothing/attributes/:id', async (request: FastifyRequest<{
    Params: { id: string };
    Body: Partial<{ name: string; displayNameAr: string; sortOrder: number; isActive: boolean }>;
  }>, reply) => {
    if (!deps.clothingService) throw new AppError('ClothingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const attr = deps.clothingService.updateAttributeDefinition(request.params.id, request.body);
    reply.status(200).send({ success: true, attribute: attr });
  });

  // POST /api/v1/clothing/attributes/:id/values — create attribute value
  app.post('/api/v1/clothing/attributes/:id/values', async (request: FastifyRequest<{
    Params: { id: string };
    Body: { value: string; displayNameAr: string; sortOrder?: number };
  }>, reply) => {
    if (!deps.clothingService) throw new AppError('ClothingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const body = request.body;
    const val = deps.clothingService.createAttributeValue({
      attributeId: request.params.id,
      value: body.value,
      displayNameAr: body.displayNameAr,
      sortOrder: body.sortOrder
    });
    reply.status(201).send({ success: true, value: val });
  });

  // GET /api/v1/clothing/variant/:variantId/attributes — get variant attributes
  app.get('/api/v1/clothing/variant/:variantId/attributes', async (request: FastifyRequest<{
    Params: { variantId: string };
  }>) => {
    if (!deps.clothingService) throw new AppError('ClothingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const attrs = deps.clothingService.getVariantAttributes(request.params.variantId);
    return { attributes: attrs };
  });

  // PUT /api/v1/clothing/variant/:variantId/attributes — set variant attribute
  app.put('/api/v1/clothing/variant/:variantId/attributes', async (request: FastifyRequest<{
    Params: { variantId: string };
    Body: { attributeId: string; attributeValueId: string };
  }>, reply) => {
    if (!deps.clothingService) throw new AppError('ClothingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    deps.clothingService.setVariantAttribute({
      variantId: request.params.variantId,
      attributeId: request.body.attributeId,
      attributeValueId: request.body.attributeValueId
    });
    reply.status(200).send({ success: true });
  });

  // DELETE /api/v1/clothing/variant/:variantId/attributes/:attributeId
  app.delete('/api/v1/clothing/variant/:variantId/attributes/:attributeId', async (request: FastifyRequest<{
    Params: { variantId: string; attributeId: string };
  }>, reply) => {
    if (!deps.clothingService) throw new AppError('ClothingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    deps.clothingService.removeVariantAttribute(request.params.variantId, request.params.attributeId);
    reply.status(200).send({ success: true });
  });

  // GET /api/v1/clothing/product/:productId/variants — list variants with attributes
  app.get('/api/v1/clothing/product/:productId/variants', async (request: FastifyRequest<{
    Params: { productId: string };
  }>) => {
    if (!deps.clothingService) throw new AppError('ClothingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const variants = deps.clothingService.listVariantsWithAttributes(request.params.productId);
    return { variants };
  });

  // ── Reporting Module Routes (Phase 8) ─────────────────────────────────────
  // GET /api/v1/reports/sales-summary
  app.get('/api/v1/reports/sales-summary', async (request: FastifyRequest<{
    Querystring: { organizationId?: string; branchId?: string; startDate?: string; endDate?: string };
  }>) => {
    if (!deps.reportingService) throw new AppError('ReportingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || request.authenticatedSession?.user.organization_id || 'org_default';
    const today = new Date().toISOString().slice(0, 10);
    const startDate = request.query.startDate || today;
    const endDate = request.query.endDate || startDate;
    const report = deps.reportingService.getSalesSummary({
      organizationId: orgId,
      branchId: request.query.branchId,
      startDate,
      endDate
    });
    return { report };
  });

  // GET /api/v1/reports/payment-methods
  app.get('/api/v1/reports/payment-methods', async (request: FastifyRequest<{
    Querystring: { organizationId?: string; branchId?: string; startDate?: string; endDate?: string };
  }>) => {
    if (!deps.reportingService) throw new AppError('ReportingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || request.authenticatedSession?.user.organization_id || 'org_default';
    const today = new Date().toISOString().slice(0, 10);
    const startDate = request.query.startDate || today;
    const endDate = request.query.endDate || startDate;
    const report = deps.reportingService.getPaymentMethodsSummary({
      organizationId: orgId,
      branchId: request.query.branchId,
      startDate,
      endDate
    });
    return { report };
  });

  // GET /api/v1/reports/cashier-sales
  app.get('/api/v1/reports/cashier-sales', async (request: FastifyRequest<{
    Querystring: { organizationId?: string; branchId?: string; startDate?: string; endDate?: string };
  }>) => {
    if (!deps.reportingService) throw new AppError('ReportingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || request.authenticatedSession?.user.organization_id || 'org_default';
    const today = new Date().toISOString().slice(0, 10);
    const startDate = request.query.startDate || today;
    const endDate = request.query.endDate || startDate;
    const report = deps.reportingService.getCashierSalesReport({
      organizationId: orgId,
      branchId: request.query.branchId,
      startDate,
      endDate
    });
    return { report };
  });

  // GET /api/v1/reports/shifts
  app.get('/api/v1/reports/shifts', async (request: FastifyRequest<{
    Querystring: { organizationId?: string; branchId?: string; shiftId?: string; startDate?: string; endDate?: string };
  }>) => {
    if (!deps.reportingService) throw new AppError('ReportingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || request.authenticatedSession?.user.organization_id || 'org_default';
    const shifts = deps.reportingService.getShiftsReport({
      organizationId: orgId,
      branchId: request.query.branchId,
      shiftId: request.query.shiftId,
      startDate: request.query.startDate,
      endDate: request.query.endDate
    });
    return { shifts };
  });

  // GET /api/v1/reports/shifts/:id
  app.get('/api/v1/reports/shifts/:id', async (request: FastifyRequest<{
    Params: { id: string };
    Querystring: { organizationId?: string };
  }>, reply) => {
    if (!deps.reportingService) throw new AppError('ReportingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || request.authenticatedSession?.user.organization_id || 'org_default';
    const detail = deps.reportingService.getShiftDetail(request.params.id, orgId);
    if (!detail) {
      reply.status(404).send({ error: { code: ErrorCodes.NOT_FOUND, message: 'Shift not found' } });
      return;
    }
    return { detail };
  });

  // GET /api/v1/reports/inventory
  app.get('/api/v1/reports/inventory', async (request: FastifyRequest<{
    Querystring: { organizationId?: string; branchId?: string; categoryId?: string; lowStockOnly?: string; threshold?: string };
  }>) => {
    if (!deps.reportingService) throw new AppError('ReportingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || request.authenticatedSession?.user.organization_id || 'org_default';
    const lowStockOnly = request.query.lowStockOnly === 'true' || request.query.lowStockOnly === '1';
    const threshold = request.query.threshold ? parseInt(request.query.threshold, 10) : undefined;
    const report = deps.reportingService.getInventoryReport({
      organizationId: orgId,
      branchId: request.query.branchId,
      categoryId: request.query.categoryId,
      lowStockOnly,
      lowStockThreshold: threshold
    });
    return { report };
  });

  // GET /api/v1/reports/tax-summary
  app.get('/api/v1/reports/tax-summary', async (request: FastifyRequest<{
    Querystring: { organizationId?: string; branchId?: string; startDate?: string; endDate?: string };
  }>) => {
    if (!deps.reportingService) throw new AppError('ReportingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || request.authenticatedSession?.user.organization_id || 'org_default';
    const today = new Date().toISOString().slice(0, 10);
    const startDate = request.query.startDate || today;
    const endDate = request.query.endDate || startDate;
    const report = deps.reportingService.getTaxSummaryReport({
      organizationId: orgId,
      branchId: request.query.branchId,
      startDate,
      endDate
    });
    return { report };
  });

  // GET /api/v1/reports/gross-profit
  app.get('/api/v1/reports/gross-profit', async (request: FastifyRequest<{
    Querystring: { organizationId?: string; branchId?: string; startDate?: string; endDate?: string };
  }>) => {
    if (!deps.reportingService) throw new AppError('ReportingService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || request.authenticatedSession?.user.organization_id || 'org_default';
    const today = new Date().toISOString().slice(0, 10);
    const startDate = request.query.startDate || today;
    const endDate = request.query.endDate || startDate;
    const report = deps.reportingService.getGrossProfitReport({
      organizationId: orgId,
      branchId: request.query.branchId,
      startDate,
      endDate
    });
    return { report };
  });

  // ─── FISCAL INTEGRATION ENDPOINTS (PHASE 9) ───────────────────────────────────

  // GET /api/v1/fiscal/config
  app.get('/api/v1/fiscal/config', async (request: FastifyRequest<{
    Querystring: { organizationId?: string; branchId?: string };
  }>) => {
    if (!deps.fiscalService) throw new AppError('FiscalService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || request.authenticatedSession?.user.organization_id || 'org_default';
    const config = deps.fiscalService.getConfig(orgId, request.query.branchId);
    const org = deps.orgRepo?.getOrganizationById(orgId);
    return {
      config,
      fiscalMode: org?.fiscal_mode || 'OFF'
    };
  });

  // PUT /api/v1/fiscal/config
  app.put('/api/v1/fiscal/config', async (request: FastifyRequest<{
    Body: {
      organizationId?: string;
      branchId?: string;
      fiscalMode?: 'OFF' | 'E_RECEIPT' | 'E_INVOICE';
      dto: UpdateFiscalConfigDto;
    };
  }>) => {
    if (!deps.fiscalService) throw new AppError('FiscalService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.body.organizationId || request.authenticatedSession?.user.organization_id || 'org_default';
    const updated = deps.fiscalService.updateConfig({
      organizationId: orgId,
      branchId: request.body.branchId,
      dto: request.body.dto || {}
    });

    if (request.body.fiscalMode && deps.orgRepo) {
      deps.orgRepo.updateOrganization(orgId, { fiscalMode: request.body.fiscalMode });
    }

    const org = deps.orgRepo?.getOrganizationById(orgId);
    return {
      success: true,
      config: updated,
      fiscalMode: org?.fiscal_mode || 'OFF'
    };
  });

  // GET /api/v1/fiscal/queue
  app.get('/api/v1/fiscal/queue', async (request: FastifyRequest<{
    Querystring: { organizationId?: string };
  }>) => {
    if (!deps.fiscalService) throw new AppError('FiscalService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || request.authenticatedSession?.user.organization_id || 'org_default';
    const stats = deps.fiscalService.getQueueStats(orgId);
    return { stats };
  });

  // GET /api/v1/fiscal/documents
  app.get('/api/v1/fiscal/documents', async (request: FastifyRequest<{
    Querystring: {
      organizationId?: string;
      branchId?: string;
      status?: string;
      channel?: string;
      limit?: string;
      offset?: string;
    };
  }>) => {
    if (!deps.fiscalService) throw new AppError('FiscalService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const orgId = request.query.organizationId || request.authenticatedSession?.user.organization_id || 'org_default';
    const limit = request.query.limit ? parseInt(request.query.limit, 10) : 50;
    const offset = request.query.offset ? parseInt(request.query.offset, 10) : 0;
    const result = deps.fiscalService.listDocuments({
      organizationId: orgId,
      branchId: request.query.branchId,
      status: request.query.status,
      channel: request.query.channel,
      limit,
      offset
    });
    return result;
  });

  // GET /api/v1/fiscal/documents/:id
  app.get('/api/v1/fiscal/documents/:id', async (request: FastifyRequest<{
    Params: { id: string };
  }>) => {
    if (!deps.fiscalService) throw new AppError('FiscalService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const details = deps.fiscalService.getDocumentDetails(request.params.id);
    if (!details) {
      throw new AppError('Fiscal document not found', ErrorCodes.NOT_FOUND, 404);
    }
    return { details };
  });

  // POST /api/v1/fiscal/process
  app.post('/api/v1/fiscal/process', async (request: FastifyRequest<{
    Body?: { batchSize?: number };
  }>) => {
    if (!deps.fiscalService) throw new AppError('FiscalService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const batchSize = request.body?.batchSize || 10;
    const result = await deps.fiscalService.processOutbox(batchSize);
    return { success: true, result };
  });

  // POST /api/v1/fiscal/retry/:id
  app.post('/api/v1/fiscal/retry/:id', async (request: FastifyRequest<{
    Params: { id: string };
  }>) => {
    if (!deps.fiscalService) throw new AppError('FiscalService not available', ErrorCodes.INTERNAL_ERROR, 500);
    const result = await deps.fiscalService.retryDocument(request.params.id);
    return result;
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
