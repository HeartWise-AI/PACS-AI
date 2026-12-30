import i18next from 'i18next';
import locales from '../locales';
import {
  EXAM_COVERAGE_SCHEMA,
  isProvisional,
  mapExamCoverage,
  mapStoredResultCoverage,
  withoutStoredExamCoverage,
  PROVISIONAL_NAMESPACE,
  provisionalSeriesCounts,
  provisionalText,
  provisionalWord,
  provisionalWording,
} from './examCoverage';

const partial = (change: Record<string, unknown> = {}) => ({
  examCoverage: { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early', ...change },
});

describe('whether a result was made on the whole exam', () => {
  test('a result without the field is final: a backend without the rule, or its switch off', () => {
    for (const result of [
      null,
      undefined,
      {},
      { examCoverage: undefined },
      { examCoverage: null },
    ]) {
      expect(isProvisional(result)).toBe(false);
      expect(provisionalWording(result)).toBeNull();
      expect(provisionalSeriesCounts(result)).toBeNull();
    }
    expect(mapExamCoverage(undefined)).toEqual({});
    expect(mapExamCoverage(null)).toEqual({});
  });

  test('only the exact kind "whole" makes a result final', () => {
    expect(isProvisional({ examCoverage: { kind: 'whole' } })).toBe(false);
    expect(isProvisional(mapExamCoverage({ kind: 'whole', seriesRead: 6 }))).toBe(false);
    for (const coverage of [
      { kind: 'partial' },
      { kind: 'partial', reason: 'unknown' },
      { kind: 'Whole' },
      { kind: ' whole ' },
      { kind: 'final' },
      { kind: null },
      { kind: true },
      {},
      [],
      ['whole'],
      'whole',
      0,
      false,
      '',
    ]) {
      // As api-pacs sends it, and as the mappers keep it.
      expect(isProvisional({ examCoverage: coverage })).toBe(true);
      expect(isProvisional(mapExamCoverage(coverage))).toBe(true);
    }
  });

  test('keeps what is sent, with counts that are whole numbers only', () => {
    expect(mapExamCoverage(partial().examCoverage)).toEqual(partial());
    expect(
      mapExamCoverage({ kind: 'partial', seriesRead: '4', seriesAnnounced: 6.5, reason: ' ' })
    ).toEqual({
      examCoverage: { kind: 'partial', seriesRead: null, seriesAnnounced: null, reason: null },
    });
    expect(mapExamCoverage('nonsense')).toEqual({
      examCoverage: { kind: null, seriesRead: null, seriesAnnounced: null, reason: null },
    });
  });

  test('shows the two numbers only when they say "some series, not all"', () => {
    expect(provisionalSeriesCounts(partial())).toEqual({ seriesRead: 4, seriesAnnounced: 6 });
    expect(provisionalSeriesCounts(partial({ seriesRead: 1 }))).toEqual({
      seriesRead: 1,
      seriesAnnounced: 6,
    });
    // A whole result has no numbers to qualify.
    expect(
      provisionalSeriesCounts({
        examCoverage: { kind: 'whole', seriesRead: 4, seriesAnnounced: 6 },
      })
    ).toBeNull();
  });

  test.each([
    ['no series read', { seriesRead: 0 }],
    ['no count of series read', { seriesRead: null }],
    ['no announced total', { seriesAnnounced: null }],
    ['a total of zero', { seriesAnnounced: 0 }],
    ['as many read as announced', { seriesRead: 6, seriesAnnounced: 6 }],
    ['more read than announced', { seriesRead: 7, seriesAnnounced: 6 }],
    ['a count that is not whole', { seriesRead: 1.5 }],
    ['a count no exam has', { seriesAnnounced: 1e25 }],
    ['a negative count', { seriesRead: -1 }],
    ['counts sent as text', { seriesRead: '4', seriesAnnounced: '6' }],
    [
      'the reason "unknown" without counts',
      { seriesRead: undefined, seriesAnnounced: undefined, reason: 'unknown' },
    ],
  ])('a provisional result with %s stays provisional, said without numbers', (_name, change) => {
    for (const result of [partial(change), mapExamCoverage(partial(change).examCoverage)]) {
      expect(isProvisional(result)).toBe(true);
      expect(provisionalSeriesCounts(result)).toBeNull();
      expect(provisionalWording(result)).toEqual({
        key: 'ViewerProvisionalExam',
        options: { defaultValue: 'Provisional — exam still arriving' },
      });
    }
  });
});

describe('the coverage a stored result carries itself', () => {
  const stored = (kind: string) => ({
    ejection_fraction: 50,
    examCoverage: { schema: EXAM_COVERAGE_SCHEMA, kind, seriesRead: 4, seriesAnnounced: 6 },
  });

  test('a result is provisional when api-pacs or the result itself says so', () => {
    const partial = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: null };
    // api-pacs says nothing beside the result (an older gateway): the result says it.
    expect(mapStoredResultCoverage(undefined, stored('partial'))).toEqual({
      examCoverage: partial,
    });
    expect(mapStoredResultCoverage(null, stored('partial'))).toEqual({ examCoverage: partial });
    // They disagree: provisional, whoever says it.
    expect(isProvisional(mapStoredResultCoverage({ kind: 'whole' }, stored('partial')))).toBe(true);
    expect(isProvisional(mapStoredResultCoverage({ kind: 'partial' }, stored('whole')))).toBe(true);
    expect(isProvisional(mapStoredResultCoverage({ kind: 'whole' }, stored('whole')))).toBe(false);
    expect(isProvisional(mapStoredResultCoverage(undefined, stored('whole')))).toBe(false);
    expect(isProvisional(mapStoredResultCoverage(undefined, stored('odd')))).toBe(true);
  });

  test('a result that carries none, or a field of that name of its own, says nothing', () => {
    for (const payload of [
      undefined,
      null,
      'text',
      { ejection_fraction: 50 },
      { examCoverage: 'good' },
      { examCoverage: { kind: 'partial' } },
    ]) {
      expect(mapStoredResultCoverage(undefined, payload)).toEqual({});
      expect(withoutStoredExamCoverage(payload)).toBe(payload);
    }
  });

  test('is left out of what is listed or compared of the result', () => {
    const payload = stored('partial');
    expect(withoutStoredExamCoverage(payload)).toEqual({ ejection_fraction: 50 });
    // The stored result is not changed.
    expect(payload).toHaveProperty('examCoverage');
  });
});

describe('the wording of a provisional result', () => {
  // Every registered locale that has the namespace: a new one is checked without a change here.
  const registered = Object.entries(locales as Record<string, Record<string, object>>)
    .filter(([, namespaces]) => PROVISIONAL_NAMESPACE in namespaces)
    .map(([locale]) => locale);

  async function translator(locale: string) {
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: locale,
      // No fallback: a sentence missing from a locale shows as its key, and the test fails.
      fallbackLng: false,
      keySeparator: false,
      interpolation: { escapeValue: false },
      resources: { [locale]: (locales as Record<string, Record<string, object>>)[locale] } as never,
    });
    return i18n.getFixedT(locale, PROVISIONAL_NAMESPACE) as unknown as (
      key: string,
      options?: Record<string, unknown>
    ) => string;
  }

  test('covers the six locales of the viewer', () => {
    expect(registered).toEqual(expect.arrayContaining(['en-US', 'fr', 'es', 'de', 'ar', 'zh']));
  });

  test.each(registered)(
    '%s says it with and without numbers, for any number of series',
    async locale => {
      const t = await translator(locale);
      const words = (locales as Record<string, Record<string, Record<string, string>>>)[locale][
        PROVISIONAL_NAMESPACE
      ];
      const plain = t('ViewerProvisionalExam');
      expect(plain).toBe(words.ViewerProvisionalExam);
      expect(plain).not.toMatch(/Viewer|\{\{/);
      expect(provisionalWord(t)).toBe(words.ViewerProvisional);
      expect(provisionalText(t, partial({ seriesRead: 0 }))).toBe(plain);
      for (const seriesRead of [1, 2, 3, 4, 5, 10, 11, 12, 21, 99, 100, 101]) {
        const said = provisionalText(t, partial({ seriesRead, seriesAnnounced: 200 })) as string;
        // A translated sentence, never the key or a raw placeholder; it starts as the plain one.
        expect(said).not.toMatch(/ViewerProvisional|\{\{|\}\}/);
        expect(said.startsWith(plain)).toBe(true);
        expect(said).toContain('200');
      }
    }
  );

  test('French and English follow the agreed sentences, singular and plural', async () => {
    const french = await translator('fr');
    expect(provisionalText(french, partial({ seriesRead: 1 }))).toBe(
      'Provisoire — examen en cours de réception (1 série sur 6)'
    );
    expect(provisionalText(french, partial())).toBe(
      'Provisoire — examen en cours de réception (4 séries sur 6)'
    );
    expect(provisionalText(french, partial({ seriesAnnounced: null }))).toBe(
      'Provisoire — examen en cours de réception'
    );
    const english = await translator('en-US');
    expect(provisionalText(english, partial({ seriesRead: 1 }))).toBe(
      'Provisional — exam still arriving (1 of 6 series)'
    );
    expect(provisionalText(english, partial())).toBe(
      'Provisional — exam still arriving (4 of 6 series)'
    );
    expect(provisionalText(english, partial({ seriesRead: 6 }))).toBe(
      'Provisional — exam still arriving'
    );
  });

  test.each([
    ['es', '(1 serie de 6)', '(4 series de 6)'],
    ['de', '(1 Serie von 6)', '(4 Serien von 6)'],
  ])('%s agrees the noun with the number', async (locale, one, several) => {
    const t = await translator(locale);
    expect(provisionalText(t, partial({ seriesRead: 1 }))).toContain(one);
    expect(provisionalText(t, partial())).toContain(several);
  });

  test('the fallback sentences, used when a translation is missing, are the English ones', () => {
    const untranslated = (key: string, options: Record<string, unknown> = {}) =>
      String(options.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_match, name) =>
        String(options[name])
      );
    expect(provisionalText(untranslated, partial({ seriesRead: 1 }))).toBe(
      'Provisional — exam still arriving (1 of 6 series)'
    );
    expect(provisionalText(untranslated, partial({ seriesRead: 0 }))).toBe(
      'Provisional — exam still arriving'
    );
  });
});
