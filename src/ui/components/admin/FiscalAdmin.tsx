import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from '../../i18n/useTranslation';
import { TranslationKey } from '../../i18n/translations';

export interface FiscalAdminProps {
  apiBase?: string;
  sessionToken?: string;
  apiFetch?: (path: string, options?: any) => Promise<any>;
  t?: (key: TranslationKey) => string;
  lang?: 'ar' | 'en';
  onError?: (msg: string) => void;
  onSuccess?: (msg: string) => void;
}

type FiscalTab = 'queue' | 'documents' | 'settings';

export function FiscalAdmin({
  apiBase = '',
  sessionToken = '',
  apiFetch,
  t: propT,
  lang: propLang,
  onError,
  onSuccess
}: FiscalAdminProps) {
  const hookTranslation = useTranslation();
  const t = propT || hookTranslation.t;
  const language = propLang || hookTranslation.language;
  const isRtl = language === 'ar';

  const [activeTab, setActiveTab] = useState<FiscalTab>('queue');
  const [loading, setLoading] = useState<boolean>(false);
  const [processingQueue, setProcessingQueue] = useState<boolean>(false);

  // Queue Stats State
  const [queueStats, setQueueStats] = useState<{
    pendingCount: number;
    processingCount: number;
    succeededCount: number;
    failedCount: number;
    totalDocuments: number;
    lastProcessedAt: string | null;
  }>({
    pendingCount: 0,
    processingCount: 0,
    succeededCount: 0,
    failedCount: 0,
    totalDocuments: 0,
    lastProcessedAt: null
  });

  // Documents List State
  const [documents, setDocuments] = useState<any[]>([]);
  const [totalDocs, setTotalDocs] = useState<number>(0);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Document Details Modal State
  const [selectedDocDetails, setSelectedDocDetails] = useState<any>(null);
  const [loadingDetails, setLoadingDetails] = useState<boolean>(false);

  // Settings State
  const [fiscalConfig, setFiscalConfig] = useState<{
    authorityType: 'MOCK' | 'ETA' | 'ZATCA';
    environment: 'MOCK' | 'SANDBOX' | 'PRODUCTION';
    fiscalMode: 'OFF' | 'E_RECEIPT' | 'E_INVOICE';
    taxpayerRin: string;
    branchCode: string;
    posSerialNumber: string;
    clientId: string;
    clientSecret: string;
    apiBaseUrl: string;
    maxRetries: number;
    retryIntervalSeconds: number;
    isEnabled: boolean;
  }>({
    authorityType: 'MOCK',
    environment: 'MOCK',
    fiscalMode: 'OFF',
    taxpayerRin: '',
    branchCode: '',
    posSerialNumber: '',
    clientId: '',
    clientSecret: '',
    apiBaseUrl: '',
    maxRetries: 5,
    retryIntervalSeconds: 60,
    isEnabled: true
  });
  const [savingSettings, setSavingSettings] = useState<boolean>(false);

  // Fetch Wrapper
  const fetchWithAuth = useCallback(
    async (path: string, options: any = {}) => {
      if (apiFetch) return apiFetch(path, options);
      const url = `${apiBase}${path}`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      };
      if (sessionToken) {
        headers['x-session-token'] = sessionToken;
        headers['Authorization'] = `Bearer ${sessionToken}`;
      }
      const res = await fetch(url, { ...options, headers });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.message || errorData.error?.message || `HTTP ${res.status}`);
      }
      return res.json();
    },
    [apiBase, sessionToken, apiFetch]
  );

  // Load Queue Stats
  const loadQueueStats = useCallback(async () => {
    try {
      const data = await fetchWithAuth('/api/v1/fiscal/queue');
      if (data.stats) {
        setQueueStats(data.stats);
      }
    } catch (err: any) {
      onError?.(err.message || 'Failed to load fiscal queue stats');
    }
  }, [fetchWithAuth, onError]);

  // Load Documents List
  const loadDocuments = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      params.set('limit', '50');

      const data = await fetchWithAuth(`/api/v1/fiscal/documents?${params.toString()}`);
      if (data.documents) {
        setDocuments(data.documents);
        setTotalDocs(data.total || data.documents.length);
      }
    } catch (err: any) {
      onError?.(err.message || 'Failed to load fiscal documents');
    } finally {
      setLoading(false);
    }
  }, [fetchWithAuth, statusFilter, onError]);

  // Load Fiscal Config
  const loadConfig = useCallback(async () => {
    try {
      const data = await fetchWithAuth('/api/v1/fiscal/config');
      if (data.config) {
        setFiscalConfig({
          authorityType: data.config.authorityType || 'MOCK',
          environment: data.config.environment || 'MOCK',
          fiscalMode: data.fiscalMode || 'OFF',
          taxpayerRin: data.config.taxpayerRin || '',
          branchCode: data.config.branchCode || '',
          posSerialNumber: data.config.posSerialNumber || '',
          clientId: data.config.clientId || '',
          clientSecret: data.config.clientSecret || '',
          apiBaseUrl: data.config.apiBaseUrl || '',
          maxRetries: data.config.maxRetries || 5,
          retryIntervalSeconds: data.config.retryIntervalSeconds || 60,
          isEnabled: data.config.isEnabled ?? true
        });
      }
    } catch (err: any) {
      onError?.(err.message || 'Failed to load fiscal configuration');
    }
  }, [fetchWithAuth, onError]);

  useEffect(() => {
    loadQueueStats();
    loadConfig();
    if (activeTab === 'documents') {
      loadDocuments();
    }
  }, [activeTab, loadQueueStats, loadConfig, loadDocuments]);

  // Trigger Outbox Processing
  const handleProcessQueue = async () => {
    try {
      setProcessingQueue(true);
      const data = await fetchWithAuth('/api/v1/fiscal/process', {
        method: 'POST',
        body: JSON.stringify({ batchSize: 20 })
      });
      if (data.success) {
        onSuccess?.(t('queueProcessedSuccess'));
        await loadQueueStats();
        if (activeTab === 'documents') await loadDocuments();
      }
    } catch (err: any) {
      onError?.(err.message || 'Failed to process fiscal queue');
    } finally {
      setProcessingQueue(false);
    }
  };

  // Retry Failed Document
  const handleRetryDoc = async (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      const data = await fetchWithAuth(`/api/v1/fiscal/retry/${id}`, { method: 'POST' });
      if (data.success) {
        onSuccess?.(data.message || 'Document reset and queued for retry');
        await loadQueueStats();
        await loadDocuments();
        if (selectedDocDetails?.document.id === id) {
          loadDocDetails(id);
        }
      } else {
        onError?.(data.message || 'Failed to retry document');
      }
    } catch (err: any) {
      onError?.(err.message || 'Failed to retry document');
    }
  };

  // View Document Details
  const loadDocDetails = async (id: string) => {
    try {
      setLoadingDetails(true);
      const data = await fetchWithAuth(`/api/v1/fiscal/documents/${id}`);
      if (data.details) {
        setSelectedDocDetails(data.details);
      }
    } catch (err: any) {
      onError?.(err.message || 'Failed to load document details');
    } finally {
      setLoadingDetails(false);
    }
  };

  // Save Settings
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSavingSettings(true);
      const body = {
        fiscalMode: fiscalConfig.fiscalMode,
        dto: {
          authorityType: fiscalConfig.authorityType,
          environment: fiscalConfig.environment,
          isEnabled: fiscalConfig.isEnabled,
          taxpayerRin: fiscalConfig.taxpayerRin || null,
          branchCode: fiscalConfig.branchCode || null,
          posSerialNumber: fiscalConfig.posSerialNumber || null,
          clientId: fiscalConfig.clientId || null,
          clientSecret: fiscalConfig.clientSecret || null,
          apiBaseUrl: fiscalConfig.apiBaseUrl || null,
          maxRetries: Number(fiscalConfig.maxRetries),
          retryIntervalSeconds: Number(fiscalConfig.retryIntervalSeconds)
        }
      };

      const data = await fetchWithAuth('/api/v1/fiscal/config', {
        method: 'PUT',
        body: JSON.stringify(body)
      });

      if (data.success) {
        onSuccess?.(t('configSavedSuccess'));
        await loadConfig();
      }
    } catch (err: any) {
      onError?.(err.message || 'Failed to save fiscal settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const getStatusBadgeClass = (status: string) => {
    switch (status) {
      case 'ACCEPTED':
      case 'SUCCEEDED':
        return 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30';
      case 'PROCESSING':
      case 'SUBMITTED':
        return 'bg-blue-500/20 text-blue-400 border-blue-500/30';
      case 'PENDING':
        return 'bg-amber-500/20 text-amber-400 border-amber-500/30';
      case 'REJECTED':
      case 'FAILED':
        return 'bg-rose-500/20 text-rose-400 border-rose-500/30';
      default:
        return 'bg-slate-500/20 text-slate-400 border-slate-500/30';
    }
  };

  return (
    <div className={`p-6 max-w-7xl mx-auto space-y-6 text-slate-100 ${isRtl ? 'rtl' : 'ltr'}`}>
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/60 p-6 rounded-2xl border border-slate-800 backdrop-blur-xl shadow-xl">
        <div>
          <div className="flex items-center gap-3">
            <span className="text-3xl">🏛️</span>
            <div>
              <h1 className="text-2xl font-bold bg-gradient-to-r from-teal-400 to-indigo-400 bg-clip-text text-transparent">
                {t('fiscalIntegration')}
              </h1>
              <p className="text-sm text-slate-400 mt-1">{t('fiscalSubtitle')}</p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleProcessQueue}
            disabled={processingQueue}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-teal-500 to-emerald-600 hover:from-teal-400 hover:to-emerald-500 font-semibold text-white shadow-lg shadow-teal-500/20 transition-all active:scale-95 disabled:opacity-50"
          >
            <span>{processingQueue ? '⏳' : '⚡'}</span>
            <span>{processingQueue ? t('queueProcessing') : t('processQueueNow')}</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-800 gap-2">
        <button
          onClick={() => setActiveTab('queue')}
          className={`px-5 py-3 font-medium text-sm rounded-t-xl transition-all border-b-2 flex items-center gap-2 ${
            activeTab === 'queue'
              ? 'border-teal-500 text-teal-400 bg-slate-800/40'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <span>📊</span>
          <span>{t('fiscalQueueTab')}</span>
          {queueStats.pendingCount > 0 && (
            <span className="px-2 py-0.5 text-xs bg-amber-500/20 text-amber-400 rounded-full font-bold">
              {queueStats.pendingCount}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('documents')}
          className={`px-5 py-3 font-medium text-sm rounded-t-xl transition-all border-b-2 flex items-center gap-2 ${
            activeTab === 'documents'
              ? 'border-teal-500 text-teal-400 bg-slate-800/40'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <span>📑</span>
          <span>{t('fiscalDocsTab')}</span>
        </button>

        <button
          onClick={() => setActiveTab('settings')}
          className={`px-5 py-3 font-medium text-sm rounded-t-xl transition-all border-b-2 flex items-center gap-2 ${
            activeTab === 'settings'
              ? 'border-teal-500 text-teal-400 bg-slate-800/40'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <span>⚙️</span>
          <span>{t('fiscalSettingsTab')}</span>
        </button>
      </div>

      {/* ─── TAB 1: QUEUE MONITORING ─── */}
      {activeTab === 'queue' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="p-5 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-amber-400">{t('queuePending')}</span>
                <span className="text-xl">⏳</span>
              </div>
              <div className="text-3xl font-bold text-amber-300 mt-4">{queueStats.pendingCount}</div>
            </div>

            <div className="p-5 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-blue-400">{t('queueProcessing')}</span>
                <span className="text-xl">🔄</span>
              </div>
              <div className="text-3xl font-bold text-blue-300 mt-4">{queueStats.processingCount}</div>
            </div>

            <div className="p-5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-emerald-400">{t('queueSucceeded')}</span>
                <span className="text-xl">✅</span>
              </div>
              <div className="text-3xl font-bold text-emerald-300 mt-4">{queueStats.succeededCount}</div>
            </div>

            <div className="p-5 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-rose-400">{t('queueFailed')}</span>
                <span className="text-xl">⚠️</span>
              </div>
              <div className="text-3xl font-bold text-rose-300 mt-4">{queueStats.failedCount}</div>
            </div>

            <div className="p-5 rounded-2xl bg-slate-800/40 border border-slate-700/60 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-300">{t('totalFiscalDocs')}</span>
                <span className="text-xl">📦</span>
              </div>
              <div className="text-3xl font-bold text-slate-100 mt-4">{queueStats.totalDocuments}</div>
            </div>
          </div>

          {/* Queue Status Card */}
          <div className="p-6 rounded-2xl bg-slate-900/40 border border-slate-800 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm text-slate-400">{t('lastProcessed')}:</div>
              <div className="font-mono text-sm text-slate-200">
                {queueStats.lastProcessedAt ? new Date(queueStats.lastProcessedAt).toLocaleString() : '—'}
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="text-sm text-slate-400">
                <span>{t('fiscalMode')}: </span>
                <span className="font-semibold text-teal-400">{fiscalConfig.fiscalMode}</span>
              </div>
              <div className="text-sm text-slate-400">
                <span>{t('taxAuthority')}: </span>
                <span className="font-semibold text-indigo-400">{fiscalConfig.authorityType}</span>
              </div>
              <button
                onClick={loadQueueStats}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium transition-all"
              >
                🔄 Refresh
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── TAB 2: FISCAL DOCUMENTS ─── */}
      {activeTab === 'documents' && (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-900/40 p-4 rounded-xl border border-slate-800">
            <div className="flex items-center gap-3">
              <span className="text-sm text-slate-400">{t('filterStatus')}:</span>
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
                className="bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-lg px-3 py-1.5 focus:outline-none focus:border-teal-500"
              >
                <option value="ALL">{t('allStatuses')}</option>
                <option value="PENDING">PENDING</option>
                <option value="ACCEPTED">ACCEPTED</option>
                <option value="REJECTED">REJECTED</option>
              </select>
            </div>

            <div className="text-sm text-slate-400">
              {totalDocs} documents found
            </div>
          </div>

          {/* Table */}
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/40 shadow-xl">
            <table className="w-full text-sm text-left rtl:text-right text-slate-300">
              <thead className="bg-slate-800/60 text-xs uppercase text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-3">{t('docUuid')}</th>
                  <th className="px-4 py-3">{t('docType')}</th>
                  <th className="px-4 py-3">Channel</th>
                  <th className="px-4 py-3">{t('total')}</th>
                  <th className="px-4 py-3">{t('docStatus')}</th>
                  <th className="px-4 py-3">{t('authDocNumber')}</th>
                  <th className="px-4 py-3">{t('dateCol')}</th>
                  <th className="px-4 py-3 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="text-center py-12 text-slate-400">
                      Loading fiscal documents...
                    </td>
                  </tr>
                ) : documents.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center py-12 text-slate-500">
                      {t('noFiscalDocsFound')}
                    </td>
                  </tr>
                ) : (
                  documents.map(doc => (
                    <tr
                      key={doc.id}
                      onClick={() => loadDocDetails(doc.id)}
                      className="hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className="px-4 py-3 font-semibold text-slate-200">
                        {doc.internal_uuid.slice(0, 8)}...
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2 py-0.5 rounded text-xs font-bold ${
                            doc.document_kind === 'SALE'
                              ? 'bg-teal-500/20 text-teal-300'
                              : 'bg-purple-500/20 text-purple-300'
                          }`}
                        >
                          {doc.document_kind}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-400">{doc.channel}</td>
                      <td className="px-4 py-3 font-bold text-slate-100 font-sans">
                        {(doc.grand_total / 100).toFixed(2)} {t('currencyEgp')}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-2.5 py-1 rounded-full text-xs font-bold border ${getStatusBadgeClass(
                            doc.status
                          )}`}
                        >
                          {doc.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-400">
                        {doc.authority_document_number || doc.external_uuid?.slice(0, 10) || '—'}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-400">
                        {new Date(doc.created_at).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={e => {
                              e.stopPropagation();
                              loadDocDetails(doc.id);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 font-sans transition-all"
                          >
                            Details
                          </button>
                          {(doc.status === 'FAILED' || doc.status === 'REJECTED' || doc.status === 'PENDING') && (
                            <button
                              onClick={e => handleRetryDoc(doc.id, e)}
                              className="px-2.5 py-1 rounded-lg bg-teal-600/30 hover:bg-teal-600/50 text-teal-300 text-xs font-sans border border-teal-500/30 transition-all"
                            >
                              {t('retryDocBtn')}
                            </button>
                          )}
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

      {/* ─── TAB 3: SETTINGS & CREDENTIALS ─── */}
      {activeTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="space-y-6 max-w-4xl">
          <div className="bg-slate-900/40 p-6 rounded-2xl border border-slate-800 space-y-6">
            <h2 className="text-lg font-bold text-slate-200 border-b border-slate-800 pb-3">
              {t('fiscalSettingsTab')}
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-2">
                  {t('fiscalMode')}
                </label>
                <select
                  value={fiscalConfig.fiscalMode}
                  onChange={e => setFiscalConfig({ ...fiscalConfig, fiscalMode: e.target.value as any })}
                  className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-xl px-4 py-2.5 focus:outline-none focus:border-teal-500"
                >
                  <option value="OFF">{t('fiscalModeOff')}</option>
                  <option value="E_RECEIPT">{t('fiscalModeReceipt')}</option>
                  <option value="E_INVOICE">{t('fiscalModeInvoice')}</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-2">
                  {t('taxAuthority')}
                </label>
                <select
                  value={fiscalConfig.authorityType}
                  onChange={e => setFiscalConfig({ ...fiscalConfig, authorityType: e.target.value as any })}
                  className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-xl px-4 py-2.5 focus:outline-none focus:border-teal-500"
                >
                  <option value="MOCK">MOCK / Local Simulation</option>
                  <option value="ETA">ETA — Egypt e-Receipt (مصلحة الضرائب المصرية)</option>
                  <option value="ZATCA">ZATCA — Saudi FATOORA (هيئة الزكاة والضريبة والجمارك)</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-2">
                  {t('environment')}
                </label>
                <select
                  value={fiscalConfig.environment}
                  onChange={e => setFiscalConfig({ ...fiscalConfig, environment: e.target.value as any })}
                  className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-xl px-4 py-2.5 focus:outline-none focus:border-teal-500"
                >
                  <option value="MOCK">MOCK / Emulator</option>
                  <option value="SANDBOX">SANDBOX (Pre-Production)</option>
                  <option value="PRODUCTION">PRODUCTION (Live Authority)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-medium text-slate-400 mb-2">
                  {t('taxpayerRin')}
                </label>
                <input
                  type="text"
                  value={fiscalConfig.taxpayerRin}
                  onChange={e => setFiscalConfig({ ...fiscalConfig, taxpayerRin: e.target.value })}
                  placeholder="e.g. 100-200-300 or 300000000000003"
                  className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-xl px-4 py-2.5 focus:outline-none focus:border-teal-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-2">
                  {t('branchCode')}
                </label>
                <input
                  type="text"
                  value={fiscalConfig.branchCode}
                  onChange={e => setFiscalConfig({ ...fiscalConfig, branchCode: e.target.value })}
                  placeholder="e.g. 0 or MAIN-01"
                  className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-xl px-4 py-2.5 focus:outline-none focus:border-teal-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-2">
                  {t('posSerial')}
                </label>
                <input
                  type="text"
                  value={fiscalConfig.posSerialNumber}
                  onChange={e => setFiscalConfig({ ...fiscalConfig, posSerialNumber: e.target.value })}
                  placeholder="e.g. POS-REG-001"
                  className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-xl px-4 py-2.5 focus:outline-none focus:border-teal-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-2">
                  {t('clientId')}
                </label>
                <input
                  type="text"
                  value={fiscalConfig.clientId}
                  onChange={e => setFiscalConfig({ ...fiscalConfig, clientId: e.target.value })}
                  placeholder="API Client ID"
                  className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-xl px-4 py-2.5 focus:outline-none focus:border-teal-500 font-mono"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-slate-400 mb-2">
                  {t('clientSecret')}
                </label>
                <input
                  type="password"
                  value={fiscalConfig.clientSecret}
                  onChange={e => setFiscalConfig({ ...fiscalConfig, clientSecret: e.target.value })}
                  placeholder="OAuth Client Secret / Security Token"
                  className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-xl px-4 py-2.5 focus:outline-none focus:border-teal-500 font-mono"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-slate-400 mb-2">
                  {t('apiBaseUrl')}
                </label>
                <input
                  type="text"
                  value={fiscalConfig.apiBaseUrl}
                  onChange={e => setFiscalConfig({ ...fiscalConfig, apiBaseUrl: e.target.value })}
                  placeholder="https://api.invoicing.eta.gov.eg or https://gw-fatoora.zatca.gov.sa"
                  className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-xl px-4 py-2.5 focus:outline-none focus:border-teal-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-2">
                  {t('maxRetries')}
                </label>
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={fiscalConfig.maxRetries}
                  onChange={e => setFiscalConfig({ ...fiscalConfig, maxRetries: parseInt(e.target.value, 10) || 5 })}
                  className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-xl px-4 py-2.5 focus:outline-none focus:border-teal-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-400 mb-2">
                  {t('retryInterval')}
                </label>
                <input
                  type="number"
                  min="5"
                  max="3600"
                  value={fiscalConfig.retryIntervalSeconds}
                  onChange={e => setFiscalConfig({ ...fiscalConfig, retryIntervalSeconds: parseInt(e.target.value, 10) || 60 })}
                  className="w-full bg-slate-800 border border-slate-700 text-slate-200 text-sm rounded-xl px-4 py-2.5 focus:outline-none focus:border-teal-500 font-mono"
                />
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-slate-800">
              <button
                type="submit"
                disabled={savingSettings}
                className="px-6 py-2.5 rounded-xl bg-teal-500 hover:bg-teal-400 font-bold text-slate-900 shadow-lg shadow-teal-500/20 transition-all active:scale-95 disabled:opacity-50"
              >
                {savingSettings ? 'Saving...' : t('saveFiscalConfig')}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* ─── MODAL: DOCUMENT DETAILS ─── */}
      {selectedDocDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-4xl max-h-[90vh] overflow-y-auto p-6 space-y-6 shadow-2xl text-slate-100">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-3">
                <span className="text-2xl">🏛️</span>
                <div>
                  <h3 className="text-lg font-bold text-slate-100">
                    {t('fiscalDocDetails')}
                  </h3>
                  <div className="font-mono text-xs text-slate-400">
                    UUID: {selectedDocDetails.document.internal_uuid}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold border ${getStatusBadgeClass(
                    selectedDocDetails.document.status
                  )}`}
                >
                  {selectedDocDetails.document.status}
                </span>
                <button
                  onClick={() => setSelectedDocDetails(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-all text-xl"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Core Info Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="p-3 bg-slate-800/40 rounded-xl border border-slate-800">
                <div className="text-xs text-slate-400">{t('docType')}</div>
                <div className="font-bold text-teal-300 mt-1">
                  {selectedDocDetails.document.document_kind}
                </div>
              </div>
              <div className="p-3 bg-slate-800/40 rounded-xl border border-slate-800">
                <div className="text-xs text-slate-400">Channel</div>
                <div className="font-bold text-slate-200 mt-1">
                  {selectedDocDetails.document.channel}
                </div>
              </div>
              <div className="p-3 bg-slate-800/40 rounded-xl border border-slate-800">
                <div className="text-xs text-slate-400">{t('total')}</div>
                <div className="font-bold text-emerald-400 mt-1">
                  {(selectedDocDetails.document.grand_total / 100).toFixed(2)} {t('currencyEgp')}
                </div>
              </div>
              <div className="p-3 bg-slate-800/40 rounded-xl border border-slate-800">
                <div className="text-xs text-slate-400">{t('tax')}</div>
                <div className="font-bold text-slate-200 mt-1">
                  {(selectedDocDetails.document.tax_total / 100).toFixed(2)} {t('currencyEgp')}
                </div>
              </div>
            </div>

            {/* Rejection notice if any */}
            {selectedDocDetails.document.rejection_reason && (
              <div className="p-4 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-300 text-sm">
                <span className="font-bold">{t('rejectionReason')}: </span>
                {selectedDocDetails.document.rejection_reason}
              </div>
            )}

            {/* Line Items */}
            <div className="space-y-2">
              <h4 className="text-sm font-semibold text-slate-300">Line Items</h4>
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-xs text-left rtl:text-right">
                  <thead className="bg-slate-800/60 text-slate-400">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">Code</th>
                      <th className="px-3 py-2">Description</th>
                      <th className="px-3 py-2">Qty</th>
                      <th className="px-3 py-2">Unit Price</th>
                      <th className="px-3 py-2">Net</th>
                      <th className="px-3 py-2">Tax</th>
                      <th className="px-3 py-2">Gross</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800 font-mono">
                    {selectedDocDetails.items.map((it: any) => (
                      <tr key={it.id} className="hover:bg-slate-800/30">
                        <td className="px-3 py-2 text-slate-400">{it.line_number}</td>
                        <td className="px-3 py-2 text-slate-300">{it.product_code_snapshot || '—'}</td>
                        <td className="px-3 py-2 font-sans text-slate-100">{it.product_name_snapshot}</td>
                        <td className="px-3 py-2">{it.quantity}</td>
                        <td className="px-3 py-2">{(it.unit_price / 100).toFixed(2)}</td>
                        <td className="px-3 py-2">{(it.net_amount / 100).toFixed(2)}</td>
                        <td className="px-3 py-2 text-amber-300">{(it.tax_amount / 100).toFixed(2)}</td>
                        <td className="px-3 py-2 font-bold text-emerald-300">{(it.gross_amount / 100).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Submission History */}
            <div className="space-y-2">
              <h4 className="text-sm font-semibold text-slate-300">{t('submissionsHistory')}</h4>
              {selectedDocDetails.submissions.length === 0 ? (
                <div className="text-xs text-slate-500 p-3 bg-slate-800/20 rounded-xl">
                  No submission attempts yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {selectedDocDetails.submissions.map((sub: any) => (
                    <div
                      key={sub.id}
                      className="p-3 rounded-xl bg-slate-800/40 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between text-xs gap-2"
                    >
                      <div className="flex items-center gap-3 font-mono">
                        <span className="font-bold text-slate-400">Attempt #{sub.attempt_number}</span>
                        <span className={`px-2 py-0.5 rounded text-[11px] font-bold border ${getStatusBadgeClass(sub.status)}`}>
                          {sub.status}
                        </span>
                        {sub.transport_status_code && (
                          <span className="text-slate-400">HTTP {sub.transport_status_code}</span>
                        )}
                      </div>
                      <div className="text-slate-400 font-mono text-[11px]">
                        {sub.submitted_at ? new Date(sub.submitted_at).toLocaleString() : '—'}
                      </div>
                      {sub.error_message && (
                        <div className="w-full text-rose-300 font-sans mt-1">
                          {sub.error_code && <span className="font-bold">[{sub.error_code}] </span>}
                          {sub.error_message}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between pt-4 border-t border-slate-800">
              <div className="text-xs text-slate-400 font-mono">
                {selectedDocDetails.document.authority_document_number && (
                  <span>Auth Ref: {selectedDocDetails.document.authority_document_number}</span>
                )}
              </div>
              <div className="flex items-center gap-3">
                {(selectedDocDetails.document.status === 'FAILED' ||
                  selectedDocDetails.document.status === 'REJECTED' ||
                  selectedDocDetails.document.status === 'PENDING') && (
                  <button
                    onClick={() => handleRetryDoc(selectedDocDetails.document.id)}
                    className="px-4 py-2 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-900 font-bold text-xs transition-all"
                  >
                    {t('retryDocBtn')}
                  </button>
                )}
                <button
                  onClick={() => setSelectedDocDetails(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs transition-all"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
