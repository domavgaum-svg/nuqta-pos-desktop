import React, { useState, useEffect } from 'react';
import { CompletedSaleResult, PaymentMethodItem } from './types';
import { TranslationKey } from '../../i18n/translations';

interface ReturnsModalProps {
  apiFetch: (path: string, options?: RequestInit) => Promise<any>;
  paymentMethods: PaymentMethodItem[];
  activeShiftId: string | null;
  onReturnCompleted: (returnSaleResult: CompletedSaleResult) => void;
  onClose: () => void;
  t: (key: TranslationKey) => string;
}

export const ReturnsModal: React.FC<ReturnsModalProps> = ({
  apiFetch,
  paymentMethods,
  activeShiftId,
  onReturnCompleted,
  onClose,
  t
}) => {
  const [recentSales, setRecentSales] = useState<any[]>([]);
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  const [saleDetails, setSaleDetails] = useState<CompletedSaleResult | null>(null);
  const [returnableMap, setReturnableMap] = useState<Record<string, number>>({});
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({});
  const [selectedRefundMethodId, setSelectedRefundMethodId] = useState<string>(paymentMethods[0]?.id || 'pm_cash');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadRecent() {
      try {
        setLoading(true);
        const data = await apiFetch('/api/v1/pos/sales/recent?limit=20');
        setRecentSales(data.sales || []);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    }
    loadRecent();
  }, []);

  const handleSelectSale = async (saleId: string) => {
    try {
      setLoading(true);
      setError(null);
      const data = await apiFetch(`/api/v1/pos/sales/${saleId}`);
      setSelectedSaleId(saleId);
      setSaleDetails(data.saleWithDetails);
      setReturnableMap(data.returnableQuantities || {});
      // Default return quantities to 0
      const initialQtys: Record<string, number> = {};
      for (const item of data.saleWithDetails.items) {
        initialQtys[item.id] = 0;
      }
      setReturnQtys(initialQtys);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleQtyChange = (itemId: string, val: number, max: number) => {
    const clamped = Math.max(0, Math.min(max, val));
    setReturnQtys((prev) => ({ ...prev, [itemId]: clamped }));
  };

  // Calculate refund total
  const totalRefundMinor = saleDetails
    ? saleDetails.items.reduce((sum, item) => {
        const qty = returnQtys[item.id] || 0;
        if (qty <= 0) return sum;
        // item unit price * qty
        return sum + Math.round((item.line_total / item.quantity) * qty);
      }, 0)
    : 0;

  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSaleId || !saleDetails) return;
    if (!activeShiftId) {
      setError(t('mustOpenShiftWarning'));
      return;
    }

    const itemsToReturn = Object.entries(returnQtys)
      .filter(([_, qty]) => qty > 0)
      .map(([originalSaleItemId, quantityReturn]) => ({
        originalSaleItemId,
        quantityReturn
      }));

    if (itemsToReturn.length === 0) {
      setError('Please select at least one item to return');
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const res = await apiFetch('/api/v1/pos/sales/return', {
        method: 'POST',
        body: JSON.stringify({
          originalSaleId: selectedSaleId,
          shiftId: activeShiftId,
          items: itemsToReturn,
          refundPayments: [
            {
              paymentMethodId: selectedRefundMethodId,
              amountAppliedMinor: totalRefundMinor,
              amountReceivedMinor: totalRefundMinor
            }
          ]
        })
      });

      onReturnCompleted(res.returnSaleWithDetails);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="pos-modal-overlay">
      <div className="pos-modal-container returns-modal-box">
        <div className="pos-modal-header">
          <h3>↩️ {t('returns')}</h3>
          <button className="pos-btn-icon" id="btn-close-returns" onClick={onClose} disabled={loading}>✕</button>
        </div>

        <div className="pos-modal-body">
          {error && <div className="pos-alert pos-alert-error" id="returns-error-banner">{error}</div>}

          {!saleDetails ? (
            <div className="returns-list-section">
              <h4>{t('recentSales')}</h4>
              {loading ? (
                <div>{t('loading')}</div>
              ) : recentSales.length === 0 ? (
                <div>No recent closed sales found</div>
              ) : (
                <div className="recent-sales-list">
                  {recentSales.map((s) => (
                    <div
                      key={s.id}
                      className="recent-sale-card"
                      onClick={() => handleSelectSale(s.id)}
                    >
                      <div className="recent-sale-left">
                        <strong>INV-{s.id.slice(0, 8).toUpperCase()}</strong>
                        <small>{new Date(s.closed_at || s.created_at).toLocaleString()}</small>
                      </div>
                      <div className="recent-sale-right">
                        <span>{(s.grand_total / 100).toFixed(2)} {t('currency')}</span>
                        <button type="button" className="pos-btn pos-btn-secondary-sm">
                          {t('returnSale')} →
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmitReturn}>
              <div className="selected-sale-header">
                <div>
                  <h4>INV-{saleDetails.sale.id.slice(0, 8).toUpperCase()}</h4>
                  <small>{new Date(saleDetails.sale.created_at).toLocaleString()}</small>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <button
                    type="button"
                    id="btn-void-sale"
                    className="pos-btn pos-btn-danger-sm"
                    disabled={loading}
                    onClick={async () => {
                      try {
                        setLoading(true);
                        setError(null);
                        await apiFetch(`/api/v1/pos/sales/${selectedSaleId}/void`, {
                          method: 'POST',
                          body: JSON.stringify({ reason: 'CUSTOMER_REQUEST' })
                        });
                        onClose();
                      } catch (err) {
                        setError((err as Error).message);
                      } finally {
                        setLoading(false);
                      }
                    }}
                  >
                    🚫 Void Sale (إلغاء الفاتورة)
                  </button>
                  <button
                    type="button"
                    className="pos-btn pos-btn-secondary-sm"
                    onClick={() => {
                      setSaleDetails(null);
                      setSelectedSaleId(null);
                    }}
                  >
                    ← {t('recentSales')}
                  </button>
                </div>
              </div>

              <div className="return-items-table-container">
                <table className="pos-table return-items-table">
                  <thead>
                    <tr>
                      <th>{t('addItem')}</th>
                      <th>{t('price')}</th>
                      <th>{t('qty')}</th>
                      <th>{t('maxReturnable')}</th>
                      <th>{t('returnQty')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {saleDetails.items.map((it) => {
                      const maxReturn = returnableMap[it.id] ?? it.quantity;
                      const currentVal = returnQtys[it.id] || 0;
                      return (
                        <tr key={it.id}>
                          <td>{it.product_name_snapshot}</td>
                          <td>{(it.unit_price / 100).toFixed(2)}</td>
                          <td>{it.quantity}</td>
                          <td><span className="badge-max">{maxReturn}</span></td>
                          <td>
                            <input
                              type="number"
                              min="0"
                              max={maxReturn}
                              className="pos-input-sm"
                              value={currentVal}
                              disabled={maxReturn <= 0}
                              onChange={(e) =>
                                handleQtyChange(it.id, parseInt(e.target.value, 10) || 0, maxReturn)
                              }
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="return-refund-details">
                <div className="pos-form-group">
                  <label>{t('refundMethod')}</label>
                  <select
                    className="pos-input"
                    value={selectedRefundMethodId}
                    onChange={(e) => setSelectedRefundMethodId(e.target.value)}
                  >
                    {paymentMethods.map((pm) => (
                      <option key={pm.id} value={pm.id}>{pm.name}</option>
                    ))}
                  </select>
                </div>

                <div className="refund-total-display">
                  <span>Refund Total:</span>
                  <strong>{(totalRefundMinor / 100).toFixed(2)} {t('currency')}</strong>
                </div>
              </div>

              <div className="pos-modal-actions">
                <button type="button" className="pos-btn pos-btn-secondary" onClick={onClose} disabled={loading}>
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  id="btn-process-return"
                  className="pos-btn pos-btn-danger"
                  disabled={loading || totalRefundMinor <= 0}
                >
                  {loading ? t('loading') : `✓ ${t('processReturn')}`}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
