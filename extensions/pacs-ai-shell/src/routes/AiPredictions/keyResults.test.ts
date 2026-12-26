import { compareKeyResults, keyResultModel, summarizeKeyResult } from './keyResults';
import { translate as t, translateFrench as tFrench } from './testSupport';
import {
  storedDeepCoroSyntaxV604,
  storedDeepCoroSyntaxV620 as samples,
  storedDeepCoroSyntaxV620NearZero as nearZero,
} from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/deepCoroSyntaxFixtures';

describe('key results', () => {
  test('DeepCORO-JEPA reports the model flags, occlusions apart', () => {
    const result = {
      predictions: {
        segments: {
          prox_lad: {
            stenosis_pct: 82,
            display_pct: 80,
            display_category: 'severe',
            significant: true,
          },
          mid_rca: { stenosis_pct: 40, display_category: 'moderate', significant: true },
          dist_rca: { cto: true, significant: true },
          left_main: { stenosis_pct: 10, display_category: 'normal', significant: false },
        },
      },
    };
    expect(summarizeKeyResult('DeepCORO-JEPA', result, t)).toBe(
      'Significant stenosis: Proximal LAD 80% · Occlusion: Distal RCA'
    );
    expect(
      summarizeKeyResult(
        'DeepCORO-JEPA',
        { predictions: { segments: { left_main: { display_category: 'mild' } } } },
        t
      )
    ).toBe('No significant stenosis');
  });

  // The display fields of an invented DeepCORO-JEPA result, as the container stores them.
  const jepa = (segments: Record<string, [number, string, string?]>, rules = 'fr8', more = {}) => ({
    predictions: {
      final_reading: { rules },
      segments: Object.fromEntries(
        Object.entries(segments).map(([name, [display_pct, display_state, display_category]]) => [
          name,
          {
            display_pct,
            display_state,
            display_category: display_category ?? 'intermediate',
            significant: display_state !== 'not_flagged',
          },
        ])
      ),
      ...more,
    },
  });
  const CLIP_NAMES = [
    'Proximal RCA',
    'Mid RCA',
    'Distal RCA',
    'Posterior Descending Artery',
    'Posterolateral Branch',
    'Left Main Branch',
    'Proximal LAD',
    'Mid LAD',
    'Distal LAD',
    'D1 Branch',
    'D2 Branch',
    'Proximal LCX',
    'Mid LCX',
    'Distal LCX',
    'OM1 (Obtuse Marginal 1)',
    'OM2 (Obtuse Marginal 2)',
    'Branch Vessel',
  ];
  const clip = (flagged: Record<string, number>) => ({
    final_reading: { rules: 'fr8' },
    predictions: Object.fromEntries(
      CLIP_NAMES.map(name => [
        name,
        {
          regression: flagged[name] ?? 0.6,
          diagnosis_stenosis: name in flagged ? 'blocked' : 'normal',
        },
      ])
    ),
  });
  const inFrench = (model: string, result: unknown) =>
    summarizeKeyResult(model, result, tFrench, null, 'fr');
  const inEnglish = (model: string, result: unknown) =>
    summarizeKeyResult(model, result, t, null, 'en-US');

  test('DeepCORO-JEPA reads as its report page: a flagged D2 of 67% is moderate, to verify', () => {
    // Invented values. 67% is flagged but below the severe limit: never "significant" nor ~70%.
    const result = jepa({
      mid_lad: [82, 'severe', 'severe'],
      dist_lad: [28, 'possible', 'mild'],
      D2: [67, 'possible'],
      om1: [68, 'not_flagged'],
    });
    expect(inFrench('DeepCORO-JEPA', result)).toBe(
      'IVA moyenne sévère ~80 % · D2 modérée ~65 %, IVA distale légère ~25 % (signalées par le modèle, à vérifier)'
    );
    expect(inEnglish('DeepCORO-JEPA', result)).toBe(
      'Mid LAD severe ~80% · D2 moderate ~65%, dist LAD mild ~25% (flagged by the model, to verify)'
    );
    expect(inFrench('DeepCORO-JEPA', jepa({ D2: [66, 'possible'] }))).toBe(
      'D2 modérée ~65 % (signalée par le modèle, à vérifier)'
    );
    expect(inFrench('DeepCORO-JEPA', jepa({ left_main: [20, 'possible'] }))).toBe(
      'Tronc commun léger ~20 % (signalé par le modèle, à vérifier)'
    );
  });

  test('a result of earlier rules keeps the words of its page', () => {
    expect(inFrench('DeepCORO-JEPA', jepa({ D2: [66, 'possible'] }, 'fr3'))).toBe(
      'D2 modérée à sévère ~70 %'
    );
    // What is severe comes first, whatever the rules: it is never only one of "and 2 more".
    const many = jepa(
      {
        prox_lad: [40, 'possible'],
        mid_lad: [50, 'possible'],
        dist_lad: [20, 'possible'],
        D1: [60, 'possible'],
        dist_rca: [100, 'severe', 'occluded'],
      },
      'fr3'
    );
    expect(inFrench('DeepCORO-JEPA', many)).toBe(
      'CD distale occluse · D1 modérée à sévère ~60 %, IVA moyenne modérée à sévère ~50 %, IVA proximale modérée à sévère ~40 % et 1 autres'
    );
  });

  test('nothing flagged, arteries that were not imaged, and more segments than fit', () => {
    expect(inFrench('DeepCORO-JEPA', jepa({ D2: [66, 'not_flagged'] }))).toBe(
      'Aucune sténose significative'
    );
    const oneSide = jepa({ mid_rca: [80, 'severe'] });
    Object.assign(oneSide.predictions.segments, {
      mid_lad: { assessed: false },
      mid_lcx: { assessed: false },
    });
    expect(inFrench('DeepCORO-JEPA', oneSide)).toBe(
      'CD moyenne sévère ~80 % · Non imagé : IVA, Cx'
    );
    expect(
      inEnglish(
        'DeepCORO-JEPA',
        jepa({
          prox_lad: [80, 'severe'],
          mid_lad: [80, 'severe'],
          D1: [80, 'severe'],
          D2: [80, 'severe'],
        })
      )
    ).toBe('Prox LAD severe ~80%, mid LAD severe ~80%, D1 severe ~80% and 1 more');
  });

  test('DeepCoro CLIP generic has a key result, in the words of its page', () => {
    const result = clip({ 'Mid RCA': 69.96, 'Mid LAD': 61, 'D2 Branch': 0.1, 'D1 Branch': 40 });
    expect(inFrench('DeepCoro_CLIP_generic', result)).toBe(
      'CD moyenne sévère ~70 % · IVA moyenne modérée ~60 %, D1, D2 (signalées par le modèle, à vérifier)'
    );
    expect(inFrench('DeepCoro_CLIP_generic', clip({ 'D2 Branch': 0.1 }))).toBe(
      'D2 signalée par le modèle, à vérifier'
    );
    expect(inFrench('DeepCoro_CLIP_generic', clip({}))).toBe('Aucune sténose signalée');
    expect(inFrench('DeepCoro_CLIP_generic', { predictions: {} })).toBeNull();
  });

  test('two versions that word the same reading differently do not differ', () => {
    const stored = (result: unknown) => ({ result, modelVersion: null });
    const compare = (a: unknown, b: unknown) =>
      compareKeyResults('DeepCORO-JEPA', stored(a), stored(b), t);
    expect(
      compare(jepa({ D2: [66, 'possible'] }), jepa({ D2: [66, 'possible'] }, 'fr3'))
    ).toBeNull();
    expect(compare(jepa({ D2: [66, 'possible'] }), jepa({ D2: [68, 'possible'] }))).toBe('result');
    expect(compare(jepa({ D2: [66, 'possible'] }), jepa({ D2: [66, 'not_flagged'] }))).toBe(
      'result'
    );
  });

  test('scores and calls of the other main models', () => {
    expect(
      summarizeKeyResult(
        'DeepCORO-CTO',
        {
          predictions: {
            jctoScore: { predictedInteger: 2, difficulty: 'difficult' },
            ctoArtery: 'RCA',
          },
        },
        t
      )
    ).toBe('J-CTO 2 (difficult) · RCA');
    expect(
      summarizeKeyResult(
        'DeepCORO_MACE',
        {
          predictions: {
            primary: { compositeMace: { probability: 0.234, aboveResearchThreshold: true } },
          },
        },
        t
      )
    ).toBe('MACE research score 0.23 (above threshold)');
    expect(
      summarizeKeyResult(
        'CathEF-CLIP',
        { predictions: { LVEF: { value: 44.6 }, reducedEF: { diagnosis: 'reduced' } } },
        t
      )
    ).toBe('LVEF 45% · reduced');
    expect(
      summarizeKeyResult(
        'DeepRV-CLIP',
        { predictions: { abnormalRV: { diagnosis: 'abnormal', probability: 0.716 } } },
        t
      )
    ).toBe('RV function abnormal (probability 0.72)');
    expect(
      summarizeKeyResult(
        'PanEcho',
        {
          diagnosis: JSON.stringify({
            'Left ventricular (LV) ejection fraction': '58.4 % (Normal)',
          }),
          predictions: {},
        },
        t
      )
    ).toBe('LVEF 58.4 % (Normal)');
  });

  const flagged = '(flagged by the model, to verify)';
  const signale = '(signalé par le modèle, à vérifier)';

  test.each([
    [samples['0'], 'SYNTAX under 23 · estimated score 0', 'SYNTAX inférieur à 23 · score estimé 0'],
    [nearZero, 'SYNTAX under 23 · estimated score 0.4', 'SYNTAX inférieur à 23 · score estimé 0,4'],
    [
      samples['12.0'],
      'SYNTAX under 23 · estimated score 17.1',
      'SYNTAX inférieur à 23 · score estimé 17,1',
    ],
    [
      samples['16.17'],
      'SYNTAX under 23 · estimated score 22.9',
      'SYNTAX inférieur à 23 · score estimé 22,9',
    ],
    [
      samples['16.18'],
      `SYNTAX 23 or more ${flagged} · estimated score 23.0`,
      `SYNTAX de 23 ou plus ${signale} · score estimé 23,0`,
    ],
    [
      samples['20.0'],
      `SYNTAX 23 or more ${flagged} · estimated score 26.7`,
      `SYNTAX de 23 ou plus ${signale} · score estimé 26,7`,
    ],
    [
      samples['26.38'],
      `SYNTAX 33 or more ${flagged} · estimated score 33.0`,
      `SYNTAX de 33 ou plus ${signale} · score estimé 33,0`,
    ],
    [
      samples['31.0'],
      `SYNTAX 33 or more ${flagged} · estimated score 37.6`,
      `SYNTAX de 33 ou plus ${signale} · score estimé 37,6`,
    ],
  ])('DeepCORO-SYNTAX 6.2.0 gives its class, then the score %#', (result, english, french) => {
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t, '6.2.0')).toBe(english);
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench, '6.2.0')).toBe(french);
  });

  const { syntax, territory, screening, ...rest } = samples['12.0'].predictions;
  const { modelLeft: _left, modelRight: _right, ...sides } = territory;
  const missing = ['SYNTAX · screening: call not given', 'SYNTAX · dépistage : classe non fournie'];
  const unreadable = ['SYNTAX · result could not be read', 'SYNTAX · résultat illisible'];
  const unsupported = [
    'SYNTAX · version not supported by this viewer',
    'SYNTAX · version non prise en charge par cette visionneuse',
  ];
  test.each([
    ['no call', '6.2.0', { ...rest, syntax, territory, screening: {} }, missing],
    [
      'none of the fields that tell 6.2.0, and the category of an earlier version',
      '6.2.0',
      { syntax: { value: 17.1, band: 'Low (1-22)' }, territory: sides },
      unreadable,
    ],
    [
      'a call that does not agree with a category of zero',
      '6.2.0',
      { ...samples['0'].predictions, screening: { ...screening, call: 'high' } },
      unreadable,
    ],
    [
      'a negative score',
      '6.2.0',
      { ...rest, screening, syntax: { ...syntax, value: -5 } },
      unreadable,
    ],
    [
      'a huge score',
      '6.2.0',
      { ...rest, screening, syntax: { ...syntax, value: 1e21 } },
      unreadable,
    ],
    ['a score in words', '6.0.6', { syntax: { value: 'high' } }, unreadable],
    ['no screening result', '6.0.6', { syntax: { value: 12, band: 'Low (1-22)' } }, unreadable],
    ['a later version', '6.3.0', samples['12.0'].predictions, unsupported],
    ['a later major version', '7.0.0', samples['0'].predictions, unsupported],
    ['no version', null, samples['12.0'].predictions, unsupported],
  ])(
    'DeepCORO-SYNTAX gives no class and no number: %s (%s)',
    (_name, version, stored, [english, french]) => {
      const result = { predictions: stored };
      expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t, version)).toBe(english);
      expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench, version)).toBe(french);
    }
  );

  test('an earlier DeepCORO-SYNTAX result flagged under 23 is 23 or more, with its estimate', () => {
    const result = storedDeepCoroSyntaxV604(22.9, 'Low (1-22)', 1);
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t, '6.0.6')).toBe(
      "SYNTAX ≥ 23 (flagged by the model, to verify; model's estimate 22.9)"
    );
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench, '6.0.6')).toBe(
      'SYNTAX ≥ 23 (signalé par le modèle, à vérifier ; estimation du modèle 22,9)'
    );
  });

  test.each([
    [0, 'Zero', 0, 'SYNTAX 0 (Zero)'],
    [12, 'Low (1-22)', 1, 'SYNTAX 12 (Low (1-22))'],
    [24, 'Intermediate (23-32)', 2, 'SYNTAX 24 (Intermediate (23-32))'],
    [24.4, 'Intermediate (23-32)', 2, 'SYNTAX 24.4 (Intermediate (23-32))'],
  ])('an earlier DeepCORO-SYNTAX result reads as before %#', (value, band, index, expected) => {
    const result = storedDeepCoroSyntaxV604(value, band, index);
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t, '6.0.6')).toBe(expected);
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench, '6.0.6')).toBe(expected);
  });

  test('other models and unexpected payloads have no key result', () => {
    expect(keyResultModel('EchoPrime')).toBeNull();
    expect(summarizeKeyResult('EchoPrime', { predictions: {} }, t)).toBeNull();
    expect(summarizeKeyResult('DeepCORO-JEPA', null, t)).toBeNull();
    expect(summarizeKeyResult('PanEcho', { diagnosis: 'not json' }, t)).toBeNull();
  });

  describe('against the previous run', () => {
    const old = storedDeepCoroSyntaxV604;
    const low = old(12, 'Low (1-22)', 1);
    const flaggedLow = old(22.9, 'Low (1-22)', 1);
    const middle = old(24, 'Intermediate (23-32)', 2);
    const other = samples['20.0'];
    const compare = (
      [latest, latestVersion]: [unknown, string],
      [previous, previousVersion]: [unknown, string]
    ) =>
      compareKeyResults(
        'DeepCORO-SYNTAX',
        { result: latest, modelVersion: latestVersion },
        { result: previous, modelVersion: previousVersion },
        t
      );

    test.each<[string, [unknown, string], [unknown, string], string | null]>([
      ['flagged, both', [other, '6.2.0'], [flaggedLow, '6.0.6'], null],
      ['flagged, by the category too', [other, '6.2.0'], [middle, '6.0.6'], null],
      ['33 or more, against a flag for 23', [samples['31.0'], '6.2.0'], [middle, '6.0.6'], null],
      ['under 23, both', [samples['12.0'], '6.2.0'], [low, '6.0.4'], null],
      ['newly flagged', [other, '6.2.0'], [low, '6.0.6'], 'screening-call'],
      ['no more flagged', [samples['12.0'], '6.2.1'], [flaggedLow, '6.0.6'], 'screening-call'],
      ['a return to the old scale', [low, '6.0.6'], [other, '6.2.0'], 'screening-call'],
      ['the same scale', [other, '6.2.0'], [samples['16.18'], '6.2.0'], 'result'],
      ['the same result', [other, '6.2.0'], [other, '6.2.1'], null],
      ['the same old scale', [middle, '6.0.6'], [flaggedLow, '6.0.4'], 'result'],
      ['a previous result that cannot be read', [other, '6.2.0'], [{}, '6.0.6'], null],
      ['a result that cannot be read', [{}, '6.2.0'], [low, '6.0.6'], null],
      ['a version that is not known', [other, '6.3.0'], [other, '6.2.0'], null],
    ])('DeepCORO-SYNTAX: %s', (_name, latest, previous, expected) => {
      expect(compare(latest, previous)).toBe(expected);
    });

    test('another model differs by its key result', () => {
      const lvef = (value: number) => ({
        result: { predictions: { LVEF: { value } } },
        modelVersion: '1.0.0',
      });
      expect(compareKeyResults('CathEF-CLIP', lvef(44), lvef(60), t)).toBe('result');
      expect(compareKeyResults('CathEF-CLIP', lvef(44), lvef(44.1), t)).toBeNull();
      expect(
        compareKeyResults('CathEF-CLIP', lvef(44), { result: {}, modelVersion: null }, t)
      ).toBeNull();
    });
  });
});
