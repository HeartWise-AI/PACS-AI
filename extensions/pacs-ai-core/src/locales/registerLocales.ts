import i18n from '@ohif/i18n';
import locales from './index';

/** @ohif/i18n adds addLocales to its i18next instance; its types do not say so. */
type OhifI18n = {
  addLocales: (newLocales: typeof locales) => void;
  options?: { nsSeparator?: string | false; userDefinedNsSeparator?: boolean };
};

/**
 * i18next 26 treats a key that contains spaces as natural language and then
 * does not split "Namespace:Key" unless the ns separator was set explicitly,
 * so OHIF's `i18n.t('Tools:Download High Quality Image')` (and every other
 * "Namespace:Key with spaces") came out as the raw key. OHIF's init leaves
 * nsSeparator at its default; marking it user defined restores the split for
 * every later i18n.t call (the translator shares this options object).
 */
export function splitNamespacesInNaturalLanguageKeys(instance: OhifI18n = i18n as unknown as OhifI18n): void {
  if (!instance.options) {
    return;
  }
  if (instance.options.nsSeparator === undefined) {
    instance.options.nsSeparator = ':';
  }
  instance.options.userDefinedNsSeparator = true;
}

/**
 * Adds our translations to OHIF's i18next instance. OHIF loads its own
 * locales when @ohif/i18n is imported, so this runs after them: keys in files
 * named after an OHIF namespace are merged over OHIF's (deep, overwrite).
 */
export default function registerLocales(): void {
  splitNamespacesInNaturalLanguageKeys();
  (i18n as unknown as OhifI18n).addLocales(locales);
}
