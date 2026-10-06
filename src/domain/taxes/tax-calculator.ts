import { Money } from '../common/money.js';
import { TaxComponentDefinition, CalculatedTaxComponent, LineTaxCalculationResult } from './tax-types.js';

export class TaxCalculator {
  /**
   * Calculates all tax components for a single line item.
   * netLineAmount: gross amount minus all discounts (line discount + allocated document discount).
   */
  static calculateLineTaxes(
    netLineAmount: Money,
    components: TaxComponentDefinition[]
  ): LineTaxCalculationResult {
    if (components.length === 0 || netLineAmount.isZero()) {
      return {
        components: [],
        totalTax: Money.zero(),
        taxableAmount: netLineAmount
      };
    }

    // Sort components strictly by calculation order
    const sorted = [...components].sort((a, b) => a.calculationOrder - b.calculationOrder);

    // Check if components are inclusive
    const hasInclusive = sorted.some((c) => c.isInclusive);

    if (hasInclusive) {
      return TaxCalculator.calculateInclusiveTaxes(netLineAmount, sorted);
    } else {
      return TaxCalculator.calculateExclusiveTaxes(netLineAmount, sorted);
    }
  }

  private static calculateExclusiveTaxes(
    netBase: Money,
    sortedComponents: TaxComponentDefinition[]
  ): LineTaxCalculationResult {
    const calculated: CalculatedTaxComponent[] = [];
    let accumulatedTax = Money.zero();

    for (const comp of sortedComponents) {
      let currentBase: Money;
      if (comp.taxableBaseRule === 'LINE_BASE_PLUS_PREVIOUS_TAXES') {
        currentBase = netBase.add(accumulatedTax);
      } else {
        currentBase = netBase;
      }

      // Exact half-up rounding: (currentBase * rate + 5000) / 10000
      const exactTaxNumerator = BigInt(currentBase.minorUnits) * BigInt(comp.rateBasisPoints);
      const absNum = exactTaxNumerator < 0n ? -exactTaxNumerator : exactTaxNumerator;
      const roundedTax = (absNum + 5000n) / 10000n;
      const taxMinor = Number(exactTaxNumerator < 0n ? -roundedTax : roundedTax);
      const taxAmount = new Money(taxMinor);

      accumulatedTax = accumulatedTax.add(taxAmount);

      calculated.push({
        taxComponentId: comp.id,
        taxCodeSnapshot: comp.code,
        taxNameSnapshot: comp.name,
        rateBasisPoints: comp.rateBasisPoints,
        calculationOrder: comp.calculationOrder,
        taxableBaseRule: comp.taxableBaseRule,
        isInclusive: false,
        taxBase: currentBase,
        taxAmount,
        roundingDelta: Money.zero()
      });
    }

    return {
      components: calculated,
      totalTax: accumulatedTax,
      taxableAmount: netBase
    };
  }

  private static calculateInclusiveTaxes(
    grossInclusiveAmount: Money,
    sortedComponents: TaxComponentDefinition[]
  ): LineTaxCalculationResult {
    // Total inclusive rate
    const totalRateBasisPoints = sortedComponents.reduce(
      (sum, c) => sum + c.rateBasisPoints,
      0
    );

    // netBase = round(grossInclusiveAmount * 10000 / (10000 + totalRateBasisPoints))
    const grossMinor = BigInt(grossInclusiveAmount.minorUnits);
    const denominator = 10000n + BigInt(totalRateBasisPoints);
    const netBaseMinor = Number((grossMinor * 10000n + denominator / 2n) / denominator);
    const netBase = new Money(netBaseMinor);
    const totalTax = grossInclusiveAmount.subtract(netBase);

    // Allocate total tax across components by rate
    const rates = sortedComponents.map((c) => c.rateBasisPoints);
    const allocatedTaxAmounts = totalTax.allocate(rates);

    const calculated: CalculatedTaxComponent[] = sortedComponents.map((comp, idx) => ({
      taxComponentId: comp.id,
      taxCodeSnapshot: comp.code,
      taxNameSnapshot: comp.name,
      rateBasisPoints: comp.rateBasisPoints,
      calculationOrder: comp.calculationOrder,
      taxableBaseRule: comp.taxableBaseRule,
      isInclusive: true,
      taxBase: netBase,
      taxAmount: allocatedTaxAmounts[idx],
      roundingDelta: Money.zero()
    }));

    return {
      components: calculated,
      totalTax,
      taxableAmount: netBase
    };
  }
}
