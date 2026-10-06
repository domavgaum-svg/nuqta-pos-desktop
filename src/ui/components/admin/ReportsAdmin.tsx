import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from '../../i18n/useTranslation';
import { TranslationKey } from '../../i18n/translations';

export interface ReportsAdminProps {
  apiBase?: string;
  sessionToken?: string;
  apiFetch?: (path: string, options?: any) => Promise<any>;
  t?: (key: TranslationKey) => string;
  lang?: 'ar' | 'en';
  onError?: (msg: string) => void;
  onSuccess?: (msg: string) => void;
}

type ReportTab =
  | 'sales-period'
  | 'payment-methods'
  | 'cashier-sales'
  | 'shifts'
  | 'inventory'
  | 'tax-summary'
  | 'gross-profit';

export function ReportsAdmin({
  apiBase = '',
  sessionToken = '',
  apiFetch,
  t: propT,
  lang: propLang,
  onError,
  onSuccess
}: ReportsAdminProps) {
  const hookTranslation = useTranslation();
  const t = propT || hookTranslation.t;
  const language = propLang || hookTranslation.language;
  const isRtl = language === 'ar';

  const [activeTab, setActiveTab] = useState<ReportTab>('sales-period');
  const [loading, setLoading] = useState<boolean>(false);

  // Date filters
  const getTodayStr = () => new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState<string>(getTodayStr());
  const [endDate, setEndDate] = useState<string>(getTodayStr());
  const [branchId, setBranchId] = useState<string>('');
  const [lowStockOnly, setLowStockOnly] = useState<boolean>(false);

  // Report Data States
  const [salesReport, setSalesReport] = useState<any>(null);
  const [paymentsReport, setPaymentsReport] = useState<any>(null);
  const [cashierReport, setCashierReport] = useState<any>(null);
  const [shiftsReport, setShiftsReport] = useState<any[]>([]);
  const [inventoryReport, setInventoryReport] = useState<any>(null);
  const [taxReport, setTaxReport] = useState<any>(null);
  const [grossProfitReport, setGrossProfitReport] = useState<any>(null);

  // Shift Detail Modal State
  const [selectedShiftDetail, setSelectedShiftDetail] = useState<any>(null);
  const [loadingShiftDetail, setLoadingShiftDetail] = useState<boolean>(false);

  // Unified fetch helper
  const doFetch = useCallback(
    async (path: string, options: any = {}) => {
      if (apiFetch) {
        return apiFetch(path, options);
      }
      const url = `${apiBase}${path}`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {})
      };
      const res = await fetch(url, { ...options, headers });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.message || `HTTP ${res.status}: ${res.statusText}`);
      }
      return res.json();
    },
    [apiBase, sessionToken, apiFetch]
  );

  // Date range presets
  const applyPreset = (preset: 'today' | 'yesterday' | 'last7' | 'month') => {
    const now = new Date();
    if (preset === 'today') {
      const d = now.toISOString().slice(0, 10);
      setStartDate(d);
      setEndDate(d);
    } else if (preset === 'yesterday') {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      const d = y.toISOString().slice(0, 10);
      setStartDate(d);
      setEndDate(d);
    } else if (preset === 'last7') {
      const past = new Date(now);
      past.setDate(past.getDate() - 6);
      setStartDate(past.toISOString().slice(0, 10));
      setEndDate(now.toISOString().slice(0, 10));
    } else if (preset === 'month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
      setStartDate(start);
      setEndDate(now.toISOString().slice(0, 10));
    }
  };

  // Fetch report data
  const loadActiveReport = useCallback(async () => {
    setLoading(true);
    try {
      const qParams = new URLSearchParams();
      if (startDate) qParams.append('startDate', startDate);
      if (endDate) qParams.append('endDate', endDate);
      if (branchId) qParams.append('branchId', branchId);

      if (activeTab === 'sales-period') {
        const data = await doFetch(`/api/v1/reports/sales-summary?${qParams.toString()}`);
        setSalesReport(data.report);
      } else if (activeTab === 'payment-methods') {
        const data = await doFetch(`/api/v1/reports/payment-methods?${qParams.toString()}`);
        setPaymentsReport(data.report);
      } else if (activeTab === 'cashier-sales') {
        const data = await doFetch(`/api/v1/reports/cashier-sales?${qParams.toString()}`);
        setCashierReport(data.report);
      } else if (activeTab === 'shifts') {
        const data = await doFetch(`/api/v1/reports/shifts?${qParams.toString()}`);
        setShiftsReport(data.shifts || []);
      } else if (activeTab === 'inventory') {
        const invParams = new URLSearchParams();
        if (branchId) invParams.append('branchId', branchId);
        if (lowStockOnly) invParams.append('lowStockOnly', 'true');
        const data = await doFetch(`/api/v1/reports/inventory?${invParams.toString()}`);
        setInventoryReport(data.report);
      } else if (activeTab === 'tax-summary') {
        const data = await doFetch(`/api/v1/reports/tax-summary?${qParams.toString()}`);
        setTaxReport(data.report);
      } else if (activeTab === 'gross-profit') {
        const data = await doFetch(`/api/v1/reports/gross-profit?${qParams.toString()}`);
        setGrossProfitReport(data.report);
      }
    } catch (err: any) {
      if (onError) onError(err.message || 'Error loading report');
    } finally {
      setLoading(false);
    }
  }, [activeTab, startDate, endDate, branchId, lowStockOnly, doFetch, onError]);

  useEffect(() => {
    loadActiveReport();
  }, [loadActiveReport]);

  const viewShiftDetail = async (shiftId: string) => {
    setLoadingShiftDetail(true);
    try {
      const data = await doFetch(`/api/v1/reports/shifts/${shiftId}`);
      setSelectedShiftDetail(data.detail);
    } catch (err: any) {
      if (onError) onError(err.message || 'Error loading shift details');
    } finally {
      setLoadingShiftDetail(false);
    }
  };

  const formatMoney = (minorUnits: number | undefined | null) => {
    if (minorUnits === null || minorUnits === undefined) return `0.00 ${t('currencyEgp')}`;
    return `${(minorUnits / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t('currencyEgp')}`;
  };

  const formatPercent = (pct: number | undefined | null) => {
    if (pct === null || pct === undefined) return '0.0%';
    return `${pct.toFixed(1)}%`;
  };

  return (
    <div className={`reports-admin-container ${isRtl ? 'rtl' : 'ltr'}`} style={{ padding: '20px', direction: isRtl ? 'rtl' : 'ltr' }}>
      {/* Header */}
      <div style={{ marginBottom: '24px' }}>
        <h2 style={{ margin: '0 0 8px 0', fontSize: '24px', fontWeight: 'bold' }}>{t('reportsTitle')}</h2>
        <p style={{ margin: 0, color: '#64748b', fontSize: '14px' }}>{t('reportsSubtitle')}</p>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '8px', borderBottom: '2px solid #e2e8f0', marginBottom: '20px', overflowX: 'auto', paddingBottom: '4px' }}>
        {[
          { key: 'sales-period', label: t('salesPeriodTab'), icon: '📈' },
          { key: 'payment-methods', label: t('paymentMethodsReportTab'), icon: '💳' },
          { key: 'cashier-sales', label: t('cashierSalesReportTab'), icon: '👤' },
          { key: 'shifts', label: t('shiftsReportTab'), icon: '🕒' },
          { key: 'inventory', label: t('inventoryReportTab'), icon: '📦' },
          { key: 'tax-summary', label: t('taxSummaryReportTab'), icon: '🏛️' },
          { key: 'gross-profit', label: t('grossProfitReportTab'), icon: '💰' }
        ].map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key as ReportTab)}
            style={{
              padding: '10px 16px',
              border: 'none',
              background: activeTab === tab.key ? '#3b82f6' : 'transparent',
              color: activeTab === tab.key ? '#ffffff' : '#475569',
              borderRadius: '8px 8px 0 0',
              cursor: 'pointer',
              fontWeight: activeTab === tab.key ? 'bold' : 'normal',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '14px',
              transition: 'all 0.2s'
            }}
          >
            <span>{tab.icon}</span>
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {/* Filters Bar */}
      <div
        style={{
          background: '#f8fafc',
          border: '1px solid #e2e8f0',
          borderRadius: '12px',
          padding: '16px',
          marginBottom: '24px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '16px'
        }}
      >
        {activeTab !== 'inventory' ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <label style={{ fontSize: '13px', fontWeight: 600, color: '#334155' }}>{t('filterDateFrom')}:</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '14px' }}
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <label style={{ fontSize: '13px', fontWeight: 600, color: '#334155' }}>{t('filterDateTo')}:</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '14px' }}
              />
            </div>
            {/* Quick Presets */}
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                type="button"
                onClick={() => applyPreset('today')}
                style={{ padding: '4px 10px', fontSize: '12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}
              >
                {t('todayPreset')}
              </button>
              <button
                type="button"
                onClick={() => applyPreset('yesterday')}
                style={{ padding: '4px 10px', fontSize: '12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}
              >
                {t('yesterdayPreset')}
              </button>
              <button
                type="button"
                onClick={() => applyPreset('last7')}
                style={{ padding: '4px 10px', fontSize: '12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}
              >
                {t('last7DaysPreset')}
              </button>
              <button
                type="button"
                onClick={() => applyPreset('month')}
                style={{ padding: '4px 10px', fontSize: '12px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}
              >
                {t('monthToDatePreset')}
              </button>
            </div>
          </>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '14px', cursor: 'pointer', fontWeight: 600, color: '#334155' }}>
              <input
                type="checkbox"
                checked={lowStockOnly}
                onChange={(e) => setLowStockOnly(e.target.checked)}
                style={{ width: '16px', height: '16px', cursor: 'pointer' }}
              />
              <span>{t('lowStockOnlyFilter')}</span>
            </label>
          </div>
        )}

        <button
          type="button"
          onClick={loadActiveReport}
          disabled={loading}
          style={{
            marginLeft: isRtl ? '0' : 'auto',
            marginRight: isRtl ? 'auto' : '0',
            padding: '8px 16px',
            background: '#10b981',
            color: '#fff',
            border: 'none',
            borderRadius: '6px',
            cursor: 'pointer',
            fontSize: '13px',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}
        >
          <span>🔄</span>
          <span>{loading ? t('loading') : t('refreshReport')}</span>
        </button>
      </div>

      {/* Report Content Panels */}
      {loading ? (
        <div style={{ textAlign: 'center', padding: '60px 0', color: '#64748b' }}>
          <div style={{ fontSize: '32px', marginBottom: '8px' }}>⏳</div>
          <div>{t('loading')}</div>
        </div>
      ) : (
        <div>
          {/* TAB 1: Sales by Period */}
          {activeTab === 'sales-period' && salesReport && salesReport.totals && (
            <div>
              {/* KPI Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '16px', marginBottom: '24px' }}>
                <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#1e40af', fontSize: '13px', fontWeight: 600 }}>{t('grossSales')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#1e3a8a' }}>{formatMoney(salesReport.totals.grandTotalMinor)}</div>
                </div>
                <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#166534', fontSize: '13px', fontWeight: 600 }}>{t('netSales')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#14532d' }}>{formatMoney(salesReport.totals.subtotalMinor - salesReport.totals.discountTotalMinor)}</div>
                </div>
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#991b1b', fontSize: '13px', fontWeight: 600 }}>{t('totalDiscounts')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#7f1d1d' }}>{formatMoney(salesReport.totals.discountTotalMinor)}</div>
                </div>
                <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#92400e', fontSize: '13px', fontWeight: 600 }}>{t('totalTax')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#78350f' }}>{formatMoney(salesReport.totals.taxTotalMinor)}</div>
                </div>
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#475569', fontSize: '13px', fontWeight: 600 }}>{t('ticketCount')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#0f172a' }}>{salesReport.totals.transactionCount}</div>
                </div>
                <div style={{ background: '#fdf4ff', border: '1px solid #f5d0fe', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#86198f', fontSize: '13px', fontWeight: 600 }}>{t('atv')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#701a75' }}>{formatMoney(salesReport.totals.averageTransactionValueMinor)}</div>
                </div>
              </div>

              {/* Daily Breakdown Table */}
              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: isRtl ? 'right' : 'left', fontSize: '14px' }}>
                  <thead>
                    <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                      <th style={{ padding: '12px 16px' }}>{t('dateCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('ticketCount')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('grossSales')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('totalDiscounts')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('netSales')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('totalTax')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('atv')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!salesReport.daily || salesReport.daily.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'center', padding: '32px', color: '#94a3b8' }}>
                          {t('noDataForReport')}
                        </td>
                      </tr>
                    ) : (
                      salesReport.daily.map((d: any) => {
                        const netDay = d.subtotalMinor - d.discountTotalMinor;
                        const atvDay = d.transactionCount > 0 ? Math.round(d.grandTotalMinor / d.transactionCount) : 0;
                        return (
                          <tr key={d.date} style={{ borderBottom: '1px solid #f1f5f9' }}>
                            <td style={{ padding: '12px 16px', fontWeight: 600 }}>{d.date}</td>
                            <td style={{ padding: '12px 16px' }}>{d.transactionCount}</td>
                            <td style={{ padding: '12px 16px' }}>{formatMoney(d.grandTotalMinor)}</td>
                            <td style={{ padding: '12px 16px', color: '#dc2626' }}>{formatMoney(d.discountTotalMinor)}</td>
                            <td style={{ padding: '12px 16px', fontWeight: 600, color: '#16a34a' }}>{formatMoney(netDay)}</td>
                            <td style={{ padding: '12px 16px' }}>{formatMoney(d.taxTotalMinor)}</td>
                            <td style={{ padding: '12px 16px' }}>{formatMoney(atvDay)}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: Payment Methods */}
          {activeTab === 'payment-methods' && paymentsReport && (
            <div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '24px' }}>
                <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#1e40af', fontSize: '13px', fontWeight: 600 }}>{t('grossSales')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#1e3a8a' }}>{formatMoney(paymentsReport.totalInMinor)}</div>
                </div>
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#475569', fontSize: '13px', fontWeight: 600 }}>{t('netSales')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#0f172a' }}>{formatMoney(paymentsReport.netTotalMinor)}</div>
                </div>
              </div>

              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: isRtl ? 'right' : 'left', fontSize: '14px' }}>
                  <thead>
                    <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                      <th style={{ padding: '12px 16px' }}>{t('paymentMethodCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('ticketCount')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('amountCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('percentageCol')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!paymentsReport.methods || paymentsReport.methods.length === 0 ? (
                      <tr>
                        <td colSpan={4} style={{ textAlign: 'center', padding: '32px', color: '#94a3b8' }}>
                          {t('noDataForReport')}
                        </td>
                      </tr>
                    ) : (
                      paymentsReport.methods.map((m: any) => (
                        <tr key={m.paymentMethodId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '12px 16px', fontWeight: 600 }}>{m.name || m.code}</td>
                          <td style={{ padding: '12px 16px' }}>{m.transactionCount}</td>
                          <td style={{ padding: '12px 16px', fontWeight: 600, color: '#2563eb' }}>{formatMoney(m.netAmountMinor)}</td>
                          <td style={{ padding: '12px 16px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <div style={{ flex: 1, height: '8px', background: '#e2e8f0', borderRadius: '4px', overflow: 'hidden' }}>
                                <div style={{ width: `${Math.min(100, m.percentage)}%`, height: '100%', background: '#3b82f6' }} />
                              </div>
                              <span style={{ fontSize: '13px', fontWeight: 600 }}>{formatPercent(m.percentage)}</span>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: Cashier Sales */}
          {activeTab === 'cashier-sales' && cashierReport && (
            <div>
              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: isRtl ? 'right' : 'left', fontSize: '14px' }}>
                  <thead>
                    <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                      <th style={{ padding: '12px 16px' }}>{t('cashierCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('ticketCount')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('grossSales')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('totalDiscounts')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('netSales')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('totalTax')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('atv')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!cashierReport.cashiers || cashierReport.cashiers.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'center', padding: '32px', color: '#94a3b8' }}>
                          {t('noDataForReport')}
                        </td>
                      </tr>
                    ) : (
                      cashierReport.cashiers.map((c: any) => (
                        <tr key={c.userId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '12px 16px', fontWeight: 600 }}>{c.displayName || c.username}</td>
                          <td style={{ padding: '12px 16px' }}>{c.transactionCount}</td>
                          <td style={{ padding: '12px 16px' }}>{formatMoney(c.grandTotalMinor)}</td>
                          <td style={{ padding: '12px 16px', color: '#dc2626' }}>{formatMoney(c.discountTotalMinor)}</td>
                          <td style={{ padding: '12px 16px', fontWeight: 600, color: '#16a34a' }}>{formatMoney(c.subtotalMinor - c.discountTotalMinor)}</td>
                          <td style={{ padding: '12px 16px' }}>{formatMoney(c.taxTotalMinor)}</td>
                          <td style={{ padding: '12px 16px' }}>{formatMoney(c.averageTicketMinor)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: Shifts & Cash Drawer */}
          {activeTab === 'shifts' && (
            <div>
              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: isRtl ? 'right' : 'left', fontSize: '14px' }}>
                  <thead>
                    <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                      <th style={{ padding: '12px 16px' }}>{t('shiftIdCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('cashierCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('statusLabel')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('openedAtCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('closedAtCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('openingCashCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('expectedCashCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('actualCashCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('varianceCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shiftsReport.length === 0 ? (
                      <tr>
                        <td colSpan={10} style={{ textAlign: 'center', padding: '32px', color: '#94a3b8' }}>
                          {t('noDataForReport')}
                        </td>
                      </tr>
                    ) : (
                      shiftsReport.map((s: any) => {
                        const variance = s.differenceMinor ?? 0;
                        const varianceColor = variance === 0 ? '#64748b' : variance > 0 ? '#16a34a' : '#dc2626';
                        return (
                          <tr key={s.shiftId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                            <td style={{ padding: '12px 16px', fontFamily: 'monospace', fontSize: '12px' }}>{s.shiftId.slice(0, 8)}...</td>
                            <td style={{ padding: '12px 16px', fontWeight: 600 }}>{s.cashierName}</td>
                            <td style={{ padding: '12px 16px' }}>
                              <span
                                style={{
                                  padding: '2px 8px',
                                  borderRadius: '4px',
                                  fontSize: '12px',
                                  fontWeight: 600,
                                  background: s.status === 'OPEN' ? '#dbeafe' : '#f1f5f9',
                                  color: s.status === 'OPEN' ? '#1e40af' : '#475569'
                                }}
                              >
                                {s.status === 'OPEN' ? t('openShiftStatus') : t('closedShiftStatus')}
                              </span>
                            </td>
                            <td style={{ padding: '12px 16px', fontSize: '13px' }}>{new Date(s.openedAt).toLocaleString()}</td>
                            <td style={{ padding: '12px 16px', fontSize: '13px' }}>{s.closedAt ? new Date(s.closedAt).toLocaleString() : '—'}</td>
                            <td style={{ padding: '12px 16px' }}>{formatMoney(s.openingCashMinor)}</td>
                            <td style={{ padding: '12px 16px' }}>{formatMoney(s.expectedCashMinor)}</td>
                            <td style={{ padding: '12px 16px' }}>{formatMoney(s.actualCashMinor)}</td>
                            <td style={{ padding: '12px 16px', fontWeight: 'bold', color: varianceColor }}>
                              {s.status === 'CLOSED' ? formatMoney(variance) : '—'}
                            </td>
                            <td style={{ padding: '12px 16px' }}>
                              <button
                                type="button"
                                onClick={() => viewShiftDetail(s.shiftId)}
                                style={{
                                  padding: '4px 10px',
                                  borderRadius: '6px',
                                  border: '1px solid #3b82f6',
                                  background: '#eff6ff',
                                  color: '#1d4ed8',
                                  fontSize: '12px',
                                  fontWeight: 600,
                                  cursor: 'pointer'
                                }}
                              >
                                {t('viewDetails')}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: Inventory & Low Stock */}
          {activeTab === 'inventory' && inventoryReport && (
            <div>
              {/* Valuation & Item Stats */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '24px' }}>
                <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#166534', fontSize: '13px', fontWeight: 600 }}>{t('totalStockValue')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#14532d' }}>{formatMoney(inventoryReport.summary?.totalValuationMinor)}</div>
                </div>
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#475569', fontSize: '13px', fontWeight: 600 }}>{t('totalItemsCount')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#0f172a' }}>{inventoryReport.summary?.totalItems}</div>
                </div>
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#991b1b', fontSize: '13px', fontWeight: 600 }}>{t('lowStockCount')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#7f1d1d' }}>{inventoryReport.summary?.lowStockCount}</div>
                </div>
              </div>

              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: isRtl ? 'right' : 'left', fontSize: '14px' }}>
                  <thead>
                    <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                      <th style={{ padding: '12px 16px' }}>{t('productSkuCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('productNameCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('categoryCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('currentStockCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('unitWacCostCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('totalStockValue')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!inventoryReport.items || inventoryReport.items.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', padding: '32px', color: '#94a3b8' }}>
                          {t('noDataForReport')}
                        </td>
                      </tr>
                    ) : (
                      inventoryReport.items.map((item: any) => {
                        const isLow = item.isLowStock;
                        return (
                          <tr key={item.variantId} style={{ borderBottom: '1px solid #f1f5f9', background: isLow ? '#fff1f2' : 'inherit' }}>
                            <td style={{ padding: '12px 16px', fontFamily: 'monospace' }}>{item.sku || '—'}</td>
                            <td style={{ padding: '12px 16px', fontWeight: 600 }}>{item.productName}</td>
                            <td style={{ padding: '12px 16px', color: '#64748b' }}>{item.categoryName || '—'}</td>
                            <td style={{ padding: '12px 16px', fontWeight: 'bold', color: isLow ? '#e11d48' : '#0f172a' }}>
                              {item.quantityDisplay}
                              {isLow && <span style={{ marginLeft: '6px', fontSize: '11px', background: '#ffe4e6', color: '#e11d48', padding: '2px 6px', borderRadius: '4px' }}>⚠️</span>}
                            </td>
                            <td style={{ padding: '12px 16px' }}>{formatMoney(item.averageUnitCostMinor)}</td>
                            <td style={{ padding: '12px 16px', fontWeight: 600 }}>{formatMoney(item.totalValuationMinor)}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 6: Tax Summary */}
          {activeTab === 'tax-summary' && taxReport && (
            <div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '24px' }}>
                <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#166534', fontSize: '13px', fontWeight: 600 }}>{t('taxableSalesCol')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#14532d' }}>{formatMoney(taxReport.overall?.totalTaxableBaseMinor)}</div>
                </div>
                <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#92400e', fontSize: '13px', fontWeight: 600 }}>{t('totalTax')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#78350f' }}>{formatMoney(taxReport.overall?.totalTaxAmountMinor)}</div>
                </div>
                <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#1e40af', fontSize: '13px', fontWeight: 600 }}>{t('grossSales')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#1e3a8a' }}>{formatMoney(taxReport.overall?.netTaxTotalMinor)}</div>
                </div>
              </div>

              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: isRtl ? 'right' : 'left', fontSize: '14px' }}>
                  <thead>
                    <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                      <th style={{ padding: '12px 16px' }}>{t('taxRateCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('taxableSalesCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('taxCollectedCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('grossSales')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!taxReport.taxes || taxReport.taxes.length === 0 ? (
                      <tr>
                        <td colSpan={4} style={{ textAlign: 'center', padding: '32px', color: '#94a3b8' }}>
                          {t('noDataForReport')}
                        </td>
                      </tr>
                    ) : (
                      taxReport.taxes.map((r: any) => (
                        <tr key={r.taxCode} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '12px 16px', fontWeight: 600 }}>{r.ratePercent}%</td>
                          <td style={{ padding: '12px 16px' }}>{formatMoney(r.saleTaxBaseMinor)}</td>
                          <td style={{ padding: '12px 16px', fontWeight: 600, color: '#b45309' }}>{formatMoney(r.saleTaxAmountMinor)}</td>
                          <td style={{ padding: '12px 16px' }}>{formatMoney(r.saleTaxBaseMinor + r.saleTaxAmountMinor)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 7: Gross Profit (WAC) */}
          {activeTab === 'gross-profit' && grossProfitReport && (
            <div>
              {/* Summary Profit Metrics */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '24px' }}>
                <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#1e40af', fontSize: '13px', fontWeight: 600 }}>{t('netSales')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#1e3a8a' }}>{formatMoney(grossProfitReport.overall?.netRevenueMinor)}</div>
                </div>
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#991b1b', fontSize: '13px', fontWeight: 600 }}>{t('totalCogs')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#7f1d1d' }}>{formatMoney(grossProfitReport.overall?.totalCogsMinor)}</div>
                </div>
                <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#166534', fontSize: '13px', fontWeight: 600 }}>{t('grossProfit')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#14532d' }}>{formatMoney(grossProfitReport.overall?.grossProfitMinor)}</div>
                </div>
                <div style={{ background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ color: '#6b21a8', fontSize: '13px', fontWeight: 600 }}>{t('profitMargin')}</div>
                  <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: '#581c87' }}>{formatPercent(grossProfitReport.overall?.marginPercent)}</div>
                </div>
              </div>

              {/* Items Gross Profit Table */}
              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: isRtl ? 'right' : 'left', fontSize: '14px' }}>
                  <thead>
                    <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                      <th style={{ padding: '12px 16px' }}>{t('productSkuCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('productNameCol')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('netSales')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('totalCogs')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('grossProfit')}</th>
                      <th style={{ padding: '12px 16px' }}>{t('profitMargin')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!grossProfitReport.items || grossProfitReport.items.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', padding: '32px', color: '#94a3b8' }}>
                          {t('noDataForReport')}
                        </td>
                      </tr>
                    ) : (
                      grossProfitReport.items.map((item: any) => (
                        <tr key={item.sku || item.variantId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '12px 16px', fontFamily: 'monospace' }}>{item.sku || '—'}</td>
                          <td style={{ padding: '12px 16px', fontWeight: 600 }}>{item.productName}</td>
                          <td style={{ padding: '12px 16px' }}>{formatMoney(item.netRevenueMinor)}</td>
                          <td style={{ padding: '12px 16px', color: '#dc2626' }}>{formatMoney(item.cogsMinor)}</td>
                          <td style={{ padding: '12px 16px', fontWeight: 600, color: '#16a34a' }}>{formatMoney(item.grossProfitMinor)}</td>
                          <td style={{ padding: '12px 16px', fontWeight: 600 }}>{formatPercent(item.marginPercent)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Shift Detail Modal */}
      {selectedShiftDetail && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000
          }}
        >
          <div
            style={{
              background: '#fff',
              borderRadius: '12px',
              padding: '24px',
              maxWidth: '700px',
              width: '90%',
              maxHeight: '90vh',
              overflowY: 'auto',
              direction: isRtl ? 'rtl' : 'ltr'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 'bold' }}>{t('viewDetails')}</h3>
              <button
                type="button"
                onClick={() => setSelectedShiftDetail(null)}
                style={{ border: 'none', background: 'transparent', fontSize: '18px', cursor: 'pointer', color: '#64748b' }}
              >
                ✕
              </button>
            </div>

            {/* Shift Summary Box */}
            <div style={{ background: '#f8fafc', padding: '16px', borderRadius: '8px', marginBottom: '20px', fontSize: '14px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px' }}>
                <div>
                  <strong>{t('cashierCol')}:</strong> {selectedShiftDetail.shift?.cashierName}
                </div>
                <div>
                  <strong>{t('statusLabel')}:</strong> {selectedShiftDetail.shift?.status === 'OPEN' ? t('openShiftStatus') : t('closedShiftStatus')}
                </div>
                <div>
                  <strong>{t('openingCashCol')}:</strong> {formatMoney(selectedShiftDetail.shift?.openingCashMinor)}
                </div>
                <div>
                  <strong>{t('expectedCashCol')}:</strong> {formatMoney(selectedShiftDetail.shift?.expectedCashMinor)}
                </div>
                <div>
                  <strong>{t('actualCashCol')}:</strong> {formatMoney(selectedShiftDetail.shift?.actualCashMinor)}
                </div>
                <div>
                  <strong>{t('varianceCol')}:</strong>{' '}
                  <span
                    style={{
                      fontWeight: 'bold',
                      color:
                        (selectedShiftDetail.shift?.differenceMinor ?? 0) === 0
                          ? '#64748b'
                          : (selectedShiftDetail.shift?.differenceMinor ?? 0) > 0
                          ? '#16a34a'
                          : '#dc2626'
                    }}
                  >
                    {formatMoney(selectedShiftDetail.shift?.differenceMinor)}
                  </span>
                </div>
              </div>
            </div>

            {/* Cash Movements Table */}
            <h4 style={{ margin: '0 0 12px 0', fontSize: '16px', fontWeight: 600 }}>{t('drawerMovements')}</h4>
            <div style={{ border: '1px solid #e2e8f0', borderRadius: '8px', overflow: 'hidden' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: isRtl ? 'right' : 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1' }}>
                    <th style={{ padding: '8px 12px' }}>{t('dateCol')}</th>
                    <th style={{ padding: '8px 12px' }}>{t('drawerMovementType')}</th>
                    <th style={{ padding: '8px 12px' }}>{t('amountCol')}</th>
                    <th style={{ padding: '8px 12px' }}>{t('drawerMovementReason')}</th>
                  </tr>
                </thead>
                <tbody>
                  {!selectedShiftDetail.movements || selectedShiftDetail.movements.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ textAlign: 'center', padding: '16px', color: '#94a3b8' }}>
                        {t('noDataForReport')}
                      </td>
                    </tr>
                  ) : (
                    selectedShiftDetail.movements.map((m: any) => (
                      <tr key={m.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '8px 12px' }}>{new Date(m.createdAt).toLocaleTimeString()}</td>
                        <td style={{ padding: '8px 12px', fontWeight: 600 }}>{m.movementType}</td>
                        <td
                          style={{
                            padding: '8px 12px',
                            fontWeight: 'bold',
                            color: m.movementType === 'REFUND' || m.movementType === 'CASH_OUT' || m.movementType === 'EXPENSE' ? '#dc2626' : '#16a34a'
                          }}
                        >
                          {formatMoney(m.amountMinor)}
                        </td>
                        <td style={{ padding: '8px 12px', color: '#64748b' }}>{m.notes || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div style={{ marginTop: '20px', textAlign: isRtl ? 'left' : 'right' }}>
              <button
                type="button"
                onClick={() => setSelectedShiftDetail(null)}
                style={{
                  padding: '8px 20px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  background: '#f8fafc',
                  cursor: 'pointer',
                  fontWeight: 600
                }}
              >
                {t('close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
