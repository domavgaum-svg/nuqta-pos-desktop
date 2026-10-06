import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from '../../i18n/useTranslation';
import { TranslationKey } from '../../i18n/translations';

interface WeightedBarcodeFormat {
  id: string;
  organization_id: string;
  name: string;
  prefix: string;
  barcode_length: number;
  item_code_start: number;
  item_code_length: number;
  value_start: number;
  value_length: number;
  value_type: 'WEIGHT' | 'PRICE';
  value_scale: number;
  is_active: number;
}

interface ProductBatch {
  id: string;
  variant_id: string;
  batch_number: string;
  expiry_date: string | null;
  received_quantity: number;
  remaining_quantity: number;
  unit_cost_scaled: number | null;
  notes: string | null;
  created_at: string;
}

interface AttributeDefinition {
  id: string;
  name: string;
  display_name_ar: string;
  sort_order: number;
  is_active: number;
}

interface AttributeValue {
  id: string;
  attribute_id: string;
  value: string;
  display_name_ar: string;
  sort_order: number;
  is_active: number;
}

interface AttributeMatrix {
  definition: AttributeDefinition;
  values: AttributeValue[];
}

type TabType = 'grocery-formats' | 'grocery-expiry' | 'clothing-attributes';

export interface BusinessModulesAdminProps {
  apiBase?: string;
  sessionToken?: string;
  apiFetch?: (path: string, options?: any) => Promise<any>;
  t?: (key: TranslationKey) => string;
  lang?: 'ar' | 'en';
  onError?: (msg: string) => void;
  onSuccess?: (msg: string) => void;
}

export function BusinessModulesAdmin({
  apiBase = '',
  sessionToken = '',
  apiFetch,
  t: propT,
  lang: propLang,
  onError,
  onSuccess
}: BusinessModulesAdminProps) {
  const hookTranslation = useTranslation();
  const t = propT || hookTranslation.t;
  const language = propLang || hookTranslation.language;
  const isRtl = language === 'ar';
  const [activeTab, setActiveTab] = useState<TabType>('grocery-formats');

  // Unified fetch helper
  const doFetch = useCallback(async (path: string, options: any = {}) => {
    if (apiFetch) {
      return apiFetch(path, options);
    }
    const headers = {
      'Content-Type': 'application/json',
      ...(sessionToken ? { 'x-session-token': sessionToken } : {})
    };
    const res = await fetch(`${apiBase}${path}`, {
      ...options,
      headers: { ...headers, ...(options.headers || {}) }
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `HTTP ${res.status}`);
    }
    return res.json();
  }, [apiFetch, apiBase, sessionToken]);

  // ── Grocery Barcode Formats State ─────────────────────────────────────────
  const [formats, setFormats] = useState<WeightedBarcodeFormat[]>([]);
  const [formatsLoading, setFormatsLoading] = useState(false);
  const [showFormatForm, setShowFormatForm] = useState(false);
  const [testBarcode, setTestBarcode] = useState('');
  const [testResult, setTestResult] = useState<string | null>(null);
  const [formatForm, setFormatForm] = useState({
    name: '', prefix: '', barcodeLength: 13, itemCodeStart: 2, itemCodeLength: 5,
    valueStart: 7, valueLength: 5, valueType: 'WEIGHT' as 'WEIGHT' | 'PRICE', valueScale: 3
  });

  // ── Grocery Expiry State ──────────────────────────────────────────────────
  const [expiringBatches, setExpiringBatches] = useState<ProductBatch[]>([]);
  const [expiryLoading, setExpiryLoading] = useState(false);
  const [withinDays, setWithinDays] = useState(30);

  // ── Clothing Attributes State ─────────────────────────────────────────────
  const [attributeMatrix, setAttributeMatrix] = useState<AttributeMatrix[]>([]);
  const [attrLoading, setAttrLoading] = useState(false);
  const [showAttrForm, setShowAttrForm] = useState(false);
  const [selectedAttrId, setSelectedAttrId] = useState<string | null>(null);
  const [showValueForm, setShowValueForm] = useState(false);
  const [attrForm, setAttrForm] = useState({ name: '', displayNameAr: '' });
  const [valueForm, setValueForm] = useState({ value: '', displayNameAr: '' });

  // ─── Data Fetchers ────────────────────────────────────────────────────────

  const fetchFormats = useCallback(async () => {
    setFormatsLoading(true);
    try {
      const d = await doFetch('/api/v1/grocery/formats');
      setFormats(d.formats || []);
    } catch (err) {
      if (onError) onError((err as Error).message);
    } finally {
      setFormatsLoading(false);
    }
  }, [doFetch, onError]);

  const fetchExpiringBatches = useCallback(async () => {
    setExpiryLoading(true);
    try {
      const d = await doFetch(`/api/v1/grocery/expiring?withinDays=${withinDays}`);
      setExpiringBatches(d.batches || []);
    } catch (err) {
      if (onError) onError((err as Error).message);
    } finally {
      setExpiryLoading(false);
    }
  }, [doFetch, withinDays, onError]);

  const fetchAttributeMatrix = useCallback(async () => {
    setAttrLoading(true);
    try {
      const d = await doFetch('/api/v1/clothing/attributes');
      setAttributeMatrix(d.attributes || []);
    } catch (err) {
      if (onError) onError((err as Error).message);
    } finally {
      setAttrLoading(false);
    }
  }, [doFetch, onError]);

  useEffect(() => {
    if (activeTab === 'grocery-formats') void fetchFormats();
    else if (activeTab === 'grocery-expiry') void fetchExpiringBatches();
    else if (activeTab === 'clothing-attributes') void fetchAttributeMatrix();
  }, [activeTab, fetchFormats, fetchExpiringBatches, fetchAttributeMatrix]);

  // ─── Handlers ─────────────────────────────────────────────────────────────

  const handleCreateFormat = async () => {
    try {
      await doFetch('/api/v1/grocery/formats', {
        method: 'POST',
        body: JSON.stringify({
          name: formatForm.name, prefix: formatForm.prefix,
          barcodeLength: formatForm.barcodeLength,
          itemCodeStart: formatForm.itemCodeStart,
          itemCodeLength: formatForm.itemCodeLength,
          valueStart: formatForm.valueStart,
          valueLength: formatForm.valueLength,
          valueType: formatForm.valueType,
          valueScale: formatForm.valueScale
        })
      });
      setShowFormatForm(false);
      setFormatForm({ name: '', prefix: '', barcodeLength: 13, itemCodeStart: 2, itemCodeLength: 5, valueStart: 7, valueLength: 5, valueType: 'WEIGHT', valueScale: 3 });
      if (onSuccess) onSuccess(t('formatCreatedSuccess'));
      void fetchFormats();
    } catch (err) {
      if (onError) onError((err as Error).message);
    }
  };

  const handleTestBarcode = async () => {
    if (!testBarcode.trim()) return;
    try {
      const d = await doFetch('/api/v1/grocery/parse-barcode', {
        method: 'POST',
        body: JSON.stringify({ barcode: testBarcode.trim() })
      });
      const res = d.result;
      if (!res || !res.isWeighted) {
        setTestResult(`✗ ${t('barcodeNoMatch')}`);
      } else {
        const parts = [`✓ ${t('barcodeMatch')}`, `Code: ${res.itemCode}`];
        if (res.weightGrams !== undefined) parts.push(`Weight: ${res.weightGrams}${t('weightGramsUnit')}`);
        if (res.priceMinor !== undefined) parts.push(`Price: ${(res.priceMinor / 100).toFixed(2)} ${t('priceCurrencyUnit')}`);
        setTestResult(parts.join(' | '));
      }
    } catch {
      setTestResult(t('errorParsingBarcode'));
    }
  };

  const handleCreateAttr = async () => {
    try {
      await doFetch('/api/v1/clothing/attributes', {
        method: 'POST',
        body: JSON.stringify({ name: attrForm.name, displayNameAr: attrForm.displayNameAr })
      });
      setShowAttrForm(false);
      setAttrForm({ name: '', displayNameAr: '' });
      if (onSuccess) onSuccess(t('attributeCreatedSuccess'));
      void fetchAttributeMatrix();
    } catch (err) {
      if (onError) onError((err as Error).message);
    }
  };

  const handleCreateValue = async () => {
    if (!selectedAttrId) return;
    try {
      await doFetch(`/api/v1/clothing/attributes/${selectedAttrId}/values`, {
        method: 'POST',
        body: JSON.stringify({ value: valueForm.value, displayNameAr: valueForm.displayNameAr })
      });
      setShowValueForm(false);
      setValueForm({ value: '', displayNameAr: '' });
      if (onSuccess) onSuccess(t('valueCreatedSuccess'));
      void fetchAttributeMatrix();
    } catch (err) {
      if (onError) onError((err as Error).message);
    }
  };

  // ─── UI helpers ───────────────────────────────────────────────────────────

  const style = {
    container: { fontFamily: 'inherit', color: '#fff' } as React.CSSProperties,
    tabBar: { display: 'flex', gap: 4, marginBottom: 24, background: 'rgba(255,255,255,0.05)', borderRadius: 10, padding: 4 } as React.CSSProperties,
    tab: (active: boolean): React.CSSProperties => ({
      flex: 1, padding: '10px 0', borderRadius: 8, border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 13,
      background: active ? 'linear-gradient(135deg, #7c3aed, #4f46e5)' : 'transparent',
      color: active ? '#fff' : 'rgba(255,255,255,0.5)', transition: 'all 0.2s'
    }),
    card: { background: 'rgba(255,255,255,0.05)', borderRadius: 12, padding: 20, marginBottom: 16, border: '1px solid rgba(255,255,255,0.08)' } as React.CSSProperties,
    label: { display: 'block', color: 'rgba(255,255,255,0.6)', fontSize: 12, marginBottom: 6, fontWeight: 500 } as React.CSSProperties,
    input: { width: '100%', background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 8, padding: '10px 14px', color: '#fff', fontSize: 14, boxSizing: 'border-box' as const } as React.CSSProperties,
    btnPrimary: { background: 'linear-gradient(135deg, #7c3aed, #4f46e5)', border: 'none', borderRadius: 8, color: '#fff', padding: '10px 20px', cursor: 'pointer', fontWeight: 700, fontSize: 14 } as React.CSSProperties,
    btnSecondary: { background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 8, color: '#fff', padding: '10px 20px', cursor: 'pointer', fontWeight: 600, fontSize: 14 } as React.CSSProperties,
    badge: (color: string): React.CSSProperties => ({ background: color, borderRadius: 4, padding: '2px 8px', fontSize: 12, fontWeight: 600 }),
    row: { display: 'flex', gap: 16, alignItems: 'flex-start' } as React.CSSProperties,
    col: { flex: 1 } as React.CSSProperties,
  };

  const daysUntilExpiry = (date: string) => {
    const diff = Math.floor((new Date(date).getTime() - Date.now()) / 86400000);
    return diff;
  };

  return (
    <div style={style.container}>
      {/* Tab Bar */}
      <div style={style.tabBar}>
        <button
          style={style.tab(activeTab === 'grocery-formats')}
          onClick={() => setActiveTab('grocery-formats')}
          id="btn-subtab-grocery-formats"
        >
          ⚖ {t('weightedBarcodesTab')}
        </button>
        <button
          style={style.tab(activeTab === 'grocery-expiry')}
          onClick={() => setActiveTab('grocery-expiry')}
          id="btn-subtab-grocery-expiry"
        >
          📅 {t('expiryMonitorTab')}
        </button>
        <button
          style={style.tab(activeTab === 'clothing-attributes')}
          onClick={() => setActiveTab('clothing-attributes')}
          id="btn-subtab-clothing-attributes"
        >
          👕 {t('clothingAttributesTab')}
        </button>
      </div>

      {/* ── Grocery Barcode Formats Tab ─── */}
      {activeTab === 'grocery-formats' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>
              {t('weightedBarcodesTab')}
            </h3>
            <button
              style={style.btnPrimary}
              onClick={() => setShowFormatForm(!showFormatForm)}
              id="btn-add-barcode-format"
            >
              + {t('addBarcodeFormat')}
            </button>
          </div>

          {/* Test Tool */}
          <div style={{ ...style.card, borderColor: 'rgba(124,58,237,0.3)' }}>
            <p style={{ margin: '0 0 12px', color: 'rgba(255,255,255,0.7)', fontWeight: 600 }}>
              🔬 {t('testBarcode')}
            </p>
            <div style={{ display: 'flex', gap: 10 }}>
              <input
                style={{ ...style.input, flex: 1 }}
                value={testBarcode}
                onChange={e => { setTestBarcode(e.target.value); setTestResult(null); }}
                placeholder={t('testBarcodePlaceholder')}
                id="input-test-barcode"
              />
              <button style={style.btnPrimary} onClick={handleTestBarcode} id="btn-parse-test-barcode">
                {t('testBarcodeBtn')}
              </button>
            </div>
            {testResult && (
              <p style={{ margin: '10px 0 0', color: testResult.startsWith('✓') ? '#4ade80' : '#fbbf24', fontSize: 13 }}>
                {testResult}
              </p>
            )}
          </div>

          {/* Create Format Form */}
          {showFormatForm && (
            <div style={{ ...style.card, borderColor: 'rgba(124,58,237,0.4)' }}>
              <p style={{ margin: '0 0 16px', fontWeight: 700 }}>{t('addBarcodeFormat')}</p>
              <div style={{ ...style.row, marginBottom: 12 }}>
                <div style={style.col}>
                  <label style={style.label}>{t('formatName')}</label>
                  <input
                    style={style.input}
                    value={formatForm.name}
                    onChange={e => setFormatForm(p => ({ ...p, name: e.target.value }))}
                    id="input-format-name"
                  />
                </div>
                <div style={style.col}>
                  <label style={style.label}>{t('barcodePrefix')}</label>
                  <input
                    style={style.input}
                    value={formatForm.prefix}
                    maxLength={4}
                    onChange={e => setFormatForm(p => ({ ...p, prefix: e.target.value }))}
                    id="input-format-prefix"
                  />
                </div>
              </div>
              <div style={{ ...style.row, marginBottom: 12 }}>
                <div style={style.col}>
                  <label style={style.label}>{t('valueType')}</label>
                  <select
                    style={{ ...style.input }}
                    value={formatForm.valueType}
                    onChange={e => setFormatForm(p => ({ ...p, valueType: e.target.value as 'WEIGHT' | 'PRICE' }))}
                    id="select-format-value-type"
                  >
                    <option value="WEIGHT">{t('valueTypeWeight')}</option>
                    <option value="PRICE">{t('valueTypePrice')}</option>
                  </select>
                </div>
                <div style={style.col}>
                  <label style={style.label}>{t('valueLength')}</label>
                  <input
                    style={style.input}
                    type="number"
                    value={formatForm.valueLength}
                    onChange={e => setFormatForm(p => ({ ...p, valueLength: +e.target.value }))}
                    id="input-format-value-length"
                  />
                </div>
              </div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button style={style.btnSecondary} onClick={() => setShowFormatForm(false)}>{t('cancel')}</button>
                <button style={style.btnPrimary} onClick={handleCreateFormat} id="btn-save-format">{t('save')}</button>
              </div>
            </div>
          )}

          {/* Format List */}
          {formatsLoading ? <p style={{ color: 'rgba(255,255,255,0.5)' }}>{t('loading')}</p> : (
            <div>
              {formats.length === 0 && (
                <p style={{ color: 'rgba(255,255,255,0.4)', textAlign: 'center', padding: 32 }}>
                  {t('noFormatsConfigured')}
                </p>
              )}
              {formats.map(fmt => (
                <div key={fmt.id} style={style.card}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <span style={{ fontWeight: 700, fontSize: 15 }}>{fmt.name}</span>
                      <span style={{ marginInlineStart: 12, ...style.badge(fmt.value_type === 'WEIGHT' ? 'rgba(16,185,129,0.2)' : 'rgba(245,158,11,0.2)'), color: fmt.value_type === 'WEIGHT' ? '#4ade80' : '#fbbf24' }}>
                        {fmt.value_type === 'WEIGHT' ? t('valueTypeWeight') : t('valueTypePrice')}
                      </span>
                    </div>
                    <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13 }}>
                      {`${t('barcodePrefix')}: "${fmt.prefix}" | ${t('barcodeLength')}: ${fmt.barcode_length}`}
                    </div>
                  </div>
                  <div style={{ marginTop: 8, color: 'rgba(255,255,255,0.4)', fontSize: 12, fontFamily: 'monospace' }}>
                    ItemCode[{fmt.item_code_start}:{fmt.item_code_start + fmt.item_code_length}] &nbsp;|&nbsp;
                    Value[{fmt.value_start}:{fmt.value_start + fmt.value_length}] &nbsp;|&nbsp;
                    Scale: 10^-{fmt.value_scale}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── Grocery Expiry Monitor Tab ─── */}
      {activeTab === 'grocery-expiry' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>{t('expiryMonitorTab')}</h3>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <label style={{ color: 'rgba(255,255,255,0.6)', fontSize: 13 }}>
                {t('expiryWithinDays')}
              </label>
              <input
                type="number"
                style={{ ...style.input, width: 70 }}
                value={withinDays}
                min={1}
                max={365}
                onChange={e => setWithinDays(+e.target.value)}
                id="input-expiry-days"
              />
              <button style={style.btnPrimary} onClick={fetchExpiringBatches} id="btn-refresh-expiry">{t('refresh')}</button>
            </div>
          </div>

          {expiryLoading ? <p style={{ color: 'rgba(255,255,255,0.5)' }}>{t('loading')}</p> : (
            <div>
              {expiringBatches.length === 0 && (
                <div style={{ textAlign: 'center', padding: 40 }}>
                  <div style={{ fontSize: 40, marginBottom: 12 }}>✅</div>
                  <p style={{ color: 'rgba(255,255,255,0.5)' }}>
                    {t('noExpiringBatches')}
                  </p>
                </div>
              )}
              {expiringBatches.map(batch => {
                const days = batch.expiry_date ? daysUntilExpiry(batch.expiry_date) : null;
                const urgent = days !== null && days <= 7;
                const warn = days !== null && days <= 14;
                return (
                  <div key={batch.id} style={{ ...style.card, borderColor: urgent ? 'rgba(239,68,68,0.4)' : warn ? 'rgba(245,158,11,0.3)' : 'rgba(255,255,255,0.08)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <span style={{ fontWeight: 700 }}>{`${t('batchNumber')}: ${batch.batch_number}`}</span>
                        {batch.expiry_date && (
                          <span style={{ marginInlineStart: 12, ...style.badge(urgent ? 'rgba(239,68,68,0.2)' : warn ? 'rgba(245,158,11,0.2)' : 'rgba(16,185,129,0.2)'), color: urgent ? '#f87171' : warn ? '#fbbf24' : '#4ade80' }}>
                            {days !== null ? (days < 0 ? t('expired') : `${days} ${t('daysLeft')}`) : ''}
                          </span>
                        )}
                      </div>
                      <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13 }}>
                        {`${t('remainingQty')}: ${batch.remaining_quantity}`}
                        {batch.expiry_date && ` | ${t('expiryDate')}: ${batch.expiry_date}`}
                      </div>
                    </div>
                    {batch.notes && <p style={{ margin: '8px 0 0', color: 'rgba(255,255,255,0.4)', fontSize: 12 }}>{batch.notes}</p>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── Clothing Attributes Tab ─── */}
      {activeTab === 'clothing-attributes' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>{t('clothingAttributesTab')}</h3>
            <button
              style={style.btnPrimary}
              onClick={() => setShowAttrForm(!showAttrForm)}
              id="btn-add-clothing-attr"
            >
              + {t('addAttributeDef')}
            </button>
          </div>

          {/* Add Attribute Form */}
          {showAttrForm && (
            <div style={{ ...style.card, borderColor: 'rgba(124,58,237,0.4)' }}>
              <p style={{ margin: '0 0 16px', fontWeight: 700 }}>{t('addAttributeDef')}</p>
              <div style={{ ...style.row, marginBottom: 12 }}>
                <div style={style.col}>
                  <label style={style.label}>{t('attrNameEn')}</label>
                  <input
                    style={style.input}
                    value={attrForm.name}
                    onChange={e => setAttrForm(p => ({ ...p, name: e.target.value }))}
                    placeholder="e.g. Size"
                    id="input-attr-name-en"
                  />
                </div>
                <div style={style.col}>
                  <label style={style.label}>{t('attrNameAr')}</label>
                  <input
                    style={{ ...style.input, direction: 'rtl' }}
                    value={attrForm.displayNameAr}
                    onChange={e => setAttrForm(p => ({ ...p, displayNameAr: e.target.value }))}
                    placeholder="مثال: المقاس"
                    id="input-attr-name-ar"
                  />
                </div>
              </div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button style={style.btnSecondary} onClick={() => setShowAttrForm(false)}>{t('cancel')}</button>
                <button style={style.btnPrimary} onClick={handleCreateAttr} id="btn-save-attr">{t('save')}</button>
              </div>
            </div>
          )}

          {/* Add Value Form */}
          {showValueForm && selectedAttrId && (
            <div style={{ ...style.card, borderColor: 'rgba(16,185,129,0.4)' }}>
              <p style={{ margin: '0 0 16px', fontWeight: 700 }}>
                {t('addAttrValue')} — {attributeMatrix.find(a => a.definition.id === selectedAttrId)?.definition.name}
              </p>
              <div style={{ ...style.row, marginBottom: 12 }}>
                <div style={style.col}>
                  <label style={style.label}>{t('attrValueEn')}</label>
                  <input
                    style={style.input}
                    value={valueForm.value}
                    onChange={e => setValueForm(p => ({ ...p, value: e.target.value }))}
                    placeholder="e.g. XL"
                    id="input-attr-val-en"
                  />
                </div>
                <div style={style.col}>
                  <label style={style.label}>{t('attrValueAr')}</label>
                  <input
                    style={{ ...style.input, direction: 'rtl' }}
                    value={valueForm.displayNameAr}
                    onChange={e => setValueForm(p => ({ ...p, displayNameAr: e.target.value }))}
                    placeholder="مثال: إكس إل"
                    id="input-attr-val-ar"
                  />
                </div>
              </div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <button style={style.btnSecondary} onClick={() => { setShowValueForm(false); setValueForm({ value: '', displayNameAr: '' }); }}>{t('cancel')}</button>
                <button style={style.btnPrimary} onClick={handleCreateValue} id="btn-save-val">{t('save')}</button>
              </div>
            </div>
          )}

          {attrLoading ? <p style={{ color: 'rgba(255,255,255,0.5)' }}>{t('loading')}</p> : (
            <div>
              {attributeMatrix.length === 0 && (
                <p style={{ color: 'rgba(255,255,255,0.4)', textAlign: 'center', padding: 32 }}>
                  {t('noAttributesConfigured')}
                </p>
              )}
              {attributeMatrix.map(({ definition, values }) => (
                <div key={definition.id} style={style.card}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                    <div>
                      <span style={{ fontWeight: 700, fontSize: 15 }}>{definition.name}</span>
                      <span style={{ marginInlineStart: 8, color: 'rgba(255,255,255,0.4)', fontSize: 13 }}>({definition.display_name_ar})</span>
                    </div>
                    <button
                      style={{ ...style.btnSecondary, padding: '6px 14px', fontSize: 13 }}
                      onClick={() => { setSelectedAttrId(definition.id); setShowValueForm(true); setShowAttrForm(false); }}
                      id={`btn-add-val-${definition.id}`}
                    >
                      + {t('addAttrValue')}
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {values.length === 0 && (
                      <span style={{ color: 'rgba(255,255,255,0.3)', fontSize: 13 }}>
                        {t('noAttributesConfigured')}
                      </span>
                    )}
                    {values.map(val => (
                      <span key={val.id} style={{
                        padding: '5px 14px', borderRadius: 6, fontSize: 13, fontWeight: 600,
                        background: 'rgba(124,58,237,0.15)', border: '1px solid rgba(124,58,237,0.3)',
                        color: '#a78bfa'
                      }}>
                        {val.value}
                        <span style={{ color: 'rgba(255,255,255,0.3)', marginInlineStart: 6, fontSize: 11 }}>({val.display_name_ar})</span>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
