import i18n from '@ohif/i18n';
import registerLocales, { splitNamespacesInNaturalLanguageKeys } from './registerLocales';
import locales from './index';

jest.mock(
  '@ohif/i18n',
  () => ({ __esModule: true, default: { addLocales: jest.fn(), options: {} } }),
  {
    virtual: true,
  }
);

describe('registerLocales', () => {
  test('adds every PACS-AI locale bundle through i18n.addLocales', () => {
    registerLocales();
    expect((i18n as unknown as { addLocales: jest.Mock }).addLocales).toHaveBeenCalledWith(locales);
  });

  test('ships our namespaces and the OHIF-namespace overrides for each language', () => {
    expect(Object.keys(locales).sort()).toEqual([
      'ar',
      'de',
      'en-US',
      'es',
      'fr',
      'test-LNG',
      'zh',
    ]);
    expect(locales['en-US'].TopNavigation).toBeDefined();
    expect(locales.fr.StudyList).toBeDefined();
    // OHIF-namespace files hold only our keys, not a copy of OHIF's.
    expect(locales['en-US'].Common).not.toHaveProperty(['Back to']);
  });

  test('marks the ns separator user defined so "Tools:Download High Quality Image" splits (i18next 26)', () => {
    registerLocales();
    const options = (i18n as unknown as { options: Record<string, unknown> }).options;
    expect(options.nsSeparator).toBe(':');
    expect(options.userDefinedNsSeparator).toBe(true);
  });

  test('keeps a separator OHIF set itself and ignores an instance without options', () => {
    const instance = { addLocales: jest.fn(), options: { nsSeparator: '::' as string | false } };
    splitNamespacesInNaturalLanguageKeys(instance);
    expect(instance.options.nsSeparator).toBe('::');
    expect(() => splitNamespacesInNaturalLanguageKeys({ addLocales: jest.fn() })).not.toThrow();
  });

  test('every language of the drawer says which series were sent, and which only submitted', () => {
    const keysOf = (language: string) => {
      const strings = locales[language].AIModelButton as Record<string, string>;
      return Object.fromEntries(
        Object.entries(strings).filter(
          ([key]) => /^ViewerInput/.test(key) || /^ViewerResultSeriesSubmitted/.test(key)
        )
      );
    };
    const names = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
    const english = keysOf('en-US');
    for (const key of Object.keys(english).filter(name => name.endsWith('_one'))) {
      expect(english).toHaveProperty(key.replace(/_one$/, '_other'));
    }
    for (const language of ['fr', 'es', 'de', 'ar', 'zh']) {
      const strings = keysOf(language);
      expect([language, Object.keys(strings).sort()]).toEqual([
        language,
        Object.keys(english).sort(),
      ]);
      for (const [key, text] of Object.entries(strings)) {
        expect([language, key, names(text)]).toEqual([language, key, names(english[key])]);
      }
    }
    const spanish = locales.es.AIModelButton as Record<string, string>;
    expect(spanish['Sent to model']).toMatch(/^Enviado/);
    expect(spanish.ViewerInputSubmitted).not.toMatch(/enviad/i);
    expect(spanish.ViewerResultSeriesSubmitted).not.toMatch(/enviad/i);
    expect(spanish.ViewerResultSeriesSubmittedTitle).not.toMatch(/enviad/i);
  });
});
