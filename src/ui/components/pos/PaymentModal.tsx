import React, { useState } from 'react';
import { PaymentMethodItem, CalculationResult, PosCustomer } from './types';
import { TranslationKey } from '../../i18n/translations';

interface PaymentModalProps {
  calculation: CalculationResult;
  paymentMethods: PaymentMethodItem[];
  customers?: PosCustomer[];
  selectedCustomer?: PosCustomer | null;
  onSelectCustomer?: (customer: PosCustomer | null) => void;
  onCompleteSale: (
    payments: Array<{
      paymentMethodId: string;
      amountAppliedMinor: number;
      amountReceivedMinor?: number;
      referenceNumber?: string;
    }>,
    customerId?: string
  ) => Promise<void>;
  onClose: () => void;
  t: (key: TranslationKey) => string;
  loading: boolean;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  calculation,
  paymentMethods,
  customers = [],
  selectedCustomer,
  onSelectCustomer,
  onCompleteSale,
  onClose,
  t,
  loading
}) => {
  const defaultMethod = paymentMethods.find((p) => p.method_type === 'CASH') || paymentMethods[0];
  const [selectedMethodId, setSelectedMethodId] = useState<string>(defaultMethod?.id || 'pm_cash');
  
  const grandTotal = calculation.grandTotalMinor / 100;
  const [cashReceived, setCashReceived] = useState<string>(grandTotal.toFixed(2));
  const [cardRef, setCardRef] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  // Split payment state
  const [isSplitMode, setIsSplitMode] = useState<boolean>(false);
  const [splitCashAmount, setSplitCashAmount] = useState<string>((grandTotal / 2).toFixed(2));
  const [splitCardAmount, setSplitCardAmount] = useState<string>((grandTotal - parseFloat((grandTotal / 2).toFixed(2))).toFixed(2));

  const selectedMethod = paymentMethods.find((p) => p.id === selectedMethodId);
  const isCash = selectedMethod?.method_type === 'CASH' || !selectedMethod;
  const isCredit = selectedMethod?.method_type === 'CREDIT';

  const numReceived = parseFloat(cashReceived) || 0;
  const changeDue = Math.max(0, numReceived - grandTotal);
  const isSufficient = !isCash || numReceived >= grandTotal;

  // Credit validations
  const creditLimitExceeded = selectedCustomer && selectedCustomer.credit_limit > 0 &&
    (selectedCustomer.current_balance + calculation.grandTotalMinor > selectedCustomer.credit_limit);
  const creditNotAllowed = selectedCustomer && selectedCustomer.allow_credit === 0;
  const canCompleteCredit = isCredit ? Boolean(selectedCustomer && !creditLimitExceeded && !creditNotAllowed) : true;

  const handleQuickAdd = (amount: number) => {
    const current = parseFloat(cashReceived) || 0;
    setCashReceived((current + amount).toFixed(2));
  };

  const handleExact = () => {
    setCashReceived(grandTotal.toFixed(2));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isSplitMode) {
      const cashNum = parseFloat(splitCashAmount) || 0;
      const cardNum = parseFloat(splitCardAmount) || 0;
      const cashMinor = Math.round(cashNum * 100);
      const cardMinor = Math.round(cardNum * 100);
      if (cashMinor + cardMinor !== calculation.grandTotalMinor) {
        setError(`Split sum (${((cashMinor + cardMinor)/100).toFixed(2)}) must equal grand total (${grandTotal.toFixed(2)})`);
        return;
      }
      const cashPm = paymentMethods.find((p) => p.method_type === 'CASH') || { id: 'pm_cash' };
      const cardPm = paymentMethods.find((p) => p.method_type === 'CARD') || { id: 'pm_card' };
      const payments = [
        {
          paymentMethodId: cashPm.id,
          amountAppliedMinor: cashMinor,
          amountReceivedMinor: cashMinor
        },
        {
          paymentMethodId: cardPm.id,
          amountAppliedMinor: cardMinor
        }
      ];
      await onCompleteSale(payments, selectedCustomer?.id);
      return;
    }

    if (isCash && numReceived < grandTotal) {
      setError(t('amountReceived') + ' < ' + t('total'));
      return;
    }

    if (isCredit) {
      if (!selectedCustomer) {
        setError(t('noCustomerSelected'));
        return;
      }
      if (creditNotAllowed) {
        setError(t('creditNotAllowed'));
        return;
      }
      if (creditLimitExceeded) {
        setError(t('creditLimitExceeded'));
        return;
      }
    }

    try {
      const paymentMethodId = selectedMethodId || 'pm_cash';
      const payments = [
        {
          paymentMethodId,
          amountAppliedMinor: calculation.grandTotalMinor,
          ...(isCash
            ? { amountReceivedMinor: Math.round(numReceived * 100) }
            : !isCredit && cardRef
              ? { referenceNumber: cardRef }
              : {})
        }
      ];
      await onCompleteSale(payments, selectedCustomer?.id);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="pos-modal-overlay">
      <div className="pos-modal-container payment-modal-box">
        <div className="pos-modal-header">
          <h3>💳 {t('payment')}</h3>
          <button className="pos-btn-icon" onClick={onClose} disabled={loading}>✕</button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="payment-modal-body">
            {error && <div className="pos-alert pos-alert-error">{error}</div>}

            {/* Total Display */}
            <div className="payment-total-banner">
              <span className="payment-total-label">{t('total')}</span>
              <span className="payment-total-value">
                {grandTotal.toFixed(2)} <small>{t('currency')}</small>
              </span>
            </div>

            {/* Payment Method Selector */}
            <div className="payment-methods-grid">
              {paymentMethods.map((pm) => (
                <button
                  type="button"
                  key={pm.id}
                  className={`payment-method-card ${!isSplitMode && selectedMethodId === pm.id ? 'active' : ''}`}
                  onClick={() => {
                    setIsSplitMode(false);
                    setSelectedMethodId(pm.id);
                    if (pm.method_type === 'CASH') {
                      setCashReceived(grandTotal.toFixed(2));
                    }
                  }}
                >
                  <div className="pm-icon">
                    {pm.method_type === 'CASH' ? '💵' : pm.method_type === 'CREDIT' ? '👤' : '💳'}
                  </div>
                  <div className="pm-name">{pm.name}</div>
                </button>
              ))}
              <button
                type="button"
                id="btn-toggle-split-payment"
                className={`payment-method-card ${isSplitMode ? 'active' : ''}`}
                onClick={() => {
                  const next = !isSplitMode;
                  setIsSplitMode(next);
                  if (next) {
                    const half = Math.floor(grandTotal / 2);
                    setSplitCashAmount(half.toFixed(2));
                    setSplitCardAmount((grandTotal - half).toFixed(2));
                  }
                }}
              >
                <div className="pm-icon">🔀</div>
                <div className="pm-name">Split (مجزأ)</div>
              </button>
            </div>

            {/* Split Payment Section */}
            {isSplitMode && (
              <div className="split-payment-section" style={{ background: 'rgba(56, 189, 248, 0.08)', border: '1px solid #38bdf8', borderRadius: '8px', padding: '12px', margin: '12px 0' }}>
                <h4 style={{ margin: '0 0 8px 0', fontSize: '0.95rem' }}>🔀 Split Payment Breakdown</h4>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div className="pos-form-group">
                    <label>💵 Cash Portion ({t('currency')})</label>
                    <input
                      id="split-cash-amount"
                      type="number"
                      step="0.5"
                      min="0"
                      className="pos-input"
                      value={splitCashAmount}
                      onChange={(e) => setSplitCashAmount(e.target.value)}
                    />
                  </div>
                  <div className="pos-form-group">
                    <label>💳 Card Portion ({t('currency')})</label>
                    <input
                      id="split-card-amount"
                      type="number"
                      step="0.5"
                      min="0"
                      className="pos-input"
                      value={splitCardAmount}
                      onChange={(e) => setSplitCardAmount(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Customer selector (always available or highlighted when credit selected) */}
            <div className={`payment-customer-row ${isCredit ? 'payment-customer-required' : ''}`}>
              <div className="pos-form-group">
                <label>
                  👥 {t('selectCustomer')} {isCredit && <span style={{ color: 'var(--pos-danger)' }}>*</span>}
                </label>
                <select
                  className="pos-input"
                  value={selectedCustomer?.id || ''}
                  onChange={(e) => {
                    const found = customers.find((c) => c.id === e.target.value) || null;
                    if (onSelectCustomer) onSelectCustomer(found);
                  }}
                >
                  <option value="">-- {t('selectCustomer')} --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.phone ? `(${c.phone})` : ''} - {t('currentBalance')}: {(c.current_balance / 100).toFixed(2)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Credit Account Breakdown */}
            {isCredit && (
              <div className="credit-tender-section">
                {!selectedCustomer ? (
                  <div className="pos-alert pos-alert-warning" style={{ margin: '8px 0' }}>
                    ⚠️ {t('noCustomerSelected')}
                  </div>
                ) : (
                  <div className="credit-customer-summary">
                    <div className="credit-summary-card">
                      <div className="credit-row">
                        <span>{t('currentBalance')}:</span>
                        <strong className={selectedCustomer.current_balance > 0 ? 'debt-text' : ''}>
                          {(selectedCustomer.current_balance / 100).toFixed(2)} {t('currency')}
                        </strong>
                      </div>
                      <div className="credit-row">
                        <span>{t('creditLimit')}:</span>
                        <strong>
                          {selectedCustomer.credit_limit > 0
                            ? `${(selectedCustomer.credit_limit / 100).toFixed(2)} ${t('currency')}`
                            : t('unlimited')}
                        </strong>
                      </div>
                      <div className="credit-row">
                        <span>{t('remainingCredit')}:</span>
                        <strong>
                          {selectedCustomer.credit_limit > 0
                            ? `${(Math.max(0, selectedCustomer.credit_limit - selectedCustomer.current_balance) / 100).toFixed(2)} ${t('currency')}`
                            : t('unlimited')}
                        </strong>
                      </div>
                    </div>

                    {creditNotAllowed && (
                      <div className="pos-alert pos-alert-error" style={{ marginTop: '8px' }}>
                        ⛔ {t('creditNotAllowed')}
                      </div>
                    )}

                    {creditLimitExceeded && (
                      <div className="pos-alert pos-alert-error" style={{ marginTop: '8px' }}>
                        ⛔ {t('creditLimitExceeded')} (
                        {((selectedCustomer.current_balance + calculation.grandTotalMinor) / 100).toFixed(2)} &gt;{' '}
                        {(selectedCustomer.credit_limit / 100).toFixed(2)})
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Cash Tender UI */}
            {!isSplitMode && isCash && (
              <div className="cash-tender-section">
                <div className="pos-form-group">
                  <label>{t('amountReceived')} ({t('currency')})</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    className="pos-input cash-received-input"
                    value={cashReceived}
                    onChange={(e) => setCashReceived(e.target.value)}
                    autoFocus
                  />
                </div>

                {/* Quick Cash Buttons */}
                <div className="quick-cash-row">
                  <button type="button" className="quick-cash-btn exact-btn" onClick={handleExact}>
                    {t('exactCash')}
                  </button>
                  <button type="button" className="quick-cash-btn" onClick={() => handleQuickAdd(10)}>+10</button>
                  <button type="button" className="quick-cash-btn" onClick={() => handleQuickAdd(20)}>+20</button>
                  <button type="button" className="quick-cash-btn" onClick={() => handleQuickAdd(50)}>+50</button>
                  <button type="button" className="quick-cash-btn" onClick={() => handleQuickAdd(100)}>+100</button>
                  <button type="button" className="quick-cash-btn" onClick={() => handleQuickAdd(200)}>+200</button>
                </div>

                {/* Change Due Box */}
                <div className="change-due-box">
                  <span className="change-label">{t('change')}</span>
                  <span className="change-value">
                    {changeDue.toFixed(2)} {t('currency')}
                  </span>
                </div>
              </div>
            )}

            {/* Card Section */}
            {!isSplitMode && !isCash && !isCredit && (
              <div className="card-payment-section">
                <div className="pos-form-group">
                  <label>Card Authorization / Reference (Optional)</label>
                  <input
                    type="text"
                    className="pos-input"
                    placeholder="Auth Ref / Terminal Trace #"
                    value={cardRef}
                    onChange={(e) => setCardRef(e.target.value)}
                  />
                </div>
                <div className="card-notice">
                  ✓ Swipe or insert card on the connected EFT POS terminal.
                </div>
              </div>
            )}
          </div>

          <div className="pos-modal-actions">
            <button type="button" className="pos-btn pos-btn-secondary" onClick={onClose} disabled={loading}>
              {t('cancel')}
            </button>
            <button
              type="submit"
              className="pos-btn pos-btn-success complete-sale-btn"
              disabled={loading || (!isSplitMode && !isSufficient) || (!isSplitMode && !canCompleteCredit)}
              id="btn-complete-sale"
            >
              {loading ? t('loading') : `✓ ${t('completeSale')}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

