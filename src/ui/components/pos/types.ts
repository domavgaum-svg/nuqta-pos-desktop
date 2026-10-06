export interface PosCategory {
  id: string;
  name: string;
  sort_order: number;
}

export interface PosItem {
  packagingId: string;
  variantId: string;
  productId: string;
  name: string;
  variantName: string;
  sku: string | null;
  barcode: string | null;
  unitName: string;
  unitScale: number;
  priceMinor: number;
  categoryId: string | null;
}

export interface CartLine {
  lineId: string;
  packagingId: string;
  name: string;
  variantName: string;
  barcode: string | null;
  unitName: string;
  unitScale: number;
  unitPriceMinor: number;
  quantitySelling: number;
  lineDiscountMinor: number;
  grossLineAmountMinor: number;
  taxTotalMinor: number;
  lineTotalMinor: number;
}

export interface CalculationResult {
  subtotalMinor: number;
  lineDiscountTotalMinor: number;
  documentDiscountMinor: number;
  discountTotalMinor: number;
  taxableAmountMinor: number;
  taxTotalMinor: number;
  grandTotalMinor: number;
  roundingMode: string;
  roundingDeltaMinor: number;
  lines: Array<{
    lineId: string;
    packagingId: string;
    quantitySelling: number;
    unitPriceMinor: number;
    grossLineAmountMinor: number;
    lineDiscountMinor: number;
    netAfterLineDiscMinor: number;
    allocatedDocumentDiscountMinor: number;
    taxableAmountMinor: number;
    taxTotalMinor: number;
    lineTotalMinor: number;
  }>;
  taxes: Array<{
    taxComponentId: string;
    taxCode: string;
    taxName: string;
    rateBasisPoints: number;
    isInclusive: number;
    taxBaseMinor: number;
    taxAmountMinor: number;
  }>;
}

export interface ActiveShiftInfo {
  active: boolean;
  shift: {
    id: string;
    shift_number: number;
    business_date: string;
    opened_at: string;
    opening_cash: number;
    status: 'OPEN' | 'CLOSED';
    opened_by: string;
  } | null;
  expectedCashMinor: number;
}

export interface PaymentMethodItem {
  id: string;
  code: string;
  name: string;
  method_type: 'CASH' | 'CARD' | 'WALLET' | 'BANK' | 'CREDIT' | 'OTHER';
}

export interface HeldSaleItem {
  id: string;
  label: string;
  subtotal: number;
  grandTotal: number;
  createdAt: string;
  items: unknown[];
}

export interface CompletedSaleResult {
  sale: {
    id: string;
    document_number?: string;
    business_date: string;
    subtotal: number;
    discount_total: number;
    tax_total: number;
    grand_total: number;
    created_at: string;
    status: string;
  };
  items: Array<{
    id: string;
    product_name_snapshot: string;
    variant_name_snapshot: string;
    unit_name_snapshot: string;
    quantity: number;
    unit_price: number;
    gross_line_amount: number;
    discount_amount: number;
    tax_total: number;
    line_total: number;
  }>;
  payments: Array<{
    id: string;
    payment_method_id: string;
    amount_applied: number;
    amount_received: number | null;
    change_given: number | null;
    created_at: string;
  }>;
}

export interface PosCustomer {
  id: string;
  name: string;
  phone: string | null;
  credit_limit: number;
  allow_credit: number;
  current_balance: number;
  is_active: number;
}

