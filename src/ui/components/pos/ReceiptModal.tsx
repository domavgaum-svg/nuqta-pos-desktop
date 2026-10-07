import React from 'react';
import { CompletedSaleResult } from './types';
import { TranslationKey } from '../../i18n/translations';

interface ReceiptModalProps {
  saleData: CompletedSaleResult | null;
  onClose: () => void;
  t: (key: TranslationKey) => string;
  cashierName?: string;
  storeName?: string;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  saleData,
  onClose,
  t,
  cashierName = 'Cashier 1',
  storeName = 'POS Main Store'
}) => {
  if (!saleData) return null;

  const { sale, items, payments } = saleData;

  const formatMoney = (minor: number) => {
    return (minor / 100).toFixed(2);
  };

  const handlePrint = () => {
    window.print();
  };

  // Generate a mock QR SVG block representing ZATCA TLV format
  const docNumber = sale.document_number || `INV-${sale.id.slice(0, 8).toUpperCase()}`;

  return (
    <div className="pos-modal-overlay">
      <div className="pos-modal-container receipt-modal-box">
        <div className="pos-modal-header no-print">
          <h3>{t('receipt')}</h3>
          <button className="pos-btn-icon" id="btn-close-receipt" onClick={onClose}>✕</button>
        </div>

        <div className="pos-receipt-paper" id="printable-receipt">
          <div className="receipt-header">
            <h2 className="receipt-store-name">{storeName}</h2>
            <div className="receipt-subtitle">{t('taxInvoice')}</div>
            <div className="receipt-meta-row">
              <span>{t('invoiceNumber')}: <strong>{docNumber}</strong></span>
            </div>
            <div className="receipt-meta-row">
              <span>{t('date')}: {new Date(sale.created_at || Date.now()).toLocaleString()}</span>
            </div>
            <div className="receipt-meta-row">
              <span>{t('cashier')}: {cashierName}</span>
            </div>
          </div>

          <div className="receipt-divider">--------------------------------</div>

          <table className="receipt-table">
            <thead>
              <tr>
                <th style={{ textAlign: 'start' }}>{t('addItem')}</th>
                <th style={{ textAlign: 'center' }}>{t('qty')}</th>
                <th style={{ textAlign: 'end' }}>{t('price')}</th>
                <th style={{ textAlign: 'end' }}>{t('total')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it, idx) => (
                <tr key={it.id || idx}>
                  <td style={{ textAlign: 'start' }}>
                    <div className="receipt-item-name">{it.product_name_snapshot}</div>
                    {it.variant_name_snapshot && it.variant_name_snapshot !== 'Standard' && (
                      <small className="receipt-item-variant">{it.variant_name_snapshot}</small>
                    )}
                  </td>
                  <td style={{ textAlign: 'center' }}>{it.quantity}</td>
                  <td style={{ textAlign: 'end' }}>{formatMoney(it.unit_price)}</td>
                  <td style={{ textAlign: 'end' }}>{formatMoney(it.line_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="receipt-divider">--------------------------------</div>

          <div className="receipt-totals">
            <div className="receipt-row">
              <span>{t('subtotal')}</span>
              <span>{formatMoney(sale.subtotal)} {t('currency')}</span>
            </div>
            {sale.discount_total > 0 && (
              <div className="receipt-row discount-row">
                <span>{t('discount')}</span>
                <span>-{formatMoney(sale.discount_total)} {t('currency')}</span>
              </div>
            )}
            <div className="receipt-row">
              <span>{t('taxes')}</span>
              <span>{formatMoney(sale.tax_total)} {t('currency')}</span>
            </div>
            <div className="receipt-row receipt-grand-total">
              <span>{t('total')}</span>
              <span>{formatMoney(sale.grand_total)} {t('currency')}</span>
            </div>
          </div>

          <div className="receipt-divider">--------------------------------</div>

          <div className="receipt-payments">
            {payments.map((p, idx) => (
              <div key={p.id || idx}>
                <div className="receipt-row">
                  <span>{t('paymentMethod')}:</span>
                  <span>{formatMoney(p.amount_applied)} {t('currency')}</span>
                </div>
                {p.amount_received !== null && p.amount_received !== undefined && (
                  <div className="receipt-row">
                    <span>{t('amountReceived')}:</span>
                    <span>{formatMoney(p.amount_received)} {t('currency')}</span>
                  </div>
                )}
                {p.change_given !== null && p.change_given !== undefined && p.change_given > 0 && (
                  <div className="receipt-row change-row">
                    <span>{t('change')}:</span>
                    <span>{formatMoney(p.change_given)} {t('currency')}</span>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="receipt-qr-section">
            <div className="receipt-qr-box">
              <svg width="100" height="100" viewBox="0 0 100 100" className="receipt-qr-svg">
                <rect width="100" height="100" fill="#ffffff" />
                <rect x="10" y="10" width="24" height="24" fill="#000000" />
                <rect x="14" y="14" width="16" height="16" fill="#ffffff" />
                <rect x="18" y="18" width="8" height="8" fill="#000000" />
                <rect x="66" y="10" width="24" height="24" fill="#000000" />
                <rect x="70" y="14" width="16" height="16" fill="#ffffff" />
                <rect x="74" y="18" width="8" height="8" fill="#000000" />
                <rect x="10" y="66" width="24" height="24" fill="#000000" />
                <rect x="14" y="70" width="16" height="16" fill="#ffffff" />
                <rect x="18" y="74" width="8" height="8" fill="#000000" />
                {/* Simulated QR pattern bits */}
                <rect x="40" y="15" width="6" height="6" fill="#000" />
                <rect x="50" y="20" width="6" height="6" fill="#000" />
                <rect x="42" y="38" width="16" height="6" fill="#000" />
                <rect x="25" y="45" width="8" height="8" fill="#000" />
                <rect x="65" y="45" width="10" height="8" fill="#000" />
                <rect x="45" y="55" width="12" height="12" fill="#000" />
                <rect x="65" y="68" width="8" height="8" fill="#000" />
                <rect x="78" y="75" width="12" height="6" fill="#000" />
              </svg>
            </div>
            <div className="receipt-qr-label">{t('zatcaQr')}</div>
          </div>

          <div className="receipt-footer">
            <p>شكراً لزيارتكم — Thank you for your visit!</p>
          </div>
        </div>

        <div className="pos-modal-actions no-print">
          <button className="pos-btn pos-btn-secondary" onClick={onClose}>
            {t('close')}
          </button>
          <button className="pos-btn pos-btn-primary" onClick={handlePrint} id="btn-print-receipt">
            🖨️ {t('printThermal')}
          </button>
        </div>
      </div>
    </div>
  );
};
