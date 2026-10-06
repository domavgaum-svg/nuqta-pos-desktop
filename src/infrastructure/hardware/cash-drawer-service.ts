import { IPrinterAdapter, CashDrawerConfig } from './types.js';
import { AuditRepository } from '../repositories/audit.repository.js';
import { getLogger } from '../../core/logging/logger.js';

export interface OpenDrawerOptions {
  reason: 'SALE_COMPLETED' | 'MANUAL_NO_SALE' | 'TEST';
  organizationId?: string;
  branchId?: string;
  deviceId?: string;
  userId?: string;
  shiftId?: string;
  note?: string;
}

export class CashDrawerService {
  private readonly logger = getLogger();

  constructor(
    private printerAdapter: IPrinterAdapter,
    private config: CashDrawerConfig,
    private auditRepo?: AuditRepository
  ) {}

  public updateConfig(newConfig: CashDrawerConfig): void {
    this.config = { ...newConfig };
  }

  public getConfig(): CashDrawerConfig {
    return { ...this.config };
  }

  public setPrinterAdapter(adapter: IPrinterAdapter): void {
    this.printerAdapter = adapter;
  }

  /**
   * Kicks the cash drawer pulse via the thermal printer interface.
   * Never throws fatal error to preserve Rule 28.
   */
  public async openDrawer(options: OpenDrawerOptions): Promise<{ success: boolean; error?: string }> {
    if (!this.config.enabled) {
      this.logger.info('Cash drawer kick skipped: drawer is disabled in configuration');
      return { success: false, error: 'Cash drawer is disabled in configuration' };
    }

    try {
      const kicked = await this.printerAdapter.openCashDrawer();

      if (kicked && options.reason === 'MANUAL_NO_SALE' && this.auditRepo && options.userId) {
        // Record audit trail for manual cash drawer open (No Sale)
        this.auditRepo.append({
          organizationId: options.organizationId || 'org_default',
          branchId: options.branchId || null,
          deviceId: options.deviceId || null,
          userId: options.userId || null,
          action: 'CASH_DRAWER_OPENED_NO_SALE',
          entityType: 'CASH_DRAWER',
          entityId: options.shiftId || 'drawer_kick',
          afterData: {
            reason: options.reason,
            note: options.note || 'Manual drawer open',
            timestamp: new Date().toISOString()
          }
        });
      }

      return { success: kicked };
    } catch (err) {
      const errorMsg = (err as Error).message || 'Failed to trigger cash drawer kick';
      this.logger.warn({ err, options }, 'Cash drawer kick error');
      return { success: false, error: errorMsg };
    }
  }
}
