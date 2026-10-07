import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { FastifyInstance } from 'fastify';
import { DatabaseConnection } from '../../src/infrastructure/database/connection.js';
import { MigrationRunner } from '../../src/infrastructure/database/migration-runner.js';
import { allMigrations } from '../../src/infrastructure/database/migrations/index.js';
import { createHttpServer } from '../../src/transport/http/server.js';
import { UserRepository } from '../../src/infrastructure/repositories/user.repository.js';
import { RoleRepository } from '../../src/infrastructure/repositories/role.repository.js';
import { SessionRepository } from '../../src/infrastructure/repositories/session.repository.js';
import { IdentityService } from '../../src/application/identity/identity.service.js';
import { SessionService } from '../../src/application/identity/session.service.js';
import { ManagerApprovalService } from '../../src/application/security/manager-approval.service.js';
import { Argon2PasswordHasher } from '../../src/infrastructure/security/argon2-password-hasher.js';
import { DevicePairingManager } from '../../src/infrastructure/security/device-pairing.js';
import { HealthCheckService } from '../../src/application/system/health-check.service.js';
import { PersistenceTestService } from '../../src/application/system/persistence-test.service.js';
import { CatalogRepository } from '../../src/infrastructure/repositories/catalog.repository.js';
import { InventoryRepository } from '../../src/infrastructure/repositories/inventory.repository.js';
import { ShiftRepository } from '../../src/infrastructure/repositories/shift.repository.js';
import { SaleRepository } from '../../src/infrastructure/repositories/sale.repository.js';
import { SequenceRepository } from '../../src/infrastructure/repositories/sequence.repository.js';
import { FiscalRepository } from '../../src/infrastructure/repositories/fiscal.repository.js';
import { IdempotencyRepository } from '../../src/infrastructure/repositories/idempotency.repository.js';
import { AuditRepository } from '../../src/infrastructure/repositories/audit.repository.js';
import { OrganizationRepository } from '../../src/infrastructure/repositories/organization.repository.js';
import { CustomerRepository } from '../../src/infrastructure/repositories/customer.repository.js';
import { ProductService } from '../../src/application/products/product.service.js';
import { InventoryService } from '../../src/application/inventory/inventory.service.js';
import { ShiftService } from '../../src/application/shifts/shift.service.js';
import { SaleService } from '../../src/application/sales/sale.service.js';
import { CustomerService } from '../../src/application/customers/customer.service.js';
import { BackupRestoreService } from '../../src/application/system/backup-restore.service.js';
import { generateUuid } from '../../src/domain/common/id.js';
import { ErrorCodes } from '../../src/core/errors/codes.js';
import { AppConfig, loadAppConfig } from '../../src/core/config/app-config.js';

describe('Security & Authentication Contracts (P0 Identity & Authorization Enforcement)', () => {
  let tempDir: string;
  let dbConn: DatabaseConnection;
  let server: FastifyInstance;
  const loopbackSecret = 'test-security-secret-1234567890abcdef1234567890';
  const orgId = 'org_' + generateUuid();
  const branchId = 'br_' + generateUuid();
  const deviceId = 'dev_' + generateUuid();

  let adminUserId: string;
  let cashierUserId: string;
  let cashierSessionToken: string;
  let adminSessionToken: string;

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-security-contract-'));
    process.env.POS_DATA_DIR = tempDir;
    process.env.POS_LOOPBACK_SECRET = loopbackSecret;

    const dbPath = path.join(tempDir, 'pos.db');
    dbConn = new DatabaseConnection(dbPath);
    dbConn.initialize();

    const migrationRunner = new MigrationRunner(dbConn.rawDb, allMigrations);
    migrationRunner.runPendingMigrations();

    const db = dbConn.rawDb;

    // 1. Seed org, branch, and device
    db.prepare(`
      INSERT INTO organizations (id, name, legal_name, tax_number, created_at, updated_at)
      VALUES (?, 'Security Test Org', 'Security Legal LLC', '300000000000003', datetime('now'), datetime('now'))
    `).run(orgId);

    db.prepare(`
      INSERT INTO branches (id, organization_id, code, name, status, created_at, updated_at)
      VALUES (?, ?, 'MAIN', 'Security Branch', 'ACTIVE', datetime('now'), datetime('now'))
    `).run(branchId, orgId);

    db.prepare(`
      INSERT INTO devices (id, branch_id, device_code, name, device_type, status, paired_at, created_at, updated_at)
      VALUES (?, ?, 'DEV-SEC', 'Security POS', 'POS', 'ACTIVE', datetime('now'), datetime('now'), datetime('now'))
    `).run(deviceId, branchId);

    // 2. Setup repositories & identity services
    const userRepo = new UserRepository(db);
    const roleRepo = new RoleRepository(db);
    const sessionRepo = new SessionRepository(db);
    const passwordHasher = new Argon2PasswordHasher();

    const identityService = new IdentityService(userRepo, roleRepo, passwordHasher);
    const sessionService = new SessionService(db, sessionRepo, userRepo, roleRepo, passwordHasher, { sessionTtlHours: 8 });
    const managerApprovalService = new ManagerApprovalService(userRepo, roleRepo, passwordHasher);

    // Seed Admin Role & User
    const adminRole = roleRepo.createRole({ organizationId: orgId, name: 'Administrator' });
    const allPerms = roleRepo.listPermissions();
    roleRepo.syncRolePermissions(adminRole.id, allPerms.map(p => p.id));

    const adminPin = await passwordHasher.hash('9999');
    const adminUser = userRepo.createUser({
      organizationId: orgId,
      username: 'admin',
      displayName: 'System Admin',
      pinHash: adminPin
    });
    adminUserId = adminUser.id;
    userRepo.assignRole(adminUserId, adminRole.id);

    // Seed Cashier Role & User (Only basic cashier permissions)
    const cashierRole = roleRepo.createRole({ organizationId: orgId, name: 'Cashier' });
    const permMap = new Map(allPerms.map(p => [p.code, p.id]));
    const cashPermCodes = ['SALE_CREATE', 'SHIFT_OPEN', 'SHIFT_CLOSE', 'RETURN_CREATE'];
    const cashPermIds = cashPermCodes.map(code => permMap.get(code)!).filter(Boolean);
    roleRepo.syncRolePermissions(cashierRole.id, cashPermIds);

    const cashierPin = await passwordHasher.hash('1234');
    const cashierUser = userRepo.createUser({
      organizationId: orgId,
      username: 'cashier1',
      displayName: 'Frontline Cashier',
      pinHash: cashierPin
    });
    cashierUserId = cashierUser.id;
    userRepo.assignRole(cashierUserId, cashierRole.id);

    // 3. Domain Repos & Services
    const catalogRepo = new CatalogRepository(db);
    const inventoryRepo = new InventoryRepository(db);
    const shiftRepo = new ShiftRepository(db);
    const saleRepo = new SaleRepository(db);
    const sequenceRepo = new SequenceRepository(db);
    const fiscalRepo = new FiscalRepository(db);
    const idempotencyRepo = new IdempotencyRepository(db);
    const auditRepo = new AuditRepository(db);
    const orgRepo = new OrganizationRepository(db);
    const customerRepo = new CustomerRepository(db);

    const productService = new ProductService(catalogRepo);
    const inventoryService = new InventoryService(inventoryRepo);
    const shiftService = new ShiftService(shiftRepo);
    const saleService = new SaleService(
      db,
      catalogRepo,
      inventoryRepo,
      shiftRepo,
      saleRepo,
      sequenceRepo,
      fiscalRepo,
      idempotencyRepo,
      auditRepo,
      orgRepo,
      customerRepo
    );
    const customerService = new CustomerService(customerRepo, orgRepo, shiftRepo);
    const backupRestoreService = new BackupRestoreService(dbConn, path.join(tempDir, 'backups'));

    const config = loadAppConfig({
      host: {
        bindAddress: '127.0.0.1',
        port: 0,
        loopbackSecret
      }
    });

    const healthCheckService = new HealthCheckService(dbConn, migrationRunner, config);
    const persistenceTestService = new PersistenceTestService(dbConn);
    const devicePairingManager = new DevicePairingManager(db);

    server = createHttpServer({
      config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager,
      identityService,
      sessionService,
      managerApprovalService,
      catalogRepo,
      shiftRepo,
      saleRepo,
      fiscalRepo,
      orgRepo,
      customerRepo,
      productService,
      inventoryService,
      shiftService,
      saleService,
      customerService,
      backupRestoreService
    });

    await server.ready();

    // 4. Authenticate Sessions for testing
    const adminLoginRes = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'admin', pin: '9999', deviceId }
    });
    adminSessionToken = JSON.parse(adminLoginRes.body).sessionToken;

    const cashierLoginRes = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username: 'cashier1', pin: '1234', deviceId }
    });
    cashierSessionToken = JSON.parse(cashierLoginRes.body).sessionToken;
  });

  afterAll(async () => {
    if (server) await server.close();
    if (dbConn) dbConn.close();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
    delete process.env.POS_DATA_DIR;
    delete process.env.POS_LOOPBACK_SECRET;
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 1. Dynamic 401 Enforcement on ALL non-public routes
  // ─────────────────────────────────────────────────────────────────────────────
  it('for EVERY non-public route, a request without a session returns 401 (generated dynamically)', async () => {
    const serverFilePath = path.resolve('src/transport/http/server.ts');
    const serverContent = fs.readFileSync(serverFilePath, 'utf-8');
    const routeRegex = /app\.(get|post|put|delete|patch)\(\s*['"]([^'"]+)['"]/g;

    const publicUrls = new Set([
      '/api/v1/health',
      '/api/v1/devices/pair',
      '/api/v1/auth/login',
      '/api/v1/auth/unlock',
      '/api/v1/auth/switch-user',
      '/api/v1/auth/manager-approval',
      '/api/v1/system/first-run-status',
      '/api/v1/system/setup-owner'
    ]);

    const loopbackInfrastructureUrls = new Set([
      '/api/v1/system/status',
      '/api/v1/devices/pairing-code',
      '/api/v1/devices/status',
      '/api/v1/test/persistence'
    ]);

    const nonPublicRoutes: Array<{ method: string; path: string }> = [];
    let match;
    while ((match = routeRegex.exec(serverContent)) !== null) {
      const method = match[1].toUpperCase();
      const routePath = match[2];

      if (publicUrls.has(routePath) || loopbackInfrastructureUrls.has(routePath) || routePath.startsWith('/api/v1/devices/')) {
        continue;
      }
      nonPublicRoutes.push({ method, path: routePath });
    }

    expect(nonPublicRoutes.length).toBeGreaterThanOrEqual(25);

    for (const route of nonPublicRoutes) {
      // Substitute route path parameters with dummy values
      const testUrl = route.path
        .replace(':id', 'dummy_id_123')
        .replace(':productId', 'dummy_prod_123')
        .replace(':barcode', '6221000000001');

      const res = await server.inject({
        method: route.method as any,
        url: testUrl,
        payload: route.method !== 'GET' ? {} : undefined
      });

      expect(res.statusCode, `Route ${route.method} ${route.path} should return 401 without session`).toBe(401);
      const json = JSON.parse(res.body);
      expect(json.error?.code).toBe(ErrorCodes.UNAUTHORIZED);
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 2. Client Identity Spoofing Protection (Actor Identity from Session ONLY)
  // ─────────────────────────────────────────────────────────────────────────────
  it('a request with a cashier session sending a different createdBy/userId in body is recorded under the session user', async () => {
    const evilSpoofedUserId = 'usr_evil_spoofed_hacker';

    // 1. Open shift as Cashier, but maliciously send evilSpoofedUserId in payload
    const openRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/shift/open',
      headers: {
        'x-session-token': cashierSessionToken
      },
      payload: {
        openingCashMinor: 10000,
        branchId,
        deviceId,
        userId: evilSpoofedUserId,
        createdBy: evilSpoofedUserId
      }
    });

    expect(openRes.statusCode).toBe(200);
    const shift = JSON.parse(openRes.body).shift;
    expect(shift.id).toBeDefined();

    // Verify shift was recorded strictly under cashierUserId
    expect(shift.user_id).toBe(cashierUserId);
    expect(shift.user_id).not.toBe(evilSpoofedUserId);

    const shiftInDb = dbConn.rawDb.prepare('SELECT user_id FROM shifts WHERE id = ?').get(shift.id) as { user_id: string };
    expect(shiftInDb.user_id).toBe(cashierUserId);

    // 2. Close shift as Cashier, maliciously sending evilSpoofedUserId in payload
    const closeRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/shift/close',
      headers: {
        'x-session-token': cashierSessionToken
      },
      payload: {
        shiftId: shift.id,
        actualCashMinor: 10000,
        closedBy: evilSpoofedUserId,
        userId: evilSpoofedUserId
      }
    });

    expect(closeRes.statusCode).toBe(200);
    const closedShift = JSON.parse(closeRes.body).shift;
    expect(closedShift.closed_by).toBe(cashierUserId);
    expect(closedShift.closed_by).not.toBe(evilSpoofedUserId);

    const closedInDb = dbConn.rawDb.prepare('SELECT closed_by FROM shifts WHERE id = ?').get(shift.id) as { closed_by: string };
    expect(closedInDb.closed_by).toBe(cashierUserId);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 3. RBAC 403 Forbidden for Cashier on Manager-Only Operations
  // ─────────────────────────────────────────────────────────────────────────────
  it('a cashier cannot call manager-only routes (void, adjustments, backup, user management) and gets 403', async () => {
    // A. SALE_VOID
    const voidRes = await server.inject({
      method: 'POST',
      url: '/api/v1/pos/sales/dummy_sale_id/void',
      headers: { 'x-session-token': cashierSessionToken },
      payload: { reason: 'Test unauthorized void' }
    });
    expect(voidRes.statusCode).toBe(403);
    expect(JSON.parse(voidRes.body).error.code).toBe(ErrorCodes.FORBIDDEN);

    // B. INVENTORY_ADJUST (stock adjustments)
    const adjustRes = await server.inject({
      method: 'POST',
      url: '/api/v1/inventory/adjustments',
      headers: { 'x-session-token': cashierSessionToken },
      payload: {
        branchId,
        variantId: 'v_dummy',
        quantityDelta: 5,
        reason: 'DAMAGE'
      }
    });
    expect(adjustRes.statusCode).toBe(403);
    expect(JSON.parse(adjustRes.body).error.code).toBe(ErrorCodes.FORBIDDEN);

    // C. INVENTORY_ADJUST (stock count reconcile)
    const reconcileRes = await server.inject({
      method: 'POST',
      url: '/api/v1/inventory/counts/cnt_dummy/reconcile',
      headers: { 'x-session-token': cashierSessionToken },
      payload: {}
    });
    expect(reconcileRes.statusCode).toBe(403);
    expect(JSON.parse(reconcileRes.body).error.code).toBe(ErrorCodes.FORBIDDEN);

    // D. SETTINGS_MANAGE (Trigger system backup)
    const backupRes = await server.inject({
      method: 'POST',
      url: '/api/v1/system/backups',
      headers: { 'x-session-token': cashierSessionToken },
      payload: { label: 'Unauthorized backup' }
    });
    expect(backupRes.statusCode).toBe(403);
    expect(JSON.parse(backupRes.body).error.code).toBe(ErrorCodes.FORBIDDEN);

    // E. SETTINGS_MANAGE (Restore system backup)
    const restoreRes = await server.inject({
      method: 'POST',
      url: '/api/v1/system/backups/restore',
      headers: { 'x-session-token': cashierSessionToken },
      payload: { backupId: 'bk_dummy' }
    });
    expect(restoreRes.statusCode).toBe(403);
    expect(JSON.parse(restoreRes.body).error.code).toBe(ErrorCodes.FORBIDDEN);

    // F. USER_MANAGE (List users)
    const listUsersRes = await server.inject({
      method: 'GET',
      url: '/api/v1/users',
      headers: { 'x-session-token': cashierSessionToken }
    });
    expect(listUsersRes.statusCode).toBe(403);
    expect(JSON.parse(listUsersRes.body).error.code).toBe(ErrorCodes.FORBIDDEN);

    // G. USER_MANAGE (Create user)
    const createUserRes = await server.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { 'x-session-token': cashierSessionToken },
      payload: {
        username: 'intruder',
        displayName: 'Intruder',
        pin: '1234'
      }
    });
    expect(createUserRes.statusCode).toBe(403);
    expect(JSON.parse(createUserRes.body).error.code).toBe(ErrorCodes.FORBIDDEN);

    // H. CUSTOMER_MANAGE (Balance Adjustment)
    const custAdjustRes = await server.inject({
      method: 'POST',
      url: '/api/v1/customers/cust_dummy/adjust',
      headers: { 'x-session-token': cashierSessionToken },
      payload: {
        amountMinor: 5000,
        direction: 'CREDIT',
        notes: 'Unauthorized credit'
      }
    });
    expect(custAdjustRes.statusCode).toBe(403);
    expect(JSON.parse(custAdjustRes.body).error.code).toBe(ErrorCodes.FORBIDDEN);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 4. Public Endpoints & Permanent First-Run Setup Lockdown
  // ─────────────────────────────────────────────────────────────────────────────
  it('confirms intentionally public routes and that first-run setup is permanently disabled after owner exists', async () => {
    // 1. GET /api/v1/health is public
    const healthRes = await server.inject({
      method: 'GET',
      url: '/api/v1/health'
    });
    expect(healthRes.statusCode).toBe(200);
    expect(JSON.parse(healthRes.body).status).toBe('healthy');

    // 2. GET /api/v1/system/first-run-status is public and reflects that users already exist
    const statusRes = await server.inject({
      method: 'GET',
      url: '/api/v1/system/first-run-status'
    });
    expect(statusRes.statusCode).toBe(200);
    const statusBody = JSON.parse(statusRes.body);
    expect(statusBody.isFirstRun).toBe(false);
    expect(statusBody.userCount).toBeGreaterThan(0);

    // 3. POST /api/v1/system/setup-owner MUST return 409 Conflict because owner already exists
    const setupRes = await server.inject({
      method: 'POST',
      url: '/api/v1/system/setup-owner',
      payload: {
        username: 'new_owner',
        displayName: 'New Owner',
        pin: '5566'
      }
    });
    expect(setupRes.statusCode).toBe(409);
    const setupError = JSON.parse(setupRes.body);
    expect(setupError.error.code).toBe(ErrorCodes.CONFLICT);
    expect(setupError.error.message).toContain('First-run setup has already been completed');

    // Verify even with different organizationId, setup-owner is permanently locked down
    const setupOtherOrgRes = await server.inject({
      method: 'POST',
      url: '/api/v1/system/setup-owner',
      payload: {
        organizationId: 'other_random_org',
        username: 'other_owner',
        displayName: 'Other Owner',
        pin: '5566'
      }
    });
    expect(setupOtherOrgRes.statusCode).toBe(409);
  });
});
