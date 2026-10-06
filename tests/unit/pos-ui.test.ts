import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { PosRegister } from '../../src/ui/components/pos/PosRegister.js';
import { PaymentModal } from '../../src/ui/components/pos/PaymentModal.js';
import { ReceiptModal } from '../../src/ui/components/pos/ReceiptModal.js';
import { ShiftModal } from '../../src/ui/components/pos/ShiftModal.js';
import { DiscountModal } from '../../src/ui/components/pos/DiscountModal.js';
import { translations, TranslationKey } from '../../src/ui/i18n/translations.js';
import { CalculationResult, CompletedSaleResult } from '../../src/ui/components/pos/types.js';

describe('Unit: POS Core UI Component Rendering & Business Logic (Phase 3)', () => {
  const tAr = (k: TranslationKey) => translations.ar[k] || k;
  const tEn = (k: TranslationKey) => translations.en[k] || k;

  const mockCalculation: CalculationResult = {
    subtotalMinor: 5000,
    lineDiscountTotalMinor: 500,
    documentDiscountMinor: 500,
    discountTotalMinor: 1000,
    taxableAmountMinor: 4000,
    taxTotalMinor: 560,
    grandTotalMinor: 4560,
    roundingMode: 'HALF_UP',
    roundingDeltaMinor: 0,
    lines: [
      {
        lineId: 'line_1',
        packagingId: 'pkg_1',
        quantitySelling: 1,
        unitPriceMinor: 5000,
        grossLineAmountMinor: 5000,
        lineDiscountMinor: 500,
        netAfterLineDiscMinor: 4500,
        allocatedDocumentDiscountMinor: 500,
        taxableAmountMinor: 4000,
        taxTotalMinor: 560,
        lineTotalMinor: 4560
      }
    ],
    taxes: [
      {
        taxComponentId: 'tc_1',
        taxCode: 'VAT14',
        taxName: 'VAT 14%',
        rateBasisPoints: 1400,
        isInclusive: 0,
        taxBaseMinor: 4000,
        taxAmountMinor: 560
      }
    ]
  };

  const mockCompletedSale: CompletedSaleResult = {
    sale: {
      id: 'sale_12345678',
      document_number: 'INV-000042',
      business_date: '2026-10-06',
      subtotal: 5000,
      discount_total: 1000,
      tax_total: 560,
      grand_total: 4560,
      created_at: '2026-10-06T12:00:00Z',
      status: 'CLOSED'
    },
    items: [
      {
        id: 'si_1',
        product_name_snapshot: 'Espresso',
        variant_name_snapshot: 'Standard',
        unit_name_snapshot: 'pcs',
        quantity: 1,
        unit_price: 5000,
        gross_line_amount: 5000,
        discount_amount: 1000,
        tax_total: 560,
        line_total: 4560
      }
    ],
    payments: [
      {
        id: 'pm_1',
        payment_method_id: 'pm_cash',
        amount_applied: 4560,
        amount_received: 5000,
        change_given: 440,
        created_at: '2026-10-06T12:00:00Z'
      }
    ]
  };

  it('renders PosRegister in Arabic (RTL default) with Scan Mode, Barcode Input, and Cart', () => {
    const mockApiFetch = vi.fn().mockResolvedValue({});
    const html = renderToString(
      React.createElement(PosRegister, {
        apiFetch: mockApiFetch,
        t: tAr,
        lang: 'ar',
        currentUser: { id: 'usr_cashier', username: 'cashier', displayName: 'الصراف أحمد' },
        onSwitchToAdmin: () => {},
        onToggleLanguage: () => {}
      })
    );

    // Verify Arabic titles and elements
    expect(html).toContain('الصراف أحمد');
    expect(html).toContain(translations.ar.scanMode);
    expect(html).toContain(translations.ar.touchMode);
    expect(html).toContain(translations.ar.cart);
    expect(html).toContain(translations.ar.emptyCart);
    expect(html).toContain(translations.ar.barcodeOrSearch);
    expect(html).toContain('input-barcode-scan');
    expect(html).toContain('btn-scan-mode');
    expect(html).toContain('btn-touch-mode');
    expect(html).toContain(translations.ar.shortcutF2);
    expect(html).toContain(translations.ar.shortcutF4);
  });

  it('renders PosRegister in English with correct English labels and toggles', () => {
    const mockApiFetch = vi.fn().mockResolvedValue({});
    const html = renderToString(
      React.createElement(PosRegister, {
        apiFetch: mockApiFetch,
        t: tEn,
        lang: 'en',
        currentUser: { id: 'usr_1', username: 'john', displayName: 'John Doe' },
        onSwitchToAdmin: () => {},
        onToggleLanguage: () => {}
      })
    );

    expect(html).toContain('John Doe');
    expect(html).toContain(translations.en.scanMode);
    expect(html).toContain(translations.en.touchMode);
    expect(html).toContain(translations.en.cart);
    expect(html).toContain(translations.en.emptyCart);
    expect(html).toContain(translations.en.barcodeOrSearch);
    expect(html).toContain(translations.en.shortcutF2);
  });

  it('renders PaymentModal with calculation totals and quick cash options', () => {
    const html = renderToString(
      React.createElement(PaymentModal, {
        calculation: mockCalculation,
        paymentMethods: [
          { id: 'pm_cash', code: 'CASH', name: 'Cash', method_type: 'CASH' },
          { id: 'pm_card', code: 'CARD', name: 'Card', method_type: 'CARD' }
        ],
        onCompleteSale: async () => {},
        onClose: () => {},
        t: tAr,
        loading: false
      })
    );

    expect(html).toContain('45.60'); // 4560 minor units = 45.60
    expect(html).toContain(translations.ar.payment);
    expect(html).toContain(translations.ar.amountReceived);
    expect(html).toContain(translations.ar.exactCash);
    expect(html).toContain('+10');
    expect(html).toContain('+50');
    expect(html).toContain('+100');
    expect(html).toContain(translations.ar.change);
    expect(html).toContain(translations.ar.completeSale);
  });

  it('renders ReceiptModal with tax invoice, item details, totals, and ZATCA QR section', () => {
    const html = renderToString(
      React.createElement(ReceiptModal, {
        saleData: mockCompletedSale,
        onClose: () => {},
        t: tAr,
        cashierName: 'الصراف أحمد',
        storeName: 'متجر نقاط البيع الرئيسي'
      })
    );

    expect(html).toContain('متجر نقاط البيع الرئيسي');
    expect(html).toContain(translations.ar.taxInvoice);
    expect(html).toContain('INV-000042');
    expect(html).toContain('Espresso');
    expect(html).toContain('50.00'); // Subtotal
    expect(html).toContain('10.00'); // Discount
    expect(html).toContain('5.60');  // VAT
    expect(html).toContain('45.60'); // Grand Total
    expect(html).toContain('4.40');  // Change given (440 minor units)
    expect(html).toContain(translations.ar.zatcaQr);
    expect(html).toContain('printable-receipt');
    expect(html).toContain('receipt-qr-svg');
  });

  it('renders ShiftModal in closed state prompting for opening cash', () => {
    const html = renderToString(
      React.createElement(ShiftModal, {
        shiftInfo: { active: false, shift: null, expectedCashMinor: 0 },
        onOpenShift: async () => {},
        onCloseShift: async () => {},
        onClose: () => {},
        t: tAr,
        loading: false
      })
    );

    expect(html).toContain(translations.ar.openShift);
    expect(html).toContain(translations.ar.openingCash);
    expect(html).toContain('btn-submit-open-shift');
  });

  it('renders ShiftModal in open state prompting for actual cash and calculating variance', () => {
    const html = renderToString(
      React.createElement(ShiftModal, {
        shiftInfo: {
          active: true,
          shift: {
            id: 'shift_1',
            shift_number: 1,
            business_date: '2026-10-06',
            opened_at: '2026-10-06T08:00:00Z',
            opening_cash: 50000,
            status: 'OPEN',
            opened_by: 'usr_cashier'
          },
          expectedCashMinor: 75000 // 750.00 EGP
        },
        onOpenShift: async () => {},
        onCloseShift: async () => {},
        onClose: () => {},
        t: tAr,
        loading: false
      })
    );

    expect(html).toContain(translations.ar.closeShift);
    expect(html).toContain(translations.ar.actualCash);
    expect(html).toContain('750.00');
    expect(html).toContain('btn-submit-close-shift');
  });

  it('renders DiscountModal with Document Discount and Line Discount options', () => {
    const html = renderToString(
      React.createElement(DiscountModal, {
        cartLines: [],
        selectedLineId: null,
        currentDocDiscountMinor: 200,
        onApplyDocDiscount: () => {},
        onApplyLineDiscount: () => {},
        onClose: () => {},
        t: tAr
      })
    );

    expect(html).toContain(translations.ar.applyDiscount);
    expect(html).toContain(translations.ar.documentDiscount);
    expect(html).toContain(translations.ar.itemDiscount);
    expect(html).toContain('2.00');
  });
});
