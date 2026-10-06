import Database from 'better-sqlite3';
import { Money } from '../../domain/common/money.js';
import {
  FiscalConfig,
  FiscalQueueStats,
  NormalizedFiscalReceipt,
  UpdateFiscalConfigDto,
  calculateFiscalRetryBackoff
} from '../../domain/fiscal/index.js';
import {
  FiscalRepository,
  FiscalDocumentRow,
  FiscalDocumentFullDetails
} from '../../infrastructure/repositories/fiscal.repository.js';
import { OrganizationRepository } from '../../infrastructure/repositories/organization.repository.js';
import { SaleRepository } from '../../infrastructure/repositories/sale.repository.js';
import { FiscalAdapterFactory } from '../../infrastructure/fiscal/index.js';
import { pino } from 'pino';

export interface ProcessBatchResult {
  processed: number;
  succeeded: number;
  failed: number;
  skipped: number;
}

export class FiscalService {
  private workerTimer: NodeJS.Timeout | null = null;
  private isProcessing: boolean = false;
  private logger = pino({ name: 'fiscal-service' });

  constructor(
    private readonly db: Database.Database,
    private readonly fiscalRepo: FiscalRepository,
    private readonly orgRepo: OrganizationRepository,
    private readonly saleRepo?: SaleRepository
  ) {}

  /**
   * Processes a batch of eligible FISCAL_SUBMIT outbox events.
   * Completely asynchronous and isolated from the core sales engine.
   */
  async processOutbox(batchSize: number = 10): Promise<ProcessBatchResult> {
    if (this.isProcessing) {
      return { processed: 0, succeeded: 0, failed: 0, skipped: 0 };
    }

    this.isProcessing = true;
    let processed = 0;
    let succeeded = 0;
    let failed = 0;
    let skipped = 0;

    try {
      const pendingEvents = this.fiscalRepo.getPendingFiscalOutboxEvents(batchSize);

      for (const event of pendingEvents) {
        processed++;
        let payload: { fiscalDocumentId: string; saleId?: string };
        try {
          payload = JSON.parse(event.payload);
        } catch {
          this.fiscalRepo.markOutboxFailed(event.id, 'Malformed JSON payload in outbox', new Date(Date.now() + 86400000).toISOString());
          failed++;
          continue;
        }

        const details = this.fiscalRepo.getFiscalDocumentWithDetails(payload.fiscalDocumentId);
        if (!details) {
          this.fiscalRepo.markOutboxFailed(event.id, `Fiscal document not found: ${payload.fiscalDocumentId}`, new Date(Date.now() + 86400000).toISOString());
          failed++;
          continue;
        }

        const { document } = details;

        // If already accepted or cancelled, finish outbox event
        if (document.status === 'ACCEPTED' || document.status === 'CANCELLED') {
          this.fiscalRepo.markOutboxSucceeded(event.id);
          skipped++;
          continue;
        }

        // Check organization fiscal mode
        const org = this.orgRepo.getOrganizationById(document.organization_id);
        if (org && org.fiscal_mode === 'OFF') {
          this.fiscalRepo.markOutboxSucceeded(event.id);
          skipped++;
          continue;
        }

        // Resolve config
        let config = this.fiscalRepo.getFiscalConfig(document.organization_id, document.branch_id);
        if (!config) {
          // Initialize default MOCK config if none exists
          config = this.fiscalRepo.saveFiscalConfig({
            organizationId: document.organization_id,
            branchId: document.branch_id,
            authorityType: 'MOCK',
            environment: 'MOCK',
            isEnabled: true
          });
        }

        if (!config.isEnabled) {
          skipped++;
          continue;
        }

        // Mark outbox processing
        this.fiscalRepo.markOutboxProcessing(event.id);

        // Build normalized receipt
        let sellerSnapshot: any = {};
        let buyerSnapshot: any = {};
        try {
          sellerSnapshot = JSON.parse(document.seller_snapshot);
        } catch {}
        try {
          buyerSnapshot = JSON.parse(document.buyer_snapshot);
        } catch {}

        const normalizedReceipt: NormalizedFiscalReceipt = {
          fiscalDocumentId: document.id,
          saleId: document.sale_id,
          channel: document.channel,
          documentKind: document.document_kind,
          internalUuid: document.internal_uuid,
          originalDocumentUuid: document.original_fiscal_document_id || undefined,
          issuedAt: document.issued_at,
          seller: {
            taxpayerRin: config.taxpayerRin || org?.tax_number || '100-200-300',
            tradeName: sellerSnapshot.headerText || org?.name || 'Store',
            branchCode: config.branchCode || '0',
            posSerialNumber: config.posSerialNumber || undefined
          },
          buyer: {
            customerType: buyerSnapshot.customerType || 'B2C',
            nationalId: buyerSnapshot.nationalId || null,
            taxNumber: buyerSnapshot.taxNumber || null,
            name: buyerSnapshot.name || null
          },
          totals: {
            subtotal: Money.fromMinor(document.subtotal),
            discountTotal: Money.fromMinor(document.discount_total),
            taxTotal: Money.fromMinor(document.tax_total),
            grandTotal: Money.fromMinor(document.grand_total),
            roundingDelta: Money.fromMinor(document.rounding_delta)
          },
          items: details.items.map(i => ({
            lineNumber: i.line_number,
            productCode: i.product_code_snapshot,
            name: i.product_name_snapshot,
            unitCode: i.unit_code_snapshot,
            quantity: i.quantity,
            unitPriceMinor: i.unit_price,
            discountMinor: i.discount_amount,
            netMinor: i.net_amount,
            taxMinor: i.tax_amount,
            grossMinor: i.gross_amount,
            taxes: i.taxes.map(t => ({
              taxCode: t.tax_code_snapshot,
              taxName: t.tax_name_snapshot,
              rateBasisPoints: t.rate_basis_points,
              taxBaseMinor: t.tax_base,
              taxAmountMinor: t.tax_amount,
              calculationOrder: t.calculation_order
            }))
          }))
        };

        const attemptNumber = details.submissions.length + 1;
        const adapter = FiscalAdapterFactory.getAdapter(config.authorityType);

        try {
          const submissionResult = await adapter.submitReceipt(normalizedReceipt, config);
          const now = new Date().toISOString();

          if (submissionResult.success) {
            this.fiscalRepo.createSubmission({
              fiscalDocumentId: document.id,
              attemptNumber,
              status: 'SUCCEEDED',
              payloadHash: submissionResult.payloadHash || '',
              submittedAt: now,
              responseAt: now,
              transportStatusCode: submissionResult.transportStatusCode || 200,
              externalReference: submissionResult.externalReference
            });

            this.fiscalRepo.updateDocumentStatus(document.id, {
              status: 'ACCEPTED',
              authorityDocumentNumber: submissionResult.authorityDocumentNumber || null,
              externalUuid: submissionResult.externalReference || null,
              payloadJson: submissionResult.payloadJson || null,
              payloadHash: submissionResult.payloadHash || null,
              submittedAt: now,
              acceptedAt: now
            });

            this.fiscalRepo.markOutboxSucceeded(event.id);
            succeeded++;
          } else {
            const isTransient = submissionResult.errorCategory === 'TRANSIENT' || (attemptNumber < config.maxRetries && submissionResult.errorCategory !== 'PERMANENT');

            if (isTransient && attemptNumber < config.maxRetries) {
              const retrySeconds = submissionResult.retryAfterSeconds || calculateFiscalRetryBackoff(attemptNumber, config.retryIntervalSeconds);
              const nextAttemptAt = new Date(Date.now() + retrySeconds * 1000).toISOString();

              this.fiscalRepo.createSubmission({
                fiscalDocumentId: document.id,
                attemptNumber,
                status: 'FAILED',
                payloadHash: submissionResult.payloadHash || '',
                submittedAt: now,
                responseAt: now,
                transportStatusCode: submissionResult.transportStatusCode,
                errorCode: submissionResult.errorCode,
                errorMessage: submissionResult.errorMessage,
                retryAfterSeconds: retrySeconds,
                nextAttemptAt
              });

              this.fiscalRepo.markOutboxFailed(event.id, submissionResult.errorMessage || 'Transient fiscal error', nextAttemptAt);
              this.fiscalRepo.updateDocumentStatus(document.id, {
                status: 'PENDING',
                submittedAt: now
              });
            } else {
              // Permanent error or max retries exhausted
              this.fiscalRepo.createSubmission({
                fiscalDocumentId: document.id,
                attemptNumber,
                status: 'FAILED',
                payloadHash: submissionResult.payloadHash || '',
                submittedAt: now,
                responseAt: now,
                transportStatusCode: submissionResult.transportStatusCode,
                errorCode: submissionResult.errorCode || 'MAX_RETRIES_EXCEEDED',
                errorMessage: submissionResult.errorMessage || 'Maximum submission retries exceeded'
              });

              this.fiscalRepo.markOutboxFailed(
                event.id,
                submissionResult.errorMessage || 'Permanent rejection or max retries exceeded',
                new Date(Date.now() + 864000000).toISOString()
              );

              this.fiscalRepo.updateDocumentStatus(document.id, {
                status: 'REJECTED',
                submittedAt: now,
                rejectedAt: now,
                rejectionReason: submissionResult.errorMessage || 'Rejected by tax authority'
              });
            }
            failed++;
          }
        } catch (err) {
          const now = new Date().toISOString();
          const errorMsg = (err as Error).message || 'Adapter execution exception';
          const retrySeconds = calculateFiscalRetryBackoff(attemptNumber, config.retryIntervalSeconds);
          const nextAttemptAt = new Date(Date.now() + retrySeconds * 1000).toISOString();

          this.fiscalRepo.createSubmission({
            fiscalDocumentId: document.id,
            attemptNumber,
            status: 'FAILED',
            payloadHash: '',
            submittedAt: now,
            responseAt: now,
            errorCode: 'ADAPTER_EXCEPTION',
            errorMessage: errorMsg,
            nextAttemptAt
          });

          this.fiscalRepo.markOutboxFailed(event.id, errorMsg, nextAttemptAt);
          failed++;
        }
      }
    } catch (err) {
      this.logger.error({ err }, 'Error during fiscal outbox processing');
    } finally {
      this.isProcessing = false;
    }

    return { processed, succeeded, failed, skipped };
  }

  /**
   * Manually resets a failed or rejected document for immediate retry.
   */
  async retryDocument(fiscalDocumentId: string): Promise<{ success: boolean; message: string }> {
    const doc = this.fiscalRepo.getById(fiscalDocumentId);
    if (!doc) {
      return { success: false, message: 'Fiscal document not found' };
    }

    if (doc.status === 'ACCEPTED') {
      return { success: false, message: 'Document is already accepted by tax authority' };
    }

    this.fiscalRepo.updateDocumentStatus(fiscalDocumentId, {
      status: 'PENDING',
      rejectedAt: null,
      rejectionReason: null
    });

    this.fiscalRepo.resetOutboxForRetry(fiscalDocumentId);

    // Trigger immediate batch processing
    await this.processOutbox(5);

    return { success: true, message: 'Document reset and queued for immediate submission' };
  }

  getQueueStats(organizationId?: string): FiscalQueueStats {
    return this.fiscalRepo.getQueueStats(organizationId);
  }

  listDocuments(filter: {
    organizationId: string;
    branchId?: string;
    status?: string;
    channel?: string;
    limit?: number;
    offset?: number;
  }): { documents: FiscalDocumentRow[]; total: number } {
    return this.fiscalRepo.listDocuments(filter);
  }

  getDocumentDetails(id: string): FiscalDocumentFullDetails | null {
    return this.fiscalRepo.getFiscalDocumentWithDetails(id);
  }

  getConfig(organizationId: string, branchId?: string | null): FiscalConfig {
    let config = this.fiscalRepo.getFiscalConfig(organizationId, branchId);
    if (!config) {
      config = this.fiscalRepo.saveFiscalConfig({
        organizationId,
        branchId: branchId || null,
        authorityType: 'MOCK',
        environment: 'MOCK',
        isEnabled: true
      });
    }
    return config;
  }

  updateConfig(params: {
    organizationId: string;
    branchId?: string | null;
    dto: UpdateFiscalConfigDto;
  }): FiscalConfig {
    return this.fiscalRepo.saveFiscalConfig({
      organizationId: params.organizationId,
      branchId: params.branchId,
      ...params.dto
    });
  }

  startBackgroundWorker(intervalMs: number = 10000): void {
    if (this.workerTimer) return;
    this.workerTimer = setInterval(() => {
      this.processOutbox().catch(err => {
        this.logger.error({ err }, 'Periodic fiscal worker execution error');
      });
    }, intervalMs);
    // Unref so worker does not prevent Node process from terminating in tests
    this.workerTimer.unref();
  }

  stopBackgroundWorker(): void {
    if (this.workerTimer) {
      clearInterval(this.workerTimer);
      this.workerTimer = null;
    }
  }
}
