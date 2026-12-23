import {
  parseDeepCoroSyntaxResultPayload,
  withDeepCoroSyntaxCategory,
} from './deepCoroSyntaxContract';
import { deepCoroSyntaxResultFixtures, storedDeepCoroSyntaxV604 } from './deepCoroSyntaxFixtures';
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
