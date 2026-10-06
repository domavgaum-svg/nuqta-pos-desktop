import { Money } from '../common/money.js';
import { Quantity } from '../common/quantity.js';
import { TaxComponentDefinition, CalculatedTaxComponent } from '../taxes/tax-types.js';

export interface SaleLineInput {
  lineId: string;
  variantId: string;
  packagingId: string;
  productName: string;
  variantName: string;
  sku?: string | null;
  barcode?: string | null;
  unitId: string;
  unitName: string;
  unitScale: number;
  baseScale: number;
  factorToBase: number;
  quantitySelling: Quantity;
  unitPrice: Money;
  lineDiscount?: Money;
  taxComponents: TaxComponentDefinition[];
  originalSaleItemId?: string | null;
}

export interface CalculatedSaleLine {
  lineId: string;
  variantId: string;
  packagingId: string;
  productName: string;
  variantName: string;
  sku: string | null;
  barcode: string | null;
  unitId: string;
  unitName: string;
  quantitySelling: Quantity;
  quantityBase: Quantity;
  unitPrice: Money;
  grossLineAmount: Money;
  lineDiscount: Money;
  allocatedDocumentDiscount: Money;
  totalDiscount: Money;
  taxableAmount: Money;
  taxTotal: Money;
  lineTotal: Money;
  taxes: CalculatedTaxComponent[];
  originalSaleItemId: string | null;
}

export interface CalculatedSaleDocument {
  subtotal: Money;
  discountTotal: Money;
  taxTotal: Money;
  grandTotal: Money;
  roundingMode: 'HALF_UP';
  roundingDelta: Money;
  lines: CalculatedSaleLine[];
}
