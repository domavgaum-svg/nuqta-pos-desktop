import { Money } from '../common/money.js';

export type FiscalDocumentStatus = 'DRAFT' | 'PENDING' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED';
export type FiscalSubmissionStatus = 'PENDING' | 'SENT' | 'SUCCEEDED' | 'FAILED';
export type FiscalChannel = 'E_RECEIPT' | 'E_INVOICE';
export type FiscalDocumentKind = 'SALE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
export type FiscalAuthorityType = 'MOCK' | 'ETA' | 'ZATCA';
export type FiscalEnvironment = 'MOCK' | 'SANDBOX' | 'PRODUCTION';
export type FiscalErrorCategory = 'TRANSIENT' | 'PERMANENT';

export interface FiscalConfig {
  id: string;
  organizationId: string;
  branchId: string | null;
  authorityType: FiscalAuthorityType;
  environment: FiscalEnvironment;
  isEnabled: boolean;
  taxpayerRin: string | null;
  branchCode: string | null;
  posSerialNumber: string | null;
  clientId: string | null;
  clientSecret: string | null;
  apiBaseUrl: string | null;
  authToken: string | null;
  tokenExpiresAt: string | null;
  maxRetries: number;
  retryIntervalSeconds: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateFiscalConfigDto {
  authorityType?: FiscalAuthorityType;
  environment?: FiscalEnvironment;
  isEnabled?: boolean;
  taxpayerRin?: string | null;
  branchCode?: string | null;
  posSerialNumber?: string | null;
  clientId?: string | null;
  clientSecret?: string | null;
  apiBaseUrl?: string | null;
  maxRetries?: number;
  retryIntervalSeconds?: number;
}

export interface NormalizedFiscalItemTax {
  taxCode: string;
  taxName: string;
  rateBasisPoints: number;
  taxBaseMinor: number;
  taxAmountMinor: number;
  calculationOrder: number;
}

export interface NormalizedFiscalItem {
  lineNumber: number;
  productCode: string | null;
  name: string;
  unitCode: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  netMinor: number;
  taxMinor: number;
  grossMinor: number;
  taxes: NormalizedFiscalItemTax[];
}

export interface NormalizedFiscalReceipt {
  fiscalDocumentId: string;
  saleId: string;
  channel: FiscalChannel;
  documentKind: FiscalDocumentKind;
  internalUuid: string;
  originalDocumentUuid?: string | null;
  issuedAt: string;
  seller: {
    taxpayerRin: string;
    tradeName: string;
    branchCode: string;
    posSerialNumber?: string;
    activityCode?: string;
  };
  buyer: {
    customerType: 'B2C' | 'B2B';
    nationalId?: string | null;
    taxNumber?: string | null;
    name?: string | null;
  };
  totals: {
    subtotal: Money;
    discountTotal: Money;
    taxTotal: Money;
    grandTotal: Money;
    roundingDelta: Money;
  };
  items: NormalizedFiscalItem[];
}

export interface FiscalAdapterSubmissionResult {
  success: boolean;
  externalReference?: string;
  authorityDocumentNumber?: string;
  qrPayload?: string;
  payloadHash?: string;
  payloadJson?: string;
  transportStatusCode?: number;
  errorCode?: string;
  errorMessage?: string;
  errorCategory?: FiscalErrorCategory;
  retryAfterSeconds?: number;
}

export interface FiscalQueueStats {
  pendingCount: number;
  processingCount: number;
  succeededCount: number;
  failedCount: number;
  totalDocuments: number;
  lastProcessedAt: string | null;
}

/**
 * Calculates exponential backoff retry interval in seconds.
 * 2^(attempt - 1) * baseIntervalSeconds, capped at 3600 seconds (1 hour).
 */
export function calculateFiscalRetryBackoff(attempt: number, baseIntervalSeconds: number = 60): number {
  const exponent = Math.max(0, Math.min(attempt - 1, 6)); // cap at 2^6 = 64x
  const backoff = Math.pow(2, exponent) * Math.max(1, baseIntervalSeconds);
  return Math.min(backoff, 3600);
}
