import { keyResultModel, summarizeKeyResult } from './keyResults';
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
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t)).toBe(english);
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench)).toBe(french);
  });

  test('DeepCORO-SYNTAX 6.2.0 says that a call is missing; no category stands in for it', () => {
    const { predictions } = samples['20.0'];
    const result = { predictions: { ...predictions, screening: { call: 'other' } } };
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench)).toBe(
      'SYNTAX 26,7 · dépistage : classe non fournie'
    );
  });

  test('DeepCORO-SYNTAX 6.2.0 without its sum and call does not give the stored category', () => {
    const { syntax, territory } = samples['12.0'].predictions;
    const result = { predictions: { syntax: { ...syntax, modelSum: undefined }, territory } };
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t)).toBe(
      'SYNTAX 17.1 · screening: call not given'
    );
  });

  test('an earlier DeepCORO-SYNTAX result flagged under 23 is 23 or more, with its estimate', () => {
    const result = storedDeepCoroSyntaxV604(22.9, 'Low (1-22)', 1);
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, t)).toBe(
      "SYNTAX ≥ 23 (flagged by the model, to verify; model's estimate 22.9)"
    );
    expect(summarizeKeyResult('DeepCORO-SYNTAX', result, tFrench)).toBe(
      'SYNTAX ≥ 23 (signalé par le modèle, à vérifier ; estimation du modèle 22,9)'
    );
  });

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
