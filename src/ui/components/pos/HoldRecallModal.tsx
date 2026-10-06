import React, { useState } from 'react';
import { HeldSaleItem, CartLine } from './types';
import { TranslationKey } from '../../i18n/translations';

interface HoldRecallModalProps {
  mode: 'hold' | 'recall';
  heldSales: HeldSaleItem[];
  cartLines: CartLine[];
  onHoldCurrent: (label: string) => Promise<void>;
  onRecall: (heldSaleId: string) => Promise<void>;
  onDeleteHeld: (heldSaleId: string) => Promise<void>;
  onClose: () => void;
  t: (key: TranslationKey) => string;
  loading: boolean;
}

export const HoldRecallModal: React.FC<HoldRecallModalProps> = ({
  mode: initialMode,
  heldSales,
  cartLines,
  onHoldCurrent,
  onRecall,
  onDeleteHeld,
  onClose,
  t,
  loading
}) => {
  const [activeTab, setActiveTab] = useState<'hold' | 'recall'>(initialMode);
  const [label, setLabel] = useState<string>('Ticket #' + Math.floor(100 + Math.random() * 900));
  const [error, setError] = useState<string | null>(null);

  const handleHoldSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!label.trim()) {
      setError('Please provide a ticket label');
      return;
    }
    try {
      await onHoldCurrent(label.trim());
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRecallClick = async (id: string) => {
    setError(null);
    try {
      await onRecall(id);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDeleteClick = async (id: string) => {
    setError(null);
    try {
      await onDeleteHeld(id);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="pos-modal-overlay">
      <div className="pos-modal-container hold-modal-box">
        <div className="pos-modal-header">
          <h3>📌 {t('heldSales')}</h3>
          <button className="pos-btn-icon" onClick={onClose} disabled={loading}>✕</button>
        </div>

        <div className="pos-modal-tabs">
          <button
            type="button"
            className={`pos-modal-tab-btn ${activeTab === 'hold' ? 'active' : ''}`}
            onClick={() => setActiveTab('hold')}
            disabled={cartLines.length === 0}
          >
            {t('hold')} {cartLines.length > 0 ? `(${cartLines.length})` : ''}
          </button>
          <button
            type="button"
            className={`pos-modal-tab-btn ${activeTab === 'recall' ? 'active' : ''}`}
            onClick={() => setActiveTab('recall')}
          >
            {t('recall')} ({heldSales.length})
          </button>
        </div>

        <div className="pos-modal-body">
          {error && <div className="pos-alert pos-alert-error">{error}</div>}

          {activeTab === 'hold' ? (
            <form onSubmit={handleHoldSubmit}>
              <div className="pos-form-group">
                <label>{t('holdSaleLabel')}</label>
                <input
                  type="text"
                  className="pos-input"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g. Table 5, Customer with phone, etc."
                  autoFocus
                />
              </div>
              <div className="held-summary-info">
                <span>{t('cart')}: {cartLines.length} {t('addItem')}</span>
              </div>
              <div className="pos-modal-actions">
                <button type="button" className="pos-btn pos-btn-secondary" onClick={onClose}>
                  {t('cancel')}
                </button>
                <button type="submit" className="pos-btn pos-btn-primary" disabled={loading || cartLines.length === 0}>
                  {loading ? t('loading') : t('hold')}
                </button>
              </div>
            </form>
          ) : (
            <div className="held-tickets-list">
              {heldSales.length === 0 ? (
                <div className="empty-held-notice">{t('noHeldSales')}</div>
              ) : (
                heldSales.map((h) => (
                  <div key={h.id} className="held-ticket-row">
                    <div className="held-ticket-info">
                      <div className="held-ticket-title">{h.label}</div>
                      <div className="held-ticket-meta">
                        <span>{(h.grandTotal / 100).toFixed(2)} {t('currency')}</span>
                        <span>•</span>
                        <span>{new Date(h.createdAt).toLocaleTimeString()}</span>
                        <span>•</span>
                        <span>{Array.isArray(h.items) ? h.items.length : 0} {t('addItem')}</span>
                      </div>
                    </div>
                    <div className="held-ticket-actions">
                      <button
                        type="button"
                        className="pos-btn pos-btn-danger-sm"
                        onClick={() => handleDeleteClick(h.id)}
                        disabled={loading}
                        title={t('delete')}
                      >
                        🗑️
                      </button>
                      <button
                        type="button"
                        className="pos-btn pos-btn-primary-sm recall-btn"
                        onClick={() => handleRecallClick(h.id)}
                        disabled={loading}
                      >
                        ↩️ {t('recall')}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
