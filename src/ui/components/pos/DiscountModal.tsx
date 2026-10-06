import React, { useState } from 'react';
import { CartLine } from './types';
import { TranslationKey } from '../../i18n/translations';

interface DiscountModalProps {
  cartLines: CartLine[];
  selectedLineId: string | null;
  currentDocDiscountMinor: number;
  onApplyDocDiscount: (minor: number) => void;
  onApplyLineDiscount: (lineId: string, minor: number) => void;
  onClose: () => void;
  t: (key: TranslationKey) => string;
}

export const DiscountModal: React.FC<DiscountModalProps> = ({
  cartLines,
  selectedLineId,
  currentDocDiscountMinor,
  onApplyDocDiscount,
  onApplyLineDiscount,
  onClose,
  t
}) => {
  const [discountType, setDiscountType] = useState<'doc' | 'line'>(selectedLineId ? 'line' : 'doc');
  const [targetLineId, setTargetLineId] = useState<string>(selectedLineId || cartLines[0]?.lineId || '');
  const [discountAmount, setDiscountAmount] = useState<string>(
    discountType === 'doc'
      ? (currentDocDiscountMinor / 100).toFixed(2)
      : '0.00'
  );
  const [error, setError] = useState<string | null>(null);

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const amountVal = parseFloat(discountAmount) || 0;
    if (amountVal < 0) {
      setError('Discount amount cannot be negative');
      return;
    }

    const minor = Math.round(amountVal * 100);

    if (discountType === 'doc') {
      onApplyDocDiscount(minor);
    } else {
      if (!targetLineId) {
        setError('Please select an item');
        return;
      }
      onApplyLineDiscount(targetLineId, minor);
    }
    onClose();
  };

  return (
    <div className="pos-modal-overlay">
      <div className="pos-modal-container discount-modal-box">
        <div className="pos-modal-header">
          <h3>🏷️ {t('applyDiscount')}</h3>
          <button className="pos-btn-icon" onClick={onClose}>✕</button>
        </div>

        <form onSubmit={handleApply}>
          <div className="pos-modal-body">
            {error && <div className="pos-alert pos-alert-error">{error}</div>}

            <div className="pos-form-group">
              <label>{t('discount')}</label>
              <div className="discount-type-selector">
                <button
                  type="button"
                  className={`discount-type-btn ${discountType === 'doc' ? 'active' : ''}`}
                  onClick={() => setDiscountType('doc')}
                >
                  {t('documentDiscount')}
                </button>
                <button
                  type="button"
                  className={`discount-type-btn ${discountType === 'line' ? 'active' : ''}`}
                  onClick={() => setDiscountType('line')}
                  disabled={cartLines.length === 0}
                >
                  {t('itemDiscount')}
                </button>
              </div>
            </div>

            {discountType === 'line' && (
              <div className="pos-form-group">
                <label>{t('addItem')}</label>
                <select
                  className="pos-input"
                  value={targetLineId}
                  onChange={(e) => setTargetLineId(e.target.value)}
                >
                  {cartLines.map((l) => (
                    <option key={l.lineId} value={l.lineId}>
                      {l.name} ({(l.grossLineAmountMinor / 100).toFixed(2)} {t('currency')})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="pos-form-group">
              <label>{t('discountAmount')}</label>
              <input
                type="number"
                step="0.5"
                min="0"
                className="pos-input"
                value={discountAmount}
                onChange={(e) => setDiscountAmount(e.target.value)}
                autoFocus
              />
            </div>
          </div>

          <div className="pos-modal-actions">
            <button type="button" className="pos-btn pos-btn-secondary" onClick={onClose}>
              {t('cancel')}
            </button>
            <button type="submit" className="pos-btn pos-btn-primary">
              ✓ {t('save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
