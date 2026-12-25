import {
  isScaledDeepCoroSyntaxVersion,
  parseDeepCoroSyntaxResultPayload,
  readDeepCoroSyntaxCall,
  withDeepCoroSyntaxCategory,
} from './deepCoroSyntaxContract';
import {
  deepCoroSyntaxResultFixtures,
  storedDeepCoroSyntaxV604,
  storedDeepCoroSyntaxV620,
} from './deepCoroSyntaxFixtures';
import { READABLE_RESULT_MAX_VALUE_LENGTH } from '../readableResult';

describe('DeepCORO-SYNTAX result contract', () => {
  test('accepts and sanitizes the deployed 5.0.0 payload', () => {
    const parsed = parseDeepCoroSyntaxResultPayload({
      ...deepCoroSyntaxResultFixtures.validV5,
      patientId: 'must-not-survive',
    });
    expect(parsed).toEqual(deepCoroSyntaxResultFixtures.validV5);
    expect(parsed).not.toHaveProperty('patientId');
  });

  test.each([
    [
      'score outside range',
      { syntax: { ...deepCoroSyntaxResultFixtures.validV5.predictions.syntax, value: 101 } },
    ],
    [
      'invalid unit',
      { syntax: { ...deepCoroSyntaxResultFixtures.validV5.predictions.syntax, unit: '%' } },
    ],
    ['missing territory', { territory: undefined }],
    [
      'invalid severity probability',
      {
        severityHead: {
          ...deepCoroSyntaxResultFixtures.validV5.predictions.severityHead,
          probabilities: {
            ...deepCoroSyntaxResultFixtures.validV5.predictions.severityHead.probabilities,
            '23-32': 1.1,
          },
        },
      },
    ],
    [
      'invalid threshold state',
      { intermediateToHigh: { positive: 'yes', threshold: 16.9, note: 'x' } },
    ],
  ])('rejects %s', (_name, predictionOverride) => {
    expect(
      parseDeepCoroSyntaxResultPayload({
        ...deepCoroSyntaxResultFixtures.validV5,
        predictions: {
          ...deepCoroSyntaxResultFixtures.validV5.predictions,
          ...predictionOverride,
        },
      })
    ).toBeNull();
  });

  test('changes only the threshold sentence and the tags of a DeepCORO-SYNTAX summary', () => {
    const stored = storedDeepCoroSyntaxV604(20, 'Low (1-22)', 1);
    const reworded = withDeepCoroSyntaxCategory('DeepCORO-SYNTAX', stored) as typeof stored;

    expect(reworded).toEqual({
      ...stored,
      modelRecommendations: {
        ...stored.modelRecommendations,
        en: stored.modelRecommendations.en
          .replace('Above the intermediate-to-high operating threshold.', 'In the low category.')
          .replace(/<.?strong>/g, ''),
        fr: stored.modelRecommendations.fr
          .replace('Au-dessus du seuil intermédiaire-à-élevé.', 'Dans la catégorie faible.')
          .replace(/<.?strong>/g, ''),
      },
    });
    // A second pass changes nothing, and other models are not touched.
    expect(withDeepCoroSyntaxCategory('DeepCORO-SYNTAX', reworded)).toEqual(reworded);
    expect(withDeepCoroSyntaxCategory('DeepCORO-CTO', stored)).toBe(stored);
  });

  test('leaves the threshold sentence out when the stored band is not known', () => {
    const stored = storedDeepCoroSyntaxV604(20, 'Moderate', 1);
    const { modelRecommendations } = withDeepCoroSyntaxCategory(
      'DeepCORO-SYNTAX',
      stored
    ) as typeof stored;

    expect(modelRecommendations.en).toContain('(Moderate). Confirm the score');
    expect(modelRecommendations.fr).toContain('(Moderate). Confirmer le score');
  });

  test.each([
    ['Zero', 0, 0],
    ['Low (1-22)', 1, 23],
    ['Intermediate (23-32)', 2, 33],
    ['High (>=33)', 3, 100],
  ])('every %s summary fits in the readable tables', (band, bandIndex, value) => {
    // Both texts of the model: above and below its threshold.
    [value, 5].forEach(score => {
      const { modelRecommendations } = withDeepCoroSyntaxCategory(
        'DeepCORO-SYNTAX',
        storedDeepCoroSyntaxV604(score, band, bandIndex)
      ) as ReturnType<typeof storedDeepCoroSyntaxV604>;
      for (const text of [modelRecommendations.en, modelRecommendations.fr]) {
        expect(text.length).toBeLessThanOrEqual(READABLE_RESULT_MAX_VALUE_LENGTH);
      }
    });
  });

  test('contains no patient or study identifiers in its fixture', () => {
    const text = JSON.stringify(deepCoroSyntaxResultFixtures).toLowerCase();
    expect(text).not.toMatch(/patient|studyinstanceuid|accession/);
  });
});

describe('DeepCORO-SYNTAX screening call', () => {
  const edited = (syntax: object, screening: object = {}, territory: object = {}) => {
    const stored = storedDeepCoroSyntaxV620['20.0'];
    return {
      ...stored,
      predictions: {
        ...stored.predictions,
        syntax: { ...stored.predictions.syntax, ...syntax },
        screening: { ...stored.predictions.screening, ...screening },
        territory: { ...stored.predictions.territory, ...territory },
      },
    };
  };

  test.each([
    ['6.2.0', true],
    ['6.2.13', true],
    ['6.1.0', false],
    ['6.0.6', false],
    ['6.20.0', false],
    ['6.2', false],
    [null, false],
  ])('version %s stores a scaled score: %s', (version, expected) => {
    expect(isScaledDeepCoroSyntaxVersion(version)).toBe(expected);
  });

  test.each([
    ['0', 'negative', 0],
    ['12.0', 'negative', 17.1],
    ['16.17', 'negative', 22.9],
    ['16.18', 'intermediate_or_higher', 23],
    ['20.0', 'intermediate_or_higher', 26.7],
    ['26.38', 'high', 33],
    ['31.0', 'high', 37.6],
  ] as const)('reads the scaled score of a sum of %s', (sum, call, score) => {
    const { territory, syntax } = storedDeepCoroSyntaxV620[sum].predictions;
    expect(readDeepCoroSyntaxCall(storedDeepCoroSyntaxV620[sum])).toMatchObject({
      scaled: true,
      call,
      score,
      sides: { left: territory.left, right: territory.right },
      modelSum: syntax.modelSum,
    });
  });

  test.each([
    ['unknown call', edited({}, { call: 'other' })],
    ['negative at 23 or more', edited({}, { call: 'negative' })],
    ['high under 33', edited({}, { call: 'high' })],
    ['23 or more at 33', edited({ value: 33 })],
    ['no score', edited({ value: null })],
    ['negative that rounds to 23', edited({ value: 22.96 }, { call: 'negative' })],
    ['no call', edited({}, { call: undefined })],
    ['no call and no sum', edited({ modelSum: undefined }, { call: undefined })],
  ])('gives no class when the call is missing or does not agree: %s', (_name, stored) => {
    expect(readDeepCoroSyntaxCall(stored)).toMatchObject({ scaled: true, call: null });
  });

  test('knows a 6.2.0 result without its sum, by its other fields or its version', () => {
    const { predictions } = edited({ modelSum: undefined });
    expect(readDeepCoroSyntaxCall({ predictions })).toMatchObject({
      scaled: true,
      call: 'intermediate_or_higher',
      modelSum: null,
    });
    const bare = { predictions: { syntax: { value: 17.1 } } };
    expect(readDeepCoroSyntaxCall(bare)).toBeNull();
    expect(readDeepCoroSyntaxCall(bare, '6.2.0')).toMatchObject({ scaled: true, call: null });
  });

  test('leaves out sides that do not add up to the score', () => {
    expect(readDeepCoroSyntaxCall(edited({}, {}, { left: 3 }))).toMatchObject({
      score: 26.7,
      sides: null,
    });
  });

  test.each([
    // Flagged, and the number or its category is under 23.
    [storedDeepCoroSyntaxV604(17, 'Low (1-22)', 1), 17],
    [storedDeepCoroSyntaxV604(22.9, 'Low (1-22)', 1), 22.9],
    // 22.97 is stored as 23.0 with the category of the number before rounding.
    [storedDeepCoroSyntaxV604(23, 'Low (1-22)', 1), 23],
  ])('reads an earlier flagged result under 23 as at least 23 %#', (stored, estimate) => {
    expect(readDeepCoroSyntaxCall(stored)).toEqual({
      scaled: false,
      call: 'intermediate_or_higher',
      estimate,
      sides: { left: 17.2, right: 7.3 },
      separateTotal: null,
      sumOfSides: false,
    });
  });

  test('reads a flagged 6.1.0 result, never deployed, like an earlier one', () => {
    const stored = storedDeepCoroSyntaxV604(17.2, 'Flagged for SYNTAX ≥ 23, to verify', 2);
    const screening = { call: 'intermediate_or_higher' };
    expect(
      readDeepCoroSyntaxCall({ ...stored, predictions: { ...stored.predictions, screening } })
    ).toMatchObject({ scaled: false, call: 'intermediate_or_higher', estimate: 17.2 });
  });

  test.each([
    storedDeepCoroSyntaxV604(0, 'Zero', 0),
    storedDeepCoroSyntaxV604(16.9, 'Low (1-22)', 1),
    storedDeepCoroSyntaxV604(24, 'Intermediate (23-32)', 2),
    storedDeepCoroSyntaxV604(35, 'High (>=33)', 3),
    deepCoroSyntaxResultFixtures.validV5,
    null,
    { predictions: {} },
  ])('leaves every other earlier result as it is %#', stored => {
    expect(readDeepCoroSyntaxCall(stored)).toBeNull();
  });
});
