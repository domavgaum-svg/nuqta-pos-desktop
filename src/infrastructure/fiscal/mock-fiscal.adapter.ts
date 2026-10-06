import { createHash, randomUUID } from 'node:crypto';
import {
  FiscalAuthorityType,
  NormalizedFiscalReceipt,
  FiscalConfig,
  FiscalAdapterSubmissionResult
} from '../../domain/fiscal/index.js';
import { FiscalAdapter, FiscalAdapterValidationResult } from './fiscal-adapter.interface.js';

export class MockFiscalAdapter implements FiscalAdapter {
  readonly authorityType: FiscalAuthorityType = 'MOCK';

  public simulateTransientError: boolean = false;
  public simulatePermanentError: boolean = false;
  public customFailureCondition?: (receipt: NormalizedFiscalReceipt) => FiscalAdapterSubmissionResult | null;

  validateReceipt(receipt: NormalizedFiscalReceipt, config: FiscalConfig): FiscalAdapterValidationResult {
    const errors: string[] = [];

    if (!receipt.items || receipt.items.length === 0) {
      errors.push('Receipt must contain at least one item');
    }

    if (receipt.totals.grandTotal.minorUnits < 0 && receipt.documentKind === 'SALE') {
      errors.push('Sale document grand total cannot be negative');
    }

    if (config.taxpayerRin && config.taxpayerRin.length < 5) {
      errors.push('Taxpayer RIN must be at least 5 characters');
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }

  async submitReceipt(receipt: NormalizedFiscalReceipt, config: FiscalConfig): Promise<FiscalAdapterSubmissionResult> {
    // 1. Validation check
    const validation = this.validateReceipt(receipt, config);
    if (!validation.valid) {
      return {
        success: false,
        transportStatusCode: 400,
        errorCode: 'SCHEMA_VALIDATION_FAILED',
        errorMessage: validation.errors.join('; '),
        errorCategory: 'PERMANENT'
      };
    }

    // 2. Custom failure hook (for testing specific scenarios)
    if (this.customFailureCondition) {
      const customRes = this.customFailureCondition(receipt);
      if (customRes) return customRes;
    }

    // 3. Simulated transient error
    if (this.simulateTransientError) {
      return {
        success: false,
        transportStatusCode: 503,
        errorCode: 'SERVICE_UNAVAILABLE',
        errorMessage: 'Mock tax authority gateway timeout or temporary downtime',
        errorCategory: 'TRANSIENT',
        retryAfterSeconds: 30
      };
    }

    // 4. Simulated permanent error
    if (this.simulatePermanentError) {
      return {
        success: false,
        transportStatusCode: 422,
        errorCode: 'DOCUMENT_REJECTED',
        errorMessage: 'Mock tax authority rejected receipt: taxpayer status inactive',
        errorCategory: 'PERMANENT'
      };
    }

    // 5. Successful submission simulation
    const externalReference = randomUUID();
    const docNumber = `MOCK-${receipt.documentKind === 'SALE' ? 'REC' : 'CRN'}-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 10000)}`;

    const payload = {
      header: {
        documentType: receipt.documentKind,
        channel: receipt.channel,
        internalUuid: receipt.internalUuid,
        externalReference,
        documentNumber: docNumber,
        dateTimeIssued: receipt.issuedAt,
        environment: config.environment
      },
      seller: {
        taxpayerRin: config.taxpayerRin || receipt.seller.taxpayerRin || '100-200-300',
        tradeName: receipt.seller.tradeName,
        branchCode: config.branchCode || receipt.seller.branchCode || '0',
        deviceSerial: config.posSerialNumber || receipt.seller.posSerialNumber || 'POS-DEV-01'
      },
      buyer: receipt.buyer,
      totals: {
        subtotal: receipt.totals.subtotal.minorUnits,
        discountTotal: receipt.totals.discountTotal.minorUnits,
        taxTotal: receipt.totals.taxTotal.minorUnits,
        grandTotal: receipt.totals.grandTotal.minorUnits,
        roundingDelta: receipt.totals.roundingDelta.minorUnits
      },
      items: receipt.items.map(item => ({
        lineNumber: item.lineNumber,
        productCode: item.productCode,
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.unitPriceMinor,
        discount: item.discountMinor,
        net: item.netMinor,
        tax: item.taxMinor,
        gross: item.grossMinor,
        taxes: item.taxes
      }))
    };

    const payloadJson = JSON.stringify(payload, null, 2);
    const payloadHash = createHash('sha256').update(payloadJson).digest('hex');
    const qrPayload = `https://mock-tax-portal.gov/verify?uuid=${receipt.internalUuid}&hash=${payloadHash.slice(0, 16)}&total=${receipt.totals.grandTotal.minorUnits}`;

    return {
      success: true,
      transportStatusCode: 200,
      externalReference,
      authorityDocumentNumber: docNumber,
      payloadJson,
      payloadHash,
      qrPayload
    };
  }
}
