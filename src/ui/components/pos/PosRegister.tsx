import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  PosCategory,
  PosItem,
  CartLine,
  CalculationResult,
  ActiveShiftInfo,
  PaymentMethodItem,
  HeldSaleItem,
  CompletedSaleResult,
  PosCustomer
} from './types';
import { TranslationKey } from '../../i18n/translations';
import { PaymentModal } from './PaymentModal';
import { ReceiptModal } from './ReceiptModal';
import { HoldRecallModal } from './HoldRecallModal';
import { DiscountModal } from './DiscountModal';
import { ReturnsModal } from './ReturnsModal';
import { ShiftModal } from './ShiftModal';
import { VariantPickerModal } from './VariantPickerModal';
import { WeightedBarcodeParser, WeightedBarcodeFormat } from '../../../domain/grocery/weighted-barcode-parser';

interface PosRegisterProps {
  apiFetch: (path: string, options?: RequestInit) => Promise<any>;
  t: (key: TranslationKey) => string;
  lang: 'ar' | 'en';
  currentUser: { id: string; username: string; displayName: string } | null;
  onSwitchUser?: () => void;
  onLockScreen?: () => void;
  onSwitchToAdmin: () => void;
  onToggleLanguage: () => void;
}

export const PosRegister: React.FC<PosRegisterProps> = ({
  apiFetch,
  t,
  lang,
  currentUser,
  onSwitchUser,
  onLockScreen,
  onSwitchToAdmin,
  onToggleLanguage
}) => {
  // Presentation Mode: 'scan' vs 'touch'
  const [presentationMode, setPresentationMode] = useState<'scan' | 'touch'>('scan');

  // Catalog State
  const [categories, setCategories] = useState<PosCategory[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [products, setProducts] = useState<PosItem[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Cart & Calculations
  const [cartLines, setCartLines] = useState<CartLine[]>([]);
  const [documentDiscountMinor, setDocumentDiscountMinor] = useState<number>(0);
  const [calculation, setCalculation] = useState<CalculationResult | null>(null);

  // Customer State
  const [customers, setCustomers] = useState<PosCustomer[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<PosCustomer | null>(null);

  // Station State
  const [activeShift, setActiveShift] = useState<ActiveShiftInfo | null>(null);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodItem[]>([]);
  const [heldSales, setHeldSales] = useState<HeldSaleItem[]>([]);
  const [lastCompletedSale, setLastCompletedSale] = useState<CompletedSaleResult | null>(null);

  // Scan Input
  const [barcodeInput, setBarcodeInput] = useState<string>('');
  const barcodeInputRef = useRef<HTMLInputElement>(null);

  // Modals
  const [showPaymentModal, setShowPaymentModal] = useState<boolean>(false);
  const [showReceiptModal, setShowReceiptModal] = useState<boolean>(false);
  const [holdRecallMode, setHoldRecallMode] = useState<'hold' | 'recall' | null>(null);
  const [showDiscountModal, setShowDiscountModal] = useState<boolean>(false);
  const [selectedLineForDiscount, setSelectedLineForDiscount] = useState<string | null>(null);
  const [showReturnsModal, setShowReturnsModal] = useState<boolean>(false);
  const [showShiftModal, setShowShiftModal] = useState<boolean>(false);
  const [variantPickerState, setVariantPickerState] = useState<{
    isOpen: boolean;
    productId: string;
    productName: string;
  } | null>(null);

  // Grocery Weighted Barcode Parser State
  const [weightedParser, setWeightedParser] = useState<WeightedBarcodeParser | null>(null);

  // UI state
  const [loading, setLoading] = useState<boolean>(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // Format minor units to major string (e.g. 3500 -> 35.00)
  const formatMoney = (minor: number) => {
    return (minor / 100).toFixed(2);
  };

  // 1. Initial Load of Catalog, Shift, and Payment Methods
  const loadInitialData = useCallback(async () => {
    try {
      setLoading(true);
      setErrorBanner(null);

      const [catRes, prodRes, shiftRes, pmRes, heldRes, custRes, grocRes] = await Promise.allSettled([
        apiFetch('/api/v1/pos/categories'),
        apiFetch('/api/v1/pos/products'),
        apiFetch('/api/v1/pos/shift/current'),
        apiFetch('/api/v1/pos/payment-methods'),
        apiFetch('/api/v1/pos/sales/held'),
        apiFetch('/api/v1/customers'),
        apiFetch('/api/v1/grocery/formats')
      ]);

      if (catRes.status === 'fulfilled') {
        setCategories(catRes.value.categories || []);
      }
      if (prodRes.status === 'fulfilled') {
        const mappedProducts: PosItem[] = (prodRes.value.items || []).map((it: any) => ({
          packagingId: it.packaging.id,
          variantId: it.variant.id,
          productId: it.product.id,
          name: it.product.name,
          variantName: it.variant.name,
          sku: it.variant.sku,
          barcode: it.packaging.barcode,
          unitName: it.unit.name,
          unitScale: it.unit.scale,
          priceMinor: it.packaging.price,
          categoryId: it.product.category_id
        }));
        setProducts(mappedProducts);
      }
      if (shiftRes.status === 'fulfilled') {
        setActiveShift(shiftRes.value);
      }
      if (pmRes.status === 'fulfilled') {
        setPaymentMethods(pmRes.value.paymentMethods || []);
      }
      if (heldRes.status === 'fulfilled') {
        setHeldSales(heldRes.value.heldSales || []);
      }
      if (custRes.status === 'fulfilled') {
        setCustomers(custRes.value.customers || []);
      }
      if (grocRes.status === 'fulfilled' && grocRes.value?.formats) {
        const formats: WeightedBarcodeFormat[] = grocRes.value.formats.map((r: any) => ({
          id: r.id,
          prefix: r.prefix,
          barcodeLength: r.barcode_length,
          itemCodeStart: r.item_code_start,
          itemCodeLength: r.item_code_length,
          valueStart: r.value_start,
          valueLength: r.value_length,
          valueType: r.value_type,
          valueScale: r.value_scale
        }));
        setWeightedParser(new WeightedBarcodeParser(formats));
      }
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);


  // Keep focus on barcode input in SCAN MODE
  useEffect(() => {
    if (presentationMode === 'scan' && !showPaymentModal && !showReceiptModal && !holdRecallMode && !showDiscountModal && !showReturnsModal && !showShiftModal) {
      barcodeInputRef.current?.focus();
    }
  }, [presentationMode, showPaymentModal, showReceiptModal, holdRecallMode, showDiscountModal, showReturnsModal, showShiftModal, cartLines]);

  // 2. Authoritative Host Calculation Engine
  const runAuthoritativeCalculation = useCallback(async (lines: CartLine[], docDiscMinor: number) => {
    if (lines.length === 0) {
      setCalculation({
        subtotalMinor: 0,
        lineDiscountTotalMinor: 0,
        documentDiscountMinor: 0,
        discountTotalMinor: 0,
        taxableAmountMinor: 0,
        taxTotalMinor: 0,
        grandTotalMinor: 0,
        roundingMode: 'HALF_UP',
        roundingDeltaMinor: 0,
        lines: [],
        taxes: []
      });
      return;
    }

    try {
      const calcResult = await apiFetch('/api/v1/pos/calculate', {
        method: 'POST',
        body: JSON.stringify({
          items: lines.map((l) => ({
            packagingId: l.packagingId,
            quantitySelling: l.quantitySelling,
            lineDiscountMinor: l.lineDiscountMinor,
            unitPriceMinor: l.unitPriceMinor
          })),
          documentDiscountMinor: docDiscMinor
        })
      });

      setCalculation(calcResult);

      // Synchronize calculated totals to cart lines
      setCartLines((prevLines) =>
        prevLines.map((l) => {
          const matched = calcResult.lines.find((cl: any) => cl.packagingId === l.packagingId);
          if (matched) {
            return {
              ...l,
              grossLineAmountMinor: matched.grossLineAmountMinor,
              taxTotalMinor: matched.taxTotalMinor,
              lineTotalMinor: matched.lineTotalMinor
            };
          }
          return l;
        })
      );
    } catch (err) {
      console.error('Calculation error:', err);
    }
  }, [apiFetch]);

  // Recalculate whenever cartLines inputs or documentDiscountMinor changes
  const cartLinesCalcKey = JSON.stringify(
    cartLines.map((l) => ({
      id: l.packagingId,
      q: l.quantitySelling,
      d: l.lineDiscountMinor,
      p: l.unitPriceMinor
    }))
  );

  useEffect(() => {
    if (cartLines.length === 0) {
      setCalculation(null);
      return;
    }
    runAuthoritativeCalculation(cartLines, documentDiscountMinor);
  }, [cartLinesCalcKey, documentDiscountMinor, runAuthoritativeCalculation]);

  // 3. Add Item to Cart
  const addItemToCart = (item: PosItem) => {
    setCartLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.packagingId === item.packagingId);
      if (existingIdx >= 0) {
        const updated = [...prev];
        const current = updated[existingIdx];
        const newQty = current.quantitySelling + 1;
        updated[existingIdx] = {
          ...current,
          quantitySelling: newQty,
          grossLineAmountMinor: item.priceMinor * newQty,
          lineTotalMinor: item.priceMinor * newQty - current.lineDiscountMinor
        };
        return updated;
      } else {
        const newLine: CartLine = {
          lineId: 'line_' + Math.random().toString(36).substring(2, 9),
          packagingId: item.packagingId,
          name: item.name,
          variantName: item.variantName,
          barcode: item.barcode,
          unitName: item.unitName,
          unitScale: item.unitScale,
          unitPriceMinor: item.priceMinor,
          quantitySelling: 1,
          lineDiscountMinor: 0,
          grossLineAmountMinor: item.priceMinor,
          taxTotalMinor: 0,
          lineTotalMinor: item.priceMinor
        };
        return [...prev, newLine];
      }
    });

    setBarcodeInput('');
    if (presentationMode === 'scan') {
      barcodeInputRef.current?.focus();
    }
  };

  // 3b. Add Weighted or Custom Item to Cart
  const addItemWithCustomQtyAndPrice = (
    item: PosItem,
    qty: number,
    priceOverrideMinor?: number,
    scannedBarcode?: string
  ) => {
    const effectivePriceMinor = priceOverrideMinor !== undefined ? priceOverrideMinor : item.priceMinor;
    setCartLines((prev) => {
      const factor = item.unitScale > 0 ? (qty / Math.pow(10, item.unitScale)) : qty;
      const grossAmount = Math.round(effectivePriceMinor * factor);
      const newLine: CartLine = {
        lineId: 'line_' + Math.random().toString(36).substring(2, 9),
        packagingId: item.packagingId,
        name: item.name,
        variantName: item.variantName,
        barcode: scannedBarcode || item.barcode,
        unitName: item.unitName,
        unitScale: item.unitScale,
        unitPriceMinor: effectivePriceMinor,
        quantitySelling: qty,
        lineDiscountMinor: 0,
        grossLineAmountMinor: grossAmount,
        taxTotalMinor: 0,
        lineTotalMinor: grossAmount
      };
      return [...prev, newLine];
    });

    setBarcodeInput('');
    if (presentationMode === 'scan') {
      barcodeInputRef.current?.focus();
    }
  };

  // 3c. Clothing Variant Check
  const checkClothingVariants = async (item: PosItem): Promise<boolean> => {
    try {
      const res = await apiFetch(`/api/v1/clothing/product/${item.productId}/variants`);
      if (res?.variants && Array.isArray(res.variants) && res.variants.length > 1) {
        setVariantPickerState({
          isOpen: true,
          productId: item.productId,
          productName: item.name
        });
        return true;
      }
    } catch {
      // Not a clothing item or single variant
    }
    return false;
  };

  const handleSelectProduct = async (item: PosItem) => {
    const hasVariants = await checkClothingVariants(item);
    if (!hasVariants) {
      addItemToCart(item);
    }
  };

  // 4. Handle Barcode Entry / Submit (with Weighted Barcode & Clothing Variant routing)
  const handleBarcodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeInput.trim();
    if (!code) return;

    // STEP A: Route through WeightedBarcodeParser
    if (weightedParser) {
      const parseResult = weightedParser.parse(code);
      if (parseResult.isWeighted) {
        const itemCode = parseResult.itemCode;
        // Match item by barcode or SKU
        let found = products.find(
          (p) => (p.barcode && (p.barcode === itemCode || p.barcode.endsWith(itemCode))) ||
                 (p.sku && p.sku.toLowerCase() === itemCode.toLowerCase()) ||
                 (p.barcode && p.barcode.includes(itemCode))
        );

        if (!found) {
          try {
            const res = await apiFetch(`/api/v1/pos/lookup-barcode?barcode=${encodeURIComponent(itemCode)}`);
            if (res?.item) {
              const it = res.item;
              found = {
                packagingId: it.packaging.id,
                variantId: it.variant.id,
                productId: it.product.id,
                name: it.product.name,
                variantName: it.variant.name,
                sku: it.variant.sku,
                barcode: it.packaging.barcode,
                unitName: it.unit.name,
                unitScale: it.unit.scale,
                priceMinor: it.packaging.price,
                categoryId: it.product.category_id
              };
            }
          } catch {
            // Not found on server
          }
        }

        if (found) {
          if (parseResult.format.valueType === 'WEIGHT') {
            const rawWeight = parseResult.weightGrams ?? parseResult.rawValue;
            const qty = found.unitScale === 3 ? rawWeight : (found.unitScale === 0 ? Math.max(1, Math.round(rawWeight / 1000)) : rawWeight);
            addItemWithCustomQtyAndPrice(found, qty, found.priceMinor, code);
          } else {
            const price = parseResult.priceMinor ?? parseResult.rawValue;
            const qty = found.unitScale === 3 ? 1000 : 1;
            addItemWithCustomQtyAndPrice(found, qty, price, code);
          }
          return;
        }
      }
    }

    // STEP B: Check loaded products
    const foundLocal = products.find(
      (p) => (p.barcode && p.barcode.toLowerCase() === code.toLowerCase()) || (p.sku && p.sku.toLowerCase() === code.toLowerCase())
    );

    if (foundLocal) {
      const hasVariants = await checkClothingVariants(foundLocal);
      if (!hasVariants) {
        addItemToCart(foundLocal);
      }
      return;
    }

    // STEP C: Lookup on server
    try {
      const res = await apiFetch(`/api/v1/pos/lookup-barcode?barcode=${encodeURIComponent(code)}`);
      if (res.item) {
        const it = res.item;
        const mappedItem: PosItem = {
          packagingId: it.packaging.id,
          variantId: it.variant.id,
          productId: it.product.id,
          name: it.product.name,
          variantName: it.variant.name,
          sku: it.variant.sku,
          barcode: it.packaging.barcode,
          unitName: it.unit.name,
          unitScale: it.unit.scale,
          priceMinor: it.packaging.price,
          categoryId: it.product.category_id
        };
        const hasVariants = await checkClothingVariants(mappedItem);
        if (!hasVariants) {
          addItemToCart(mappedItem);
        }
      }
    } catch {
      setErrorBanner(`${t('itemNotFound')}: ${code}`);
      setTimeout(() => setErrorBanner(null), 3000);
    }
    setBarcodeInput('');
  };

  // 5. Quantity Adjustments
  const handleUpdateQty = (lineId: string, newQty: number) => {
    if (newQty <= 0) {
      handleRemoveLine(lineId);
      return;
    }
    setCartLines((prev) =>
      prev.map((l) => (l.lineId === lineId ? { ...l, quantitySelling: newQty } : l))
    );
  };

  const handleRemoveLine = (lineId: string) => {
    setCartLines((prev) => prev.filter((l) => l.lineId !== lineId));
  };

  const handleClearCart = () => {
    setCartLines([]);
    setDocumentDiscountMinor(0);
  };

  // 6. Hold & Recall Sale
  const handleHoldCurrentSale = async (label: string) => {
    if (cartLines.length === 0) return;
    const subtotalMinor = calculation?.subtotalMinor || 0;
    const grandTotalMinor = calculation?.grandTotalMinor || 0;

    await apiFetch('/api/v1/pos/sales/hold', {
      method: 'POST',
      body: JSON.stringify({
        label,
        subtotalMinor,
        grandTotalMinor,
        items: cartLines.map((l) => ({
          packagingId: l.packagingId,
          name: l.name,
          variantName: l.variantName,
          barcode: l.barcode,
          unitName: l.unitName,
          unitPriceMinor: l.unitPriceMinor,
          quantitySelling: l.quantitySelling,
          lineDiscountMinor: l.lineDiscountMinor
        }))
      })
    });

    handleClearCart();
    setSuccessBanner(t('holdSaleSuccess'));
    setTimeout(() => setSuccessBanner(null), 3000);

    // Refresh held sales
    const heldRes = await apiFetch('/api/v1/pos/sales/held');
    setHeldSales(heldRes.heldSales || []);
  };

  const handleRecallSale = async (heldSaleId: string) => {
    const res = await apiFetch(`/api/v1/pos/sales/held/${heldSaleId}/recall`, { method: 'POST' });
    if (res.heldSale && Array.isArray(res.heldSale.items)) {
      const restoredLines: CartLine[] = res.heldSale.items.map((it: any) => ({
        lineId: 'line_' + Math.random().toString(36).substring(2, 9),
        packagingId: it.packagingId,
        name: it.name,
        variantName: it.variantName || 'Standard',
        barcode: it.barcode || null,
        unitName: it.unitName || 'pcs',
        unitScale: 0,
        unitPriceMinor: it.unitPriceMinor || 0,
        quantitySelling: it.quantitySelling || 1,
        lineDiscountMinor: it.lineDiscountMinor || 0,
        grossLineAmountMinor: (it.unitPriceMinor || 0) * (it.quantitySelling || 1),
        taxTotalMinor: 0,
        lineTotalMinor: (it.unitPriceMinor || 0) * (it.quantitySelling || 1) - (it.lineDiscountMinor || 0)
      }));

      setCartLines(restoredLines);
      setSuccessBanner(t('recallSaleSuccess'));
      setTimeout(() => setSuccessBanner(null), 3000);

      // Refresh held sales
      const heldRes = await apiFetch('/api/v1/pos/sales/held');
      setHeldSales(heldRes.heldSales || []);
    }
  };

  const handleDeleteHeldSale = async (heldSaleId: string) => {
    await apiFetch(`/api/v1/pos/sales/held/${heldSaleId}`, { method: 'DELETE' });
    const heldRes = await apiFetch('/api/v1/pos/sales/held');
    setHeldSales(heldRes.heldSales || []);
  };

  // 7. Complete Sale (Payment submission)
  const handleCompleteSale = async (payments: any[], customerId?: string) => {
    if (!activeShift?.active || !activeShift.shift?.id) {
      throw new Error(t('mustOpenShiftWarning'));
    }

    setLoading(true);
    try {
      const res = await apiFetch('/api/v1/pos/sales/complete', {
        method: 'POST',
        body: JSON.stringify({
          shiftId: activeShift.shift.id,
          customerId: customerId || selectedCustomer?.id || undefined,
          documentDiscountMinor,
          items: cartLines.map((l) => ({
            packagingId: l.packagingId,
            quantitySelling: l.quantitySelling,
            lineDiscountMinor: l.lineDiscountMinor,
            unitPriceMinor: l.unitPriceMinor
          })),
          payments
        })
      });

      setLastCompletedSale(res.saleWithDetails);
      handleClearCart();
      setSelectedCustomer(null);
      setShowPaymentModal(false);
      setShowReceiptModal(true);
      setSuccessBanner(t('saleCompletedSuccess'));
      setTimeout(() => setSuccessBanner(null), 4000);

      // Refresh shift expected cash and customers list
      const [shiftRes, custRes] = await Promise.allSettled([
        apiFetch('/api/v1/pos/shift/current'),
        apiFetch('/api/v1/customers')
      ]);
      if (shiftRes.status === 'fulfilled') {
        setActiveShift(shiftRes.value);
      }
      if (custRes.status === 'fulfilled') {
        setCustomers(custRes.value.customers || []);
      }
    } finally {
      setLoading(false);
    }
  };

  // 8. Shift Handlers
  const handleOpenShift = async (openingCashMinor: number) => {
    setLoading(true);
    try {
      await apiFetch('/api/v1/pos/shift/open', {
        method: 'POST',
        body: JSON.stringify({ openingCashMinor })
      });
      const shiftRes = await apiFetch('/api/v1/pos/shift/current');
      setActiveShift(shiftRes);
      setSuccessBanner(t('shiftOpenedSuccess'));
      setTimeout(() => setSuccessBanner(null), 3000);
    } finally {
      setLoading(false);
    }
  };

  const handleCloseShift = async (shiftId: string, actualCashMinor: number) => {
    setLoading(true);
    try {
      await apiFetch('/api/v1/pos/shift/close', {
        method: 'POST',
        body: JSON.stringify({ shiftId, actualCashMinor })
      });
      const shiftRes = await apiFetch('/api/v1/pos/shift/current');
      setActiveShift(shiftRes);
      setSuccessBanner(t('shiftClosedSuccess'));
      setTimeout(() => setSuccessBanner(null), 3000);
    } finally {
      setLoading(false);
    }
  };

  // 9. Keyboard Shortcuts Listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept when typing in general inputs
      if (e.target instanceof HTMLInputElement && e.target !== barcodeInputRef.current) {
        return;
      }

      if (e.key === 'F2') {
        e.preventDefault();
        barcodeInputRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        if (cartLines.length > 0 && activeShift?.active) {
          setShowPaymentModal(true);
        } else if (!activeShift?.active) {
          setShowShiftModal(true);
        }
      } else if (e.key === 'F6') {
        e.preventDefault();
        if (cartLines.length > 0) {
          setHoldRecallMode('hold');
        }
      } else if (e.key === 'F7') {
        e.preventDefault();
        setHoldRecallMode('recall');
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (cartLines.length > 0) {
          setShowDiscountModal(true);
        }
      } else if (e.key === 'F12') {
        e.preventDefault();
        setPresentationMode((prev) => (prev === 'scan' ? 'touch' : 'scan'));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cartLines.length, activeShift?.active]);

  // Filter products by selected category or search text
  const filteredProducts = products.filter((p) => {
    const matchesCat = !selectedCategoryId || p.categoryId === selectedCategoryId;
    const matchesSearch =
      !searchQuery.trim() ||
      p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (p.barcode && p.barcode.includes(searchQuery.trim())) ||
      (p.sku && p.sku.toLowerCase().includes(searchQuery.toLowerCase()));
    return matchesCat && matchesSearch;
  });

  return (
    <div className={`pos-app-root ${presentationMode === 'touch' ? 'touch-mode-active' : 'scan-mode-active'}`}>
      {/* ============================================================ */}
      {/* 1. TOP BAR */}
      {/* ============================================================ */}
      <header className="pos-top-bar">
        <div className="pos-top-left">
          <h1 className="pos-title">{t('appName')}</h1>
          <div className="pos-presentation-switch">
            <button
              type="button"
              className={`pos-mode-toggle-btn ${presentationMode === 'scan' ? 'active' : ''}`}
              onClick={() => setPresentationMode('scan')}
              title={t('scanModeDesc')}
              id="btn-scan-mode"
            >
              ⚡ {t('scanMode')}
            </button>
            <button
              type="button"
              className={`pos-mode-toggle-btn ${presentationMode === 'touch' ? 'active' : ''}`}
              onClick={() => setPresentationMode('touch')}
              title={t('touchModeDesc')}
              id="btn-touch-mode"
            >
              🖐️ {t('touchMode')}
            </button>
          </div>
        </div>

        <div className="pos-top-right">
          {/* Shift status badge */}
          <div
            className={`shift-badge ${activeShift?.active ? 'shift-badge-open' : 'shift-badge-closed'}`}
            onClick={() => setShowShiftModal(true)}
            title={activeShift?.active ? t('closeShift') : t('openShift')}
            id="shift-indicator"
          >
            <span className="dot" />
            <span>{activeShift?.active ? `${t('shiftOpen')} #${activeShift.shift?.shift_number}` : t('shiftClosed')}</span>
          </div>

          {/* Returns & History */}
          <button
            type="button"
            id="btn-open-returns"
            className="pos-top-action-btn"
            onClick={() => setShowReturnsModal(true)}
            title={t('returns')}
          >
            ↩️ {t('returns')}
          </button>

          {/* Last Receipt Reprint */}
          {lastCompletedSale && (
            <button
              type="button"
              className="pos-top-action-btn"
              onClick={() => setShowReceiptModal(true)}
              title={t('reprint')}
            >
              🖨️ {t('reprint')}
            </button>
          )}

          {/* Cashier profile & switch */}
          <div className="cashier-badge">
            <span className="cashier-avatar">👤</span>
            <span className="cashier-name">{currentUser?.displayName || 'Cashier 1'}</span>
            {onSwitchUser && (
              <button
                type="button"
                id="btn-switch-user"
                className="pos-btn-text"
                onClick={onSwitchUser}
                title={t('switchUser')}
              >
                🔄
              </button>
            )}
            {onLockScreen && (
              <button
                type="button"
                className="pos-btn-text"
                onClick={onLockScreen}
                title={t('lockScreen')}
              >
                🔒
              </button>
            )}
          </div>

          {/* Language Toggle */}
          <button
            type="button"
            className="pos-lang-toggle-btn"
            onClick={onToggleLanguage}
            id="btn-toggle-lang"
          >
            🌐 {t('switchLanguage')}
          </button>

          {/* Admin Switcher */}
          <button
            type="button"
            className="pos-admin-switch-btn"
            onClick={onSwitchToAdmin}
            id="btn-switch-to-admin"
          >
            ⚙️ {t('adminMode')}
          </button>
        </div>
      </header>

      {/* Notifications */}
      {errorBanner && <div className="pos-banner pos-banner-error">{errorBanner}</div>}
      {successBanner && <div className="pos-banner pos-banner-success">{successBanner}</div>}
      {!activeShift?.active && (
        <div className="pos-banner pos-banner-warning">
          <span>⚠️ {t('mustOpenShiftWarning')}</span>
          <button
            type="button"
            className="pos-btn pos-btn-primary-sm"
            onClick={() => setShowShiftModal(true)}
          >
            {t('openShift')}
          </button>
        </div>
      )}

      {/* ============================================================ */}
      {/* 2. MAIN WORKSPACE: PRESENTATION (SCAN or TOUCH) + CART */}
      {/* ============================================================ */}
      <main className="pos-main-container">
        {/* ========================================== */}
        {/* LEFT / CENTER: PRODUCT / SCAN SECTION     */}
        {/* ========================================== */}
        <section className="pos-catalog-section">
          {/* SCAN MODE VIEW */}
          {presentationMode === 'scan' ? (
            <div className="scan-mode-layout">
              {/* Prominent Barcode Search Bar */}
              <form onSubmit={handleBarcodeSubmit} className="barcode-scan-bar">
                <div className="scan-input-wrapper">
                  <span className="scan-icon">🔍</span>
                  <input
                    ref={barcodeInputRef}
                    type="text"
                    className="barcode-input"
                    placeholder={t('barcodeOrSearch')}
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    autoFocus
                    id="input-barcode-scan"
                  />
                  {barcodeInput && (
                    <button
                      type="button"
                      className="barcode-clear-btn"
                      onClick={() => setBarcodeInput('')}
                    >
                      ✕
                    </button>
                  )}
                  <button type="submit" className="barcode-submit-btn" id="btn-submit-barcode">
                    + {t('addItem')} (Enter)
                  </button>
                </div>
              </form>

              {/* Fast Search Grid / Table in Scan Mode */}
              <div className="scan-search-results">
                <div className="scan-results-header">
                  <span>Quick Items ({filteredProducts.length})</span>
                  <div className="scan-filter-input">
                    <input
                      type="text"
                      className="pos-input-sm"
                      placeholder="Filter items..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>
                </div>

                <div className="scan-items-table-wrapper">
                  <table className="pos-table scan-items-table">
                    <thead>
                      <tr>
                        <th>{t('addItem')}</th>
                        <th>Barcode / SKU</th>
                        <th>{t('unit')}</th>
                        <th>{t('price')}</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredProducts.map((p) => (
                        <tr
                          key={p.packagingId}
                          className="scan-item-row"
                          onClick={() => handleSelectProduct(p)}
                        >
                          <td>
                            <strong>{p.name}</strong>
                            {p.variantName !== 'Standard' && <small> ({p.variantName})</small>}
                          </td>
                          <td><code>{p.barcode || p.sku || '—'}</code></td>
                          <td>{p.unitName}</td>
                          <td><strong>{formatMoney(p.priceMinor)} {t('currency')}</strong></td>
                          <td>
                            <button
                              type="button"
                              className="pos-btn pos-btn-primary-sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectProduct(p);
                              }}
                            >
                              + Add
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Keyboard Shortcuts Bar */}
              <div className="pos-shortcuts-bar">
                <span>{t('shortcutF2')}</span>
                <span>{t('shortcutF4')}</span>
                <span>{t('shortcutF6')}</span>
                <span>{t('shortcutF7')}</span>
                <span>{t('shortcutF9')}</span>
                <span>{t('shortcutF12')}</span>
              </div>
            </div>
          ) : (
            /* TOUCH MODE VIEW */
            <div className="touch-mode-layout">
              {/* Category Tabs */}
              <div className="touch-category-tabs">
                <button
                  type="button"
                  className={`touch-category-tab ${selectedCategoryId === null ? 'active' : ''}`}
                  onClick={() => setSelectedCategoryId(null)}
                >
                  🌟 {t('allCategories')}
                </button>
                {categories.map((c) => (
                  <button
                    type="button"
                    key={c.id}
                    className={`touch-category-tab ${selectedCategoryId === c.id ? 'active' : ''}`}
                    onClick={() => setSelectedCategoryId(c.id)}
                  >
                    {c.name}
                  </button>
                ))}
              </div>

              {/* Touch Product Grid */}
              <div className="touch-products-grid">
                {filteredProducts.map((p) => (
                  <button
                    type="button"
                    key={p.packagingId}
                    className="touch-product-tile"
                    onClick={() => handleSelectProduct(p)}
                  >
                    <div className="product-tile-content">
                      <div className="product-tile-name">{p.name}</div>
                      {p.variantName !== 'Standard' && (
                        <div className="product-tile-variant">{p.variantName}</div>
                      )}
                      <div className="product-tile-price">
                        {formatMoney(p.priceMinor)} <small>{t('currency')}</small>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* ========================================== */}
        {/* RIGHT / SIDE: UNIFIED SHOPPING CART PANEL */}
        {/* ========================================== */}
        <aside className="pos-cart-panel">
          <div className="pos-cart-header">
            <div className="cart-title-wrapper">
              <h2>🛒 {t('cart')}</h2>
              <span className="cart-count-badge">{cartLines.length}</span>
            </div>
            {cartLines.length > 0 && (
              <button
                type="button"
                className="pos-btn-text text-danger"
                onClick={handleClearCart}
                title={t('clearCart')}
              >
                {t('clearCart')}
              </button>
            )}
          </div>

          {/* Quick Customer Assignment Bar */}
          <div className="pos-cart-customer-bar">
            <div className="cart-customer-select-wrapper">
              <span className="cart-customer-icon">👤</span>
              <select
                className="cart-customer-select"
                value={selectedCustomer?.id || ''}
                onChange={(e) => {
                  const found = customers.find((c) => c.id === e.target.value) || null;
                  setSelectedCustomer(found);
                }}
              >
                <option value="">{t('selectCustomer')} (Walk-in / Cash)</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `(${c.phone})` : ''} - {(c.current_balance / 100).toFixed(2)} {t('currency')}
                  </option>
                ))}
              </select>
              {selectedCustomer && (
                <button
                  type="button"
                  className="cart-customer-clear-btn"
                  onClick={() => setSelectedCustomer(null)}
                  title={t('cancel')}
                >
                  ✕
                </button>
              )}
            </div>
            {selectedCustomer && (
              <div className="cart-customer-status-row">
                <span className="customer-status-balance">
                  {t('currentBalance')}: <strong className={selectedCustomer.current_balance > 0 ? 'text-danger' : ''}>
                    {(selectedCustomer.current_balance / 100).toFixed(2)} {t('currency')}
                  </strong>
                </span>
                {selectedCustomer.credit_limit > 0 && (
                  <span className="customer-status-limit">
                    {t('creditLimit')}: {(selectedCustomer.credit_limit / 100).toFixed(2)}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Cart Item Rows */}
          <div className="pos-cart-items-scroll">
            {cartLines.length === 0 ? (
              <div className="empty-cart-state">
                <div className="empty-cart-icon">🛒</div>
                <div className="empty-cart-text">{t('emptyCart')}</div>
                <small>{t('barcodeOrSearch')}</small>
              </div>
            ) : (
              cartLines.map((line) => (
                <div key={line.lineId} className="pos-cart-item-card">
                  <div className="cart-item-top">
                    <div className="cart-item-info">
                      <div className="cart-item-title">{line.name}</div>
                      {line.variantName !== 'Standard' && (
                        <div className="cart-item-variant">{line.variantName}</div>
                      )}
                      <div className="cart-item-unit-price">
                        {formatMoney(line.unitPriceMinor)} {t('currency')} / {line.unitName}
                      </div>
                    </div>

                    <div className="cart-item-total">
                      <strong>{formatMoney(line.lineTotalMinor)} {t('currency')}</strong>
                    </div>
                  </div>

                  <div className="cart-item-bottom">
                    {/* Stepper Qty */}
                    <div className="cart-qty-stepper">
                      <button
                        type="button"
                        className="qty-btn"
                        onClick={() => handleUpdateQty(line.lineId, line.quantitySelling - 1)}
                      >
                        -
                      </button>
                      <input
                        type="number"
                        min="1"
                        className="qty-input"
                        value={line.quantitySelling}
                        onChange={(e) =>
                          handleUpdateQty(line.lineId, parseInt(e.target.value, 10) || 1)
                        }
                      />
                      <button
                        type="button"
                        className="qty-btn"
                        onClick={() => handleUpdateQty(line.lineId, line.quantitySelling + 1)}
                      >
                        +
                      </button>
                    </div>

                    <div className="cart-item-actions">
                      {/* Line discount button */}
                      <button
                        type="button"
                        className={`item-discount-btn ${line.lineDiscountMinor > 0 ? 'active' : ''}`}
                        onClick={() => {
                          setSelectedLineForDiscount(line.lineId);
                          setShowDiscountModal(true);
                        }}
                        title={t('itemDiscount')}
                      >
                        🏷️ {line.lineDiscountMinor > 0 ? `-${formatMoney(line.lineDiscountMinor)}` : ''}
                      </button>

                      {/* Remove item button */}
                      <button
                        type="button"
                        className="remove-item-btn"
                        onClick={() => handleRemoveLine(line.lineId)}
                        title={t('removeItem')}
                      >
                        🗑️
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Authoritative Totals Breakdown */}
          <div className="pos-cart-totals-section">
            <div className="cart-summary-row">
              <span>{t('subtotal')}</span>
              <span>{formatMoney(calculation?.subtotalMinor || 0)} {t('currency')}</span>
            </div>

            {(calculation?.lineDiscountTotalMinor || 0) > 0 && (
              <div className="cart-summary-row discount-text">
                <span>{t('itemDiscount')}</span>
                <span>-{formatMoney(calculation!.lineDiscountTotalMinor)} {t('currency')}</span>
              </div>
            )}

            {documentDiscountMinor > 0 && (
              <div className="cart-summary-row discount-text">
                <span>{t('documentDiscount')}</span>
                <span>-{formatMoney(documentDiscountMinor)} {t('currency')}</span>
              </div>
            )}

            <div className="cart-summary-row">
              <span>{t('taxes')}</span>
              <span>{formatMoney(calculation?.taxTotalMinor || 0)} {t('currency')}</span>
            </div>

            <div className="cart-grand-total-row">
              <span className="grand-total-label">{t('total')}</span>
              <span className="grand-total-value">
                {formatMoney(calculation?.grandTotalMinor || 0)} <small>{t('currency')}</small>
              </span>
            </div>
          </div>

          {/* Cart Bottom Action Bar */}
          <div className="pos-cart-actions">
            <div className="cart-secondary-actions">
              <button
                type="button"
                className="cart-action-btn"
                onClick={() => setHoldRecallMode('hold')}
                disabled={cartLines.length === 0}
                title="Hold Sale (F6)"
                id="btn-hold-sale"
              >
                ⏸️ {t('hold')}
              </button>
              <button
                type="button"
                className="cart-action-btn"
                onClick={() => setHoldRecallMode('recall')}
                title="Recall Sale (F7)"
                id="btn-recall-sale"
              >
                📂 {t('recall')} {heldSales.length > 0 ? `(${heldSales.length})` : ''}
              </button>
              <button
                type="button"
                className="cart-action-btn"
                onClick={() => {
                  setSelectedLineForDiscount(null);
                  setShowDiscountModal(true);
                }}
                disabled={cartLines.length === 0}
                title="Discount (F9)"
                id="btn-doc-discount"
              >
                🏷️ {t('discount')}
              </button>
            </div>

            <button
              type="button"
              className="pos-checkout-btn"
              disabled={cartLines.length === 0 || !activeShift?.active}
              onClick={() => setShowPaymentModal(true)}
              id="btn-checkout"
            >
              <span>💳 {t('pay')} (F4)</span>
              <strong>{formatMoney(calculation?.grandTotalMinor || 0)} {t('currency')}</strong>
            </button>
          </div>
        </aside>
      </main>

      {/* ============================================================ */}
      {/* 3. MODALS                                                   */}
      {/* ============================================================ */}
      {showPaymentModal && calculation && (
        <PaymentModal
          calculation={calculation}
          paymentMethods={paymentMethods}
          customers={customers}
          selectedCustomer={selectedCustomer}
          onSelectCustomer={setSelectedCustomer}
          onCompleteSale={handleCompleteSale}
          onClose={() => setShowPaymentModal(false)}
          t={t}
          loading={loading}
        />
      )}

      {showReceiptModal && (
        <ReceiptModal
          saleData={lastCompletedSale}
          onClose={() => setShowReceiptModal(false)}
          t={t}
          cashierName={currentUser?.displayName || 'Cashier 1'}
        />
      )}

      {holdRecallMode && (
        <HoldRecallModal
          mode={holdRecallMode}
          heldSales={heldSales}
          cartLines={cartLines}
          onHoldCurrent={handleHoldCurrentSale}
          onRecall={handleRecallSale}
          onDeleteHeld={handleDeleteHeldSale}
          onClose={() => setHoldRecallMode(null)}
          t={t}
          loading={loading}
        />
      )}

      {showDiscountModal && (
        <DiscountModal
          cartLines={cartLines}
          selectedLineId={selectedLineForDiscount}
          currentDocDiscountMinor={documentDiscountMinor}
          onApplyDocDiscount={(minor) => setDocumentDiscountMinor(minor)}
          onApplyLineDiscount={(lineId, minor) => {
            setCartLines((prev) =>
              prev.map((l) => (l.lineId === lineId ? { ...l, lineDiscountMinor: minor } : l))
            );
          }}
          onClose={() => setShowDiscountModal(false)}
          t={t}
        />
      )}

      {showReturnsModal && (
        <ReturnsModal
          apiFetch={apiFetch}
          paymentMethods={paymentMethods}
          activeShiftId={activeShift?.shift?.id || null}
          onReturnCompleted={(result) => {
            setLastCompletedSale(result);
            setShowReturnsModal(false);
            setShowReceiptModal(true);
            setSuccessBanner(t('returnProcessedSuccess'));
            setTimeout(() => setSuccessBanner(null), 3000);
          }}
          onClose={() => setShowReturnsModal(false)}
          t={t}
        />
      )}

      {showShiftModal && (
        <ShiftModal
          shiftInfo={activeShift}
          onOpenShift={handleOpenShift}
          onCloseShift={handleCloseShift}
          onClose={() => setShowShiftModal(false)}
          t={t}
          loading={loading}
        />
      )}

      {/* CLOTHING VARIANT PICKER MODAL (Phase 7) */}
      {variantPickerState?.isOpen && (
        <VariantPickerModal
          productId={variantPickerState.productId}
          productName={variantPickerState.productName}
          apiFetch={apiFetch}
          t={t}
          lang={lang}
          onSelect={(variantId, variantName) => {
            const matched = products.find(p => p.variantId === variantId);
            if (matched) {
              addItemToCart(matched);
            } else {
              const base = products.find(p => p.productId === variantPickerState.productId);
              if (base) {
                addItemToCart({ ...base, variantId, variantName });
              }
            }
            setVariantPickerState(null);
          }}
          onClose={() => setVariantPickerState(null)}
        />
      )}
    </div>
  );
};
