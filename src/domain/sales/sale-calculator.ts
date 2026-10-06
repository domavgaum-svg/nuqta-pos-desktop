import { Money } from '../common/money.js';
import { Quantity } from '../common/quantity.js';
import { DiscountAllocator, DiscountableLine } from '../discounts/discount-allocator.js';
import { TaxCalculator } from '../taxes/tax-calculator.js';
import { RoundingEngine } from '../common/rounding.js';
import { SaleLineInput, CalculatedSaleLine, CalculatedSaleDocument } from './sale-types.js';
import { AppError } from '../../core/errors/app-error.js';
import { ErrorCodes } from '../../core/errors/codes.js';

export class SaleCalculator {
  /**
   * Authoritative Host Sale Calculation Engine.
   * Performs exact integer calculation of:
   * - line totals
   * - line discounts
   * - document discount proportional allocation
   * - line taxes (inclusive, exclusive, compound)
   * - subtotal, discount total, tax total, grand total
   * - invariants verification
   */
  static calculateSale(
    lines: SaleLineInput[],
    documentDiscount: Money = Money.zero()
  ): CalculatedSaleDocument {
    if (lines.length === 0) {
      throw new AppError('Sale must contain at least one line item', ErrorCodes.VALIDATION_ERROR);
    }

    // Step 1: Compute gross and net after line discount for each line
    const preparedLines = lines.map((l) => {
      const lineDisc = l.lineDiscount || Money.zero();
      // gross = unitPrice * (quantitySelling in integer unit / scale factor)
      // If scale > 0: unitPrice * scaledValue / 10^scale
      let grossMinor: number;
      if (l.quantitySelling.scale === 0) {
        grossMinor = l.unitPrice.minorUnits * l.quantitySelling.scaledValue;
      } else {
        const factor = Math.pow(10, l.quantitySelling.scale);
        grossMinor = Math.round((l.unitPrice.minorUnits * l.quantitySelling.scaledValue) / factor);
      }
      const grossLineAmount = new Money(grossMinor);

      if (lineDisc.isGreaterThan(grossLineAmount)) {
        throw new AppError(
          `Line discount (${lineDisc.minorUnits}) cannot exceed gross line amount (${grossLineAmount.minorUnits})`,
          ErrorCodes.VALIDATION_ERROR
        );
      }

      const netAfterLineDisc = grossLineAmount.subtract(lineDisc);
      const quantityBase = l.quantitySelling.convertToBase(l.factorToBase, l.baseScale);

      return {
        input: l,
        grossLineAmount,
        lineDiscount: lineDisc,
        netAfterLineDisc,
        quantityBase
      };
    });

    // Step 2: Allocate document-level discount across lines
    const discountableLines: DiscountableLine[] = preparedLines.map((p) => ({
      lineId: p.input.lineId,
      eligibleAmount: p.netAfterLineDisc
    }));

    const allocatedDiscounts = DiscountAllocator.allocateDocumentDiscount(
      discountableLines,
      documentDiscount
    );

    const allocMap = new Map<string, Money>();
    for (const alloc of allocatedDiscounts) {
      allocMap.set(alloc.lineId, alloc.allocatedDiscount);
    }

    // Step 3: Calculate taxes and final line totals
    let subtotal = Money.zero();
    let totalDiscountAccum = Money.zero();
    let totalTaxAccum = Money.zero();
    let totalPayableAccum = Money.zero();

    const calculatedLines: CalculatedSaleLine[] = [];

    for (const item of preparedLines) {
      const lineAlloc = allocMap.get(item.input.lineId) || Money.zero();
      const totalLineDisc = item.lineDiscount.add(lineAlloc);
      const netLineAmount = item.grossLineAmount.subtract(totalLineDisc);

      // Taxes
      const taxResult = TaxCalculator.calculateLineTaxes(netLineAmount, item.input.taxComponents);

      // Line Total:
      // If taxes are inclusive, netLineAmount already includes tax.
      // If taxes are exclusive, lineTotal = netLineAmount + taxResult.totalTax.
      const hasExclusive = taxResult.components.some((c) => !c.isInclusive);
      const exclusiveTax = hasExclusive ? taxResult.totalTax : Money.zero();
      const lineTotal = netLineAmount.add(exclusiveTax);

      subtotal = subtotal.add(item.grossLineAmount);
      totalDiscountAccum = totalDiscountAccum.add(totalLineDisc);
      totalTaxAccum = totalTaxAccum.add(taxResult.totalTax);
      totalPayableAccum = totalPayableAccum.add(lineTotal);

      calculatedLines.push({
        lineId: item.input.lineId,
        variantId: item.input.variantId,
        packagingId: item.input.packagingId,
        productName: item.input.productName,
        variantName: item.input.variantName,
        sku: item.input.sku || null,
        barcode: item.input.barcode || null,
        unitId: item.input.unitId,
        unitName: item.input.unitName,
        quantitySelling: item.input.quantitySelling,
        quantityBase: item.quantityBase,
        unitPrice: item.input.unitPrice,
        grossLineAmount: item.grossLineAmount,
        lineDiscount: item.lineDiscount,
        allocatedDocumentDiscount: lineAlloc,
        totalDiscount: totalLineDisc,
        taxableAmount: taxResult.taxableAmount,
        taxTotal: taxResult.totalTax,
        lineTotal,
        taxes: taxResult.components,
        originalSaleItemId: item.input.originalSaleItemId || null
      });
    }

    // Step 4: Verification of business invariants
    // Invariant 1: Document discount equals sum of line allocated discounts
    const sumAllocated = Array.from(allocMap.values()).reduce((sum, m) => sum.add(m), Money.zero());
    if (!sumAllocated.equals(documentDiscount)) {
      throw new AppError('Discount allocation invariant violated', ErrorCodes.SYSTEM_ERROR);
    }

    // Invariant 2: Total tax equals sum of line taxes
    const sumLineTaxes = calculatedLines.reduce((sum, l) => sum.add(l.taxTotal), Money.zero());
    if (!sumLineTaxes.equals(totalTaxAccum)) {
      throw new AppError('Tax total invariant violated', ErrorCodes.SYSTEM_ERROR);
    }

    return {
      subtotal,
      discountTotal: totalDiscountAccum,
      taxTotal: totalTaxAccum,
      grandTotal: totalPayableAccum,
      roundingMode: 'HALF_UP',
      roundingDelta: Money.zero(),
      lines: calculatedLines
    };
  }
}
