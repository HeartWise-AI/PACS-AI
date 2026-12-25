import {
  deepCoroSyntaxVersionKind,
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
  const negative = (syntax: object, other: object = {}) => {
    const stored = storedDeepCoroSyntaxV620['12.0'];
    return {
      ...stored,
      predictions: {
        ...stored.predictions,
        ...other,
        syntax: { ...stored.predictions.syntax, ...syntax },
      },
    };
  };
  const earlier = (syntax: object, other: object = {}, flagged = false) => {
    const stored = storedDeepCoroSyntaxV604(flagged ? 22.9 : 12, 'Low (1-22)', 1);
    return {
      ...stored,
      predictions: {
        ...stored.predictions,
        ...other,
        syntax: { ...stored.predictions.syntax, ...syntax },
      },
    };
  };

  test.each([
    ['6.2.0', 'scaled'],
    ['6.2.13', 'scaled'],
    ['6.1.0', 'earlier'],
    ['6.0.6', 'earlier'],
    ['5.0.0', 'earlier'],
    ['6.3.0', 'unsupported'],
    ['6.20.0', 'unsupported'],
    ['7.0.0', 'unsupported'],
    ['10.0.0', 'unsupported'],
    ['6.2', 'unsupported'],
    ['6.2.0-rc1', 'unsupported'],
    ['latest', 'unsupported'],
    ['', 'unsupported'],
    [null, 'unsupported'],
  ])('version %s is %s', (version, expected) => {
    expect(deepCoroSyntaxVersionKind(version)).toBe(expected);
  });

  test.each(['6.3.0', '7.0.0', 'latest', null])(
    'reads nothing from a result of version %s, whatever it holds',
    version => {
      for (const stored of [
        storedDeepCoroSyntaxV620['12.0'],
        storedDeepCoroSyntaxV604(12, 'Low (1-22)', 1),
        storedDeepCoroSyntaxV604(22.9, 'Low (1-22)', 1),
        {},
      ]) {
        expect(readDeepCoroSyntaxCall(stored, version)).toEqual({
          kind: 'not-shown',
          reason: 'version',
        });
      }
    }
  );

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
    expect(readDeepCoroSyntaxCall(storedDeepCoroSyntaxV620[sum], '6.2.0')).toMatchObject({
      kind: 'scaled',
      call,
      score,
      sides: { left: territory.left, right: territory.right },
      modelSum: syntax.modelSum,
    });
  });

  test.each([
    ['unknown call', edited({}, { call: 'other' })],
    ['no call', edited({}, { call: undefined })],
    ['negative at 23 or more', edited({}, { call: 'negative' })],
    ['high under 33', edited({}, { call: 'high' })],
    ['23 or more at 33', edited({ value: 33 })],
    ['negative that rounds to 23', negative({ value: 22.96 })],
    ['negative with the category of 23 or more', negative({ bandIndex: 2 })],
    ['negative with a category that is not one', negative({ bandIndex: 0.5 })],
    ['negative with the words of 33 or more', negative({ band: 'High (33 or more), flagged' })],
    ['23 or more with the words of low', edited({ band: 'Low (under 23)' })],
    ['negative with a positive screen', negative({}, { intermediateToHigh: { positive: true } })],
    ['negative with a sum at the cut-off', negative({ modelSum: 16.18 })],
    ['negative with sides of 23 or more', negative({}, { territory: { left: 20, right: 9 } })],
  ])('gives no class and no score when the call is missing or does not agree: %s', (_n, stored) => {
    expect(readDeepCoroSyntaxCall(stored, '6.2.0')).toEqual({ kind: 'not-shown', reason: 'call' });
  });

  test.each([
    ['nothing stored', null],
    ['empty', {}],
    ['no predictions', { predictions: {} }],
    ['no score', negative({ value: null })],
    ['a score in words', negative({ value: '17.1' })],
    ['a negative score', negative({ value: -5 })],
    ['a huge score', edited({ value: 1e21 }, { call: 'high' })],
    ['another unit', negative({ unit: '%' })],
  ])('gives no class when the score is not one, 6.2.0: %s', (_name, stored) => {
    expect(readDeepCoroSyntaxCall(stored, '6.2.0')).toEqual({
      kind: 'not-shown',
      reason: 'unreadable',
    });
  });

  test('reads a 6.2.0 result without its sum by its version', () => {
    const { predictions } = edited({ modelSum: undefined });
    expect(readDeepCoroSyntaxCall({ predictions }, '6.2.0')).toMatchObject({
      kind: 'scaled',
      call: 'intermediate_or_higher',
      modelSum: null,
    });
  });

  test('leaves out the sides of a flagged result that do not add up to the score', () => {
    expect(readDeepCoroSyntaxCall(edited({}, {}, { left: 3 }), '6.2.0')).toMatchObject({
      score: 26.7,
      sides: null,
    });
  });

  test.each([
    [26.64, 19.45, 7.23],
    [26.64, 19.42, 7.22],
    [26.7, 19.5, 7.2],
    [26.75, 19.55, 7.2],
  ])('the numbers shown add up as shown: %s, %s, %s', (value, left, right) => {
    const reading = readDeepCoroSyntaxCall(edited({ value }, {}, { left, right }), '6.2.0');
    if (reading?.kind !== 'scaled') {
      throw new Error('not read');
    }
    expect(reading.score).toBe(Number(value.toFixed(1)));
    if (reading.sides) {
      expect((reading.sides.left + reading.sides.right).toFixed(1)).toBe(reading.score.toFixed(1));
    }
  });

  test('a score that rounds to 0 is 0', () => {
    const stored = storedDeepCoroSyntaxV620['0'];
    const predictions = {
      ...stored.predictions,
      syntax: { ...stored.predictions.syntax, value: 0.04 },
      territory: { left: 0.02, right: 0.02, unit: 'points' },
    };
    expect(readDeepCoroSyntaxCall({ ...stored, predictions }, '6.2.0')).toMatchObject({ score: 0 });
  });

  test.each([
    ['<strong>S.</strong> Confirm.', 'Confirm.'],
    ['<strong>S.</strong> Test set. <strong>Confirm</strong> first.', 'Test set. Confirm first.'],
    ['Without a marked sentence.', ''],
    [undefined, ''],
  ])('reads the whole text after the first sentence %#', (en, expected) => {
    const stored = { ...storedDeepCoroSyntaxV620['20.0'], modelRecommendations: { en } };
    expect(readDeepCoroSyntaxCall(stored, '6.2.0')).toMatchObject({
      advice: { en: expected, fr: '' },
    });
  });

  test.each([
    // Flagged, and the number or its category is under 23.
    [storedDeepCoroSyntaxV604(17, 'Low (1-22)', 1), 17],
    [storedDeepCoroSyntaxV604(22.9, 'Low (1-22)', 1), 22.9],
    // 22.97 is stored as 23.0 with the category of the number before rounding.
    [storedDeepCoroSyntaxV604(23, 'Low (1-22)', 1), 23],
    // The category in words only, or a category number that is not one.
    [earlier({ value: 23, bandIndex: undefined }, {}, true), 23],
    [earlier({ value: 22.9, bandIndex: 0.5 }, {}, true), 22.9],
    // An empty field of 6.2.0 does not make it one.
    [earlier({ modelSum: null }, {}, true), 22.9],
  ])('reads an earlier flagged result under 23 as at least 23 %#', (stored, estimate) => {
    expect(readDeepCoroSyntaxCall(stored, '6.0.6')).toEqual({
      kind: 'earlier',
      call: 'intermediate_or_higher',
      estimate,
      sides: { left: 17.2, right: 7.3 },
      separateTotal: null,
      sumOfSides: false,
    });
  });

  test('a category number that is not one does not lower a flagged score of 35', () => {
    const stored = storedDeepCoroSyntaxV604(35, 'High (>=33)', 0.5);
    expect(readDeepCoroSyntaxCall(stored, '6.0.6')).toBeNull();
  });

  test('reads a flagged 6.1.0 result, never deployed, like an earlier one', () => {
    const stored = storedDeepCoroSyntaxV604(17.2, 'Flagged for SYNTAX ≥ 23, to verify', 2);
    const screening = { call: 'intermediate_or_higher' };
    expect(
      readDeepCoroSyntaxCall(
        { ...stored, predictions: { ...stored.predictions, screening } },
        '6.1.0'
      )
    ).toMatchObject({ kind: 'earlier', call: 'intermediate_or_higher', estimate: 17.2 });
  });

  test.each([
    storedDeepCoroSyntaxV604(0, 'Zero', 0),
    storedDeepCoroSyntaxV604(16.9, 'Low (1-22)', 1),
    storedDeepCoroSyntaxV604(24, 'Intermediate (23-32)', 2),
    storedDeepCoroSyntaxV604(35, 'High (>=33)', 3),
    // 16.96 is under the threshold and is stored as 17.0.
    earlier({ value: 17 }),
    deepCoroSyntaxResultFixtures.validV5,
  ])('leaves every other earlier result as it is %#', stored => {
    expect(readDeepCoroSyntaxCall(stored, '6.0.6')).toBeNull();
  });

  const screen = (positive: unknown) => ({
    intermediateToHigh: { positive, threshold: 16.979706 },
  });
  test.each([
    ['nothing stored', null],
    ['empty', {}],
    ['no predictions', { predictions: {} }],
    ['no score', earlier({ value: null }, screen(true))],
    ['a negative score', earlier({ value: -5 })],
    ['a huge score', earlier({ value: 1e21 }, screen(true))],
    ['another unit', earlier({ value: 20, unit: '%' }, screen(true))],
    ['no screening result', earlier({}, { intermediateToHigh: undefined })],
    ['a screening result that is not one', earlier({}, screen('yes'))],
    ['not flagged above the threshold', earlier({ value: 20 }, screen(false))],
    [
      'not flagged at 23 or more',
      earlier({ value: 24 }, { intermediateToHigh: { positive: false } }),
    ],
    ['not flagged with a high category', earlier({ bandIndex: 3 })],
    ['not flagged with the words of high', earlier({ band: 'High (>=33)' })],
    ['not flagged without a category', earlier({ bandIndex: undefined })],
  ])('says that an earlier result cannot be read: %s', (_name, stored) => {
    expect(readDeepCoroSyntaxCall(stored, '6.0.6')).toEqual({
      kind: 'not-shown',
      reason: 'unreadable',
    });
  });
});
