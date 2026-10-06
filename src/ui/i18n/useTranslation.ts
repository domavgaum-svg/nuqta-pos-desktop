import { useState, useEffect } from 'react';
import { translations, Language, TranslationKey } from './translations';

export interface UseTranslationReturn {
  t: (key: TranslationKey) => string;
  language: Language;
  setLanguage: (lang: Language) => void;
  isRtl: boolean;
}

export function useTranslation(): UseTranslationReturn {
  // Detect document direction or default to Arabic
  const initialLang: Language = (document.documentElement.dir === 'ltr' ? 'en' : 'ar');
  const [language, setLanguage] = useState<Language>(initialLang);

  useEffect(() => {
    const handleDirChange = () => {
      const isLtr = document.documentElement.dir === 'ltr';
      setLanguage(isLtr ? 'en' : 'ar');
    };

    const observer = new MutationObserver(handleDirChange);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['dir', 'lang'] });

    return () => observer.disconnect();
  }, []);

  const t = (key: TranslationKey): string => {
    return translations[language][key] || translations.en[key] || key;
  };

  return {
    t,
    language,
    setLanguage,
    isRtl: language === 'ar'
  };
}
