import React, { useState, useEffect } from 'react';
import { useTranslation } from '../../i18n/useTranslation';
import { TranslationKey } from '../../i18n/translations';

interface VariantAttribute {
  attribute_id: string;
  attribute_name: string;
  attribute_name_ar: string;
  attribute_value: string;
  attribute_value_ar: string;
}

interface VariantOption {
  variantId: string;
  variantName: string;
  attributes: VariantAttribute[];
}

export interface VariantPickerModalProps {
  productId: string;
  productName: string;
  apiBase?: string;
  sessionToken?: string;
  apiFetch?: (path: string, options?: any) => Promise<any>;
  onSelect: (variantId: string, variantName: string) => void;
  onClose: () => void;
  t?: (key: TranslationKey) => string;
  lang?: 'ar' | 'en';
}

/**
 * VariantPickerModal — Clothing Module POS Component
 *
 * Shown when a clothing product is selected in the POS and the product has
 * multiple variants with Size/Color attributes. Displays a visual picker
 * grouped by attribute (rows for each attribute type) so the cashier can
 * quickly select the correct size/color combination.
 */
export function VariantPickerModal({
  productId,
  productName,
  apiBase = '',
  sessionToken = '',
  apiFetch,
  onSelect,
  onClose,
  t: propT,
  lang: propLang
}: VariantPickerModalProps) {
  const hookTranslation = useTranslation();
  const t = propT || hookTranslation.t;
  const language = propLang || hookTranslation.language;
  const isRtl = language === 'ar';

  const [variants, setVariants] = useState<VariantOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);

  // Group variants by their attribute values to build a selection grid
  const [filterState, setFilterState] = useState<Record<string, string>>({});

  useEffect(() => {
    const fetchVariants = async () => {
      try {
        setLoading(true);
        if (apiFetch) {
          const data = await apiFetch(`/api/v1/clothing/product/${productId}/variants`);
          setVariants(data.variants || []);
        } else {
          const resp = await fetch(`${apiBase}/api/v1/clothing/product/${productId}/variants`, {
            headers: sessionToken ? { 'x-session-token': sessionToken } : {}
          });
          if (!resp.ok) throw new Error('Failed to load variants');
          const data = await resp.json() as { variants: VariantOption[] };
          setVariants(data.variants || []);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : t('noVariantsFound'));
      } finally {
        setLoading(false);
      }
    };
    void fetchVariants();
  }, [productId, apiBase, sessionToken, apiFetch, t]);

  // Derive unique attribute types and values from all variants
  const attributeTypes: Array<{ id: string; name: string; nameAr: string; values: string[] }> = [];
  const seenAttrIds = new Set<string>();
  for (const variant of variants) {
    for (const attr of variant.attributes) {
      if (!seenAttrIds.has(attr.attribute_id)) {
        seenAttrIds.add(attr.attribute_id);
        attributeTypes.push({
          id: attr.attribute_id,
          name: attr.attribute_name,
          nameAr: attr.attribute_name_ar,
          values: []
        });
      }
      const attrType = attributeTypes.find(a => a.id === attr.attribute_id)!;
      const displayVal = isRtl ? attr.attribute_value_ar : attr.attribute_value;
      if (!attrType.values.includes(displayVal)) {
        attrType.values.push(displayVal);
      }
    }
  }

  // Filter variants to find what matches current filter selection
  const matchingVariants = variants.filter(variant => {
    return Object.entries(filterState).every(([attrId, filterDisplayVal]) => {
      const attr = variant.attributes.find(a => a.attribute_id === attrId);
      if (!attr) return false;
      const displayVal = isRtl ? attr.attribute_value_ar : attr.attribute_value;
      return displayVal === filterDisplayVal;
    });
  });

  // Auto-select if only one variant matches
  useEffect(() => {
    if (matchingVariants.length === 1) {
      setSelectedVariantId(matchingVariants[0].variantId);
    } else {
      setSelectedVariantId(null);
    }
  }, [matchingVariants.length]);

  const handleConfirm = () => {
    if (!selectedVariantId) return;
    const selected = variants.find(v => v.variantId === selectedVariantId);
    if (selected) {
      onSelect(selectedVariantId, selected.variantName);
    }
  };

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 1100, direction: isRtl ? 'rtl' : 'ltr'
    }}>
      <div style={{
        background: '#1a1a2e', borderRadius: 16, padding: 32, width: '90%', maxWidth: 560,
        border: '1px solid rgba(255,255,255,0.1)', boxShadow: '0 24px 80px rgba(0,0,0,0.6)'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
          <div>
            <h2 style={{ color: '#fff', margin: 0, fontSize: 20, fontWeight: 700 }}>
              {t('selectVariantTitle')}
            </h2>
            <p style={{ color: 'rgba(255,255,255,0.5)', margin: '4px 0 0', fontSize: 14 }}>{productName}</p>
          </div>
          <button onClick={onClose} style={{
            background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff',
            borderRadius: 8, padding: '8px 12px', cursor: 'pointer', fontSize: 18
          }}>✕</button>
        </div>

        {loading && (
          <div style={{ color: 'rgba(255,255,255,0.6)', textAlign: 'center', padding: 32 }}>
            {t('loading')}
          </div>
        )}

        {error && (
          <div style={{ color: '#ff6b6b', textAlign: 'center', padding: 16 }}>{error}</div>
        )}

        {!loading && !error && variants.length === 0 && (
          <div style={{ color: 'rgba(255,255,255,0.5)', textAlign: 'center', padding: 32 }}>
            {t('noVariantsFound')}
          </div>
        )}

        {!loading && !error && attributeTypes.map(attrType => (
          <div key={attrType.id} style={{ marginBottom: 24 }}>
            <p style={{ color: 'rgba(255,255,255,0.7)', margin: '0 0 10px', fontSize: 13, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 1 }}>
              {isRtl ? attrType.nameAr : attrType.name}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {attrType.values.map(val => {
                const isSelected = filterState[attrType.id] === val;
                return (
                  <button
                    key={val}
                    onClick={() => setFilterState(prev => ({
                      ...prev,
                      [attrType.id]: isSelected ? undefined! : val
                    }))}
                    style={{
                      padding: '8px 18px', borderRadius: 8, cursor: 'pointer', fontWeight: 600,
                      fontSize: 14, transition: 'all 0.15s',
                      background: isSelected ? 'linear-gradient(135deg, #7c3aed, #4f46e5)' : 'rgba(255,255,255,0.07)',
                      border: isSelected ? '2px solid #7c3aed' : '2px solid rgba(255,255,255,0.15)',
                      color: isSelected ? '#fff' : 'rgba(255,255,255,0.7)',
                      transform: isSelected ? 'scale(1.05)' : 'scale(1)'
                    }}
                  >
                    {val}
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        {/* Show matching variants if multiple still match */}
        {matchingVariants.length > 1 && (
          <div style={{ marginBottom: 20 }}>
            <p style={{ color: 'rgba(255,255,255,0.6)', marginBottom: 10, fontSize: 13 }}>
              {`${matchingVariants.length} ${t('variantMatches')}`}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {matchingVariants.map(v => (
                <button
                  key={v.variantId}
                  onClick={() => setSelectedVariantId(v.variantId)}
                  style={{
                    padding: '10px 16px', borderRadius: 8, cursor: 'pointer', textAlign: isRtl ? 'right' : 'left',
                    background: selectedVariantId === v.variantId ? 'rgba(124,58,237,0.3)' : 'rgba(255,255,255,0.05)',
                    border: selectedVariantId === v.variantId ? '1px solid #7c3aed' : '1px solid rgba(255,255,255,0.1)',
                    color: '#fff', fontSize: 14, fontWeight: 500
                  }}
                >
                  {v.variantName}
                  <span style={{ color: 'rgba(255,255,255,0.4)', marginInlineStart: 8, fontSize: 12 }}>
                    {v.attributes.map(a => isRtl ? a.attribute_value_ar : a.attribute_value).join(' / ')}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Confirm button */}
        <div style={{ display: 'flex', gap: 12 }}>
          <button onClick={onClose} style={{
            flex: 1, padding: '12px 0', borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)',
            background: 'transparent', color: 'rgba(255,255,255,0.7)', cursor: 'pointer', fontSize: 15
          }}>
            {t('cancel')}
          </button>
          <button
            onClick={handleConfirm}
            disabled={!selectedVariantId}
            style={{
              flex: 2, padding: '12px 0', borderRadius: 8, border: 'none', cursor: selectedVariantId ? 'pointer' : 'not-allowed',
              background: selectedVariantId ? 'linear-gradient(135deg, #7c3aed, #4f46e5)' : 'rgba(255,255,255,0.1)',
              color: selectedVariantId ? '#fff' : 'rgba(255,255,255,0.3)', fontSize: 15, fontWeight: 700,
              transition: 'all 0.2s'
            }}
          >
            {t('addToCart')}
          </button>
        </div>
      </div>
    </div>
  );
}
