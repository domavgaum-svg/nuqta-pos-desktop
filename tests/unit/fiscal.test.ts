import { describe, it, expect, beforeEach } from 'vitest';
import { Money } from '../../src/domain/common/money.js';
import {
  NormalizedFiscalReceipt,
  FiscalConfig,
  calculateFiscalRetryBackoff
} from '../../src/domain/fiscal/index.js';
import {
  MockFiscalAdapter,
  EtaReceiptAdapter,
  ZatcaReceiptAdapter,
  FiscalAdapterFactory
} from '../../src/infrastructure/fiscal/index.js';

describe('Unit: Fiscal Integration & Adapters', () => {
  let mockReceipt: NormalizedFiscalReceipt;
  let mockConfig: FiscalConfig;

  beforeEach(() => {
    mockConfig = {
      id: 'cfg_1',
      organizationId: 'org_1',
      branchId: 'br_1',
      authorityType: 'MOCK',
      environment: 'MOCK',
      isEnabled: true,
      taxpayerRin: '123456789',
      branchCode: 'MAIN-01',
      posSerialNumber: 'POS-001',
      clientId: 'client_test',
      clientSecret: 'secret_test',
      apiBaseUrl: null,
      authToken: null,
      tokenExpiresAt: null,
      maxRetries: 5,
      retryIntervalSeconds: 60,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    mockReceipt = {
      fiscalDocumentId: 'fdoc_1',
      saleId: 'sale_1',
      channel: 'E_RECEIPT',
      documentKind: 'SALE',
      internalUuid: '550e8400-e29b-41d4-a716-446655440000',
      issuedAt: new Date().toISOString(),
      seller: {
        taxpayerRin: '123456789',
        tradeName: 'Cairo Fresh Market',
        branchCode: 'MAIN-01',
        posSerialNumber: 'POS-001'
      },
      buyer: {
        customerType: 'B2C'
      },
      totals: {
        subtotal: Money.fromMinor(10000), // 100.00 EGP
        discountTotal: Money.fromMinor(1000), // 10.00 EGP
        taxTotal: Money.fromMinor(1260), // 14% on 90.00 EGP = 12.60 EGP
        grandTotal: Money.fromMinor(10260), // 102.60 EGP
        roundingDelta: Money.zero()
      },
      items: [
        {
          lineNumber: 1,
          productCode: 'SKU-APPLE',
          name: 'Fresh Red Apple',
          unitCode: 'KG',
          quantity: 2,
          unitPriceMinor: 5000,
          discountMinor: 1000,
          netMinor: 9000,
          taxMinor: 1260,
          grossMinor: 10260,
          taxes: [
            {
              taxCode: 'T1',
              taxName: 'VAT 14%',
              rateBasisPoints: 1400,
              taxBaseMinor: 9000,
              taxAmountMinor: 1260,
              calculationOrder: 1
            }
          ]
        }
      ]
    };
  });

  describe('MockFiscalAdapter', () => {
    it('successfully processes receipt with deterministic hash and QR data', async () => {
      const adapter = new MockFiscalAdapter();
      const validation = adapter.validateReceipt(mockReceipt, mockConfig);
      expect(validation.valid).toBe(true);

      const result = await adapter.submitReceipt(mockReceipt, mockConfig);
      expect(result.success).toBe(true);
      expect(result.transportStatusCode).toBe(200);
      expect(result.authorityDocumentNumber).toMatch(/^MOCK-REC-/);
      expect(result.payloadHash).toBeDefined();
      expect(result.qrPayload).toContain('https://mock-tax-portal.gov/verify');
    });

    it('returns transient failure when simulateTransientError is enabled', async () => {
      const adapter = new MockFiscalAdapter();
      adapter.simulateTransientError = true;

      const result = await adapter.submitReceipt(mockReceipt, mockConfig);
      expect(result.success).toBe(false);
      expect(result.transportStatusCode).toBe(503);
      expect(result.errorCategory).toBe('TRANSIENT');
      expect(result.retryAfterSeconds).toBe(30);
    });

    it('returns permanent failure when simulatePermanentError is enabled', async () => {
      const adapter = new MockFiscalAdapter();
      adapter.simulatePermanentError = true;

      const result = await adapter.submitReceipt(mockReceipt, mockConfig);
      expect(result.success).toBe(false);
      expect(result.transportStatusCode).toBe(422);
      expect(result.errorCategory).toBe('PERMANENT');
    });

    it('rejects receipt with empty items list', async () => {
      const adapter = new MockFiscalAdapter();
      const emptyReceipt = { ...mockReceipt, items: [] };

      const validation = adapter.validateReceipt(emptyReceipt, mockConfig);
      expect(validation.valid).toBe(false);
      expect(validation.errors[0]).toContain('at least one item');
    });
  });

  describe('EtaReceiptAdapter', () => {
    it('validates ETA 9-digit Taxpayer RIN and formats standard ETA JSON v1.2', async () => {
      const adapter = new EtaReceiptAdapter();
      const etaConfig: FiscalConfig = {
        ...mockConfig,
        authorityType: 'ETA',
        taxpayerRin: '123-456-789'
      };

      const validation = adapter.validateReceipt(mockReceipt, etaConfig);
      expect(validation.valid).toBe(true);

      const result = await adapter.submitReceipt(mockReceipt, etaConfig);
      expect(result.success).toBe(true);
      expect(result.authorityDocumentNumber).toMatch(/^ETA-S-/);
      expect(result.qrPayload).toContain('https://invoicing.eta.gov.eg/receipts/search/');

      const parsedJson = JSON.parse(result.payloadJson!);
      expect(parsedJson.seller.rin).toBe('123456789');
      expect(parsedJson.documentType.receiptType).toBe('s');
      expect(parsedJson.totalAmount).toBe(102.6);
      expect(parsedJson.itemData[0].taxableItems[0].taxType).toBe('T1');
      expect(parsedJson.itemData[0].taxableItems[0].rate).toBe(14);
    });

    it('formats ETA Credit Note for return receipts', async () => {
      const adapter = new EtaReceiptAdapter();
      const returnReceipt: NormalizedFiscalReceipt = {
        ...mockReceipt,
        documentKind: 'CREDIT_NOTE',
        originalDocumentUuid: 'orig-uuid-123'
      };

      const result = await adapter.submitReceipt(returnReceipt, mockConfig);
      expect(result.success).toBe(true);
      expect(result.authorityDocumentNumber).toMatch(/^ETA-R-/);
      const parsedJson = JSON.parse(result.payloadJson!);
      expect(parsedJson.documentType.receiptType).toBe('r');
      expect(parsedJson.header.referenceOldUUID).toBe('orig-uuid-123');
    });

    it('rejects invalid RIN format', () => {
      const adapter = new EtaReceiptAdapter();
      const invalidConfig: FiscalConfig = {
        ...mockConfig,
        taxpayerRin: '123' // Too short
      };

      const validation = adapter.validateReceipt(mockReceipt, invalidConfig);
      expect(validation.valid).toBe(false);
      expect(validation.errors[0]).toContain('9-digit registration number');
    });
  });

  describe('ZatcaReceiptAdapter', () => {
    it('validates 15-digit ZATCA VAT number and produces Base64 TLV QR Code', async () => {
      const adapter = new ZatcaReceiptAdapter();
      const zatcaConfig: FiscalConfig = {
        ...mockConfig,
        authorityType: 'ZATCA',
        taxpayerRin: '300012345678003' // Valid 15 digits starting and ending with 3
      };

      const validation = adapter.validateReceipt(mockReceipt, zatcaConfig);
      expect(validation.valid).toBe(true);

      const result = await adapter.submitReceipt(mockReceipt, zatcaConfig);
      expect(result.success).toBe(true);
      expect(result.authorityDocumentNumber).toMatch(/^ZATCA-SIMP-/);
      expect(result.qrPayload).toBeDefined();

      // Verify QR is valid Base64
      const decodedBuffer = Buffer.from(result.qrPayload!, 'base64');
      expect(decodedBuffer.length).toBeGreaterThan(20);
      // First byte is Tag 1 (Seller Name)
      expect(decodedBuffer[0]).toBe(1);
    });

    it('rejects ZATCA tax numbers that do not match the 15-digit specification', () => {
      const adapter = new ZatcaReceiptAdapter();
      const invalidConfig: FiscalConfig = {
        ...mockConfig,
        taxpayerRin: '123456789'
      };

      const validation = adapter.validateReceipt(mockReceipt, invalidConfig);
      expect(validation.valid).toBe(false);
      expect(validation.errors[0]).toContain('15-digit number starting and ending with 3');
    });
  });

  describe('FiscalAdapterFactory', () => {
    it('correctly resolves adapter instances by authority type', () => {
      const mockAdapter = FiscalAdapterFactory.getAdapter('MOCK');
      expect(mockAdapter.authorityType).toBe('MOCK');

      const etaAdapter = FiscalAdapterFactory.getAdapter('ETA');
      expect(etaAdapter.authorityType).toBe('ETA');

      const zatcaAdapter = FiscalAdapterFactory.getAdapter('ZATCA');
      expect(zatcaAdapter.authorityType).toBe('ZATCA');
    });
  });

  describe('Retry Backoff Calculation', () => {
    it('calculates exponential backoff progression with cap', () => {
      expect(calculateFiscalRetryBackoff(1, 60)).toBe(60); // 2^0 * 60 = 60s
      expect(calculateFiscalRetryBackoff(2, 60)).toBe(120); // 2^1 * 60 = 120s
      expect(calculateFiscalRetryBackoff(3, 60)).toBe(240); // 2^2 * 60 = 240s
      expect(calculateFiscalRetryBackoff(4, 60)).toBe(480); // 2^3 * 60 = 480s
      expect(calculateFiscalRetryBackoff(10, 60)).toBe(3600); // capped at 3600s (1h)
    });
  });
});
