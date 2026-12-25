import {
  deepCoroSyntaxVersionKind,
  parseDeepCoroSyntaxResultPayload,
  readDeepCoroSyntaxCall,
  withDeepCoroSyntaxCategory,
} from './deepCoroSyntaxContract';
import {
  deepCoroSyntaxResultFixtures,
  earlierDeepCoroSyntaxPages,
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
    ['6.0.7', 'sum'],
    ['6.0.6', 'own-total'],
    ['6.0.0', 'own-total'],
    ['5.0.0', 'own-total'],
    ['1.0.0', 'unsupported'],
    ['6.0.8', 'unsupported'],
    ['6.1.0', 'unsupported'],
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

  test.each(['6.1.0', '6.3.0', '7.0.0', 'latest', null])(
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
    ['negative with the category of 23 or more', negative({ bandIndex: 2, band: 'Intermediate' })],
    ['negative with a positive screen', negative({}, { intermediateToHigh: { positive: true } })],
    ['no screen', negative({}, { intermediateToHigh: undefined })],
    ['negative with a sum at the cut-off', negative({ modelSum: 16.18 })],
    ['sides that do not add up to the score', edited({}, {}, { left: 3 })],
    ['sides off by a tenth', edited({}, {}, { left: 19.4 })],
  ])('gives no class and no score when the call is missing or contradicted: %s', (name, stored) => {
    const reason = ['unknown call', 'no call'].includes(name) ? 'call' : 'unreadable';
    expect(readDeepCoroSyntaxCall(stored, '6.2.0')).toEqual({ kind: 'not-shown', reason });
  });

  test.each([
    ['nothing stored', null],
    ['empty', {}],
    ['no predictions', { predictions: {} }],
    ['no score', negative({ value: null })],
    ['a score in words', negative({ value: '17.1' })],
    ['a negative score', negative({ value: -5 })],
    ['a huge score', edited({ value: 1e21 }, { call: 'high' })],
    ['a score that is not rounded', negative({ value: 22.96 })],
    ['a score near 0 that is not rounded', negative({ value: 0.04 })],
    ['another unit', negative({ unit: '%' })],
    ['a category that is not one', negative({ bandIndex: 0.5 })],
    ['a category that its words do not repeat', edited({ band: 'Low (under 23)' })],
    ['no sum of the model', edited({ modelSum: undefined })],
    ['no cut-offs', edited({}, { cutoffs: undefined })],
    [
      'cut-offs in the wrong order',
      edited({}, { cutoffs: { intermediate_or_higher: 30, high: 9 } }),
    ],
    ['no sides', negative({}, { territory: undefined })],
    ['sides that are not rounded', edited({}, {}, { left: 19.45, right: 7.23 })],
  ])('gives no class when the result cannot be read, 6.2.0: %s', (_name, stored) => {
    expect(readDeepCoroSyntaxCall(stored, '6.2.0')).toEqual({
      kind: 'not-shown',
      reason: 'unreadable',
    });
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

  test('6.0.7 is read by the sum of its sides and the separate total', () => {
    const { v607Sum, v607SeparateTotal } = earlierDeepCoroSyntaxPages;
    expect(readDeepCoroSyntaxCall(v607Sum.result, '6.0.7')).toMatchObject({
      kind: 'earlier',
      estimate: 22,
      separateTotal: null,
      sumOfSides: true,
    });
    expect(readDeepCoroSyntaxCall(v607SeparateTotal.result, '6.0.7')).toMatchObject({
      kind: 'earlier',
      estimate: 16.5,
      separateTotal: 18.2,
      sumOfSides: true,
    });
  });

  const sum607 = (heads: unknown, syntax: object = {}, positive: unknown = true) => {
    const { predictions } = earlierDeepCoroSyntaxPages.v607SeparateTotal.result;
    return {
      predictions: {
        ...predictions,
        syntax: { ...predictions.syntax, ...syntax },
        intermediateToHigh: { ...predictions.intermediateToHigh, positive },
        totalSource: { modelHeads: heads },
      },
    };
  };
  test.each([
    ['no totals', sum607(undefined)],
    ['a total that is missing', sum607({ syntax: 18.2, syntax_left: 9 })],
    ['a number that is not the sum', sum607({ syntax: 18.2, syntax_left: 9, syntax_right: 9 })],
    ['a flag that no total gives', sum607({ syntax: 16, syntax_left: 9, syntax_right: 7.5 })],
    [
      'no flag though a total gives it',
      sum607({ syntax: 18.2, syntax_left: 9, syntax_right: 7.5 }, {}, false),
    ],
    [
      'another category than the one of the number',
      sum607({ syntax: 18.2, syntax_left: 9, syntax_right: 7.5 }, { band: 'Zero', bandIndex: 0 }),
    ],
    ['a result of 6.0.6', storedDeepCoroSyntaxV604(12, 'Low (1-22)', 1)],
  ])('says that a 6.0.7 result cannot be read: %s', (_name, stored) => {
    expect(readDeepCoroSyntaxCall(stored, '6.0.7')).toEqual({
      kind: 'not-shown',
      reason: 'unreadable',
    });
  });

  const screen = (positive: unknown, threshold: unknown = 16.979706) => ({
    intermediateToHigh: { positive, threshold },
  });
  test.each([
    ['nothing stored', null],
    ['empty', {}],
    ['no predictions', { predictions: {} }],
    ['no score', earlier({ value: null }, screen(true))],
    ['a negative score', earlier({ value: -5 })],
    ['a huge score', earlier({ value: 1e21 }, screen(true))],
    ['a score that is not rounded', earlier({ value: 12.34 })],
    ['another unit', earlier({ value: 20, unit: '%' }, screen(true))],
    ['no category', earlier({ bandIndex: undefined })],
    ['a category that is not one', earlier({ bandIndex: 0.5 }, {}, true)],
    ['a category that its words do not repeat', earlier({ band: 'High (>=33)' })],
    ['a category that is not the one of the number', earlier({ value: 35 }, screen(true))],
    ['no screening result', earlier({}, { intermediateToHigh: undefined })],
    ['a screening result that is not one', earlier({}, screen('yes'))],
    ['no threshold', earlier({}, screen(false, null))],
    ['a threshold of 23', earlier({}, screen(false, 23))],
    ['not flagged above the threshold', earlier({ value: 20 }, screen(false))],
    ['flagged under the threshold', earlier({ value: 12 }, screen(true))],
    [
      'not flagged with a category of 23 or more',
      earlier({ value: 24, band: 'Intermediate (23-32)', bandIndex: 2 }, screen(false)),
    ],
    ['a result of 6.0.7', earlierDeepCoroSyntaxPages.v607Sum.result],
  ])('says that an earlier result cannot be read: %s', (_name, stored) => {
    expect(readDeepCoroSyntaxCall(stored, '6.0.6')).toEqual({
      kind: 'not-shown',
      reason: 'unreadable',
    });
  });

  test('reads every score that 6.0.6 can store, by the number before it was rounded', () => {
    for (let hundredths = 0; hundredths <= 6000; hundredths += 1) {
      const score = hundredths / 100;
      const index = score < 0.5 ? 0 : 1 + Number(score >= 23) + Number(score >= 33);
      const words = ['Zero', 'Low (1-22)', 'Intermediate (23-32)', 'High (>=33)'][index];
      const stored = storedDeepCoroSyntaxV604(Number(score.toFixed(1)), words, index);
      stored.predictions.intermediateToHigh.positive = score >= 16.979706;
      const reading = readDeepCoroSyntaxCall(stored, '6.0.6');
      expect([score, reading?.kind ?? 'as stored']).toEqual([
        score,
        index < 2 && score >= 16.979706 ? 'earlier' : 'as stored',
      ]);
    }
  });
});
