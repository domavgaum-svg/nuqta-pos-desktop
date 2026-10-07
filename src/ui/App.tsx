import React, { useEffect, useState } from 'react';
import { translations, Language, TranslationKey } from './i18n/translations';
import { PosRegister } from './components/pos/PosRegister';
import { InventoryAdmin } from './components/admin/InventoryAdmin';
import { CustomersAdmin } from './components/admin/CustomersAdmin';
import { BusinessModulesAdmin } from './components/admin/BusinessModulesAdmin';
import { ReportsAdmin } from './components/admin/ReportsAdmin';
import { FiscalAdmin } from './components/admin/FiscalAdmin';
import { BackupAdmin } from './components/admin/BackupAdmin';
import { FirstRunWizard } from './components/setup/FirstRunWizard';
import { LoginScreen } from './components/auth/LoginScreen';
import { HardwareConfiguration } from '../infrastructure/hardware/types';
import './styles/App.css';
import './styles/Pos.css';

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

interface UserItem {
  id: string;
  username: string;
  displayName: string;
  hasPin: boolean;
  status: 'ACTIVE' | 'DISABLED';
  roles: Array<{ id: string; name: string }>;
  permissions: string[];
  createdAt: string;
}

interface RoleItem {
  id: string;
  name: string;
  permissions: Array<{ id: string; code: string; description: string }>;
}

interface PermissionItem {
  id: string;
  code: string;
  description: string;
}

interface DeviceItem {
  id: string;
  device_code: string;
  name: string;
  device_type: string;
  status: 'ACTIVE' | 'DISABLED' | 'REVOKED';
  paired_at: string;
  last_seen_at: string | null;
}

interface SessionItem {
  id: string;
  user_id: string;
  username: string;
  display_name: string;
  device_id: string;
  device_code: string;
  device_name: string;
  started_at: string;
  expires_at: string;
  last_seen_at: string;
  status: 'ACTIVE' | 'LOCKED' | 'EXPIRED' | 'REVOKED' | 'LOGGED_OUT';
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
  const [lang, setLang] = useState<Language>('ar'); // Arabic RTL default
  const [mainView, setMainView] = useState<'pos' | 'admin'>('pos');
  const [activeTab, setActiveTab] = useState<'status' | 'users' | 'roles' | 'devices' | 'sessions' | 'hardware' | 'inventory' | 'customers' | 'modules' | 'reports' | 'fiscal' | 'backups'>('users');
  const [health, setHealth] = useState<HealthData | null>(null);
  const [runtimeInfo, setRuntimeInfo] = useState<{ port: number; secret: string }>({ port: 47821, secret: '' });
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [isFirstRun, setIsFirstRun] = useState<boolean>(false);

  // Entities
  const [users, setUsers] = useState<UserItem[]>([]);
  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [permissions, setPermissions] = useState<PermissionItem[]>([]);
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [sessions, setSessions] = useState<SessionItem[]>([]);

  // Hardware State (Phase 4)
  const [hwConfig, setHwConfig] = useState<HardwareConfiguration>({
    deviceId: 'dev_main',
    printer: {
      type: 'MOCK',
      networkAddress: '192.168.1.200',
      networkPort: 9100,
      paperWidthMm: 80,
      arabicStrategy: 'RASTER',
      autoCut: true
    },
    drawer: {
      enabled: true,
      kickPin: 0,
      pulseDurationMs: 50,
      openOnCashSale: true
    },
    scanner: {
      maxInterKeyDelayMs: 50,
      minBarcodeLength: 4,
      prefix: '',
      suffix: 'Enter'
    },
    updatedAt: ''
  });
  const [hwTesting, setHwTesting] = useState<boolean>(false);
  const [lastHwOutput, setLastHwOutput] = useState<any>(null);
  const [scannerTestInput, setScannerTestInput] = useState<string>('');
  const [scannerKeyTimes, setScannerKeyTimes] = useState<number[]>([]);
  const [scannerTestLog, setScannerTestLog] = useState<Array<{ code: string; type: string; delay: number }>>([]);

  // Modals & Form State
  const [showAddUserModal, setShowAddUserModal] = useState<boolean>(false);
  const [newUsername, setNewUsername] = useState<string>('');
  const [newDisplayName, setNewDisplayName] = useState<string>('');
  const [newPin, setNewPin] = useState<string>('');
  const [newUserRoleIds, setNewUserRoleIds] = useState<string[]>([]);

  const [showPinModal, setShowPinModal] = useState<boolean>(false);
  const [selectedUserForPin, setSelectedUserForPin] = useState<UserItem | null>(null);
  const [updatedPin, setUpdatedPin] = useState<string>('');

  const [showAddRoleModal, setShowAddRoleModal] = useState<boolean>(false);
  const [newRoleName, setNewRoleName] = useState<string>('');
  const [newRolePermCodes, setNewRolePermCodes] = useState<string[]>([]);

  const [showEditRolePermsModal, setShowEditRolePermsModal] = useState<boolean>(false);
  const [selectedRoleForPerms, setSelectedRoleForPerms] = useState<RoleItem | null>(null);
  const [editPermCodes, setEditPermCodes] = useState<string[]>([]);

  const [pairingCodeInfo, setPairingCodeInfo] = useState<{ code: string; expiresAt: string } | null>(null);

  // Translation helper function
  const t = (key: TranslationKey): string => {
    return translations[lang][key] || key;
  };

  const getPermDescription = (code: string): string => {
    const key = `perm_${code}` as TranslationKey;
    return translations[lang][key] || code;
  };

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
        await loadAllData(port, secret);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    }
    init();

    const interval = setInterval(() => {
      if (runtimeInfo.port) {
        loadHealth(runtimeInfo.port, runtimeInfo.secret);
      }
    }, 8000);
    return () => clearInterval(interval);
  }, []);

  interface ActiveSessionState {
    sessionToken: string;
    sessionId: string;
    user: { id: string; username: string; displayName: string };
    permissions: string[];
    roles: string[];
  }

  const [activeSession, setActiveSession] = useState<ActiveSessionState | null>(() => {
    try {
      const stored = sessionStorage.getItem('pos_active_session');
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });

  async function apiFetch(path: string, options: RequestInit = {}) {
    let token = activeSession?.sessionToken;
    if (!token) {
      try {
        const stored = JSON.parse(sessionStorage.getItem('pos_active_session') || '{}');
        token = stored.sessionToken;
      } catch {}
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Loopback-Secret': runtimeInfo.secret,
      ...(token ? { 'X-Session-Token': token } : {}),
      ...(options.headers as Record<string, string> || {})
    };

    const res = await fetch(`http://127.0.0.1:${runtimeInfo.port}${path}`, {
      ...options,
      headers
    });

    if (res.status === 401 && !path.startsWith('/api/v1/auth/login')) {
      setActiveSession(null);
      try {
        sessionStorage.removeItem('pos_active_session');
      } catch {}
    }

    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        msg = errJson.error?.message || errJson.message || msg;
      } catch {
        // Fallback
      }
      throw new Error(msg);
    }
    return res.json();
  }

  const handleLogout = async () => {
    try {
      if (activeSession?.sessionToken) {
        await apiFetch('/api/v1/auth/logout', {
          method: 'POST',
          body: JSON.stringify({ sessionToken: activeSession.sessionToken })
        });
      }
    } catch {
      // Ignored
    } finally {
      setActiveSession(null);
      try {
        sessionStorage.removeItem('pos_active_session');
      } catch {}
    }
  };

  async function loadAllData(port = runtimeInfo.port, secret = runtimeInfo.secret) {
    await Promise.allSettled([
      loadHealth(port, secret),
      loadUsers(),
      loadRoles(),
      loadPermissions(),
      loadDevices(),
      loadSessions(),
      loadHardwareConfig()
    ]);
  }

  async function loadHealth(port = runtimeInfo.port, secret = runtimeInfo.secret) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/health`, {
        headers: { 'X-Loopback-Secret': secret }
      });
      if (res.ok) {
        const data = await res.json();
        setHealth(data);
      }
    } catch {
      // Ignored during background polling
    }
  }

  async function loadUsers() {
    try {
      const statusRes = await fetch(`http://127.0.0.1:${runtimeInfo.port}/api/v1/system/first-run-status`);
      if (statusRes.ok) {
        const statusData = await statusRes.json();
        if (statusData.isFirstRun) {
          setIsFirstRun(true);
          setUsers([]);
          return;
        }
      }
      const data = await apiFetch('/api/v1/users');
      const loadedUsers = data.users || [];
      setUsers(loadedUsers);
      setIsFirstRun(loadedUsers.length === 0);
    } catch (err) {
      console.error('Failed to load users:', err);
    }
  }

  async function loadRoles() {
    try {
      const data = await apiFetch('/api/v1/roles');
      setRoles(data.roles || []);
    } catch (err) {
      console.error('Failed to load roles:', err);
    }
  }

  async function loadPermissions() {
    try {
      const data = await apiFetch('/api/v1/permissions');
      setPermissions(data.permissions || []);
    } catch (err) {
      console.error('Failed to load permissions:', err);
    }
  }

  async function loadDevices() {
    try {
      const data = await apiFetch('/api/v1/devices');
      setDevices(data.devices || data.pairedDevices || []);
    } catch (err) {
      console.error('Failed to load devices:', err);
    }
  }

  async function loadSessions() {
    try {
      const data = await apiFetch('/api/v1/sessions');
      setSessions(data.sessions || []);
    } catch (err) {
      console.error('Failed to load sessions:', err);
    }
  }

  // User Actions
  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/v1/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          displayName: newDisplayName,
          pin: newPin || undefined,
          roleIds: newUserRoleIds
        })
      });
      setSuccessMessage(t('userCreatedSuccess'));
      setShowAddUserModal(false);
      setNewUsername('');
      setNewDisplayName('');
      setNewPin('');
      setNewUserRoleIds([]);
      await loadUsers();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleToggleUserStatus(user: UserItem) {
    setError(null);
    try {
      const newStatus = user.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE';
      await apiFetch(`/api/v1/users/${user.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: newStatus })
      });
      setSuccessMessage(t('userUpdatedSuccess'));
      await loadUsers();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleUpdatePin(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUserForPin || !updatedPin) return;
    setError(null);
    try {
      await apiFetch(`/api/v1/users/${selectedUserForPin.id}/pin`, {
        method: 'POST',
        body: JSON.stringify({ pin: updatedPin })
      });
      setSuccessMessage(t('pinUpdatedSuccess'));
      setShowPinModal(false);
      setUpdatedPin('');
      setSelectedUserForPin(null);
      await loadUsers();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  // Role Actions
  async function handleCreateRole(e: React.FormEvent) {
    e.preventDefault();
    if (!newRoleName.trim()) return;
    setError(null);
    try {
      await apiFetch('/api/v1/roles', {
        method: 'POST',
        body: JSON.stringify({
          name: newRoleName.trim(),
          permissionCodes: newRolePermCodes
        })
      });
      setSuccessMessage(t('roleCreatedSuccess'));
      setShowAddRoleModal(false);
      setNewRoleName('');
      setNewRolePermCodes([]);
      await loadRoles();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleUpdateRolePermissions(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRoleForPerms) return;
    setError(null);
    try {
      await apiFetch(`/api/v1/roles/${selectedRoleForPerms.id}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({ permissionCodes: editPermCodes })
      });
      setSuccessMessage(t('roleUpdatedSuccess'));
      setShowEditRolePermsModal(false);
      setSelectedRoleForPerms(null);
      await loadRoles();
      await loadUsers();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  // Device Actions
  async function handleGeneratePairingCode() {
    setError(null);
    try {
      const data = await apiFetch('/api/v1/devices/pairing-code', {
        method: 'POST'
      });
      setPairingCodeInfo({
        code: data.code,
        expiresAt: data.expiresAt
      });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleUpdateDeviceStatus(deviceId: string, status: 'ACTIVE' | 'DISABLED' | 'REVOKED') {
    if (status === 'REVOKED' && !window.confirm(t('revokeWarning'))) {
      return;
    }
    setError(null);
    try {
      await apiFetch('/api/v1/devices/status', {
        method: 'POST',
        body: JSON.stringify({ deviceId, status })
      });
      await loadDevices();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  // Session Actions
  async function handleRevokeSession(sessionId: string) {
    setError(null);
    try {
      await apiFetch(`/api/v1/sessions/${sessionId}/revoke`, {
        method: 'POST'
      });
      setSuccessMessage(t('sessionRevokedSuccess'));
      await loadSessions();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  // Hardware Actions (Phase 4)
  async function loadHardwareConfig() {
    try {
      const data = await apiFetch('/api/v1/hardware/config');
      if (data.config) {
        setHwConfig(data.config);
      }
    } catch {
      // Ignored
    }
  }

  async function handleSaveHardwareConfig() {
    setError(null);
    try {
      const data = await apiFetch('/api/v1/hardware/config', {
        method: 'PUT',
        body: JSON.stringify(hwConfig)
      });
      if (data.config) {
        setHwConfig(data.config);
      }
      setSuccessMessage(t('hardwareSaved'));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleTestPrinter() {
    setError(null);
    setHwTesting(true);
    try {
      const data = await apiFetch('/api/v1/hardware/printer/test', {
        method: 'POST',
        body: JSON.stringify({ storeName: 'POS Platform Thermal Test' })
      });
      setLastHwOutput(data.result);
      if (data.success) {
        setSuccessMessage(t('printTestSuccess'));
      } else {
        setError(`${t('printTestFailed')}: ${data.result?.error || 'Unknown error'}`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setHwTesting(false);
    }
  }

  async function handleTestDrawer() {
    setError(null);
    setHwTesting(true);
    try {
      const data = await apiFetch('/api/v1/hardware/drawer/test', {
        method: 'POST'
      });
      setLastHwOutput(data.result);
      if (data.success) {
        setSuccessMessage(t('drawerKickSuccess'));
      } else {
        setError(`${t('drawerKickFailed')}: ${data.result?.error || 'Unknown error'}`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setHwTesting(false);
    }
  }

  function handleScannerKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const now = performance.now();
    if (e.key === 'Enter') {
      e.preventDefault();
      const code = scannerTestInput.trim();
      if (!code) return;

      let maxDelay = 0;
      let totalDelay = 0;
      for (let i = 1; i < scannerKeyTimes.length; i++) {
        const d = scannerKeyTimes[i] - scannerKeyTimes[i - 1];
        totalDelay += d;
        if (d > maxDelay) maxDelay = d;
      }
      const avgDelay = scannerKeyTimes.length > 1 ? totalDelay / (scannerKeyTimes.length - 1) : 0;
      const isBurst = maxDelay <= hwConfig.scanner.maxInterKeyDelayMs && scannerKeyTimes.length >= hwConfig.scanner.minBarcodeLength;

      setScannerTestLog(prev => [
        { code, type: isBurst ? 'BURST (Scanner)' : 'MANUAL (Keyboard)', delay: Math.round(avgDelay) },
        ...prev.slice(0, 9)
      ]);
      setScannerTestInput('');
      setScannerKeyTimes([]);
      return;
    }

    if (e.key.length === 1) {
      setScannerKeyTimes(prev => [...prev, now]);
    }
  }

  if (isFirstRun) {
    return (
      <FirstRunWizard
        apiBaseUrl={`http://127.0.0.1:${runtimeInfo.port}`}
        lang={lang}
        onComplete={async (owner) => {
          setIsFirstRun(false);
          setSuccessMessage(lang === 'ar' ? `مرحباً ${owner.displayName}، تم إعداد حساب المالك بنجاح!` : `Welcome ${owner.displayName}, owner account created!`);
          await loadUsers();
        }}
      />
    );
  }

  if (!activeSession) {
    return (
      <LoginScreen
        apiFetch={apiFetch}
        lang={lang}
        t={t}
        onToggleLanguage={() => setLang(lang === 'ar' ? 'en' : 'ar')}
        onLoginSuccess={(sessionData) => {
          setActiveSession(sessionData);
          try {
            sessionStorage.setItem('pos_active_session', JSON.stringify(sessionData));
          } catch {}
          loadAllData(runtimeInfo.port, runtimeInfo.secret);
        }}
      />
    );
  }

  if (mainView === 'pos') {
    return (
      <div dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        <PosRegister
          apiFetch={apiFetch}
          t={t}
          lang={lang}
          currentUser={activeSession.user}
          onSwitchUser={handleLogout}
          onLockScreen={handleLogout}
          onSwitchToAdmin={() => setMainView('admin')}
          onToggleLanguage={() => setLang(lang === 'ar' ? 'en' : 'ar')}
        />
      </div>
    );
  }

  return (
    <div className="container" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Top Bar */}
      <header className="top-bar">
        <div className="title-area">
          <h1>{t('appName')}</h1>
          <p>{t('subtitle')}</p>
        </div>
        <div className="header-controls">
          <button
            className="btn btn-primary"
            style={{ marginInlineEnd: '8px' }}
            onClick={() => setMainView('pos')}
            id="btn-back-to-pos"
          >
            🛒 {t('posMode')}
          </button>
          <span className={`badge ${health?.status === 'healthy' ? 'badge-success' : 'badge-danger'}`}>
            {health ? t(health.status as TranslationKey) : t('connecting')}
          </span>
          <span className="badge badge-info" style={{ marginInlineEnd: '8px' }}>
            👤 {activeSession.user.displayName}
          </span>
          <button
            className="btn btn-secondary"
            style={{ marginInlineEnd: '8px' }}
            onClick={handleLogout}
            id="btn-logout"
            title={lang === 'ar' ? 'تسجيل الخروج' : 'Log out'}
          >
            🚪 {lang === 'ar' ? 'خروج' : 'Logout'}
          </button>
          <button
            className="lang-btn"
            onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
            title="Switch Language"
          >
            🌐 {t('switchLanguage')}
          </button>
        </div>
      </header>

      {/* Alert Messages */}
      {error && (
        <div className="alert alert-danger">
          <span><strong>{t('error')}:</strong> {error}</span>
          <button className="btn btn-sm btn-secondary" onClick={() => setError(null)}>✕</button>
        </div>
      )}

      {successMessage && (
        <div className="alert alert-success">
          <span><strong>{t('success')}:</strong> {successMessage}</span>
          <button className="btn btn-sm btn-secondary" onClick={() => setSuccessMessage(null)}>✕</button>
        </div>
      )}

      {/* Navigation Tabs */}
      <nav className="tabs-nav">
        <button
          className={`tab-btn ${activeTab === 'users' ? 'active' : ''}`}
          onClick={() => setActiveTab('users')}
        >
          👥 {t('users')} ({users.length})
        </button>
        <button
          className={`tab-btn ${activeTab === 'roles' ? 'active' : ''}`}
          onClick={() => setActiveTab('roles')}
        >
          🛡️ {t('roles')} ({roles.length})
        </button>
        <button
          className={`tab-btn ${activeTab === 'devices' ? 'active' : ''}`}
          onClick={() => setActiveTab('devices')}
        >
          💻 {t('devices')} ({devices.length})
        </button>
        <button
          className={`tab-btn ${activeTab === 'sessions' ? 'active' : ''}`}
          onClick={() => setActiveTab('sessions')}
        >
          🔑 {t('sessions')} ({sessions.length})
        </button>
        <button
          className={`tab-btn ${activeTab === 'inventory' ? 'active' : ''}`}
          onClick={() => setActiveTab('inventory')}
          id="tab-btn-inventory"
        >
          📦 {t('inventory')}
        </button>
        <button
          className={`tab-btn ${activeTab === 'customers' ? 'active' : ''}`}
          onClick={() => setActiveTab('customers')}
          id="tab-btn-customers"
        >
          👥 {t('customers')}
        </button>
        <button
          className={`tab-btn ${activeTab === 'hardware' ? 'active' : ''}`}
          onClick={() => setActiveTab('hardware')}
          id="tab-btn-hardware"
        >
          🖨️ {t('hardware')}
        </button>
        <button
          className={`tab-btn ${activeTab === 'modules' ? 'active' : ''}`}
          onClick={() => setActiveTab('modules')}
          id="tab-btn-modules"
        >
          🏬 {t('businessModules')}
        </button>
        <button
          className={`tab-btn ${activeTab === 'reports' ? 'active' : ''}`}
          onClick={() => setActiveTab('reports')}
          id="tab-btn-reports"
        >
          📊 {t('reports')}
        </button>
        <button
          className={`tab-btn ${activeTab === 'fiscal' ? 'active' : ''}`}
          onClick={() => setActiveTab('fiscal')}
          id="tab-btn-fiscal"
        >
          🏛️ {t('fiscal')}
        </button>
        <button
          className={`tab-btn ${activeTab === 'backups' ? 'active' : ''}`}
          onClick={() => setActiveTab('backups')}
          id="tab-btn-backups"
        >
          💾 {t('backups')}
        </button>
        <button
          className={`tab-btn ${activeTab === 'status' ? 'active' : ''}`}
          onClick={() => setActiveTab('status')}
        >
          ⚡ {t('status')}
        </button>
      </nav>

      {/* TAB 1: USERS */}
      {activeTab === 'users' && (
        <section>
          <div className="section-header">
            <div>
              <h2>{t('usersTitle')}</h2>
              <p>{t('usersSubtitle')}</p>
            </div>
            <button className="btn btn-primary" onClick={() => setShowAddUserModal(true)}>
              + {t('addUser')}
            </button>
          </div>

          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>{t('username')}</th>
                  <th>{t('displayName')}</th>
                  <th>{t('userRoles')}</th>
                  <th>{t('statusLabel')}</th>
                  <th>{t('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {users.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: '32px' }}>
                      {t('noUsersFound')}
                    </td>
                  </tr>
                ) : (
                  users.map((u) => (
                    <tr key={u.id}>
                      <td style={{ fontWeight: 600 }}>{u.username}</td>
                      <td>{u.displayName}</td>
                      <td>
                        {u.roles.map((r) => (
                          <span key={r.id} className="badge badge-neutral" style={{ margin: '2px 4px' }}>
                            {r.name}
                          </span>
                        ))}
                      </td>
                      <td>
                        <span className={`badge ${u.status === 'ACTIVE' ? 'badge-success' : 'badge-danger'}`}>
                          {u.status === 'ACTIVE' ? t('active') : t('disabled')}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '8px' }}>
                          <button
                            className="btn btn-sm btn-secondary"
                            onClick={() => {
                              setSelectedUserForPin(u);
                              setShowPinModal(true);
                            }}
                          >
                            🔑 {t('changePin')}
                          </button>
                          <button
                            className={`btn btn-sm ${u.status === 'ACTIVE' ? 'btn-danger' : 'btn-primary'}`}
                            onClick={() => handleToggleUserStatus(u)}
                          >
                            {u.status === 'ACTIVE' ? t('deactivateUser') : t('activateUser')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 2: ROLES & RBAC */}
      {activeTab === 'roles' && (
        <section>
          <div className="section-header">
            <div>
              <h2>{t('rolesTitle')}</h2>
              <p>{t('rolesSubtitle')}</p>
            </div>
            <button className="btn btn-primary" onClick={() => setShowAddRoleModal(true)}>
              + {t('addRole')}
            </button>
          </div>

          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>{t('roleName')}</th>
                  <th>{t('assignedPermissions')}</th>
                  <th>{t('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {roles.length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ textAlign: 'center', padding: '32px' }}>
                      {t('noRolesFound')}
                    </td>
                  </tr>
                ) : (
                  roles.map((r) => (
                    <tr key={r.id}>
                      <td style={{ fontWeight: 700, width: '220px' }}>{r.name}</td>
                      <td>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                          {r.permissions.map((p) => (
                            <span key={p.id} className="badge badge-neutral" title={p.description}>
                              {p.code}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td style={{ width: '180px' }}>
                        <button
                          className="btn btn-sm btn-secondary"
                          onClick={() => {
                            setSelectedRoleForPerms(r);
                            setEditPermCodes(r.permissions.map((p) => p.code));
                            setShowEditRolePermsModal(true);
                          }}
                        >
                          ⚙️ {t('editRolePermissions')}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 3: DEVICES & PAIRING */}
      {activeTab === 'devices' && (
        <section>
          <div className="section-header">
            <div>
              <h2>{t('devicesTitle')}</h2>
              <p>{t('devicesSubtitle')}</p>
            </div>
            <button className="btn btn-primary" onClick={handleGeneratePairingCode}>
              📱 {t('generatePairingCode')}
            </button>
          </div>

          {/* Pairing Code Dialog / Alert */}
          {pairingCodeInfo && (
            <div className="card" style={{ marginBottom: '24px', borderColor: 'var(--primary)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h3 style={{ margin: 0, color: '#60a5fa' }}>{t('pairingCodeTitle')}</h3>
                <button className="btn btn-sm btn-secondary" onClick={() => setPairingCodeInfo(null)}>
                  ✕ {t('close')}
                </button>
              </div>
              <p style={{ marginTop: '8px', color: 'var(--text-muted)' }}>{t('pairingCodeNotice')}</p>
              <div className="pairing-code-box">
                <span className="pairing-code-digits">{pairingCodeInfo.code}</span>
              </div>
              <small style={{ color: 'var(--text-muted)' }}>{t('codeExpiresIn')}</small>
            </div>
          )}

          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>{t('deviceCode')}</th>
                  <th>{t('deviceName')}</th>
                  <th>{t('deviceType')}</th>
                  <th>{t('statusLabel')}</th>
                  <th>{t('pairedAt')}</th>
                  <th>{t('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {devices.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: '32px' }}>
                      {t('noDevicesFound')}
                    </td>
                  </tr>
                ) : (
                  devices.map((d) => (
                    <tr key={d.id}>
                      <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>{d.device_code}</td>
                      <td>{d.name}</td>
                      <td>
                        <span className="badge badge-neutral">{d.device_type}</span>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            d.status === 'ACTIVE'
                              ? 'badge-success'
                              : d.status === 'DISABLED'
                              ? 'badge-warning'
                              : 'badge-danger'
                          }`}
                        >
                          {d.status === 'ACTIVE'
                            ? t('active')
                            : d.status === 'DISABLED'
                            ? t('disabled')
                            : t('revoked')}
                        </span>
                      </td>
                      <td>{new Date(d.paired_at).toLocaleDateString()}</td>
                      <td>
                        <div style={{ display: 'flex', gap: '8px' }}>
                          {d.status !== 'REVOKED' && (
                            <>
                              <button
                                className={`btn btn-sm ${d.status === 'ACTIVE' ? 'btn-secondary' : 'btn-primary'}`}
                                onClick={() =>
                                  handleUpdateDeviceStatus(d.id, d.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE')
                                }
                              >
                                {d.status === 'ACTIVE' ? t('disableDevice') : t('enableDevice')}
                              </button>
                              <button
                                className="btn btn-sm btn-danger"
                                onClick={() => handleUpdateDeviceStatus(d.id, 'REVOKED')}
                              >
                                🚫 {t('revokeDevice')}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 4: SESSIONS */}
      {activeTab === 'sessions' && (
        <section>
          <div className="section-header">
            <div>
              <h2>{t('sessionsTitle')}</h2>
              <p>{t('sessionsSubtitle')}</p>
            </div>
            <button className="btn btn-secondary" onClick={loadSessions}>
              🔄 {t('refresh')}
            </button>
          </div>

          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>{t('username')}</th>
                  <th>{t('deviceCode')}</th>
                  <th>{t('statusLabel')}</th>
                  <th>{t('startedAt')}</th>
                  <th>{t('expiresAt')}</th>
                  <th>{t('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {sessions.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: '32px' }}>
                      {t('noActiveSessions')}
                    </td>
                  </tr>
                ) : (
                  sessions.map((s) => (
                    <tr key={s.id}>
                      <td style={{ fontWeight: 600 }}>
                        {s.display_name} <small style={{ color: 'var(--text-muted)' }}>({s.username})</small>
                      </td>
                      <td>{s.device_code}</td>
                      <td>
                        <span
                          className={`badge ${
                            s.status === 'ACTIVE'
                              ? 'badge-success'
                              : s.status === 'LOCKED'
                              ? 'badge-warning'
                              : 'badge-danger'
                          }`}
                        >
                          {s.status === 'ACTIVE' ? t('active') : s.status === 'LOCKED' ? t('locked') : s.status}
                        </span>
                      </td>
                      <td>{new Date(s.started_at).toLocaleTimeString()}</td>
                      <td>{new Date(s.expires_at).toLocaleTimeString()}</td>
                      <td>
                        <button
                          className="btn btn-sm btn-danger"
                          onClick={() => handleRevokeSession(s.id)}
                        >
                          ✕ {t('revokeSession')}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB: HARDWARE CONFIGURATION & TESTING (Phase 4) */}
      {activeTab === 'hardware' && (
        <section id="section-hardware-management">
          <div className="section-header">
            <div>
              <h2>{t('hardwareTitle')}</h2>
              <p>{t('hardwareSubtitle')}</p>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                className="btn btn-primary"
                onClick={handleSaveHardwareConfig}
                id="btn-save-hardware"
              >
                💾 {t('save')}
              </button>
            </div>
          </div>

          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '20px' }}>
            {/* CARD 1: THERMAL RECEIPT PRINTER */}
            <div className="card">
              <h3>🖨️ {t('printerSettings')}</h3>
              
              <div className="form-group">
                <label>{t('printerType')}</label>
                <select
                  className="form-control"
                  value={hwConfig.printer.type}
                  onChange={(e) => setHwConfig({
                    ...hwConfig,
                    printer: { ...hwConfig.printer, type: e.target.value as any }
                  })}
                  id="select-printer-type"
                >
                  <option value="MOCK">{t('printerMock')}</option>
                  <option value="NETWORK">{t('printerNetwork')}</option>
                  <option value="SYSTEM">{t('printerSystem')}</option>
                </select>
              </div>

              {hwConfig.printer.type === 'NETWORK' && (
                <>
                  <div className="form-group">
                    <label>{t('networkAddress')}</label>
                    <input
                      type="text"
                      className="form-control"
                      value={hwConfig.printer.networkAddress || ''}
                      onChange={(e) => setHwConfig({
                        ...hwConfig,
                        printer: { ...hwConfig.printer, networkAddress: e.target.value }
                      })}
                      placeholder="e.g. 192.168.1.200"
                      id="input-printer-ip"
                    />
                  </div>
                  <div className="form-group">
                    <label>{t('networkPort')}</label>
                    <input
                      type="number"
                      className="form-control"
                      value={hwConfig.printer.networkPort}
                      onChange={(e) => setHwConfig({
                        ...hwConfig,
                        printer: { ...hwConfig.printer, networkPort: parseInt(e.target.value, 10) || 9100 }
                      })}
                      placeholder="9100"
                      id="input-printer-port"
                    />
                  </div>
                </>
              )}

              <div className="form-group">
                <label>{t('paperWidth')}</label>
                <select
                  className="form-control"
                  value={hwConfig.printer.paperWidthMm}
                  onChange={(e) => setHwConfig({
                    ...hwConfig,
                    printer: { ...hwConfig.printer, paperWidthMm: parseInt(e.target.value, 10) as any }
                  })}
                  id="select-paper-width"
                >
                  <option value="80">80mm (576 dots / Standard POS)</option>
                  <option value="58">58mm (384 dots / Compact)</option>
                </select>
              </div>

              <div className="form-group">
                <label>{t('arabicStrategy')}</label>
                <select
                  className="form-control"
                  value={hwConfig.printer.arabicStrategy}
                  onChange={(e) => setHwConfig({
                    ...hwConfig,
                    printer: { ...hwConfig.printer, arabicStrategy: e.target.value as any }
                  })}
                  id="select-arabic-strategy"
                >
                  <option value="RASTER">{t('arabicRaster')}</option>
                  <option value="TEXT">{t('arabicText')}</option>
                </select>
              </div>

              <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px' }}>
                <input
                  type="checkbox"
                  id="chk-auto-cut"
                  checked={hwConfig.printer.autoCut}
                  onChange={(e) => setHwConfig({
                    ...hwConfig,
                    printer: { ...hwConfig.printer, autoCut: e.target.checked }
                  })}
                />
                <label htmlFor="chk-auto-cut" style={{ margin: 0, cursor: 'pointer' }}>{t('autoCut')}</label>
              </div>

              <div style={{ marginTop: '18px' }}>
                <button
                  className="btn btn-secondary"
                  style={{ width: '100%' }}
                  onClick={handleTestPrinter}
                  disabled={hwTesting}
                  id="btn-test-printer"
                >
                  📄 {hwTesting ? t('loading') : t('testPrinter')}
                </button>
              </div>
            </div>

            {/* CARD 2: CASH DRAWER */}
            <div className="card">
              <h3>💰 {t('drawerSettings')}</h3>

              <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                  type="checkbox"
                  id="chk-drawer-enabled"
                  checked={hwConfig.drawer.enabled}
                  onChange={(e) => setHwConfig({
                    ...hwConfig,
                    drawer: { ...hwConfig.drawer, enabled: e.target.checked }
                  })}
                />
                <label htmlFor="chk-drawer-enabled" style={{ margin: 0, cursor: 'pointer' }}>{t('drawerEnabled')}</label>
              </div>

              <div className="form-group" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                  type="checkbox"
                  id="chk-open-on-cash"
                  checked={hwConfig.drawer.openOnCashSale}
                  onChange={(e) => setHwConfig({
                    ...hwConfig,
                    drawer: { ...hwConfig.drawer, openOnCashSale: e.target.checked }
                  })}
                />
                <label htmlFor="chk-open-on-cash" style={{ margin: 0, cursor: 'pointer' }}>{t('openOnCashSale')}</label>
              </div>

              <div className="form-group">
                <label>{t('kickPin')}</label>
                <select
                  className="form-control"
                  value={hwConfig.drawer.kickPin}
                  onChange={(e) => setHwConfig({
                    ...hwConfig,
                    drawer: { ...hwConfig.drawer, kickPin: parseInt(e.target.value, 10) as any }
                  })}
                  id="select-drawer-pin"
                >
                  <option value="0">{t('pin2')}</option>
                  <option value="1">{t('pin5')}</option>
                </select>
              </div>

              <div className="form-group">
                <label>{t('pulseDuration')}</label>
                <input
                  type="number"
                  className="form-control"
                  value={hwConfig.drawer.pulseDurationMs}
                  onChange={(e) => setHwConfig({
                    ...hwConfig,
                    drawer: { ...hwConfig.drawer, pulseDurationMs: parseInt(e.target.value, 10) || 50 }
                  })}
                  id="input-drawer-pulse"
                />
              </div>

              <div style={{ marginTop: '24px' }}>
                <button
                  className="btn btn-secondary"
                  style={{ width: '100%' }}
                  onClick={handleTestDrawer}
                  disabled={hwTesting || !hwConfig.drawer.enabled}
                  id="btn-test-drawer"
                >
                  🔓 {hwTesting ? t('loading') : t('testDrawer')}
                </button>
              </div>
            </div>

            {/* CARD 3: BARCODE SCANNER */}
            <div className="card">
              <h3>🏷️ {t('scannerSettings')}</h3>

              <div className="form-group">
                <label>{t('maxInterKeyDelay')}</label>
                <input
                  type="number"
                  className="form-control"
                  value={hwConfig.scanner.maxInterKeyDelayMs}
                  onChange={(e) => setHwConfig({
                    ...hwConfig,
                    scanner: { ...hwConfig.scanner, maxInterKeyDelayMs: parseInt(e.target.value, 10) || 50 }
                  })}
                  id="input-scanner-delay"
                />
              </div>

              <div className="form-group">
                <label>{t('minBarcodeLength')}</label>
                <input
                  type="number"
                  className="form-control"
                  value={hwConfig.scanner.minBarcodeLength}
                  onChange={(e) => setHwConfig({
                    ...hwConfig,
                    scanner: { ...hwConfig.scanner, minBarcodeLength: parseInt(e.target.value, 10) || 4 }
                  })}
                  id="input-scanner-min-len"
                />
              </div>

              <div className="form-group">
                <label>{t('testScanner')}</label>
                <input
                  type="text"
                  className="form-control"
                  value={scannerTestInput}
                  onChange={(e) => setScannerTestInput(e.target.value)}
                  onKeyDown={handleScannerKeyDown}
                  placeholder={t('scannerPlaceholder')}
                  id="input-scanner-test"
                />
              </div>

              <div style={{ marginTop: '10px' }}>
                <small style={{ color: 'var(--text-muted)' }}>Recent Test Scans:</small>
                <div style={{ maxHeight: '100px', overflowY: 'auto', marginTop: '4px', fontSize: '12px' }}>
                  {scannerTestLog.length === 0 ? (
                    <div style={{ color: 'var(--text-muted)' }}>No test scans recorded yet.</div>
                  ) : (
                    scannerTestLog.map((item, idx) => (
                      <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
                        <span><strong>{item.code}</strong> ({item.delay}ms avg)</span>
                        <span className={`badge ${item.type.includes('Scanner') ? 'badge-success' : 'badge-warning'}`}>
                          {item.type}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* CARD 4: DIAGNOSTICS & LAST OUTPUT */}
            {lastHwOutput && (
              <div className="card" style={{ gridColumn: '1 / -1' }}>
                <h3>⚡ {t('lastHardwareOutput')}</h3>
                <pre style={{
                  background: 'rgba(0,0,0,0.4)',
                  padding: '12px',
                  borderRadius: '8px',
                  overflowX: 'auto',
                  fontSize: '12px',
                  color: '#38bdf8'
                }}>
                  {JSON.stringify(lastHwOutput, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB: INVENTORY & PURCHASING */}
      {activeTab === 'inventory' && (
        <InventoryAdmin
          apiFetch={apiFetch}
          t={t}
          lang={lang}
          currentUser={activeSession.user}
          onError={(msg) => setError(msg)}
          onSuccess={(msg) => setSuccessMessage(msg)}
        />
      )}

      {/* TAB: CUSTOMERS & CREDIT (Phase 6) */}
      {activeTab === 'customers' && (
        <CustomersAdmin
          apiFetch={apiFetch}
          t={t}
          lang={lang}
          currentUser={activeSession.user}
          onError={(msg) => setError(msg)}
          onSuccess={(msg) => setSuccessMessage(msg)}
        />
      )}

      {/* TAB: BUSINESS MODULES (Phase 7 - Grocery & Clothing) */}
      {activeTab === 'modules' && (
        <section id="section-business-modules">
          <div className="section-header">
            <div>
              <h2>{t('businessModulesTitle')}</h2>
              <p>{t('businessModulesSubtitle')}</p>
            </div>
          </div>
          <BusinessModulesAdmin
            apiFetch={apiFetch}
            t={t}
            lang={lang}
            onError={(msg) => setError(msg)}
            onSuccess={(msg) => setSuccessMessage(msg)}
          />
        </section>
      )}

      {/* TAB: MANAGEMENT REPORTS (Phase 8) */}
      {activeTab === 'reports' && (
        <section id="section-reports">
          <ReportsAdmin
            apiFetch={apiFetch}
            t={t}
            lang={lang}
            onError={(msg) => setError(msg)}
            onSuccess={(msg) => setSuccessMessage(msg)}
          />
        </section>
      )}

      {/* TAB: FISCAL INTEGRATION (Phase 9) */}
      {activeTab === 'fiscal' && (
        <section id="section-fiscal">
          <FiscalAdmin
            apiFetch={apiFetch}
            t={t}
            lang={lang}
            onError={(msg) => setError(msg)}
            onSuccess={(msg) => setSuccessMessage(msg)}
          />
        </section>
      )}

      {/* TAB: BACKUP & RECOVERY (Phase 11 & 12) */}
      {activeTab === 'backups' && (
        <section id="section-backups">
          <BackupAdmin
            apiBaseUrl={`http://127.0.0.1:${runtimeInfo.port}`}
            loopbackSecret={runtimeInfo.secret}
            sessionToken={activeSession?.sessionToken}
            lang={lang}
          />
        </section>
      )}

      {/* TAB 5: SYSTEM STATUS */}
      {activeTab === 'status' && (
        <section>
          <div className="grid">
            <div className="card">
              <h3>{t('hostRuntime')}</h3>
              <div className="row">
                <span className="row-label">{t('process')}:</span>
                <span className="row-value" style={{ color: '#34d399' }}>{t('processActive')}</span>
              </div>
              <div className="row">
                <span className="row-label">{t('appVersion')}:</span>
                <span className="row-value">{health?.application.version || '0.2.0'}</span>
              </div>
              <div className="row">
                <span className="row-label">{t('nodeVersion')}:</span>
                <span className="row-value">{health?.application.nodeVersion}</span>
              </div>
              <div className="row">
                <span className="row-label">{t('platform')}:</span>
                <span className="row-value">{health?.application.platform}</span>
              </div>
              <div className="row">
                <span className="row-label">{t('uptime')}:</span>
                <span className="row-value">{health?.application.uptimeSeconds} {t('seconds')}</span>
              </div>
            </div>

            <div className="card">
              <h3>{t('localApiStatus')}</h3>
              <div className="row">
                <span className="row-label">{t('endpoint')}:</span>
                <span className="row-value">http://127.0.0.1:{runtimeInfo.port}</span>
              </div>
              <div className="row">
                <span className="row-label">{t('networkMode')}:</span>
                <span className="row-value">
                  {health?.application.mode === 'network' ? t('networkHost') : t('singlePc')}
                </span>
              </div>
              <div className="row">
                <span className="row-label">{t('loopbackSecret')}:</span>
                <span className="row-value" style={{ color: '#34d399' }}>{t('verified')}</span>
              </div>
              <div className="row">
                <span className="row-label">{t('activeSessionsCount')}:</span>
                <span className="row-value">{sessions.length}</span>
              </div>
            </div>

            <div className="card">
              <h3>{t('databaseDiagnostics')}</h3>
              <div className="row">
                <span className="row-label">{t('dbFile')}:</span>
                <span className="row-value" style={{ fontSize: '12px', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {health?.database.path}
                </span>
              </div>
              <div className="row">
                <span className="row-label">{t('storageLocation')}:</span>
                <span className="row-value" style={{ color: health?.database.isOutsideInstallDir ? '#34d399' : '#f87171' }}>
                  {health?.database.isOutsideInstallDir ? t('safeStorageOk') : t('safeStorageWarn')}
                </span>
              </div>
              <div className="row">
                <span className="row-label">{t('integrityCheck')}:</span>
                <span className="row-value" style={{ color: '#34d399' }}>{health?.database.integrityCheck}</span>
              </div>
              <div className="row">
                <span className="row-label">{t('walJournal')}:</span>
                <span className="row-value">{health?.database.pragmas.journalMode}</span>
              </div>
              <div className="row">
                <span className="row-label">{t('schemaVersion')}:</span>
                <span className="row-value">v{health?.database.schemaVersion}</span>
              </div>
            </div>

            {/* CARD 4: DIAGNOSTICS LOGS EXPORT */}
            <div className="card" style={{ gridColumn: '1 / -1' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <h3 style={{ margin: '0 0 4px 0' }}>📋 {t('exportDiagnostics')}</h3>
                  <p style={{ margin: 0, color: 'var(--text-muted, #94a3b8)', fontSize: '0.9rem' }}>
                    {t('exportDiagnosticsDesc')}
                  </p>
                </div>
                <button
                  className="btn btn-secondary"
                  id="btn-export-diagnostics"
                  onClick={async () => {
                    try {
                      const res = await apiFetch('/api/v1/system/diagnostics');
                      const jsonStr = JSON.stringify(res.diagnostics, null, 2);
                      const blob = new Blob([jsonStr], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const link = document.createElement('a');
                      link.href = url;
                      link.download = `pos-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
                      document.body.appendChild(link);
                      link.click();
                      document.body.removeChild(link);
                      URL.revokeObjectURL(url);
                      setSuccessMessage(t('diagnosticsExportedSuccess'));
                    } catch (err: any) {
                      setError(err.message || 'Failed to export diagnostics');
                    }
                  }}
                >
                  📥 {t('exportDiagnostics')}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* MODAL: ADD USER */}
      {showAddUserModal && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h3>{t('addUser')}</h3>
              <button className="btn btn-sm btn-secondary" onClick={() => setShowAddUserModal(false)}>✕</button>
            </div>
            <form onSubmit={handleCreateUser}>
              <div className="modal-body">
                <div className="form-group">
                  <label>{t('username')} *</label>
                  <input
                    type="text"
                    required
                    className="form-control"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="e.g. cashier2"
                  />
                </div>
                <div className="form-group">
                  <label>{t('displayName')} *</label>
                  <input
                    type="text"
                    required
                    className="form-control"
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    placeholder="e.g. Ali Ahmed"
                  />
                </div>
                <div className="form-group">
                  <label>{t('pin')} *</label>
                  <input
                    type="password"
                    required
                    className="form-control"
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value)}
                    placeholder={t('pinPlaceholder')}
                  />
                </div>
                <div className="form-group">
                  <label>{t('userRoles')}</label>
                  <div className="checkbox-list">
                    {roles.map((r) => (
                      <label key={r.id} className="checkbox-item">
                        <input
                          type="checkbox"
                          checked={newUserRoleIds.includes(r.id)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setNewUserRoleIds([...newUserRoleIds, r.id]);
                            } else {
                              setNewUserRoleIds(newUserRoleIds.filter((id) => id !== r.id));
                            }
                          }}
                        />
                        <span>{r.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setShowAddUserModal(false)}>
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

      {/* MODAL: CHANGE PIN */}
      {showPinModal && selectedUserForPin && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h3>{t('changePin')}: {selectedUserForPin.displayName}</h3>
              <button className="btn btn-sm btn-secondary" onClick={() => setShowPinModal(false)}>✕</button>
            </div>
            <form onSubmit={handleUpdatePin}>
              <div className="modal-body">
                <div className="form-group">
                  <label>{t('pin')} *</label>
                  <input
                    type="password"
                    required
                    className="form-control"
                    value={updatedPin}
                    onChange={(e) => setUpdatedPin(e.target.value)}
                    placeholder={t('pinPlaceholder')}
                    autoFocus
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setShowPinModal(false)}>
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

      {/* MODAL: ADD ROLE */}
      {showAddRoleModal && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h3>{t('addRole')}</h3>
              <button className="btn btn-sm btn-secondary" onClick={() => setShowAddRoleModal(false)}>✕</button>
            </div>
            <form onSubmit={handleCreateRole}>
              <div className="modal-body">
                <div className="form-group">
                  <label>{t('roleName')} *</label>
                  <input
                    type="text"
                    required
                    className="form-control"
                    value={newRoleName}
                    onChange={(e) => setNewRoleName(e.target.value)}
                    placeholder="e.g. Supervisor"
                  />
                </div>
                <div className="form-group">
                  <label>{t('selectPermissions')}</label>
                  <div className="checkbox-list">
                    {permissions.map((p) => (
                      <label key={p.id} className="checkbox-item">
                        <input
                          type="checkbox"
                          checked={newRolePermCodes.includes(p.code)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setNewRolePermCodes([...newRolePermCodes, p.code]);
                            } else {
                              setNewRolePermCodes(newRolePermCodes.filter((c) => c !== p.code));
                            }
                          }}
                        />
                        <div>
                          <strong>{p.code}</strong>
                          <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>
                            {getPermDescription(p.code)}
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setShowAddRoleModal(false)}>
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

      {/* MODAL: EDIT ROLE PERMISSIONS */}
      {showEditRolePermsModal && selectedRoleForPerms && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h3>{t('editRolePermissions')}: {selectedRoleForPerms.name}</h3>
              <button className="btn btn-sm btn-secondary" onClick={() => setShowEditRolePermsModal(false)}>✕</button>
            </div>
            <form onSubmit={handleUpdateRolePermissions}>
              <div className="modal-body">
                <div className="form-group">
                  <label>{t('selectPermissions')}</label>
                  <div className="checkbox-list" style={{ maxHeight: '280px' }}>
                    {permissions.map((p) => (
                      <label key={p.id} className="checkbox-item">
                        <input
                          type="checkbox"
                          checked={editPermCodes.includes(p.code)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setEditPermCodes([...editPermCodes, p.code]);
                            } else {
                              setEditPermCodes(editPermCodes.filter((c) => c !== p.code));
                            }
                          }}
                        />
                        <div>
                          <strong>{p.code}</strong>
                          <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>
                            {getPermDescription(p.code)}
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setShowEditRolePermsModal(false)}>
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
    </div>
  );
}
