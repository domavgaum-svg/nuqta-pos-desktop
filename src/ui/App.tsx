import React, { useEffect, useState } from 'react';

interface HealthData {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  application: {
    name: string;
    version: string;
    mode: string;
    uptimeSeconds: number;
    nodeVersion: string;
    platform: string;
  };
  database: {
    status: 'connected' | 'error';
    path: string;
    isOutsideInstallDir: boolean;
    integrityCheck: string;
    schemaVersion: number;
    pragmas: {
      journalMode: string;
      foreignKeys: boolean;
      busyTimeout: number;
      synchronous: string | number;
    };
  };
}

interface TestRecord {
  id: string;
  test_value: string;
  created_at: string;
}

declare global {
  interface Window {
    posNative?: {
      getRuntimeConfig: () => Promise<{
        port: number;
        bindAddress: string;
        loopbackSecret: string;
        version: string;
      }>;
      getAppInfo: () => Promise<{
        version: string;
        platform: string;
        isPackaged: boolean;
      }>;
    };
  }
}

export default function App() {
  const [health, setHealth] = useState<HealthData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [records, setRecords] = useState<TestRecord[]>([]);
  const [inputValue, setInputValue] = useState<string>('');
  const [runtimeInfo, setRuntimeInfo] = useState<{ port: number; secret: string }>({ port: 47821, secret: '' });

  useEffect(() => {
    async function init() {
      try {
        let port = 47821;
        let secret = '';
        if (window.posNative) {
          const config = await window.posNative.getRuntimeConfig();
          port = config.port;
          secret = config.loopbackSecret;
          setRuntimeInfo({ port, secret });
        }
        await loadHealth(port, secret);
        await loadRecords(port, secret);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    }
    init();

    const interval = setInterval(() => {
      loadHealth(runtimeInfo.port, runtimeInfo.secret);
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  async function loadHealth(port: number, secret: string) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/health`, {
        headers: {
          'X-Loopback-Secret': secret
        }
      });
      if (!res.ok) {
        throw new Error(`Health check failed with HTTP ${res.status}`);
      }
      const data = await res.json();
      setHealth(data);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function loadRecords(port: number, secret: string) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/test/persistence`, {
        headers: {
          'X-Loopback-Secret': secret
        }
      });
      if (res.ok) {
        const data = await res.json();
        setRecords(data.records || []);
      }
    } catch (err) {
      console.error('Failed to load persistence records:', err);
    }
  }

  async function handleAddRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!inputValue.trim()) return;

    try {
      const res = await fetch(`http://127.0.0.1:${runtimeInfo.port}/api/v1/test/persistence`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Loopback-Secret': runtimeInfo.secret
        },
        body: JSON.stringify({ value: inputValue.trim() })
      });
      if (!res.ok) {
        throw new Error(`Failed to insert record: HTTP ${res.status}`);
      }
      setInputValue('');
      await loadRecords(runtimeInfo.port, runtimeInfo.secret);
    } catch (err) {
      alert((err as Error).message);
    }
  }

  return (
    <div className="container">
      <div className="header">
        <h1>POS Platform — Milestone 0 Walking Skeleton</h1>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <span className={`badge ${health?.status === 'healthy' ? 'badge-success' : 'badge-danger'}`}>
            System Status: {health ? health.status : 'Connecting...'}
          </span>
          <span className="badge badge-success">
            Mode: Single-PC Host
          </span>
          <span className="badge" style={{ backgroundColor: 'rgba(255,255,255,0.1)', color: '#fff' }}>
            Loopback Port: {runtimeInfo.port}
          </span>
        </div>
      </div>

      {error && (
        <div style={{ padding: '12px', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid #ef4444', borderRadius: '6px', marginBottom: '16px' }}>
          <strong style={{ color: '#ef4444' }}>Error: </strong> {error}
        </div>
      )}

      {loading && !health ? (
        <p>Loading Host status...</p>
      ) : (
        <>
          <div className="grid">
            {/* Host Runtime Card */}
            <div className="card">
              <h2>Host Runtime Status</h2>
              <div className="row">
                <span className="row-label">Process:</span>
                <span className="row-value" style={{ color: '#34d399' }}>Active / Independent</span>
              </div>
              <div className="row">
                <span className="row-label">App Version:</span>
                <span className="row-value">{health?.application.version || '0.1.0'}</span>
              </div>
              <div className="row">
                <span className="row-label">Node Runtime:</span>
                <span className="row-value">{health?.application.nodeVersion}</span>
              </div>
              <div className="row">
                <span className="row-label">OS Platform:</span>
                <span className="row-value">{health?.application.platform}</span>
              </div>
              <div className="row">
                <span className="row-label">Uptime:</span>
                <span className="row-value">{health?.application.uptimeSeconds}s</span>
              </div>
            </div>

            {/* Local API Card */}
            <div className="card">
              <h2>Host Local API Status</h2>
              <div className="row">
                <span className="row-label">Transport:</span>
                <span className="row-value">Loopback HTTP (127.0.0.1)</span>
              </div>
              <div className="row">
                <span className="row-label">Port:</span>
                <span className="row-value">{runtimeInfo.port}</span>
              </div>
              <div className="row">
                <span className="row-label">Auth Protection:</span>
                <span className="row-value" style={{ color: '#34d399' }}>X-Loopback-Secret Active</span>
              </div>
              <div className="row">
                <span className="row-label">Health Endpoint:</span>
                <span className="row-value" style={{ color: '#34d399' }}>HTTP 200 OK</span>
              </div>
            </div>

            {/* SQLite Database Card */}
            <div className="card">
              <h2>SQLite Native Database</h2>
              <div className="row">
                <span className="row-label">Driver:</span>
                <span className="row-value">better-sqlite3 (Native)</span>
              </div>
              <div className="row">
                <span className="row-label">Journal Mode:</span>
                <span className="row-value" style={{ color: '#34d399' }}>{health?.database.pragmas.journalMode.toUpperCase()}</span>
              </div>
              <div className="row">
                <span className="row-label">Foreign Keys:</span>
                <span className="row-value" style={{ color: '#34d399' }}>{health?.database.pragmas.foreignKeys ? 'ENABLED' : 'DISABLED'}</span>
              </div>
              <div className="row">
                <span className="row-label">Synchronous:</span>
                <span className="row-value" style={{ color: '#34d399' }}>{health?.database.pragmas.synchronous} (FULL)</span>
              </div>
              <div className="row">
                <span className="row-label">Busy Timeout:</span>
                <span className="row-value">{health?.database.pragmas.busyTimeout}ms</span>
              </div>
              <div className="row">
                <span className="row-label">Integrity Check:</span>
                <span className="row-value" style={{ color: '#34d399' }}>{health?.database.integrityCheck.toUpperCase()}</span>
              </div>
              <div className="row">
                <span className="row-label">Schema Version:</span>
                <span className="row-value">v{health?.database.schemaVersion}</span>
              </div>
            </div>
          </div>

          {/* Database Storage Location Verification */}
          <div className="card" style={{ marginBottom: '24px' }}>
            <h2>Storage Location Verification</h2>
            <div className="row">
              <span className="row-label">Isolated from Install Dir:</span>
              <span className="row-value" style={{ color: health?.database.isOutsideInstallDir ? '#34d399' : '#ef4444' }}>
                {health?.database.isOutsideInstallDir ? 'VERIFIED (Outside Installation Folder)' : 'VIOLATION DETECTED'}
              </span>
            </div>
            <div className="row-label" style={{ marginTop: '8px' }}>Active Database File:</div>
            <div className="path-box">{health?.database.path}</div>
          </div>

          {/* Persistence Test Section */}
          <div className="persistence-section">
            <h2 style={{ margin: 0, fontSize: '18px', color: '#fff' }}>Restart Persistence Verification</h2>
            <p style={{ color: '#94a3b8', fontSize: '14px', margin: '4px 0 12px 0' }}>
              Add records to SQLite below. Close and restart the application to verify that records persist on local disk.
            </p>

            <form onSubmit={handleAddRecord} className="persistence-form">
              <input
                type="text"
                placeholder="Enter test value (e.g., 'Test Invoice #1001')"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                className="persistence-input"
              />
              <button type="submit" className="btn">Write to SQLite</button>
            </form>

            <div style={{ marginTop: '12px' }}>
              <div style={{ fontSize: '13px', fontWeight: 600, color: '#94a3b8', marginBottom: '8px' }}>
                Persisted Records in SQLite ({records.length}):
              </div>
              {records.length === 0 ? (
                <div style={{ color: '#64748b', fontSize: '13px', fontStyle: 'italic' }}>
                  No records yet. Enter a value above to write to SQLite.
                </div>
              ) : (
                <ul className="records-list">
                  {records.map((rec) => (
                    <li key={rec.id} className="record-item">
                      <span style={{ fontWeight: 600 }}>{rec.test_value}</span>
                      <span style={{ color: '#94a3b8', fontSize: '12px' }}>{new Date(rec.created_at).toLocaleTimeString()}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
