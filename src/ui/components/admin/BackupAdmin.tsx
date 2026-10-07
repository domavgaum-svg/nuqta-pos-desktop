import React, { useState, useEffect } from 'react';
import { useTranslation } from '../../i18n/useTranslation';
import { translations, TranslationKey, Language } from '../../i18n/translations';

export interface BackupMetadataDto {
  id: string;
  filename: string;
  label: string;
  createdAt: string;
  sizeBytes: number;
  sha256: string;
  schemaVersion: number;
  integrityStatus: string;
}

interface BackupAdminProps {
  apiBaseUrl: string;
  loopbackSecret: string;
  sessionToken?: string;
  lang?: Language;
}

export const BackupAdmin: React.FC<BackupAdminProps> = ({ apiBaseUrl, loopbackSecret, sessionToken, lang = 'ar' }) => {
  const { t: hookT } = useTranslation();
  const t = (key: TranslationKey): string => {
    if (lang && translations[lang] && (translations[lang] as any)[key]) {
      return (translations[lang] as any)[key];
    }
    return hookT(key);
  };
  const [backups, setBackups] = useState<BackupMetadataDto[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [backupLabel, setBackupLabel] = useState('');
  const [selectedBackupForRestore, setSelectedBackupForRestore] = useState<BackupMetadataDto | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const getHeaders = (extra: Record<string, string> = {}) => ({
    'x-loopback-secret': loopbackSecret,
    ...(sessionToken ? { 'x-session-token': sessionToken } : {}),
    ...extra
  });

  const fetchBackups = async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`${apiBaseUrl}/api/v1/system/backups`, {
        headers: getHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        setBackups(data.backups || []);
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to load backups' });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchBackups();
  }, [apiBaseUrl, loopbackSecret, sessionToken]);

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsCreating(true);
    setFeedback(null);
    try {
      const res = await fetch(`${apiBaseUrl}/api/v1/system/backups`, {
        method: 'POST',
        headers: getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ label: backupLabel.trim() || undefined })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setFeedback({ type: 'success', message: t('backupCreatedSuccess') });
        setBackupLabel('');
        await fetchBackups();
      } else {
        setFeedback({ type: 'error', message: data.error?.message || 'Failed to create backup' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Network error creating backup' });
    } finally {
      setIsCreating(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!selectedBackupForRestore) return;
    setIsRestoring(true);
    setFeedback(null);
    try {
      const res = await fetch(`${apiBaseUrl}/api/v1/system/backups/restore`, {
        method: 'POST',
        headers: getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ backupId: selectedBackupForRestore.id })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setFeedback({ type: 'success', message: t('backupRestoredSuccess') });
        setSelectedBackupForRestore(null);
        await fetchBackups();
      } else {
        setFeedback({ type: 'error', message: data.error?.message || 'Failed to restore database' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Network error restoring database' });
    } finally {
      setIsRestoring(false);
    }
  };

  const handleExportDiagnostics = async () => {
    setIsExporting(true);
    setFeedback(null);
    try {
      const res = await fetch(`${apiBaseUrl}/api/v1/system/diagnostics`, {
        headers: { 'x-loopback-secret': loopbackSecret }
      });
      if (res.ok) {
        const data = await res.json();
        const jsonStr = JSON.stringify(data.diagnostics, null, 2);
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `pos-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        setFeedback({ type: 'success', message: t('diagnosticsExportedSuccess') });
      } else {
        setFeedback({ type: 'error', message: 'Failed to retrieve diagnostics' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Failed to export diagnostics' });
    } finally {
      setIsExporting(false);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const latestBackup = backups[0];

  return (
    <div className="backup-admin-container" style={{ padding: '24px', maxWidth: '1200px', margin: '0 auto' }}>
      {/* Header & Diagnostics Export */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '24px' }}>
        <div>
          <h2 style={{ fontSize: '1.75rem', fontWeight: 700, margin: '0 0 6px 0', color: '#0f172a' }}>
            {t('backups')}
          </h2>
          <p style={{ margin: 0, color: '#64748b', fontSize: '0.95rem' }}>
            {t('exportDiagnosticsDesc')}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '12px' }}>
          <button
            type="button"
            onClick={fetchBackups}
            disabled={isLoading}
            style={{
              padding: '10px 18px',
              backgroundColor: '#f1f5f9',
              color: '#334155',
              border: '1px solid #cbd5e1',
              borderRadius: '8px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            {isLoading ? t('loading') : t('refresh')}
          </button>
          <button
            type="button"
            onClick={handleExportDiagnostics}
            disabled={isExporting}
            style={{
              padding: '10px 18px',
              backgroundColor: '#475569',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}
          >
            {isExporting ? t('loading') : t('exportDiagnostics')}
          </button>
        </div>
      </div>

      {/* Notifications / Alerts */}
      {feedback && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: '8px',
            marginBottom: '20px',
            backgroundColor: feedback.type === 'success' ? '#f0fdf4' : '#fef2f2',
            color: feedback.type === 'success' ? '#166534' : '#991b1b',
            border: `1px solid ${feedback.type === 'success' ? '#bbf7d0' : '#fecaca'}`
          }}
        >
          {feedback.message}
        </div>
      )}

      {/* Metrics Summary Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginBottom: '24px' }}>
        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ color: '#64748b', fontSize: '0.85rem', fontWeight: 600, textTransform: 'uppercase', marginBottom: '6px' }}>
            {t('totalBackups')}
          </div>
          <div style={{ fontSize: '1.8rem', fontWeight: 700, color: '#0f172a' }}>{backups.length}</div>
        </div>

        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ color: '#64748b', fontSize: '0.85rem', fontWeight: 600, textTransform: 'uppercase', marginBottom: '6px' }}>
            {t('latestBackup')}
          </div>
          <div style={{ fontSize: '1.05rem', fontWeight: 600, color: '#0f172a' }}>
            {latestBackup ? new Date(latestBackup.createdAt).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US') : '—'}
          </div>
        </div>

        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ color: '#64748b', fontSize: '0.85rem', fontWeight: 600, textTransform: 'uppercase', marginBottom: '6px' }}>
            {t('backupSize')}
          </div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, color: '#0f172a' }}>
            {latestBackup ? formatBytes(latestBackup.sizeBytes) : '—'}
          </div>
        </div>

        <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ color: '#64748b', fontSize: '0.85rem', fontWeight: 600, textTransform: 'uppercase', marginBottom: '6px' }}>
            {t('backupIntegrity')}
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#16a34a', fontWeight: 700, fontSize: '1.2rem' }}>
            ✓ {t('verified')}
          </div>
        </div>
      </div>

      {/* Manual Backup Trigger Form */}
      <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '20px', marginBottom: '24px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
        <h3 style={{ margin: '0 0 12px 0', fontSize: '1.15rem', color: '#1e293b' }}>{t('createBackup')}</h3>
        <form onSubmit={handleCreateBackup} style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ flex: 1, minWidth: '260px' }}>
            <input
              type="text"
              id="input-backup-label"
              value={backupLabel}
              onChange={(e) => setBackupLabel(e.target.value)}
              placeholder={t('backupLabelPlaceholder')}
              style={{
                width: '100%',
                padding: '10px 14px',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                fontSize: '0.95rem',
                outline: 'none',
                boxSizing: 'border-box'
              }}
            />
          </div>
          <button
            type="submit"
            id="btn-submit-backup"
            disabled={isCreating}
            style={{
              padding: '10px 24px',
              backgroundColor: '#0284c7',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              fontWeight: 600,
              cursor: isCreating ? 'not-allowed' : 'pointer'
            }}
          >
            {isCreating ? t('loading') : t('createBackup')}
          </button>
        </form>
      </div>

      {/* Backups Table */}
      <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: lang === 'ar' ? 'right' : 'left' }}>
            <thead>
              <tr style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                <th style={{ padding: '14px 16px', color: '#475569', fontSize: '0.85rem', fontWeight: 600 }}>{t('backupLabel')}</th>
                <th style={{ padding: '14px 16px', color: '#475569', fontSize: '0.85rem', fontWeight: 600 }}>{t('date')}</th>
                <th style={{ padding: '14px 16px', color: '#475569', fontSize: '0.85rem', fontWeight: 600 }}>{t('backupSize')}</th>
                <th style={{ padding: '14px 16px', color: '#475569', fontSize: '0.85rem', fontWeight: 600 }}>{t('backupSchemaVersion')}</th>
                <th style={{ padding: '14px 16px', color: '#475569', fontSize: '0.85rem', fontWeight: 600 }}>{t('backupChecksum')}</th>
                <th style={{ padding: '14px 16px', color: '#475569', fontSize: '0.85rem', fontWeight: 600 }}>{t('backupIntegrity')}</th>
                <th style={{ padding: '14px 16px', color: '#475569', fontSize: '0.85rem', fontWeight: 600, textAlign: 'center' }}>{t('actions')}</th>
              </tr>
            </thead>
            <tbody>
              {backups.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ padding: '32px 16px', textAlign: 'center', color: '#94a3b8' }}>
                    {isLoading ? t('loading') : t('noBackupsFound')}
                  </td>
                </tr>
              ) : (
                backups.map((b) => (
                  <tr key={b.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '14px 16px', fontWeight: 600, color: '#1e293b' }}>
                      {b.label}
                      <div style={{ fontSize: '0.75rem', color: '#94a3b8', fontFamily: 'monospace', fontWeight: 400 }}>{b.filename}</div>
                    </td>
                    <td style={{ padding: '14px 16px', color: '#475569', fontSize: '0.9rem' }}>
                      {new Date(b.createdAt).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US')}
                    </td>
                    <td style={{ padding: '14px 16px', color: '#475569', fontSize: '0.9rem' }}>
                      {formatBytes(b.sizeBytes)}
                    </td>
                    <td style={{ padding: '14px 16px', color: '#475569', fontSize: '0.9rem' }}>
                      v{b.schemaVersion}
                    </td>
                    <td style={{ padding: '14px 16px', fontSize: '0.8rem', fontFamily: 'monospace', color: '#64748b' }}>
                      {b.sha256.slice(0, 12)}...{b.sha256.slice(-6)}
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <span style={{ display: 'inline-block', padding: '3px 8px', borderRadius: '4px', fontSize: '0.8rem', fontWeight: 600, backgroundColor: '#dcfce7', color: '#15803d' }}>
                        {b.integrityStatus}
                      </span>
                    </td>
                    <td style={{ padding: '14px 16px', textAlign: 'center' }}>
                      <button
                        type="button"
                        className="btn-trigger-restore"
                        onClick={() => setSelectedBackupForRestore(b)}
                        style={{
                          padding: '6px 14px',
                          backgroundColor: '#fef2f2',
                          color: '#dc2626',
                          border: '1px solid #fecaca',
                          borderRadius: '6px',
                          fontWeight: 600,
                          fontSize: '0.85rem',
                          cursor: 'pointer'
                        }}
                      >
                        {t('restore')}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Restore Confirmation Modal */}
      {selectedBackupForRestore && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '16px'
          }}
        >
          <div
            style={{
              background: '#ffffff',
              borderRadius: '16px',
              padding: '24px',
              maxWidth: '520px',
              width: '100%',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
              <div style={{ fontSize: '2rem' }}>⚠️</div>
              <h3 style={{ margin: 0, fontSize: '1.25rem', color: '#991b1b', fontWeight: 700 }}>
                {t('restoreConfirmTitle')}
              </h3>
            </div>

            <div
              style={{
                backgroundColor: '#fff1f2',
                border: '1px solid #ffe4e6',
                borderRadius: '8px',
                padding: '14px',
                marginBottom: '16px',
                fontSize: '0.9rem',
                color: '#be123c',
                lineHeight: 1.5
              }}
            >
              {t('restoreConfirmWarning')}
            </div>

            <div style={{ background: '#f8fafc', padding: '12px 16px', borderRadius: '8px', marginBottom: '20px', fontSize: '0.9rem' }}>
              <div style={{ marginBottom: '6px' }}><strong>{t('backupLabel')}:</strong> {selectedBackupForRestore.label}</div>
              <div style={{ marginBottom: '6px' }}><strong>{t('date')}:</strong> {new Date(selectedBackupForRestore.createdAt).toLocaleString()}</div>
              <div><strong>{t('backupSize')}:</strong> {formatBytes(selectedBackupForRestore.sizeBytes)}</div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
              <button
                type="button"
                onClick={() => setSelectedBackupForRestore(null)}
                disabled={isRestoring}
                style={{
                  padding: '10px 18px',
                  backgroundColor: '#f1f5f9',
                  color: '#475569',
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                id="btn-confirm-restore"
                onClick={handleConfirmRestore}
                disabled={isRestoring}
                style={{
                  padding: '10px 20px',
                  backgroundColor: '#dc2626',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '8px',
                  fontWeight: 700,
                  cursor: isRestoring ? 'not-allowed' : 'pointer'
                }}
              >
                {isRestoring ? t('loading') : t('confirmRestoreBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
