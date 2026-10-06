import { describe, it, expect } from 'vitest';
import { TaxCalculator } from '../../src/domain/taxes/tax-calculator.js';
import { TaxComponentDefinition } from '../../src/domain/taxes/tax-types.js';
import { Money } from '../../src/domain/common/money.js';

describe('Domain: TaxCalculator (Multi-tax, basis points, compound, inclusive)', () => {
  it('calculates single exclusive tax correctly', () => {
    const netLine = new Money(10000); // 100.00 EGP
    const vat14: TaxComponentDefinition = {
      id: 'tax_vat_14',
      code: 'VAT_14',
      name: 'VAT 14%',
      rateBasisPoints: 1400,
      calculationOrder: 1,
      taxableBaseRule: 'LINE_BASE',
      isInclusive: false
    };

    const result = TaxCalculator.calculateLineTaxes(netLine, [vat14]);
    expect(result.totalTax.minorUnits).toBe(1400); // 14.00 EGP
    expect(result.components[0].taxAmount.minorUnits).toBe(1400);
  });

  it('calculates compound/stacked taxes with calculation order', () => {
    // 100.00 EGP base
    // Tax 1: Municipal tax 5% on line base -> 5.00 EGP
    // Tax 2: VAT 14% on (line base + previous taxes) -> 14% of 105.00 EGP = 14.70 EGP
    const netLine = new Money(10000);

    const municipal: TaxComponentDefinition = {
      id: 'tax_mun_5',
      code: 'MUN_5',
      name: 'Municipal 5%',
      rateBasisPoints: 500,
      calculationOrder: 1,
      taxableBaseRule: 'LINE_BASE',
      isInclusive: false
    };

    const vatOnStacked: TaxComponentDefinition = {
      id: 'tax_vat_compound',
      code: 'VAT_COMP',
      name: 'VAT on stacked',
      rateBasisPoints: 1400,
      calculationOrder: 2,
      taxableBaseRule: 'LINE_BASE_PLUS_PREVIOUS_TAXES',
      isInclusive: false
    };

    const result = TaxCalculator.calculateLineTaxes(netLine, [municipal, vatOnStacked]);
    expect(result.components[0].taxAmount.minorUnits).toBe(500); // 5.00
    expect(result.components[1].taxBase.minorUnits).toBe(10500); // 100.00 + 5.00
    expect(result.components[1].taxAmount.minorUnits).toBe(1470); // 14.70
    expect(result.totalTax.minorUnits).toBe(1970); // 19.70
  });

  it('calculates inclusive tax and extracts net base deterministically', () => {
    // Selling price: 114.00 EGP with 14% inclusive VAT
    // Net base = 114.00 / 1.14 = 100.00 EGP
    // Tax = 14.00 EGP
    const grossPrice = new Money(11400);
    const inclusiveVat: TaxComponentDefinition = {
      id: 'tax_inc_14',
      code: 'VAT_INC',
      name: 'Inclusive VAT',
      rateBasisPoints: 1400,
      calculationOrder: 1,
      taxableBaseRule: 'LINE_BASE',
      isInclusive: true
    };

    const result = TaxCalculator.calculateLineTaxes(grossPrice, [inclusiveVat]);
    expect(result.taxableAmount.minorUnits).toBe(10000);
    expect(result.totalTax.minorUnits).toBe(1400);
    expect(result.taxableAmount.add(result.totalTax).minorUnits).toBe(11400);
  });
});
