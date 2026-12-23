export function useTranslation() {
  return {
    i18n: { language: 'en-US' },
    t: (key, options = {}) => (options.defaultValue == null ? key : String(options.defaultValue)),
  };
}
