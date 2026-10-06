import { createHash, randomUUID } from 'node:crypto';
import {
  FiscalAuthorityType,
  NormalizedFiscalReceipt,
  FiscalConfig,
  FiscalAdapterSubmissionResult
} from '../../domain/fiscal/index.js';
import { FiscalAdapter, FiscalAdapterValidationResult } from './fiscal-adapter.interface.js';

/**
 * Egyptian Tax Authority (ETA) e-Receipt Adapter
 *
 * Formats receipts to the ETA e-Receipt standard schema (v1.2)
 * and manages submission to the ETA e-Receipt API endpoints.
 */
export class EtaReceiptAdapter implements FiscalAdapter {
  readonly authorityType: FiscalAuthorityType = 'ETA';

  validateReceipt(receipt: NormalizedFiscalReceipt, config: FiscalConfig): FiscalAdapterValidationResult {
    const errors: string[] = [];

    if (!config.taxpayerRin || !/^\d{9}$/.test(config.taxpayerRin.replace(/-/g, ''))) {
      errors.push('ETA Taxpayer RIN must be a valid 9-digit registration number');
    }

    if (!config.branchCode) {
      errors.push('ETA branch code is required');
    }

    if (!receipt.items || receipt.items.length === 0) {
      errors.push('Receipt must have at least one line item');
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }

  async submitReceipt(receipt: NormalizedFiscalReceipt, config: FiscalConfig): Promise<FiscalAdapterSubmissionResult> {
    const validation = this.validateReceipt(receipt, config);
    if (!validation.valid) {
      return {
        success: false,
        transportStatusCode: 400,
        errorCode: 'ETA_SCHEMA_VALIDATION_ERROR',
        errorMessage: validation.errors.join('; '),
        errorCategory: 'PERMANENT'
      };
    }

    const cleanRin = (config.taxpayerRin || '999999999').replace(/-/g, '');
    const isReturn = receipt.documentKind === 'CREDIT_NOTE';
    const etaDocType = isReturn ? 'r' : 's';

    // Format line items to ETA JSON structure
    const etaItems = receipt.items.map(item => {
      const unitPriceEgp = item.unitPriceMinor / 100;
      const netSaleEgp = item.netMinor / 100;
      const totalSaleEgp = item.grossMinor / 100;
      const discountEgp = item.discountMinor / 100;

      const taxableItems = item.taxes.map(t => ({
        taxType: t.taxCode.startsWith('T') ? t.taxCode : 'T1', // Default T1 for Value Added Tax
        amount: Number((t.taxAmountMinor / 100).toFixed(2)),
        subType: 'V009', // Standard rated VAT
        rate: Number((t.rateBasisPoints / 100).toFixed(2))
      }));

      return {
        internalCode: item.productCode || `ITEM-${item.lineNumber}`,
        description: item.name,
        itemType: item.productCode?.startsWith('EG-') ? 'EGS' : 'GS1',
        itemCode: item.productCode || `EG-${cleanRin}-${item.lineNumber}`,
        unitType: item.unitCode || 'EA',
        quantity: item.quantity,
        unitPrice: Number(unitPriceEgp.toFixed(2)),
        netSale: Number(netSaleEgp.toFixed(2)),
        totalSale: Number(totalSaleEgp.toFixed(2)),
        commercialDiscountData: discountEgp > 0 ? [{ rate: 0, amount: Number(discountEgp.toFixed(2)), description: 'POS Discount' }] : [],
        itemDiscountData: [],
        taxableItems,
        valueDifference: 0,
        totalTaxableFees: 0
      };
    });

    // Tax totals group
    const taxTotalsMap = new Map<string, number>();
    for (const item of receipt.items) {
      for (const t of item.taxes) {
        const taxKey = t.taxCode.startsWith('T') ? t.taxCode : 'T1';
        taxTotalsMap.set(taxKey, (taxTotalsMap.get(taxKey) || 0) + t.taxAmountMinor);
      }
    }

    const taxTotals = Array.from(taxTotalsMap.entries()).map(([taxType, amountMinor]) => ({
      taxType,
      amount: Number((amountMinor / 100).toFixed(2))
    }));

    const etaPayload = {
      header: {
        dateTimeIssued: receipt.issuedAt,
        receiptNumber: receipt.saleId.slice(0, 16),
        uuid: receipt.internalUuid,
        previousUUID: '',
        referenceOldUUID: receipt.originalDocumentUuid || '',
        currency: 'EGP',
        exchangeRate: 0
      },
      documentType: {
        receiptType: etaDocType,
        typeVersion: '1.2'
      },
      seller: {
        rin: cleanRin,
        companyTradeName: receipt.seller.tradeName,
        branchCode: config.branchCode || '0',
        deviceSerialNumber: config.posSerialNumber || 'POS-SERIAL-001',
        syndicateLicenseNumber: '',
        activityCode: '4711' // Retail sales in non-specialized stores
      },
      buyer: {
        type: receipt.buyer.customerType === 'B2B' ? 'B' : 'P',
        id: receipt.buyer.taxNumber || receipt.buyer.nationalId || '',
        name: receipt.buyer.name || 'Walk-in Consumer',
        mobileNumber: '',
        paymentNumber: ''
      },
      itemData: etaItems,
      totalSales: Number((receipt.totals.subtotal.minorUnits / 100).toFixed(2)),
      totalCommercialDiscount: Number((receipt.totals.discountTotal.minorUnits / 100).toFixed(2)),
      totalItemsDiscount: 0,
      netAmount: Number(((receipt.totals.subtotal.minorUnits - receipt.totals.discountTotal.minorUnits) / 100).toFixed(2)),
      taxTotals,
      totalAmount: Number((receipt.totals.grandTotal.minorUnits / 100).toFixed(2)),
      paymentMethod: 'CASH',
      adjustment: Number((receipt.totals.roundingDelta.minorUnits / 100).toFixed(2))
    };

    const payloadJson = JSON.stringify(etaPayload, null, 2);
    const payloadHash = createHash('sha256').update(payloadJson).digest('hex');

    // In SANDBOX or MOCK, we emulate immediate authority acceptance
    if (config.environment === 'MOCK' || config.environment === 'SANDBOX' || !config.apiBaseUrl) {
      const externalReference = randomUUID();
      const authorityDocumentNumber = `ETA-${etaDocType.toUpperCase()}-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 100000)}`;
      const qrPayload = `https://invoicing.eta.gov.eg/receipts/search/${externalReference}/share/${payloadHash.slice(0, 20)}`;

      return {
        success: true,
        transportStatusCode: 200,
        externalReference,
        authorityDocumentNumber,
        payloadJson,
        payloadHash,
        qrPayload
      };
    }

    // Live HTTP submission to ETA portal
    try {
      const response = await fetch(`${config.apiBaseUrl}/api/v1/receiptsubmissions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${config.authToken || config.clientSecret || ''}`
        },
        body: JSON.stringify({ receipts: [etaPayload] })
      });

      const data = await response.json().catch(() => ({})) as Record<string, unknown>;

      if (response.ok) {
        const extRef = (data.submissionId as string) || randomUUID();
        const docNum = (data.receiptNumber as string) || `ETA-${receipt.internalUuid.slice(0, 8)}`;
        return {
          success: true,
          transportStatusCode: response.status,
          externalReference: extRef,
          authorityDocumentNumber: docNum,
          payloadJson,
          payloadHash
        };
      }

      const isTransient = response.status >= 500 || response.status === 429;
      return {
        success: false,
        transportStatusCode: response.status,
        errorCode: (data.code as string) || `HTTP_${response.status}`,
        errorMessage: (data.error as string) || (data.message as string) || `ETA Server returned ${response.status}`,
        errorCategory: isTransient ? 'TRANSIENT' : 'PERMANENT',
        payloadJson,
        payloadHash,
        retryAfterSeconds: isTransient ? 60 : undefined
      };
    } catch (err) {
      return {
        success: false,
        transportStatusCode: 0,
        errorCode: 'NETWORK_ERROR',
        errorMessage: (err as Error).message || 'Failed to connect to ETA endpoint',
        errorCategory: 'TRANSIENT',
        payloadJson,
        payloadHash,
        retryAfterSeconds: 60
      };
    }
  }
}
