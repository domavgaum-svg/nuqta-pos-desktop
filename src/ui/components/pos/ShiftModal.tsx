import React, { useState } from 'react';
import { ActiveShiftInfo } from './types';
import { TranslationKey } from '../../i18n/translations';

interface ShiftModalProps {
  shiftInfo: ActiveShiftInfo | null;
  onOpenShift: (openingCashMinor: number) => Promise<void>;
  onCloseShift: (shiftId: string, actualCashMinor: number) => Promise<void>;
  onClose: () => void;
  t: (key: TranslationKey) => string;
  loading: boolean;
}

export const ShiftModal: React.FC<ShiftModalProps> = ({
  shiftInfo,
  onOpenShift,
  onCloseShift,
  onClose,
  t,
  loading
}) => {
  const isOpen = shiftInfo?.active && shiftInfo.shift?.status === 'OPEN';
  const [openingCash, setOpeningCash] = useState<string>('500.00');
  const [actualCash, setActualCash] = useState<string>(
    shiftInfo?.expectedCashMinor ? (shiftInfo.expectedCashMinor / 100).toFixed(2) : '0.00'
  );
  const [error, setError] = useState<string | null>(null);

  const expectedMinor = shiftInfo?.expectedCashMinor || 0;
  const numActual = parseFloat(actualCash) || 0;
  const actualMinor = Math.round(numActual * 100);
  const varianceMinor = actualMinor - expectedMinor;

  const handleOpenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const num = parseFloat(openingCash) || 0;
    if (num < 0) {
      setError('Opening cash cannot be negative');
      return;
    }
    try {
      await onOpenShift(Math.round(num * 100));
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleCloseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!shiftInfo?.shift?.id) {
      setError('No active shift found');
      return;
    }
    try {
      await onCloseShift(shiftInfo.shift.id, actualMinor);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="pos-modal-overlay">
      <div className="pos-modal-container shift-modal-box">
        <div className="pos-modal-header">
          <h3>⏱️ {t('shift')} — {isOpen ? t('closeShift') : t('openShift')}</h3>
          <button className="pos-btn-icon" onClick={onClose} disabled={loading}>✕</button>
        </div>

        <div className="pos-modal-body">
          {error && <div className="pos-alert pos-alert-error">{error}</div>}

          {!isOpen ? (
            /* Open Shift Form */
            <form onSubmit={handleOpenSubmit}>
              <div className="shift-status-pill closed">
                <span>● {t('shiftClosed')}</span>
              </div>
              <div className="pos-form-group">
                <label>{t('openingCash')} ({t('currency')})</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  className="pos-input"
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  autoFocus
                />
                <small className="form-hint">Enter the cash float counted in the drawer at the start of work.</small>
              </div>

              <div className="pos-modal-actions">
                <button type="button" className="pos-btn pos-btn-secondary" onClick={onClose} disabled={loading}>
                  {t('cancel')}
                </button>
                <button type="submit" className="pos-btn pos-btn-success" disabled={loading} id="btn-submit-open-shift">
                  {loading ? t('loading') : `✓ ${t('openShift')}`}
                </button>
              </div>
            </form>
          ) : (
            /* Close Shift Form */
            <form onSubmit={handleCloseSubmit}>
              <div className="shift-status-pill open">
                <span>● {t('shiftOpen')} #{shiftInfo.shift?.shift_number}</span>
                <small>{new Date(shiftInfo.shift?.opened_at || '').toLocaleTimeString()}</small>
              </div>

              <div className="shift-reconciliation-card">
                <div className="reconciliation-row">
                  <span>{t('openingCash')}:</span>
                  <strong>{((shiftInfo.shift?.opening_cash || 0) / 100).toFixed(2)} {t('currency')}</strong>
                </div>
                <div className="reconciliation-row">
                  <span>{t('expectedCash')}:</span>
                  <strong>{(expectedMinor / 100).toFixed(2)} {t('currency')}</strong>
                </div>
              </div>

              <div className="pos-form-group">
                <label>{t('actualCash')} ({t('currency')})</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  className="pos-input"
                  value={actualCash}
                  onChange={(e) => setActualCash(e.target.value)}
                  autoFocus
                />
              </div>

              {/* Variance display */}
              <div className={`shift-variance-banner ${varianceMinor === 0 ? 'balanced' : varianceMinor > 0 ? 'overage' : 'shortage'}`}>
                <span>Variance (فارق النقدية):</span>
                <strong>
                  {varianceMinor > 0 ? '+' : ''}{(varianceMinor / 100).toFixed(2)} {t('currency')}
                  {varianceMinor === 0 ? ' (متطابق تماماً)' : varianceMinor > 0 ? ' (فائض)' : ' (عجز)'}
                </strong>
              </div>

              <div className="pos-modal-actions">
                <button type="button" className="pos-btn pos-btn-secondary" onClick={onClose} disabled={loading}>
                  {t('cancel')}
                </button>
                <button type="submit" className="pos-btn pos-btn-danger" disabled={loading} id="btn-submit-close-shift">
                  {loading ? t('loading') : `🔒 ${t('closeShift')}`}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
