import {
  FiscalAuthorityType,
  NormalizedFiscalReceipt,
  FiscalConfig,
  FiscalAdapterSubmissionResult
} from '../../domain/fiscal/index.js';

export interface FiscalAdapterValidationResult {
  valid: boolean;
  errors: string[];
}

export interface FiscalAdapter {
  readonly authorityType: FiscalAuthorityType;

  /**
   * Validates if the normalized receipt contains all required fields for this tax authority.
   */
  validateReceipt(receipt: NormalizedFiscalReceipt, config: FiscalConfig): FiscalAdapterValidationResult;

  /**
   * Prepares and submits the fiscal receipt to the tax authority or simulation engine.
   */
  submitReceipt(receipt: NormalizedFiscalReceipt, config: FiscalConfig): Promise<FiscalAdapterSubmissionResult>;
}
