import fs from 'node:fs';
import path from 'node:path';
import { loadAppConfig, AppConfig, AppConfigOverrides } from '../core/config/app-config.js';
import { initializeLogger, getLogger } from '../core/logging/logger.js';
import { DatabaseConnection } from '../infrastructure/database/connection.js';
import { MigrationRunner } from '../infrastructure/database/migration-runner.js';
import { DevicePairingManager } from '../infrastructure/security/device-pairing.js';
import { ensureHostTlsCredentials, TlsCredentials } from '../infrastructure/security/tls.js';
import { HealthCheckService } from '../application/system/health-check.service.js';
import { PersistenceTestService } from '../application/system/persistence-test.service.js';
import { UserRepository } from '../infrastructure/repositories/user.repository.js';
import { RoleRepository } from '../infrastructure/repositories/role.repository.js';
import { SessionRepository } from '../infrastructure/repositories/session.repository.js';
import { CatalogRepository } from '../infrastructure/repositories/catalog.repository.js';
import { InventoryRepository } from '../infrastructure/repositories/inventory.repository.js';
import { ShiftRepository } from '../infrastructure/repositories/shift.repository.js';
import { SaleRepository } from '../infrastructure/repositories/sale.repository.js';
import { SequenceRepository } from '../infrastructure/repositories/sequence.repository.js';
import { FiscalRepository } from '../infrastructure/repositories/fiscal.repository.js';
import { IdempotencyRepository } from '../infrastructure/repositories/idempotency.repository.js';
import { AuditRepository } from '../infrastructure/repositories/audit.repository.js';
import { OrganizationRepository } from '../infrastructure/repositories/organization.repository.js';
import { ProductService } from '../application/products/product.service.js';
import { InventoryService } from '../application/inventory/inventory.service.js';
import { ShiftService } from '../application/shifts/shift.service.js';
import { SaleService } from '../application/sales/sale.service.js';
import { Argon2PasswordHasher } from '../infrastructure/security/argon2-password-hasher.js';
import { IdentityService } from '../application/identity/identity.service.js';
import { SessionService } from '../application/identity/session.service.js';
import { ManagerApprovalService } from '../application/security/manager-approval.service.js';
import { HardwareRepository } from '../infrastructure/hardware/hardware-repository.js';
import { HardwareService } from '../infrastructure/hardware/hardware-service.js';
import { SupplierRepository } from '../infrastructure/repositories/supplier.repository.js';
import { PurchasingRepository } from '../infrastructure/repositories/purchasing.repository.js';
import { StockAuditRepository } from '../infrastructure/repositories/stock-audit.repository.js';
import { PurchasingService } from '../application/purchasing/purchasing.service.js';
import { CustomerRepository } from '../infrastructure/repositories/customer.repository.js';
import { CustomerService } from '../application/customers/customer.service.js';
import { GroceryModuleRepository } from '../infrastructure/repositories/grocery.repository.js';
import { GroceryService } from '../application/grocery/grocery.service.js';
import { ClothingModuleRepository } from '../infrastructure/repositories/clothing.repository.js';
import { ClothingService } from '../application/clothing/clothing.service.js';
import { ReportingRepository } from '../infrastructure/repositories/reporting.repository.js';
import { ReportingService } from '../application/reporting/reporting.service.js';
import { FiscalService } from '../application/fiscal/fiscal.service.js';
import { BackupRestoreService } from '../application/system/backup-restore.service.js';
import { createHttpServer } from '../transport/http/server.js';
import { FastifyInstance } from 'fastify';

export class HostRuntime {
  private config: AppConfig;
  private dbConnection: DatabaseConnection | null = null;
  private migrationRunner: MigrationRunner | null = null;
  private backupRestoreService: BackupRestoreService | null = null;
  private devicePairingManager: DevicePairingManager | null = null;
  private identityService: IdentityService | null = null;
  private sessionService: SessionService | null = null;
  private managerApprovalService: ManagerApprovalService | null = null;
  private hardwareRepo: HardwareRepository | null = null;
  private hardwareService: HardwareService | null = null;
  private catalogRepo: CatalogRepository | null = null;
  private inventoryRepo: InventoryRepository | null = null;
  private shiftRepo: ShiftRepository | null = null;
  private saleRepo: SaleRepository | null = null;
  private sequenceRepo: SequenceRepository | null = null;
  private fiscalRepo: FiscalRepository | null = null;
  private idempotencyRepo: IdempotencyRepository | null = null;
  private auditRepo: AuditRepository | null = null;
  private orgRepo: OrganizationRepository | null = null;
  private supplierRepo: SupplierRepository | null = null;
  private purchasingRepo: PurchasingRepository | null = null;
  private stockAuditRepo: StockAuditRepository | null = null;
  private customerRepo: CustomerRepository | null = null;
  private customerService: CustomerService | null = null;
  private groceryRepo: GroceryModuleRepository | null = null;
  private groceryService: GroceryService | null = null;
  private clothingRepo: ClothingModuleRepository | null = null;
  private clothingService: ClothingService | null = null;
  private reportingRepo: ReportingRepository | null = null;
  private reportingService: ReportingService | null = null;
  private fiscalService: FiscalService | null = null;
  private productService: ProductService | null = null;
  private inventoryService: InventoryService | null = null;
  private purchasingService: PurchasingService | null = null;
  private shiftService: ShiftService | null = null;
  private saleService: SaleService | null = null;
  private loopbackServer: FastifyInstance | null = null;
  private lanServer: FastifyInstance | null = null;
  private isRunning: boolean = false;
  private tlsCredentials: TlsCredentials | null = null;

  constructor(customConfig?: AppConfigOverrides) {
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

  public getIdentityService(): IdentityService {
    if (!this.identityService) {
      throw new Error('IdentityService not initialized');
    }
    return this.identityService;
  }

  public getSessionService(): SessionService {
    if (!this.sessionService) {
      throw new Error('SessionService not initialized');
    }
    return this.sessionService;
  }

  public getProductService(): ProductService {
    if (!this.productService) {
      throw new Error('ProductService not initialized');
    }
    return this.productService;
  }

  public getSaleService(): SaleService {
    if (!this.saleService) {
      throw new Error('SaleService not initialized');
    }
    return this.saleService;
  }

  public getShiftService(): ShiftService {
    if (!this.shiftService) {
      throw new Error('ShiftService not initialized');
    }
    return this.shiftService;
  }

  public getManagerApprovalService(): ManagerApprovalService {
    if (!this.managerApprovalService) {
      throw new Error('ManagerApprovalService not initialized');
    }
    return this.managerApprovalService;
  }

  public getHardwareService(): HardwareService {
    if (!this.hardwareService) {
      throw new Error('HardwareService not initialized');
    }
    return this.hardwareService;
  }

  public getInventoryService(): InventoryService {
    if (!this.inventoryService) {
      throw new Error('InventoryService not initialized');
    }
    return this.inventoryService;
  }

  public getSupplierRepo(): SupplierRepository {
    if (!this.supplierRepo) {
      throw new Error('SupplierRepository not initialized');
    }
    return this.supplierRepo;
  }

  public getPurchasingRepo(): PurchasingRepository {
    if (!this.purchasingRepo) {
      throw new Error('PurchasingRepository not initialized');
    }
    return this.purchasingRepo;
  }

  public getStockAuditRepo(): StockAuditRepository {
    if (!this.stockAuditRepo) {
      throw new Error('StockAuditRepository not initialized');
    }
    return this.stockAuditRepo;
  }

  public getPurchasingService(): PurchasingService {
    if (!this.purchasingService) {
      throw new Error('PurchasingService not initialized');
    }
    return this.purchasingService;
  }

  public getCustomerService(): CustomerService {
    if (!this.customerService) {
      throw new Error('CustomerService not initialized');
    }
    return this.customerService;
  }

  public getCustomerRepo(): CustomerRepository {
    if (!this.customerRepo) {
      throw new Error('CustomerRepository not initialized');
    }
    return this.customerRepo;
  }

  public getGroceryService(): GroceryService {
    if (!this.groceryService) {
      throw new Error('GroceryService not initialized');
    }
    return this.groceryService;
  }

  public getGroceryRepo(): GroceryModuleRepository {
    if (!this.groceryRepo) {
      throw new Error('GroceryModuleRepository not initialized');
    }
    return this.groceryRepo;
  }

  public getClothingService(): ClothingService {
    if (!this.clothingService) {
      throw new Error('ClothingService not initialized');
    }
    return this.clothingService;
  }

  public getClothingRepo(): ClothingModuleRepository {
    if (!this.clothingRepo) {
      throw new Error('ClothingModuleRepository not initialized');
    }
    return this.clothingRepo;
  }

  public getReportingService(): ReportingService {
    if (!this.reportingService) {
      throw new Error('ReportingService not initialized');
    }
    return this.reportingService;
  }

  public getReportingRepo(): ReportingRepository {
    if (!this.reportingRepo) {
      throw new Error('ReportingRepository not initialized');
    }
    return this.reportingRepo;
  }

  public getFiscalService(): FiscalService {
    if (!this.fiscalService) {
      throw new Error('FiscalService not initialized');
    }
    return this.fiscalService;
  }

  public getFiscalRepo(): FiscalRepository {
    if (!this.fiscalRepo) {
      throw new Error('FiscalRepository not initialized');
    }
    return this.fiscalRepo;
  }

  public getBackupRestoreService(): BackupRestoreService {
    if (!this.backupRestoreService) {
      throw new Error('BackupRestoreService not initialized');
    }
    return this.backupRestoreService;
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

    // 5. Instantiate Identity & Security Services (Phase 2) & POS Core Services (Phase 3) & Hardware (Phase 4)
    const userRepo = new UserRepository(this.dbConnection.rawDb);
    const roleRepo = new RoleRepository(this.dbConnection.rawDb);
    const sessionRepo = new SessionRepository(this.dbConnection.rawDb);
    const passwordHasher = new Argon2PasswordHasher();

    this.catalogRepo = new CatalogRepository(this.dbConnection.rawDb);
    this.inventoryRepo = new InventoryRepository(this.dbConnection.rawDb);
    this.shiftRepo = new ShiftRepository(this.dbConnection.rawDb);
    this.saleRepo = new SaleRepository(this.dbConnection.rawDb);
    this.sequenceRepo = new SequenceRepository(this.dbConnection.rawDb);
    this.fiscalRepo = new FiscalRepository(this.dbConnection.rawDb);
    this.idempotencyRepo = new IdempotencyRepository(this.dbConnection.rawDb);
    this.auditRepo = new AuditRepository(this.dbConnection.rawDb);
    this.orgRepo = new OrganizationRepository(this.dbConnection.rawDb);
    this.supplierRepo = new SupplierRepository(this.dbConnection.rawDb);
    this.purchasingRepo = new PurchasingRepository(this.dbConnection.rawDb);
    this.stockAuditRepo = new StockAuditRepository(this.dbConnection.rawDb);
    this.customerRepo = new CustomerRepository(this.dbConnection.rawDb);
    this.groceryRepo = new GroceryModuleRepository(this.dbConnection.rawDb);
    this.clothingRepo = new ClothingModuleRepository(this.dbConnection.rawDb);
    this.reportingRepo = new ReportingRepository(this.dbConnection.rawDb);

    this.hardwareRepo = new HardwareRepository(this.dbConnection.rawDb);
    this.hardwareRepo.initialize();
    this.hardwareService = new HardwareService(this.hardwareRepo, this.auditRepo);

    this.identityService = new IdentityService(userRepo, roleRepo, passwordHasher);
    this.sessionService = new SessionService(
      this.dbConnection.rawDb,
      sessionRepo,
      userRepo,
      roleRepo,
      passwordHasher
    );
    this.managerApprovalService = new ManagerApprovalService(userRepo, roleRepo, passwordHasher);

    this.productService = new ProductService(this.catalogRepo);
    this.inventoryService = new InventoryService(this.inventoryRepo, this.stockAuditRepo, this.dbConnection.rawDb);
    this.purchasingService = new PurchasingService(this.dbConnection.rawDb, this.purchasingRepo, this.inventoryRepo);
    this.shiftService = new ShiftService(this.shiftRepo);
    this.customerService = new CustomerService(this.customerRepo, this.orgRepo, this.shiftRepo);
    this.groceryService = new GroceryService(this.groceryRepo);
    this.clothingService = new ClothingService(this.clothingRepo);
    this.reportingService = new ReportingService(this.reportingRepo);
    this.fiscalService = new FiscalService(
      this.dbConnection.rawDb,
      this.fiscalRepo,
      this.orgRepo,
      this.saleRepo
    );
    this.fiscalService.startBackgroundWorker(15000);
    this.saleService = new SaleService(
      this.dbConnection.rawDb,
      this.catalogRepo,
      this.inventoryRepo,
      this.shiftRepo,
      this.saleRepo,
      this.sequenceRepo,
      this.fiscalRepo,
      this.idempotencyRepo,
      this.auditRepo,
      this.orgRepo,
      this.customerRepo
    );

    // Seed default organization, roles, initial admin, payment methods, and catalog
    await this.ensureDefaultOrganizationAndAdmin();

    // 6. Instantiate Application Services
    const healthCheckService = new HealthCheckService(this.dbConnection, this.migrationRunner, this.config);
    const persistenceTestService = new PersistenceTestService(this.dbConnection);
    this.backupRestoreService = new BackupRestoreService(
      this.dbConnection,
      path.join(this.config.paths.dataDir, 'backups')
    );

    // 7. Handle TLS in Network Mode
    if (this.config.mode === 'network') {
      this.tlsCredentials = await ensureHostTlsCredentials(
        this.config.paths.securityDir,
        this.config.host.lanAddress
      );
      this.config.host.tlsFingerprint = this.tlsCredentials.fingerprint;
    }

    // 8. Start Loopback HTTP Server (for local Host UI)
    this.loopbackServer = createHttpServer({
      config: this.config,
      healthCheckService,
      persistenceTestService,
      devicePairingManager: this.devicePairingManager,
      identityService: this.identityService,
      sessionService: this.sessionService,
      managerApprovalService: this.managerApprovalService,
      productService: this.productService,
      inventoryService: this.inventoryService,
      purchasingService: this.purchasingService,
      saleService: this.saleService,
      shiftService: this.shiftService,
      shiftRepo: this.shiftRepo,
      catalogRepo: this.catalogRepo,
      saleRepo: this.saleRepo,
      orgRepo: this.orgRepo,
      supplierRepo: this.supplierRepo,
      purchasingRepo: this.purchasingRepo,
      stockAuditRepo: this.stockAuditRepo,
      customerService: this.customerService,
      customerRepo: this.customerRepo,
      hardwareService: this.hardwareService,
      groceryService: this.groceryService,
      clothingService: this.clothingService,
      reportingService: this.reportingService,
      fiscalService: this.fiscalService,
      fiscalRepo: this.fiscalRepo,
      backupRestoreService: this.backupRestoreService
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
          devicePairingManager: this.devicePairingManager,
          identityService: this.identityService,
          sessionService: this.sessionService,
          managerApprovalService: this.managerApprovalService,
          productService: this.productService,
          inventoryService: this.inventoryService,
          purchasingService: this.purchasingService,
          saleService: this.saleService,
          shiftService: this.shiftService,
          shiftRepo: this.shiftRepo,
          catalogRepo: this.catalogRepo,
          saleRepo: this.saleRepo,
          orgRepo: this.orgRepo,
          supplierRepo: this.supplierRepo,
          purchasingRepo: this.purchasingRepo,
          stockAuditRepo: this.stockAuditRepo,
          customerService: this.customerService,
          customerRepo: this.customerRepo,
          hardwareService: this.hardwareService,
          groceryService: this.groceryService,
          clothingService: this.clothingService,
          reportingService: this.reportingService,
          fiscalService: this.fiscalService,
          fiscalRepo: this.fiscalRepo,
          backupRestoreService: this.backupRestoreService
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

  private async ensureDefaultOrganizationAndAdmin(): Promise<void> {
    if (!this.dbConnection) return;
    const db = this.dbConnection.rawDb;

    // 1. Ensure default Organization and Branch
    const orgRow = db.prepare('SELECT id FROM organizations LIMIT 1').get() as { id: string } | undefined;
    let orgId = orgRow?.id;
    if (!orgId) {
      orgId = 'org_default';
      const now = new Date().toISOString();
      db.prepare(`
        INSERT OR IGNORE INTO organizations (id, name, currency_code, timezone, business_day_start_time, fiscal_mode, status, created_at, updated_at)
        VALUES (?, 'POS Main Store', 'EGP', 'Africa/Cairo', '00:00:00', 'OFF', 'ACTIVE', ?, ?)
      `).run(orgId, now, now);

      db.prepare(`
        INSERT OR IGNORE INTO branches (id, organization_id, code, name, status, created_at, updated_at)
        VALUES ('br_main', ?, 'MAIN', 'Main Store', 'ACTIVE', ?, ?)
      `).run(orgId, now, now);
    }

    // 2. Ensure default roles if empty
    const roleCount = (db.prepare('SELECT COUNT(*) as count FROM roles WHERE organization_id = ?').get(orgId) as { count: number }).count;
    let adminRoleId = 'role_admin';
    if (roleCount === 0) {
      const now = new Date().toISOString();
      db.prepare(`
        INSERT OR IGNORE INTO roles (id, organization_id, name, created_at, updated_at)
        VALUES ('role_admin', ?, 'Administrator', ?, ?)
      `).run(orgId, now, now);

      db.prepare(`
        INSERT OR IGNORE INTO roles (id, organization_id, name, created_at, updated_at)
        VALUES ('role_cashier', ?, 'Cashier', ?, ?)
      `).run(orgId, now, now);

      // Assign all permissions to role_admin
      const allPerms = db.prepare('SELECT id FROM permissions').all() as { id: string }[];
      const assignStmt = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)');
      for (const p of allPerms) {
        assignStmt.run('role_admin', p.id);
      }

      // Assign cashier permissions
      const cashierPermCodes = ['SALE_CREATE', 'SALE_RETURN', 'SHIFT_OPEN', 'SHIFT_CLOSE', 'CASH_IN', 'CASH_OUT'];
      for (const code of cashierPermCodes) {
        const p = db.prepare('SELECT id FROM permissions WHERE code = ?').get(code) as { id: string } | undefined;
        if (p) {
          assignStmt.run('role_cashier', p.id);
        }
      }
    } else {
      const existingAdminRole = db.prepare("SELECT id FROM roles WHERE organization_id = ? AND name = 'Administrator'").get(orgId) as { id: string } | undefined;
      if (existingAdminRole) {
        adminRoleId = existingAdminRole.id;
      }
    }

    // 3. Ensure default admin user if no users exist
    const userCount = (db.prepare('SELECT COUNT(*) as count FROM users WHERE organization_id = ?').get(orgId) as { count: number }).count;
    if (userCount === 0) {
      const hasher = new Argon2PasswordHasher();
      const adminPinHash = await hasher.hashPassword('1234');
      const cashierPinHash = await hasher.hashPassword('0000');
      const now = new Date().toISOString();

      db.prepare(`
        INSERT OR IGNORE INTO users (id, organization_id, username, display_name, pin_hash, status, created_at, updated_at)
        VALUES ('usr_admin', ?, 'admin', 'System Administrator', ?, 'ACTIVE', ?, ?)
      `).run(orgId, adminPinHash, now, now);

      db.prepare(`
        INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES ('usr_admin', ?)
      `).run(adminRoleId);

      db.prepare(`
        INSERT OR IGNORE INTO users (id, organization_id, username, display_name, pin_hash, status, created_at, updated_at)
        VALUES ('usr_cashier', ?, 'cashier', 'Cashier 1', ?, 'ACTIVE', ?, ?)
      `).run(orgId, cashierPinHash, now, now);

      db.prepare(`
        INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES ('usr_cashier', 'role_cashier')
      `).run();
    }

    // 4. Ensure payment methods
    const pmCount = (db.prepare('SELECT COUNT(*) as count FROM payment_methods WHERE organization_id = ?').get(orgId) as { count: number }).count;
    if (pmCount === 0) {
      const now = new Date().toISOString();
      db.prepare(`
        INSERT OR IGNORE INTO payment_methods (id, organization_id, code, name, method_type, is_active, created_at, updated_at)
        VALUES ('pm_cash', ?, 'CASH', 'Cash', 'CASH', 1, ?, ?)
      `).run(orgId, now, now);
      db.prepare(`
        INSERT OR IGNORE INTO payment_methods (id, organization_id, code, name, method_type, is_active, created_at, updated_at)
        VALUES ('pm_card', ?, 'CARD', 'Credit / Debit Card', 'CARD', 1, ?, ?)
      `).run(orgId, now, now);
      db.prepare(`
        INSERT OR IGNORE INTO payment_methods (id, organization_id, code, name, method_type, is_active, created_at, updated_at)
        VALUES ('pm_credit', ?, 'CREDIT', 'Customer Credit Account', 'CREDIT', 1, ?, ?)
      `).run(orgId, now, now);
    }

    // 5. Ensure tax category and component
    const taxCatCount = (db.prepare('SELECT COUNT(*) as count FROM tax_categories WHERE organization_id = ?').get(orgId) as { count: number }).count;
    let taxCatId = 'tc_vat_standard';
    if (taxCatCount === 0) {
      const now = new Date().toISOString();
      db.prepare(`
        INSERT OR IGNORE INTO tax_categories (id, organization_id, code, name, is_active, created_at, updated_at)
        VALUES ('tc_vat_standard', ?, 'VAT_STD', 'Standard VAT', 1, ?, ?)
      `).run(orgId, now, now);
      db.prepare(`
        INSERT OR IGNORE INTO tax_components (id, tax_category_id, code, name, rate_basis_points, calculation_order, taxable_base_rule, is_inclusive, is_active)
        VALUES ('tcomp_vat_14', 'tc_vat_standard', 'VAT14', 'VAT 14%', 1400, 1, 'LINE_BASE', 0, 1)
      `).run();
    } else {
      const existingTc = db.prepare('SELECT id FROM tax_categories WHERE organization_id = ? LIMIT 1').get(orgId) as { id: string } | undefined;
      if (existingTc) {
        taxCatId = existingTc.id;
      }
    }

    // 6. Ensure sample categories & products if catalog is empty
    const prodCount = (db.prepare('SELECT COUNT(*) as count FROM products WHERE organization_id = ?').get(orgId) as { count: number }).count;
    if (prodCount === 0) {
      const now = new Date().toISOString();
      db.prepare(`
        INSERT OR IGNORE INTO categories (id, organization_id, parent_id, name, sort_order, is_active, created_at, updated_at)
        VALUES 
          ('cat_hot_drinks', ?, NULL, 'Hot Drinks', 1, 1, ?, ?),
          ('cat_cold_drinks', ?, NULL, 'Cold Drinks', 2, 1, ?, ?),
          ('cat_bakery', ?, NULL, 'Bakery', 3, 1, ?, ?),
          ('cat_snacks', ?, NULL, 'Snacks', 4, 1, ?, ?)
      `).run(orgId, now, now, orgId, now, now, orgId, now, now, orgId, now, now);

      const sampleItems = [
        { id: 'prd_espresso', cat: 'cat_hot_drinks', name: 'Espresso', sku: 'ESP-001', barcode: '622100100001', priceMinor: 3500 },
        { id: 'prd_cappuccino', cat: 'cat_hot_drinks', name: 'Cappuccino', sku: 'CAP-002', barcode: '622100100002', priceMinor: 4500 },
        { id: 'prd_water', cat: 'cat_cold_drinks', name: 'Mineral Water', sku: 'WAT-003', barcode: '622100100003', priceMinor: 1000 },
        { id: 'prd_croissant', cat: 'cat_bakery', name: 'Butter Croissant', sku: 'CRO-004', barcode: '622100100004', priceMinor: 2500 },
        { id: 'prd_sandwich', cat: 'cat_snacks', name: 'Club Sandwich', sku: 'SND-005', barcode: '622100100005', priceMinor: 6000 },
        { id: 'prd_cookie', cat: 'cat_bakery', name: 'Chocolate Cookie', sku: 'COK-006', barcode: '622100100006', priceMinor: 2000 }
      ];

      for (const item of sampleItems) {
        db.prepare(`
          INSERT OR IGNORE INTO products (id, organization_id, category_id, name, description, brand, is_active, created_at, updated_at)
          VALUES (?, ?, ?, ?, '', '', 1, ?, ?)
        `).run(item.id, orgId, item.cat, item.name, now, now);

        const variantId = `var_${item.id}`;
        db.prepare(`
          INSERT OR IGNORE INTO product_variants (id, product_id, name, sku, base_unit_id, tax_category_id, negative_stock_policy, track_stock, is_active, created_at, updated_at)
          VALUES (?, ?, 'Standard', ?, 'u_sys_piece', ?, 'ALLOW', 1, 1, ?, ?)
        `).run(variantId, item.id, item.sku, taxCatId, now, now);

        const packagingId = `pkg_${item.id}`;
        db.prepare(`
          INSERT OR IGNORE INTO variant_packagings (id, variant_id, unit_id, factor_to_base, barcode, price, is_default, is_active, created_at, updated_at)
          VALUES (?, ?, 'u_sys_piece', 1, ?, ?, 1, 1, ?, ?)
        `).run(packagingId, variantId, item.barcode, item.priceMinor, now, now);

        db.prepare(`
          INSERT OR IGNORE INTO stock_balances (id, branch_id, variant_id, quantity_base, average_cost_scaled, updated_at)
          VALUES (?, 'br_main', ?, 500, ?, ?)
        `).run(`sb_${variantId}`, variantId, Math.round(item.priceMinor * 0.5), now);
      }
    }
  }

  public async stop(): Promise<void> {
    if (!this.isRunning) return;
    const logger = getLogger();
    logger.info('Stopping Host Runtime');

    this.fiscalService?.stopBackgroundWorker();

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
