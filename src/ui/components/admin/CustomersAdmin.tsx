import React, { useState, useEffect } from 'react';
import { TranslationKey } from '../../i18n/translations';

interface CustomersAdminProps {
  apiFetch: (path: string, options?: any) => Promise<any>;
  t: (key: TranslationKey) => string;
  lang: 'ar' | 'en';
  currentUser: { id: string; username: string; displayName: string };
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

export interface CustomerItem {
  id: string;
  organization_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  tax_number: string | null;
  address: string | null;
  notes: string | null;
  credit_limit: number;
  allow_credit: number;
  current_balance: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface CustomerLedgerItem {
  id: string;
  customer_id: string;
  entry_type: 'SALE_CHARGE' | 'PAYMENT' | 'RETURN_CREDIT' | 'ADJUSTMENT';
  direction: 'DEBIT' | 'CREDIT';
  amount: number;
  balance_after: number;
  source_type: string;
  source_id: string;
  notes: string | null;
  created_at: string;
}

export const CustomersAdmin: React.FC<CustomersAdminProps> = ({
  apiFetch,
  t,
  lang,
  currentUser,
  onError,
  onSuccess
}) => {
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [search, setSearch] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);

  // Statement / Ledger View State
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerItem | null>(null);
  const [statementLedger, setStatementLedger] = useState<CustomerLedgerItem[]>([]);
  const [statementLoading, setStatementLoading] = useState<boolean>(false);

  // Modals
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [showEditModal, setShowEditModal] = useState<boolean>(false);
  const [showPaymentModal, setShowPaymentModal] = useState<boolean>(false);
  const [showAdjustModal, setShowAdjustModal] = useState<boolean>(false);

  // Form State
  const [name, setName] = useState<string>('');
  const [phone, setPhone] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [taxNumber, setTaxNumber] = useState<string>('');
  const [address, setAddress] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [creditLimitEgp, setCreditLimitEgp] = useState<number>(0);
  const [allowCredit, setAllowCredit] = useState<boolean>(true);

  // Payment Form State
  const [paymentAmountEgp, setPaymentAmountEgp] = useState<number>(0);
  const [paymentMethodId, setPaymentMethodId] = useState<string>('pm_cash');
  const [paymentRef, setPaymentRef] = useState<string>('');
  const [paymentNotes, setPaymentNotes] = useState<string>('');

  // Adjust Form State
  const [adjustAmountEgp, setAdjustAmountEgp] = useState<number>(0);
  const [adjustDirection, setAdjustDirection] = useState<'DEBIT' | 'CREDIT'>('DEBIT');
  const [adjustNotes, setAdjustNotes] = useState<string>('');

  useEffect(() => {
    loadCustomers();
  }, [search]);

  async function loadCustomers() {
    setLoading(true);
    try {
      const q = search ? `?search=${encodeURIComponent(search)}` : '';
      const res = await apiFetch(`/api/v1/customers${q}`);
      if (res.customers) {
        setCustomers(res.customers);
      }
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function openStatement(cust: CustomerItem) {
    setSelectedCustomer(cust);
    setStatementLoading(true);
    try {
      const res = await apiFetch(`/api/v1/customers/${cust.id}/statement`);
      if (res.statement) {
        setSelectedCustomer(res.statement.customer);
        setStatementLedger(res.statement.ledger || []);
      }
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setStatementLoading(false);
    }
  }

  function openEdit(cust: CustomerItem) {
    setSelectedCustomer(cust);
    setName(cust.name);
    setPhone(cust.phone || '');
    setEmail(cust.email || '');
    setTaxNumber(cust.tax_number || '');
    setAddress(cust.address || '');
    setNotes(cust.notes || '');
    setCreditLimitEgp(cust.credit_limit / 100);
    setAllowCredit(cust.allow_credit === 1);
    setShowEditModal(true);
  }

  async function handleCreateCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const res = await apiFetch('/api/v1/customers', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim() || undefined,
          email: email.trim() || undefined,
          taxNumber: taxNumber.trim() || undefined,
          address: address.trim() || undefined,
          notes: notes.trim() || undefined,
          creditLimitMinor: Math.round(creditLimitEgp * 100),
          allowCredit
        })
      });
      if (res.success) {
        onSuccess(t('success'));
        setShowAddModal(false);
        resetForm();
        loadCustomers();
      }
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleUpdateCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCustomer) return;
    try {
      const res = await apiFetch(`/api/v1/customers/${selectedCustomer.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim() || undefined,
          email: email.trim() || undefined,
          taxNumber: taxNumber.trim() || undefined,
          address: address.trim() || undefined,
          notes: notes.trim() || undefined,
          creditLimitMinor: Math.round(creditLimitEgp * 100),
          allowCredit
        })
      });
      if (res.success) {
        onSuccess(t('success'));
        setShowEditModal(false);
        resetForm();
        loadCustomers();
        if (selectedCustomer) {
          openStatement(res.customer);
        }
      }
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCustomer || paymentAmountEgp <= 0) return;
    try {
      const res = await apiFetch(`/api/v1/customers/${selectedCustomer.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amountMinor: Math.round(paymentAmountEgp * 100),
          paymentMethodId,
          referenceNumber: paymentRef.trim() || undefined,
          notes: paymentNotes.trim() || undefined,
          userId: currentUser.id
        })
      });
      if (res.success) {
        onSuccess(t('paymentSuccess'));
        setShowPaymentModal(false);
        setPaymentAmountEgp(0);
        setPaymentRef('');
        setPaymentNotes('');
        loadCustomers();
        openStatement(selectedCustomer);
      }
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function handleAdjustBalance(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCustomer || adjustAmountEgp <= 0) return;
    try {
      const res = await apiFetch(`/api/v1/customers/${selectedCustomer.id}/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          amountMinor: Math.round(adjustAmountEgp * 100),
          direction: adjustDirection,
          notes: adjustNotes.trim() || undefined,
          userId: currentUser.id
        })
      });
      if (res.success) {
        onSuccess(t('success'));
        setShowAdjustModal(false);
        setAdjustAmountEgp(0);
        setAdjustNotes('');
        loadCustomers();
        openStatement(selectedCustomer);
      }
    } catch (err) {
      onError((err as Error).message);
    }
  }

  function resetForm() {
    setName('');
    setPhone('');
    setEmail('');
    setTaxNumber('');
    setAddress('');
    setNotes('');
    setCreditLimitEgp(0);
    setAllowCredit(true);
  }

  function formatMoney(minor: number): string {
    return (minor / 100).toFixed(2);
  }

  return (
    <div className="customers-admin" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Top Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <div>
          <h2>👥 {t('customersTitle')}</h2>
          <p style={{ color: '#94a3b8', fontSize: '0.9rem', margin: 0 }}>{t('customersSubtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            className="btn btn-primary"
            onClick={() => { resetForm(); setShowAddModal(true); }}
            id="btn-add-customer"
          >
            + {t('addCustomer')}
          </button>
        </div>
      </div>

      {/* Main Content: Split List and Statement view */}
      <div style={{ display: 'grid', gridTemplateColumns: selectedCustomer ? '1fr 1.2fr' : '1fr', gap: '16px' }}>
        {/* Customer Directory */}
        <div className="card">
          <div style={{ marginBottom: '12px' }}>
            <input
              type="text"
              className="form-control"
              placeholder={t('searchCustomer')}
              value={search}
              onChange={e => setSearch(e.target.value)}
              id="input-search-customers"
            />
          </div>

          <table className="data-table" style={{ width: '100%', textAlign: 'start' }}>
            <thead>
              <tr>
                <th>{t('customerName')}</th>
                <th>{t('phone')}</th>
                <th>{t('currentBalance')}</th>
                <th>{t('creditLimit')}</th>
                <th>{t('actions')}</th>
              </tr>
            </thead>
            <tbody>
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', color: '#94a3b8', padding: '24px' }}>
                    {loading ? t('loading') : t('noCustomersFound')}
                  </td>
                </tr>
              ) : (
                customers.map(c => {
                  const isOwing = c.current_balance > 0;
                  const isSelected = selectedCustomer?.id === c.id;
                  return (
                    <tr
                      key={c.id}
                      style={{
                        background: isSelected ? 'rgba(56, 189, 248, 0.1)' : undefined,
                        cursor: 'pointer'
                      }}
                      onClick={() => openStatement(c)}
                    >
                      <td>
                        <strong>{c.name}</strong>
                        {c.allow_credit === 0 && (
                          <span className="badge badge-warning" style={{ marginInlineStart: '6px', fontSize: '0.7rem' }}>
                            آجل معطل
                          </span>
                        )}
                      </td>
                      <td><code>{c.phone || '-'}</code></td>
                      <td style={{
                        fontWeight: 'bold',
                        color: isOwing ? '#f87171' : c.current_balance < 0 ? '#38bdf8' : '#34d399'
                      }}>
                        {formatMoney(c.current_balance)} {t('egp')}
                      </td>
                      <td>{formatMoney(c.credit_limit)} {t('egp')}</td>
                      <td>
                        <button
                          className="btn btn-sm btn-secondary"
                          onClick={(e) => { e.stopPropagation(); openEdit(c); }}
                          style={{ marginInlineEnd: '4px' }}
                        >
                          ✏️
                        </button>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={(e) => { e.stopPropagation(); openStatement(c); }}
                        >
                          📋 {t('customerLedger')}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Selected Customer Statement / Ledger Pane */}
        {selectedCustomer && (
          <div className="card" style={{ border: '1px solid #38bdf8' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <div>
                <h3 style={{ margin: 0, color: '#38bdf8' }}>📋 {selectedCustomer.name}</h3>
                <small style={{ color: '#94a3b8' }}>
                  {selectedCustomer.phone ? `📱 ${selectedCustomer.phone}` : ''} {selectedCustomer.address ? `📍 ${selectedCustomer.address}` : ''}
                </small>
              </div>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  className="btn btn-sm btn-success"
                  onClick={() => { setPaymentAmountEgp(selectedCustomer.current_balance > 0 ? selectedCustomer.current_balance / 100 : 0); setShowPaymentModal(true); }}
                  id="btn-customer-pay-debt"
                >
                  💵 {t('recordPayment')}
                </button>
                <button
                  className="btn btn-sm btn-secondary"
                  onClick={() => setShowAdjustModal(true)}
                  id="btn-customer-adjust-debt"
                >
                  ⚖️ {t('adjustBalance')}
                </button>
                <button
                  className="btn btn-sm btn-secondary"
                  onClick={() => setSelectedCustomer(null)}
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Quick Stat Badges */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px', marginBottom: '16px' }}>
              <div style={{ background: '#0f172a', padding: '10px', borderRadius: '6px', textAlign: 'center' }}>
                <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>{t('currentBalance')}</span>
                <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: selectedCustomer.current_balance > 0 ? '#f87171' : '#34d399' }}>
                  {formatMoney(selectedCustomer.current_balance)} {t('egp')}
                </div>
              </div>
              <div style={{ background: '#0f172a', padding: '10px', borderRadius: '6px', textAlign: 'center' }}>
                <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>{t('creditLimit')}</span>
                <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: '#facc15' }}>
                  {formatMoney(selectedCustomer.credit_limit)} {t('egp')}
                </div>
              </div>
              <div style={{ background: '#0f172a', padding: '10px', borderRadius: '6px', textAlign: 'center' }}>
                <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>{t('remainingCredit')}</span>
                <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: '#38bdf8' }}>
                  {selectedCustomer.credit_limit > 0
                    ? formatMoney(Math.max(0, selectedCustomer.credit_limit - selectedCustomer.current_balance))
                    : '∞'} {t('egp')}
                </div>
              </div>
            </div>

            {/* Ledger Audit Table */}
            <h4>{t('customerLedger')}</h4>
            <div style={{ maxHeight: '420px', overflowY: 'auto' }}>
              <table className="data-table" style={{ width: '100%', textAlign: 'start' }}>
                <thead>
                  <tr>
                    <th>{t('statementDate')}</th>
                    <th>{t('movementType')}</th>
                    <th>{t('price')}</th>
                    <th>{t('balanceAfter')}</th>
                    <th>{t('notes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {statementLedger.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: '#94a3b8', padding: '16px' }}>
                        {statementLoading ? t('loading') : t('noLedgerEntries')}
                      </td>
                    </tr>
                  ) : (
                    statementLedger.map(item => {
                      const isDebit = item.direction === 'DEBIT';
                      return (
                        <tr key={item.id}>
                          <td style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
                            {item.created_at.slice(0, 19).replace('T', ' ')}
                          </td>
                          <td>
                            <span className={`badge ${isDebit ? 'badge-danger' : 'badge-success'}`}>
                              {item.entry_type === 'SALE_CHARGE'
                                ? t('entryDebit')
                                : item.entry_type === 'PAYMENT'
                                ? t('entryCredit')
                                : item.entry_type === 'RETURN_CREDIT'
                                ? t('entryReturn')
                                : t('entryAdjust')}
                            </span>
                          </td>
                          <td style={{ fontWeight: 'bold', color: isDebit ? '#f87171' : '#34d399' }}>
                            {isDebit ? '+' : '-'}{formatMoney(item.amount)} {t('egp')}
                          </td>
                          <td style={{ fontWeight: 'bold' }}>
                            {formatMoney(item.balance_after)} {t('egp')}
                          </td>
                          <td style={{ fontSize: '0.85rem' }}>{item.notes || '-'}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* MODAL: ADD CUSTOMER */}
      {showAddModal && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>👥 {t('addCustomer')}</h3>
            <form onSubmit={handleCreateCustomer}>
              <div className="form-group">
                <label>{t('customerName')} *</label>
                <input
                  type="text"
                  className="form-control"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="e.g. Mahmoud Mostafa"
                />
              </div>
              <div className="form-group">
                <label>{t('phone')}</label>
                <input
                  type="text"
                  className="form-control"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="010XXXXXXXX"
                />
              </div>
              <div className="form-group">
                <label>{t('creditLimit')}</label>
                <input
                  type="number"
                  step="10"
                  min="0"
                  className="form-control"
                  value={creditLimitEgp}
                  onChange={e => setCreditLimitEgp(parseFloat(e.target.value) || 0)}
                />
              </div>
              <div className="form-group">
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={allowCredit}
                    onChange={e => setAllowCredit(e.target.checked)}
                  />
                  <span>{t('allowCredit')}</span>
                </label>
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
              <div className="form-group">
                <label>{t('notes')}</label>
                <input
                  type="text"
                  className="form-control"
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                />
              </div>
              <div className="modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowAddModal(false)}>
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

      {/* MODAL: EDIT CUSTOMER */}
      {showEditModal && selectedCustomer && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>✏️ {t('editCustomer')}</h3>
            <form onSubmit={handleUpdateCustomer}>
              <div className="form-group">
                <label>{t('customerName')} *</label>
                <input
                  type="text"
                  className="form-control"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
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
                <label>{t('creditLimit')}</label>
                <input
                  type="number"
                  step="10"
                  min="0"
                  className="form-control"
                  value={creditLimitEgp}
                  onChange={e => setCreditLimitEgp(parseFloat(e.target.value) || 0)}
                />
              </div>
              <div className="form-group">
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={allowCredit}
                    onChange={e => setAllowCredit(e.target.checked)}
                  />
                  <span>{t('allowCredit')}</span>
                </label>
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
              <div className="form-group">
                <label>{t('notes')}</label>
                <input
                  type="text"
                  className="form-control"
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                />
              </div>
              <div className="modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowEditModal(false)}>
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

      {/* MODAL: RECORD DEBT PAYMENT */}
      {showPaymentModal && selectedCustomer && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>💵 {t('recordPayment')} — {selectedCustomer.name}</h3>
            <form onSubmit={handleRecordPayment}>
              <div className="form-group">
                <label>{t('currentBalance')}</label>
                <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: '#f87171' }}>
                  {formatMoney(selectedCustomer.current_balance)} {t('egp')}
                </div>
              </div>
              <div className="form-group">
                <label>{t('paymentAmount')} *</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  className="form-control"
                  required
                  value={paymentAmountEgp}
                  onChange={e => setPaymentAmountEgp(parseFloat(e.target.value) || 0)}
                  autoFocus
                />
              </div>
              <div className="form-group">
                <label>{t('paymentMethod')}</label>
                <select
                  className="form-control"
                  value={paymentMethodId}
                  onChange={e => setPaymentMethodId(e.target.value)}
                >
                  <option value="pm_cash">💵 {t('cash')}</option>
                  <option value="pm_card">💳 {t('card')}</option>
                </select>
              </div>
              <div className="form-group">
                <label>رقم الإيصال / المرجع (اختياري)</label>
                <input
                  type="text"
                  className="form-control"
                  value={paymentRef}
                  onChange={e => setPaymentRef(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label>{t('notes')}</label>
                <input
                  type="text"
                  className="form-control"
                  value={paymentNotes}
                  onChange={e => setPaymentNotes(e.target.value)}
                />
              </div>
              <div className="modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowPaymentModal(false)}>
                  {t('cancel')}
                </button>
                <button type="submit" className="btn btn-success" disabled={paymentAmountEgp <= 0}>
                  ✓ {t('confirm')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADJUST BALANCE */}
      {showAdjustModal && selectedCustomer && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>⚖️ {t('adjustBalance')} — {selectedCustomer.name}</h3>
            <form onSubmit={handleAdjustBalance}>
              <div className="form-group">
                <label>{t('currentBalance')}</label>
                <div>{formatMoney(selectedCustomer.current_balance)} {t('egp')}</div>
              </div>
              <div className="form-group">
                <label>{t('movementType')}</label>
                <select
                  className="form-control"
                  value={adjustDirection}
                  onChange={e => setAdjustDirection(e.target.value as any)}
                >
                  <option value="DEBIT">زيادة مديونية العميل (مدين +)</option>
                  <option value="CREDIT">خصم / إنقاص مديونية العميل (دائن -)</option>
                </select>
              </div>
              <div className="form-group">
                <label>مبلغ التسوية (ج.م) *</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  className="form-control"
                  required
                  value={adjustAmountEgp}
                  onChange={e => setAdjustAmountEgp(parseFloat(e.target.value) || 0)}
                />
              </div>
              <div className="form-group">
                <label>{t('notes')} *</label>
                <input
                  type="text"
                  className="form-control"
                  required
                  placeholder="سبب التسوية الإدارية"
                  value={adjustNotes}
                  onChange={e => setAdjustNotes(e.target.value)}
                />
              </div>
              <div className="modal-actions" style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowAdjustModal(false)}>
                  {t('cancel')}
                </button>
                <button type="submit" className="btn btn-primary" disabled={adjustAmountEgp <= 0}>
                  {t('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
