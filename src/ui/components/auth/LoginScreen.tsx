import React, { useState } from 'react';
import { Language, TranslationKey } from '../../i18n/translations';

interface LoginScreenProps {
  apiFetch: (path: string, options?: RequestInit) => Promise<any>;
  onLoginSuccess: (sessionData: {
    sessionToken: string;
    sessionId: string;
    user: { id: string; username: string; displayName: string };
    permissions: string[];
    roles: string[];
  }) => void;
  t: (key: TranslationKey) => string;
  lang: Language;
  onToggleLanguage: () => void;
}

export function LoginScreen({ apiFetch, onLoginSuccess, t, lang, onToggleLanguage }: LoginScreenProps) {
  const [username, setUsername] = useState('admin');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !pin.trim()) {
      setError(lang === 'ar' ? 'يرجى إدخال اسم المستخدم ورمز المرور (PIN)' : 'Please enter username and PIN');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await apiFetch('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          pin: pin.trim()
        })
      });

      if (res.sessionToken) {
        onLoginSuccess(res);
      } else {
        throw new Error(lang === 'ar' ? 'فشل تسجيل الدخول' : 'Login failed');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleKeypadPress = (val: string) => {
    if (val === 'CLEAR') {
      setPin('');
    } else if (val === 'BACK') {
      setPin(prev => prev.slice(0, -1));
    } else {
      if (pin.length < 8) {
        setPin(prev => prev + val);
      }
    }
  };

  return (
    <div
      className="login-container"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      style={{
        display: 'flex',
        minHeight: '100vh',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
        padding: '1.5rem',
        color: '#f8fafc',
        fontFamily: 'system-ui, -apple-system, sans-serif'
      }}
    >
      <div
        className="login-card"
        style={{
          width: '100%',
          maxWidth: '420px',
          background: 'rgba(30, 41, 59, 0.85)',
          backdropFilter: 'blur(16px)',
          borderRadius: '16px',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
          padding: '2rem'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
          <div>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 'bold', margin: 0, color: '#38bdf8' }}>
              {lang === 'ar' ? 'منصة نقاط البيع' : 'POS Platform'}
            </h1>
            <p style={{ margin: '0.25rem 0 0', fontSize: '0.875rem', color: '#94a3b8' }}>
              {lang === 'ar' ? 'تسجيل الدخول إلى النظام' : 'Sign in to station'}
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleLanguage}
            style={{
              background: 'rgba(255, 255, 255, 0.08)',
              border: '1px solid rgba(255, 255, 255, 0.15)',
              color: '#cbd5e1',
              padding: '0.4rem 0.8rem',
              borderRadius: '8px',
              cursor: 'pointer',
              fontSize: '0.875rem'
            }}
          >
            {lang === 'ar' ? 'English' : 'عربي'}
          </button>
        </div>

        {error && (
          <div
            style={{
              padding: '0.75rem 1rem',
              borderRadius: '8px',
              background: 'rgba(239, 68, 68, 0.15)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: '#fca5a5',
              fontSize: '0.875rem',
              marginBottom: '1.25rem'
            }}
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: '1rem' }}>
            <label style={{ display: 'block', fontSize: '0.875rem', color: '#cbd5e1', marginBottom: '0.5rem' }}>
              {lang === 'ar' ? 'اسم المستخدم' : 'Username'}
            </label>
            <input
              id="login-username"
              type="text"
              value={username}
              onChange={e => setUsername(e.target.value)}
              placeholder={lang === 'ar' ? 'اسم المستخدم' : 'Username'}
              disabled={loading}
              style={{
                width: '100%',
                padding: '0.75rem 1rem',
                borderRadius: '8px',
                background: '#0f172a',
                border: '1px solid #334155',
                color: '#f8fafc',
                fontSize: '1rem',
                outline: 'none',
                boxSizing: 'border-box'
              }}
            />
          </div>

          <div style={{ marginBottom: '1.25rem' }}>
            <label style={{ display: 'block', fontSize: '0.875rem', color: '#cbd5e1', marginBottom: '0.5rem' }}>
              {lang === 'ar' ? 'رمز المرور (PIN)' : 'PIN Code'}
            </label>
            <input
              id="login-pin"
              type="password"
              value={pin}
              onChange={e => setPin(e.target.value)}
              placeholder="••••"
              maxLength={8}
              disabled={loading}
              style={{
                width: '100%',
                padding: '0.75rem 1rem',
                borderRadius: '8px',
                background: '#0f172a',
                border: '1px solid #334155',
                color: '#f8fafc',
                fontSize: '1.25rem',
                textAlign: 'center',
                letterSpacing: '0.25rem',
                outline: 'none',
                boxSizing: 'border-box'
              }}
            />
          </div>

          {/* Touch Keypad */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: '0.5rem',
              marginBottom: '1.5rem'
            }}
          >
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'CLEAR', '0', 'BACK'].map(k => (
              <button
                key={k}
                type="button"
                onClick={() => handleKeypadPress(k)}
                disabled={loading}
                style={{
                  padding: '0.75rem',
                  fontSize: k.length > 1 ? '0.75rem' : '1.25rem',
                  fontWeight: '600',
                  background: k === 'CLEAR' ? '#7f1d1d' : k === 'BACK' ? '#334155' : 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  borderRadius: '8px',
                  color: '#f8fafc',
                  cursor: 'pointer'
                }}
              >
                {k === 'CLEAR' ? (lang === 'ar' ? 'مسح' : 'Clear') : k === 'BACK' ? '⌫' : k}
              </button>
            ))}
          </div>

          <button
            id="login-submit-btn"
            type="submit"
            disabled={loading}
            style={{
              width: '100%',
              padding: '0.875rem',
              borderRadius: '8px',
              background: '#0284c7',
              border: 'none',
              color: '#ffffff',
              fontSize: '1rem',
              fontWeight: '600',
              cursor: loading ? 'not-allowed' : 'pointer',
              opacity: loading ? 0.7 : 1,
              transition: 'background 0.2s ease'
            }}
          >
            {loading ? (lang === 'ar' ? 'جارٍ التحقق...' : 'Signing In...') : (lang === 'ar' ? 'تسجيل الدخول' : 'Sign In')}
          </button>
        </form>
      </div>
    </div>
  );
}
