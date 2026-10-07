import React, { useState, useEffect } from 'react';
import { TranslationKey } from '../../i18n/translations';

interface InventoryAdminProps {
  apiFetch: (path: string, options?: any) => Promise<any>;
  t: (key: TranslationKey) => string;
  lang: 'ar' | 'en';
  currentUser: { id: string; username: string; displayName: string };
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

interface StockBalanceItem {
  id: string;
  variant_id: string;
  quantity_base: number;
  average_cost_scaled: number | null;
  variant_name: string;
  sku: string | null;
  product_name: string;
  base_unit_name: string;
  base_unit_scale: number;
  updated_at: string;
}

interface SupplierItem {
  id: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  tax_number: string | null;
  address: string | null;
  is_active: number;
}

interface PurchaseItem {
  id: string;
  variant_id: string;
  quantity_ordered: number;
  quantity_received: number;
  unit_cost_minor: number;
  total_cost_minor: number;
  variant_name?: string;
  sku?: string;
}

interface PurchaseOrder {
  purchase: {
    id: string;
    purchase_number: string;
    supplier_invoice_number: string | null;
    status: 'DRAFT' | 'ORDERED' | 'RECEIVED' | 'CANCELLED';
    subtotal: number;
    tax_total: number;
    grand_total: number;
    notes: string | null;
    created_at: string;
  };
  items: PurchaseItem[];
  supplierName?: string;
}

interface StockCountItem {
  id: string;
  variant_id: string;
  expected_quantity_base: number;
  counted_quantity_base: number;
  discrepancy_base: number;
  notes: string | null;
  variant_name?: string;
  sku?: string;
}

interface StockCount {
  count: {
    id: string;
    count_number: string;
    status: 'IN_PROGRESS' | 'COMPLETED' | 'RECONCILED' | 'CANCELLED';
    notes: string | null;
    created_at: string;
  };
  items: StockCountItem[];
}

export const InventoryAdmin: React.FC<InventoryAdminProps> = ({
  apiFetch,
  t,
  lang,
  currentUser,
  onError,
  onSuccess
}) => {
  const [subTab, setSubTab] = useState<'balances' | 'purchasing' | 'suppliers' | 'counts'>('balances');
  const [loading, setLoading] = useState<boolean>(false);

  // Balances & Products
  const [balances, setBalances] = useState<StockBalanceItem[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [purchases, setPurchases] = useState<PurchaseOrder[]>([]);
  const [counts, setCounts] = useState<StockCount[]>([]);

  // Modals
  const [showAddSupplierModal, setShowAddSupplierModal] = useState<boolean>(false);
  const [supplierName, setSupplierName] = useState<string>('');
  const [contactName, setContactName] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [taxNumber, setTaxNumber] = useState<string>('');
  const [address, setAddress] = useState<string>('');

  // PO Modal
  const [showCreatePoModal, setShowCreatePoModal] = useState<boolean>(false);
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>('');
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState<string>('');
  const [poNotes, setPoNotes] = useState<string>('');
  const [poItems, setPoItems] = useState<Array<{ variantId: string; quantityOrdered: number; unitCostMinor: number }>>([]);
  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const [itemQty, setItemQty] = useState<number>(1);
  const [itemCost, setItemCost] = useState<number>(0);

  // Adjustment Modal
  const [showAdjustModal, setShowAdjustModal] = useState<boolean>(false);
  const [adjustVariantId, setAdjustVariantId] = useState<string>('');
  const [adjustDelta, setAdjustDelta] = useState<number>(0);
  const [adjustReason, setAdjustReason] = useState<'DAMAGED_GOODS' | 'EXPIRY' | 'MANUAL_CORRECTION' | 'OTHER'>('MANUAL_CORRECTION');
  const [adjustNotes, setAdjustNotes] = useState<string>('');

  // Active Count Modal / View
  const [selectedCount, setSelectedCount] = useState<StockCount | null>(null);

  // Create Product Modal
  const [showCreateProductModal, setShowCreateProductModal] = useState<boolean>(false);
  const [newProdName, setNewProdName] = useState<string>('');
  const [newProdBarcode, setNewProdBarcode] = useState<string>('');
  const [newProdPrice, setNewProdPrice] = useState<string>('50.00');
  const [newProdStock, setNewProdStock] = useState<number>(100);
  const [productCreateError, setProductCreateError] = useState<string | null>(null);

  useEffect(() => {
    loadAllData();
  }, []);

  async function loadAllData() {
    setLoading(true);
    try {
      const [balRes, supRes, purRes, cntRes] = await Promise.all([
        apiFetch('/api/v1/inventory/balances?branchId=br_main').catch(() => ({ balances: [] })),
        apiFetch('/api/v1/suppliers?organizationId=org_default').catch(() => ({ suppliers: [] })),
        apiFetch('/api/v1/purchases?branchId=br_main').catch(() => ({ purchases: [] })),
        apiFetch('/api/v1/inventory/counts?branchId=br_main').catch(() => ({ counts: [] }))
      ]);

      if (balRes.balances) setBalances(balRes.balances);
      if (supRes.suppliers) setSuppliers(supRes.suppliers);
      if (purRes.purchases) setPurchases(purRes.purchases);
      if (cntRes.counts) setCounts(cntRes.counts);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  // Create Product Action
  async function handleCreateProductSubmit(e: React.FormEvent) {
    e.preventDefault();
    setProductCreateError(null);
    try {
      setLoading(true);
      // Ensure category
      const catRes = await apiFetch('/api/v1/pos/categories', {
        method: 'POST',
        body: JSON.stringify({ name: 'مشروبات' })
      }).catch(() => null);
      const categoryId = catRes?.id || 'cat_default';

      // Create product with variant & packaging (barcode)
      const prodRes = await apiFetch('/api/v1/pos/products', {
        method: 'POST',
        body: JSON.stringify({
          categoryId,
          name: newProdName.trim(),
          sku: 'SKU-' + Date.now(),
          barcode: newProdBarcode.trim(),
          priceMinor: Math.round((parseFloat(newProdPrice) || 0) * 100),
          taxCategoryId: 'tc_vat_standard'
        })
      });

      // Add opening stock if > 0
      if (newProdStock > 0 && prodRes?.variant?.id) {
        await apiFetch('/api/v1/inventory/adjustments', {
          method: 'POST',
          body: JSON.stringify({
            branchId: 'br_main',
            reason: 'MANUAL_CORRECTION',
            items: [{
              variantId: prodRes.variant.id,
              quantityDeltaBase: newProdStock
            }]
          })
        });
      }

      onSuccess(lang === 'ar' ? 'تم إنشاء المنتج بنجاح' : 'Product created successfully');
      setShowCreateProductModal(false);
      await loadAllData();
    } catch (err) {
      setProductCreateError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  // Supplier Actions
  async function handleCreateSupplier(e: React.FormEvent) {
    e.preventDefault();
    if (!supplierName.trim()) return;
    try {
      const res = await apiFetch('/api/v1/suppliers', {
        method: 'POST',
        body: JSON.stringify({
          name: supplierName.trim(),
          contactName: contactName.trim() || undefined,
          phone: phone.trim() || undefined,
          email: email.trim() || undefined,
          taxNumber: taxNumber.trim() || undefined,
          address: address.trim() || undefined
        })
      });
      if (res.success) {
        onSuccess(t('success'));
        setShowAddSupplierModal(false);
        setSupplierName('');
        setContactName('');
        setPhone('');
        setEmail('');
        setTaxNumber('');
        setAddress('');
        loadAllData();
      }
    } catch (err) {
      onError((err as Error).message);
    }
  }

  // PO Actions
  function addPoLine() {
    if (!selectedVariantId || itemQty <= 0) return;
    setPoItems(prev => [
      ...prev,
      { variantId: selectedVariantId, quantityOrdered: itemQty, unitCostMinor: Math.round(itemCost * 100) }
    ]);
    setSelectedVariantId('');
    setItemQty(1);
    setItemCost(0);
  }

  async function handleCreatePO(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSupplierId || poItems.length === 0) return;
    try {
      const res = await apiFetch('/api/v1/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: selectedSupplierId,
          supplierInvoiceNumber: supplierInvoiceNo.trim() || undefined,
          notes: poNotes.trim() || undefined,
          createdBy: currentUser.id,
          items: poItems
        })
      });
      if (res.success) {
        onSuccess(t('success'));
        setShowCreatePoModal(false);
        setPoItems([]);
        setSelectedSupplierId('');
        setSupplierInvoiceNo('');
        setPoNotes('');
        loadAllData();
      }
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleReceivePO(purchaseId: string) {
    try {
      const res = await apiFetch(`/api/v1/purchases/${purchaseId}/receive`, {
        method: 'POST',
        body: JSON.stringify({
          receivedBy: currentUser.id
        })
      });
      if (res.success) {
        onSuccess(t('receiveSuccess'));
        loadAllData();
      }
    } catch (err) {
      onError((err as Error).message);
    }
  }

  // Adjustment Actions
  async function handleCreateAdjustment(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustVariantId || adjustDelta === 0) return;
    try {
      const res = await apiFetch('/api/v1/inventory/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          reason: adjustReason,
          notes: adjustNotes.trim() || undefined,
          createdBy: currentUser.id,
          items: [
            {
              variantId: adjustVariantId,
              quantityDeltaBase: adjustDelta
            }
          ]
        })
      });
      if (res.success) {
        onSuccess(t('success'));
        setShowAdjustModal(false);
        setAdjustVariantId('');
        setAdjustDelta(0);
        setAdjustNotes('');
        loadAllData();
      }
    } catch (err) {
      onError((err as Error).message);
    }
  }

  // Stock Count Actions
  async function handleStartStockCount() {
    try {
      const res = await apiFetch('/api/v1/inventory/counts', {
        method: 'POST',
        body: JSON.stringify({
          notes: 'Physical count initiated from Admin UI',
          createdBy: currentUser.id
        })
      });
      if (res.success) {
        onSuccess(t('success'));
        loadAllData();
      }
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleUpdateCountItem(countId: string, variantId: string, qty: number) {
    try {
      await apiFetch(`/api/v1/inventory/counts/${countId}/items`, {
        method: 'POST',
        body: JSON.stringify({
          variantId,
          countedQuantity: qty
        })
      });
      // Refresh count details
      const updated = await apiFetch(`/api/v1/inventory/counts/${countId}`);
      if (updated.countWithItems) {
        setSelectedCount(updated.countWithItems);
      }
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleReconcileCount(countId: string) {
    try {
      const res = await apiFetch(`/api/v1/inventory/counts/${countId}/reconcile`, {
        method: 'POST',
        body: JSON.stringify({
          reconciledBy: currentUser.id
        })
      });
      if (res.success) {
        onSuccess(t('reconcileSuccess'));
        setSelectedCount(null);
        loadAllData();
      }
    } catch (err) {
      onError((err as Error).message);
    }
  }

  function formatCost(costSubunits: number | null): string {
    if (costSubunits === null) return '0.00';
    // 100,000 subunits = 1 EGP
    return (costSubunits / 100000).toFixed(2);
  }

  return (
    <div className="inventory-admin" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Sub Navigation */}
      <div className="sub-nav-tabs" style={{ display: 'flex', gap: '8px', marginBottom: '16px', borderBottom: '1px solid #334155', paddingBottom: '8px' }}>
        <button
          className={`btn ${subTab === 'balances' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setSubTab('balances')}
          id="tab-inv-balances"
        >
          📦 {t('inventory')} ({balances.length})
        </button>
        <button
          className={`btn ${subTab === 'purchasing' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setSubTab('purchasing')}
          id="tab-inv-purchases"
        >
          🛒 {t('purchasing')} ({purchases.length})
        </button>
        <button
          className={`btn ${subTab === 'suppliers' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setSubTab('suppliers')}
          id="tab-inv-suppliers"
        >
          🚚 {t('suppliers')} ({suppliers.length})
        </button>
        <button
          className={`btn ${subTab === 'counts' ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setSubTab('counts')}
          id="tab-inv-counts"
        >
          📋 {t('stockCount')} ({counts.length})
        </button>
      </div>

      {/* 1. STOCK BALANCES VIEW */}
      {subTab === 'balances' && (
        <div className="balances-section">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <h2>📦 {t('inventory')}</h2>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                className="btn btn-primary"
                onClick={() => setShowCreateProductModal(true)}
                id="btn-open-create-product"
              >
                + {lang === 'ar' ? 'إضافة منتج بباركود' : 'Add Product with Barcode'}
              </button>
              <button
                className="btn btn-warning"
                onClick={() => setShowAdjustModal(true)}
                id="btn-stock-adjust"
              >
                ⚖️ {t('adjustStock')}
              </button>
            </div>
          </div>

          <table className="data-table" style={{ width: '100%', textAlign: 'start' }}>
            <thead>
              <tr>
                <th>{t('productName')}</th>
                <th>SKU</th>
                <th>{t('currentStock')}</th>
                <th>{t('unit')}</th>
                <th>{t('avgCost')} ({t('egp')})</th>
                <th>{t('date')}</th>
              </tr>
            </thead>
            <tbody>
              {balances.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: '#94a3b8' }}>
                    {loading ? t('connecting') : t('noInventoryItems')}
                  </td>
                </tr>
              ) : (
                balances.map(b => (
                  <tr key={b.variant_id}>
                    <td><strong>{b.product_name}</strong> - {b.variant_name}</td>
                    <td><code>{b.sku || '-'}</code></td>
                    <td style={{ fontSize: '1.1rem', fontWeight: 'bold', color: b.quantity_base <= 5 ? '#f87171' : '#34d399' }}>
                      {b.quantity_base}
                    </td>
                    <td>{b.base_unit_name}</td>
                    <td>{formatCost(b.average_cost_scaled)} {t('egp')}</td>
                    <td style={{ fontSize: '0.85rem', color: '#94a3b8' }}>{b.updated_at.slice(0, 19).replace('T', ' ')}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 2. PURCHASING VIEW */}
      {subTab === 'purchasing' && (
        <div className="purchasing-section">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <h2>🛒 {t('purchasing')}</h2>
            <button
              className="btn btn-primary"
              onClick={() => setShowCreatePoModal(true)}
              id="btn-new-po"
            >
              + {t('createPurchaseOrder')}
            </button>
          </div>

          <table className="data-table" style={{ width: '100%', textAlign: 'start' }}>
            <thead>
              <tr>
                <th>{t('purchaseNumber')}</th>
                <th>{t('supplierName')}</th>
                <th>{t('invoiceRef')}</th>
                <th>{t('status')}</th>
                <th>{t('total')}</th>
                <th>{t('date')}</th>
                <th>{t('actions')}</th>
              </tr>
            </thead>
            <tbody>
              {purchases.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', color: '#94a3b8' }}>
                    لا توجد أوامر شراء حالياً
                  </td>
                </tr>
              ) : (
                purchases.map(p => (
                  <tr key={p.purchase.id}>
                    <td><strong>{p.purchase.purchase_number}</strong></td>
                    <td>{p.supplierName || '-'}</td>
                    <td>{p.purchase.supplier_invoice_number || '-'}</td>
                    <td>
                      <span className={`badge ${p.purchase.status === 'RECEIVED' ? 'badge-success' : p.purchase.status === 'ORDERED' ? 'badge-warning' : 'badge-secondary'}`}>
                        {t(p.purchase.status.toLowerCase() as any)}
                      </span>
                    </td>
                    <td>{(p.purchase.grand_total / 100).toFixed(2)} {t('egp')}</td>
                    <td style={{ fontSize: '0.85rem', color: '#94a3b8' }}>{p.purchase.created_at.slice(0, 10)}</td>
                    <td>
                      {p.purchase.status === 'ORDERED' && (
                        <button
                          className="btn btn-sm btn-success"
                          onClick={() => handleReceivePO(p.purchase.id)}
                          id={`btn-receive-${p.purchase.id}`}
                        >
                          📥 {t('receiveGoods')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 3. SUPPLIERS VIEW */}
      {subTab === 'suppliers' && (
        <div className="suppliers-section">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <h2>🚚 {t('suppliers')}</h2>
            <button
              className="btn btn-primary"
              onClick={() => setShowAddSupplierModal(true)}
              id="btn-add-supplier"
            >
              + {t('addSupplier')}
            </button>
          </div>

          <table className="data-table" style={{ width: '100%', textAlign: 'start' }}>
            <thead>
              <tr>
                <th>{t('supplierName')}</th>
                <th>{t('contactName')}</th>
                <th>{t('phone')}</th>
                <th>{t('email')}</th>
                <th>{t('taxNumber')}</th>
                <th>{t('address')}</th>
              </tr>
            </thead>
            <tbody>
              {suppliers.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: '#94a3b8' }}>
                    {t('noSuppliersFound')}
                  </td>
                </tr>
              ) : (
                suppliers.map(s => (
                  <tr key={s.id}>
                    <td><strong>{s.name}</strong></td>
                    <td>{s.contact_name || '-'}</td>
                    <td>{s.phone || '-'}</td>
                    <td>{s.email || '-'}</td>
                    <td><code>{s.tax_number || '-'}</code></td>
                    <td>{s.address || '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 4. PHYSICAL STOCK COUNTS VIEW */}
      {subTab === 'counts' && (
        <div className="counts-section">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <h2>📋 {t('stockCount')}</h2>
            <button
              className="btn btn-primary"
              onClick={handleStartStockCount}
              id="btn-start-count"
            >
              + {t('startStockCount')}
            </button>
          </div>

          {selectedCount ? (
            <div className="count-detail card" style={{ padding: '16px', background: '#1e293b', borderRadius: '8px', marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <h3>{selectedCount.count.count_number} ({selectedCount.count.status})</h3>
                <div>
                  <button className="btn btn-secondary" onClick={() => setSelectedCount(null)} style={{ marginInlineEnd: '8px' }}>
                    {t('back')}
                  </button>
                  {selectedCount.count.status !== 'RECONCILED' && (
                    <button
                      className="btn btn-success"
                      onClick={() => handleReconcileCount(selectedCount.count.id)}
                      id="btn-reconcile-confirm"
                    >
                      ⚖️ {t('reconcileCount')}
                    </button>
                  )}
                </div>
              </div>

              <table className="data-table" style={{ width: '100%', textAlign: 'start' }}>
                <thead>
                  <tr>
                    <th>{t('product')}</th>
                    <th>{t('expectedQty')}</th>
                    <th>{t('countedQty')}</th>
                    <th>{t('discrepancy')}</th>
                    <th>{t('notes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedCount.items.map(item => (
                    <tr key={item.variant_id}>
                      <td><strong>{item.variant_name || item.variant_id}</strong></td>
                      <td>{item.expected_quantity_base}</td>
                      <td>
                        {selectedCount.count.status === 'RECONCILED' ? (
                          item.counted_quantity_base
                        ) : (
                          <input
                            type="number"
                            className="form-control"
                            style={{ width: '90px' }}
                            defaultValue={item.counted_quantity_base}
                            onBlur={(e) => handleUpdateCountItem(selectedCount.count.id, item.variant_id, parseInt(e.target.value, 10) || 0)}
                          />
                        )}
                      </td>
                      <td style={{ fontWeight: 'bold', color: item.discrepancy_base === 0 ? '#94a3b8' : item.discrepancy_base < 0 ? '#f87171' : '#34d399' }}>
                        {item.discrepancy_base > 0 ? `+${item.discrepancy_base}` : item.discrepancy_base}
                      </td>
                      <td>{item.notes || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <table className="data-table" style={{ width: '100%', textAlign: 'start' }}>
              <thead>
                <tr>
                  <th>{t('countNumber')}</th>
                  <th>{t('status')}</th>
                  <th>{t('itemCount')}</th>
                  <th>{t('date')}</th>
                  <th>{t('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {counts.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', color: '#94a3b8' }}>
                      {t('noCountsFound')}
                    </td>
                  </tr>
                ) : (
                  counts.map(c => (
                    <tr key={c.count.id}>
                      <td><strong>{c.count.count_number}</strong></td>
                      <td>
                        <span className={`badge ${c.count.status === 'RECONCILED' ? 'badge-success' : 'badge-warning'}`}>
                          {c.count.status}
                        </span>
                      </td>
                      <td>{c.items?.length || 0}</td>
                      <td>{c.count.created_at.slice(0, 10)}</td>
                      <td>
                        <button
                          className="btn btn-sm btn-secondary"
                          onClick={() => setSelectedCount(c)}
                        >
                          👁️ {t('countDetails')}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* MODAL: ADD SUPPLIER */}
      {showAddSupplierModal && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>🚚 {t('addSupplier')}</h3>
            <form onSubmit={handleCreateSupplier}>
              <div className="form-group">
                <label>{t('supplierName')} *</label>
                <input
                  type="text"
                  className="form-control"
                  required
                  value={supplierName}
                  onChange={e => setSupplierName(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label>{t('contactName')}</label>
                <input
                  type="text"
                  className="form-control"
                  value={contactName}
                  onChange={e => setContactName(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label>{t('phone')}</label>
                <input
                  type="text"
                  className="form-control"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label>{t('taxNumber')}</label>
                <input
                  type="text"
                  className="form-control"
                  value={taxNumber}
                  onChange={e => setTaxNumber(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label>{t('address')}</label>
                <input
                  type="text"
                  className="form-control"
                  value={address}
                  onChange={e => setAddress(e.target.value)}
                />
              </div>
              <div className="modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowAddSupplierModal(false)}>
                  {t('cancel')}
                </button>
                <button type="submit" className="btn btn-primary">
                  {t('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CREATE PO */}
      {showCreatePoModal && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: '650px' }}>
            <h3>🛒 {t('createPurchaseOrder')}</h3>
            <form onSubmit={handleCreatePO}>
              <div className="form-group">
                <label>{t('supplierName')} *</label>
                <select
                  className="form-control"
                  required
                  value={selectedSupplierId}
                  onChange={e => setSelectedSupplierId(e.target.value)}
                >
                  <option value="">اختر المورد...</option>
                  {suppliers.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label>{t('invoiceRef')}</label>
                <input
                  type="text"
                  className="form-control"
                  value={supplierInvoiceNo}
                  onChange={e => setSupplierInvoiceNo(e.target.value)}
                />
              </div>

              {/* Add Line Items */}
              <div style={{ background: '#0f172a', padding: '12px', borderRadius: '6px', margin: '12px 0' }}>
                <h4>إضافة صنف للطلبية</h4>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <select
                    className="form-control"
                    value={selectedVariantId}
                    onChange={e => setSelectedVariantId(e.target.value)}
                    style={{ flex: 2 }}
                  >
                    <option value="">اختر الصنف...</option>
                    {balances.map(b => (
                      <option key={b.variant_id} value={b.variant_id}>
                        {b.product_name} - {b.variant_name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="1"
                    placeholder="الكمية"
                    className="form-control"
                    style={{ flex: 1 }}
                    value={itemQty}
                    onChange={e => setItemQty(parseInt(e.target.value, 10) || 1)}
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="التكلفة (ج.م)"
                    className="form-control"
                    style={{ flex: 1 }}
                    value={itemCost}
                    onChange={e => setItemCost(parseFloat(e.target.value) || 0)}
                  />
                  <button type="button" className="btn btn-secondary" onClick={addPoLine}>
                    + إضافة
                  </button>
                </div>

                {poItems.length > 0 && (
                  <div style={{ marginTop: '12px' }}>
                    <h5>الأصناف المضافة ({poItems.length}):</h5>
                    <ul>
                      {poItems.map((pi, idx) => {
                        const bal = balances.find(b => b.variant_id === pi.variantId);
                        return (
                          <li key={idx}>
                            {bal ? bal.variant_name : pi.variantId} — الكمية: {pi.quantityOrdered} @ {(pi.unitCostMinor / 100).toFixed(2)} ج.م
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>

              <div className="modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowCreatePoModal(false)}>
                  {t('cancel')}
                </button>
                <button type="submit" className="btn btn-primary" disabled={poItems.length === 0}>
                  {t('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: STOCK ADJUSTMENT */}
      {showAdjustModal && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>⚖️ {t('adjustStock')}</h3>
            <form onSubmit={handleCreateAdjustment}>
              <div className="form-group">
                <label>الصنف المراد تسويته *</label>
                <select
                  className="form-control"
                  required
                  value={adjustVariantId}
                  onChange={e => setAdjustVariantId(e.target.value)}
                >
                  <option value="">اختر الصنف...</option>
                  {balances.map(b => (
                    <option key={b.variant_id} value={b.variant_id}>
                      {b.product_name} - {b.variant_name} (الحالي: {b.quantity_base})
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label>فارق الكمية (+ للزيادة، - للعجز أو الإتلاف) *</label>
                <input
                  type="number"
                  className="form-control"
                  required
                  value={adjustDelta}
                  onChange={e => setAdjustDelta(parseInt(e.target.value, 10) || 0)}
                />
              </div>
              <div className="form-group">
                <label>سبب التسوية</label>
                <select
                  className="form-control"
                  value={adjustReason}
                  onChange={e => setAdjustReason(e.target.value as any)}
                >
                  <option value="DAMAGED_GOODS">{t('reasonDamaged')}</option>
                  <option value="EXPIRY">{t('reasonExpiry')}</option>
                  <option value="MANUAL_CORRECTION">{t('reasonManual')}</option>
                  <option value="OTHER">{t('reasonOther')}</option>
                </select>
              </div>
              <div className="form-group">
                <label>ملاحظات إضافية</label>
                <input
                  type="text"
                  className="form-control"
                  value={adjustNotes}
                  onChange={e => setAdjustNotes(e.target.value)}
                />
              </div>
              <div className="modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowAdjustModal(false)}>
                  {t('cancel')}
                </button>
                <button type="submit" className="btn btn-primary" disabled={adjustDelta === 0}>
                  {t('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CREATE PRODUCT MODAL */}
      {showCreateProductModal && (
        <div className="modal-overlay" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div className="modal-content" style={{ backgroundColor: '#1e293b', color: '#f8fafc', padding: '24px', borderRadius: '12px', width: '100%', maxWidth: '480px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0 }}>📦 {lang === 'ar' ? 'إضافة منتج جديد بباركود' : 'Add New Product with Barcode'}</h3>
              <button className="btn btn-secondary" onClick={() => setShowCreateProductModal(false)}>✕</button>
            </div>
            <form onSubmit={handleCreateProductSubmit}>
              {productCreateError && (
                <div style={{ padding: '8px 12px', background: 'rgba(239, 68, 68, 0.2)', border: '1px solid #ef4444', borderRadius: '6px', color: '#fca5a5', marginBottom: '12px' }}>
                  {productCreateError}
                </div>
              )}
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px' }}>{t('productName')} *</label>
                <input
                  id="new-prod-name"
                  type="text"
                  required
                  className="form-control"
                  style={{ width: '100%', padding: '8px', boxSizing: 'border-box' }}
                  value={newProdName}
                  onChange={(e) => setNewProdName(e.target.value)}
                  placeholder="عصير مانجو طبيعي"
                />
              </div>
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px' }}>Barcode (الباركود) *</label>
                <input
                  id="new-prod-barcode"
                  type="text"
                  required
                  className="form-control"
                  style={{ width: '100%', padding: '8px', boxSizing: 'border-box' }}
                  value={newProdBarcode}
                  onChange={(e) => setNewProdBarcode(e.target.value)}
                  placeholder="6221001001001"
                />
              </div>
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px' }}>{t('price')} ({t('egp')}) *</label>
                <input
                  id="new-prod-price"
                  type="number"
                  step="0.5"
                  min="0"
                  required
                  className="form-control"
                  style={{ width: '100%', padding: '8px', boxSizing: 'border-box' }}
                  value={newProdPrice}
                  onChange={(e) => setNewProdPrice(e.target.value)}
                />
              </div>
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', marginBottom: '4px' }}>{lang === 'ar' ? 'الرصيد الافتتاحي (Opening Stock)' : 'Opening Stock'} *</label>
                <input
                  id="new-prod-stock"
                  type="number"
                  min="0"
                  required
                  className="form-control"
                  style={{ width: '100%', padding: '8px', boxSizing: 'border-box' }}
                  value={newProdStock}
                  onChange={(e) => setNewProdStock(parseInt(e.target.value, 10) || 0)}
                />
              </div>
              <div className="modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowCreateProductModal(false)}>
                  {t('cancel')}
                </button>
                <button type="submit" id="btn-submit-new-product" className="btn btn-primary" disabled={loading}>
                  ✓ {t('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
