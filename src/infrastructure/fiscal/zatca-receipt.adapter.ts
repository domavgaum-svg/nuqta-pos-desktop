import { createHash, randomUUID } from 'node:crypto';
import {
  FiscalAuthorityType,
  NormalizedFiscalReceipt,
  FiscalConfig,
  FiscalAdapterSubmissionResult
} from '../../domain/fiscal/index.js';
import { FiscalAdapter, FiscalAdapterValidationResult } from './fiscal-adapter.interface.js';

/**
 * Saudi ZATCA (FATOORA) Phase 2 Simplified Tax Invoice (B2C e-Receipt) Adapter
 */
export class ZatcaReceiptAdapter implements FiscalAdapter {
  readonly authorityType: FiscalAuthorityType = 'ZATCA';

  validateReceipt(receipt: NormalizedFiscalReceipt, config: FiscalConfig): FiscalAdapterValidationResult {
    const errors: string[] = [];

    // ZATCA VAT number is 15 digits starting and ending with 3
    const vatNum = (config.taxpayerRin || '').replace(/\s+/g, '');
    if (!vatNum || !/^3\d{13}3$/.test(vatNum)) {
      errors.push('ZATCA Tax ID must be a valid 15-digit number starting and ending with 3');
    }

    if (!receipt.items || receipt.items.length === 0) {
      errors.push('Receipt must have at least one line item');
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }

  /**
   * Helper to encode Tag-Length-Value (TLV) for ZATCA Phase 2 QR codes.
   * Standard: Tag (1 byte) + Length (1 byte) + Value (UTF-8 bytes).
   */
  private encodeTlv(tag: number, value: string): Buffer {
    const valBuf = Buffer.from(value, 'utf8');
    const tagBuf = Buffer.from([tag, valBuf.length]);
    return Buffer.concat([tagBuf, valBuf]);
  }

  generateZatcaQrCode(sellerName: string, vatNumber: string, timestamp: string, totalAmount: string, vatAmount: string, hash: string): string {
    const tlv1 = this.encodeTlv(1, sellerName);
    const tlv2 = this.encodeTlv(2, vatNumber);
    const tlv3 = this.encodeTlv(3, timestamp);
    const tlv4 = this.encodeTlv(4, totalAmount);
    const tlv5 = this.encodeTlv(5, vatAmount);
    const tlv6 = this.encodeTlv(6, hash);

    const fullTlv = Buffer.concat([tlv1, tlv2, tlv3, tlv4, tlv5, tlv6]);
    return fullTlv.toString('base64');
  }

  async submitReceipt(receipt: NormalizedFiscalReceipt, config: FiscalConfig): Promise<FiscalAdapterSubmissionResult> {
    const validation = this.validateReceipt(receipt, config);
    if (!validation.valid) {
      return {
        success: false,
        transportStatusCode: 400,
        errorCode: 'ZATCA_VALIDATION_ERROR',
        errorMessage: validation.errors.join('; '),
        errorCategory: 'PERMANENT'
      };
    }

    const vatNumber = (config.taxpayerRin || '300000000000003').replace(/\s+/g, '');
    const grandTotalSar = (receipt.totals.grandTotal.minorUnits / 100).toFixed(2);
    const taxTotalSar = (receipt.totals.taxTotal.minorUnits / 100).toFixed(2);

    const zatcaUbl = {
      profileID: 'reporting:1.0',
      id: receipt.saleId.slice(0, 16),
      uuid: receipt.internalUuid,
      issueDate: receipt.issuedAt.split('T')[0],
      issueTime: receipt.issuedAt.split('T')[1]?.replace('Z', '') || '12:00:00',
      invoiceTypeCode: {
        value: receipt.documentKind === 'CREDIT_NOTE' ? '381' : '388', // 388 = Tax Invoice, 381 = Credit Note
        name: '0200000' // Simplified Tax Invoice (B2C)
      },
      documentCurrencyCode: 'SAR',
      taxCurrencyCode: 'SAR',
      supplierParty: {
        partyIdentification: vatNumber,
        partyLegalEntity: receipt.seller.tradeName
      },
      customerParty: {
        partyIdentification: receipt.buyer.taxNumber || 'WALK_IN_CUSTOMER'
      },
      legalMonetaryTotal: {
        lineExtensionAmount: (receipt.totals.subtotal.minorUnits / 100).toFixed(2),
        taxExclusiveAmount: ((receipt.totals.subtotal.minorUnits - receipt.totals.discountTotal.minorUnits) / 100).toFixed(2),
        taxInclusiveAmount: grandTotalSar,
        payableAmount: grandTotalSar
      },
      items: receipt.items.map(item => ({
        id: item.lineNumber,
        name: item.name,
        quantity: item.quantity,
        price: (item.unitPriceMinor / 100).toFixed(2),
        lineTotal: (item.grossMinor / 100).toFixed(2),
        vatAmount: (item.taxMinor / 100).toFixed(2)
      }))
    };

    const payloadJson = JSON.stringify(zatcaUbl, null, 2);
    const payloadHash = createHash('sha256').update(payloadJson).digest('hex');
    const qrPayload = this.generateZatcaQrCode(
      receipt.seller.tradeName,
      vatNumber,
      receipt.issuedAt,
      grandTotalSar,
      taxTotalSar,
      payloadHash.slice(0, 32)
    );

    // Emulate Sandbox / Mock
    if (config.environment === 'MOCK' || config.environment === 'SANDBOX' || !config.apiBaseUrl) {
      const externalReference = randomUUID();
      const authorityDocumentNumber = `ZATCA-SIMP-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 10000)}`;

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

    // Live HTTP submission to ZATCA Compliance / Reporting API
    try {
      const response = await fetch(`${config.apiBaseUrl}/invoices/reporting/single`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept-Language': 'en',
          'Clearance-Status': '0',
          'Authorization': `Bearer ${config.authToken || config.clientSecret || ''}`
        },
        body: JSON.stringify({
          invoiceHash: payloadHash,
          uuid: receipt.internalUuid,
          invoice: Buffer.from(payloadJson).toString('base64')
        })
      });

      const data = await response.json().catch(() => ({})) as Record<string, unknown>;

      if (response.ok) {
        return {
          success: true,
          transportStatusCode: response.status,
          externalReference: (data.clearanceStatus as string) || randomUUID(),
          authorityDocumentNumber: `ZATCA-${receipt.internalUuid.slice(0, 8)}`,
          payloadJson,
          payloadHash,
          qrPayload
        };
      }

      const isTransient = response.status >= 500 || response.status === 429;
      return {
        success: false,
        transportStatusCode: response.status,
        errorCode: `ZATCA_${response.status}`,
        errorMessage: (data.message as string) || (data.validationResults as string) || `ZATCA error ${response.status}`,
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
        errorMessage: (err as Error).message || 'Failed to connect to ZATCA endpoint',
        errorCategory: 'TRANSIENT',
        payloadJson,
        payloadHash,
        retryAfterSeconds: 60
      };
    }
  }
}
