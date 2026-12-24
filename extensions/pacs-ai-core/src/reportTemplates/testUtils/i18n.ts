import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../../locales/en-US/ReportTemplates.json';
import fr from '../../locales/fr/ReportTemplates.json';

/** The real strings, in tests. */
export function setUpReportStrings(language: 'fr' | 'en-US' = 'en-US') {
  if (initReactI18next) {
    i18n.use(initReactI18next);
  }
  void i18n.init({
    lng: language,
    fallbackLng: 'en-US',
    initAsync: false,
    ns: ['ReportTemplates'],
    interpolation: { escapeValue: false },
    resources: { 'en-US': { ReportTemplates: en }, fr: { ReportTemplates: fr } },
  });
  return i18n;
}
