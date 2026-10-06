import { Money } from '../common/money.js';

export type TaxableBaseRule = 'LINE_BASE' | 'LINE_BASE_PLUS_PREVIOUS_TAXES';

export interface TaxComponentDefinition {
  id: string;
  code: string;
  name: string;
  rateBasisPoints: number; // e.g. 1400 = 14%
  calculationOrder: number; // 1, 2, 3...
  taxableBaseRule: TaxableBaseRule;
  isInclusive: boolean;
}

export interface CalculatedTaxComponent {
  taxComponentId: string;
  taxCodeSnapshot: string;
  taxNameSnapshot: string;
  rateBasisPoints: number;
  calculationOrder: number;
  taxableBaseRule: TaxableBaseRule;
  isInclusive: boolean;
  taxBase: Money;
  taxAmount: Money;
  roundingDelta: Money;
}

export interface LineTaxCalculationResult {
  components: CalculatedTaxComponent[];
  totalTax: Money;
  taxableAmount: Money;
}
