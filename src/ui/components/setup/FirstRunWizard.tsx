import React, { useState } from 'react';

export interface FirstRunWizardProps {
  apiBaseUrl: string;
  lang: 'ar' | 'en';
  onComplete: (owner: any) => void;
}

export const FirstRunWizard: React.FC<FirstRunWizardProps> = ({ apiBaseUrl, lang, onComplete }) => {
  const isRtl = lang === 'ar';
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('admin');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = displayName.trim();
    const trimmedUser = username.trim().toLowerCase();

    if (!trimmedName) {
      setError(isRtl ? 'يرجى إدخال اسم المالك' : 'Please enter owner name');
      return;
    }
    if (!trimmedUser || trimmedUser.length < 3) {
      setError(isRtl ? 'اسم المستخدم يجب أن يتكون من 3 أحرف على الأقل' : 'Username must be at least 3 characters');
      return;
    }
    if (!pin || pin.length < 4) {
      setError(isRtl ? 'الرمز السري (PIN) يجب أن يكون 4 أرقام أو أكثر' : 'PIN must be at least 4 digits');
      return;
    }
    if (pin !== confirmPin) {
      setError(isRtl ? 'الرمز السري غير متطابق' : 'PINs do not match');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${apiBaseUrl}/api/v1/system/setup-owner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: trimmedUser,
          displayName: trimmedName,
          pin
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error?.message || (isRtl ? 'فشل إنشاء حساب المالك' : 'Failed to create owner account'));
      }

      onComplete(data.owner);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.85)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 99999,
        direction: isRtl ? 'rtl' : 'ltr',
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
      }}
    >
      <div
        style={{
          backgroundColor: '#1e293b',
          border: '1px solid #334155',
          borderRadius: '16px',
          padding: '36px',
          width: '100%',
          maxWidth: '460px',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.6)',
          color: '#f8fafc'
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: '24px' }}>
          <div style={{ fontSize: '42px', marginBottom: '8px' }}>🔐</div>
          <h2 style={{ margin: 0, fontSize: '22px', fontWeight: 700, color: '#f1f5f9' }}>
            {isRtl ? 'إعداد النظام لأول مرة' : 'First-Run System Setup'}
          </h2>
          <p style={{ margin: '8px 0 0 0', fontSize: '13px', color: '#94a3b8', lineHeight: 1.5 }}>
            {isRtl
              ? 'لا يوجد حساب مالك مسجل في هذا النظام. يرجى إنشاء حساب المالك وتعيين الرمز السري للدخول.'
              : 'No administrator exists on this station. Please create the owner account and PIN to secure your POS.'}
          </p>
        </div>

        {error && (
          <div
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.15)',
              border: '1px solid #ef4444',
              borderRadius: '8px',
              padding: '10px 14px',
              color: '#fca5a5',
              fontSize: '13px',
              marginBottom: '18px'
            }}
          >
            ⚠️ {error}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#cbd5e1', marginBottom: '6px' }}>
              {isRtl ? 'اسم المالك الكامل' : 'Owner Full Name'} *
            </label>
            <input
              type="text"
              id="setup-owner-name"
              required
              value={displayName}
              onChange={e => setDisplayName(e.target.value)}
              placeholder={isRtl ? 'مثال: محمد أحمد (المالك)' : 'e.g. John Doe (Owner)'}
              style={{
                width: '100%',
                padding: '10px 12px',
                backgroundColor: '#0f172a',
                border: '1px solid #475569',
                borderRadius: '8px',
                color: '#f8fafc',
                fontSize: '14px',
                outline: 'none',
                boxSizing: 'border-box'
              }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#cbd5e1', marginBottom: '6px' }}>
              {isRtl ? 'اسم المستخدم لتسجيل الدخول' : 'Username'} *
            </label>
            <input
              type="text"
              id="setup-owner-username"
              required
              value={username}
              onChange={e => setUsername(e.target.value)}
              placeholder="admin"
              style={{
                width: '100%',
                padding: '10px 12px',
                backgroundColor: '#0f172a',
                border: '1px solid #475569',
                borderRadius: '8px',
                color: '#f8fafc',
                fontSize: '14px',
                outline: 'none',
                boxSizing: 'border-box'
              }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#cbd5e1', marginBottom: '6px' }}>
              {isRtl ? 'الرمز السري (PIN) للدخول' : 'Security PIN'} *
            </label>
            <input
              type="password"
              id="setup-owner-pin"
              required
              maxLength={16}
              value={pin}
              onChange={e => setPin(e.target.value)}
              placeholder={isRtl ? '4 أرقام أو أكثر (مثال: 5566)' : '4+ digits (e.g. 5566)'}
              style={{
                width: '100%',
                padding: '10px 12px',
                backgroundColor: '#0f172a',
                border: '1px solid #475569',
                borderRadius: '8px',
                color: '#f8fafc',
                fontSize: '14px',
                letterSpacing: '2px',
                outline: 'none',
                boxSizing: 'border-box'
              }}
            />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#cbd5e1', marginBottom: '6px' }}>
              {isRtl ? 'تأكيد الرمز السري' : 'Confirm PIN'} *
            </label>
            <input
              type="password"
              id="setup-owner-confirm-pin"
              required
              maxLength={16}
              value={confirmPin}
              onChange={e => setConfirmPin(e.target.value)}
              placeholder="••••"
              style={{
                width: '100%',
                padding: '10px 12px',
                backgroundColor: '#0f172a',
                border: '1px solid #475569',
                borderRadius: '8px',
                color: '#f8fafc',
                fontSize: '14px',
                letterSpacing: '2px',
                outline: 'none',
                boxSizing: 'border-box'
              }}
            />
          </div>

          <button
            type="submit"
            id="btn-create-owner"
            disabled={loading}
            style={{
              marginTop: '12px',
              padding: '12px 18px',
              backgroundColor: '#3b82f6',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              fontSize: '14px',
              fontWeight: 600,
              cursor: loading ? 'not-allowed' : 'pointer',
              opacity: loading ? 0.7 : 1,
              transition: 'background 0.2s',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px'
            }}
          >
            {loading ? (isRtl ? 'جاري الإنشاء...' : 'Creating...') : (isRtl ? 'إنشاء حساب المالك وحفظ الأمان' : 'Create Owner Account & Enter POS')}
          </button>
        </form>
      </div>
    </div>
  );
};
