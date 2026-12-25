import { keyResultModel, summarizeKeyResult } from './keyResults';
import { translate as t, translateFrench as tFrench } from './testSupport';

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

  test('scores and calls of the other main models', () => {
    expect(
      summarizeKeyResult(
        'DeepCORO-SYNTAX',
        { predictions: { syntax: { value: 24.36, band: '23-32' } } },
        t
      )
    ).toBe('SYNTAX 24.4 (23-32)');
    expect(
      summarizeKeyResult(
        'DeepCORO-SYNTAX',
        { predictions: { 'Global Cardiac Syntax': { regression: 7 } } },
        t
      )
    ).toBe('SYNTAX 7');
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

  // DeepCORO-SYNTAX 6.1.0: the call as the model stores it, on left + right before rounding.
  const screened = (value: number, call: unknown, numberCategory: string, band: string) => ({
    predictions: {
      syntax: { value, unit: 'points', band, bandIndex: 1, numberCategory, numberCategoryIndex: 1 },
      screening: { call, cutoffs: { intermediate_or_higher: 16.18, high: 26.38 } },
    },
  });
  const FLAGGED_23 = 'Flagged for SYNTAX ≥ 23, to verify';

  test.each([
    [
      screened(0, 'negative', 'Zero', 'Zero'),
      'SYNTAX 0.0 · negative for SYNTAX ≥ 23',
      'SYNTAX 0,0 · négatif pour un SYNTAX ≥ 23',
    ],
    [
      screened(16.1, 'negative', 'Low (1-22)', 'Negative for SYNTAX ≥ 23'),
      'SYNTAX 16.1 · negative for SYNTAX ≥ 23',
      'SYNTAX 16,1 · négatif pour un SYNTAX ≥ 23',
    ],
    [
      screened(16.2, 'intermediate_or_higher', 'Low (1-22)', FLAGGED_23),
      'SYNTAX 16.2 · flagged for SYNTAX ≥ 23, to verify',
      'SYNTAX 16,2 · signalé pour SYNTAX ≥ 23, à vérifier',
    ],
    [
      screened(26.4, 'high', 'Intermediate (23-32)', 'Flagged for SYNTAX ≥ 33, to verify'),
      'SYNTAX 26.4 · flagged for SYNTAX ≥ 33, to verify',
      'SYNTAX 26,4 · signalé pour SYNTAX ≥ 33, à vérifier',
    ],
    // A call that is not known is said to be missing; the category never stands in for it.
    [
      screened(17.2, 'other', 'Low (1-22)', 'Low (1-22)'),
      'SYNTAX 17.2 · screening: call not given',
      'SYNTAX 17,2 · dépistage : résultat non donné',
    ],
    [
      screened(17, null, 'Low (1-22)', 'Low (1-22)'),
      'SYNTAX 17.0 · screening: call not given',
      'SYNTAX 17,0 · dépistage : résultat non donné',
    ],
  ])('DeepCORO-SYNTAX gives its screening call %#', (result, english, french) => {
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t)).toBe(english);
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench)).toBe(french);
  });

  test.each([
    // Rounded, the number reaches the next cut-off: 16.2 for 16.18, 26.4 for 26.38.
    [12, 4.17, 'negative', '16,17 · négatif pour un SYNTAX ≥ 23'],
    [12, 4.179, 'negative', '16,17 · négatif pour un SYNTAX ≥ 23'],
    [20, 6.35, 'intermediate_or_higher', '26,35 · signalé pour SYNTAX ≥ 23, à vérifier'],
    // It does not, or the call says it already.
    [12, 4.14, 'negative', '16,1 · négatif pour un SYNTAX ≥ 23'],
    [12, 4.18, 'intermediate_or_higher', '16,2 · signalé pour SYNTAX ≥ 23, à vérifier'],
    [20, 6.38, 'high', '26,4 · signalé pour SYNTAX ≥ 33, à vérifier'],
    // Without the numbers before rounding, the stored one.
    [12, null, 'negative', '16,2 · négatif pour un SYNTAX ≥ 23', 16.2],
  ])(
    'DeepCORO-SYNTAX explains a number rounded up to a cut-off %#',
    (left, right, call, expected, value = undefined) => {
      const total = value ?? Math.round((left + (right ?? 0)) * 10) / 10;
      const { predictions } = screened(total, call, 'Low (1-22)', '');
      const totalSource = { modelHeads: { syntax: 5, syntax_left: left, syntax_right: right } };
      const result = { predictions: { ...predictions, totalSource } };
      expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench)).toBe(`SYNTAX ${expected}`);
    }
  );

  test.each([
    [0, 'Zero', 'SYNTAX 0 (Zero)'],
    [17.2, 'Low (1-22)', 'SYNTAX 17.2 (Low (1-22))'],
    [24, 'Intermediate (23-32)', 'SYNTAX 24 (Intermediate (23-32))'],
  ])('DeepCORO-SYNTAX without a screening call reads as before %#', (value, band, expected) => {
    const result = { predictions: { syntax: { value, band, bandIndex: 1 } } };
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t)).toBe(expected);
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench)).toBe(expected);
  });

  test('other models and unexpected payloads have no key result', () => {
    expect(keyResultModel('EchoPrime')).toBeNull();
    expect(summarizeKeyResult('EchoPrime', { predictions: {} }, t)).toBeNull();
    expect(
      summarizeKeyResult('DeepCORO-SYNTAX', { predictions: { syntax: { value: 'high' } } }, t)
    ).toBeNull();
    expect(summarizeKeyResult('DeepCORO-JEPA', null, t)).toBeNull();
    expect(summarizeKeyResult('PanEcho', { diagnosis: 'not json' }, t)).toBeNull();
  });
});
