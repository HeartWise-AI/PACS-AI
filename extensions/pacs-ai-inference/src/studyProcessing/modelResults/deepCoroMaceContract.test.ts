import {
  DEEP_CORO_MACE_EXPLORATORY_ENDPOINTS,
  DEEP_CORO_MACE_PRIMARY_ENDPOINTS,
  isSupportedDeepCoroMaceVersion,
  parseDeepCoroMaceResultPayload,
} from './deepCoroMaceContract';
import { deepCoroMaceResultFixtures, deepCoroMaceResultV110 } from './deepCoroMaceFixtures';

describe('DeepCORO-MACE result contract', () => {
  test('accepts and sanitizes the synthetic deployed 1.0.0 payload shape', () => {
    expect(parseDeepCoroMaceResultPayload(deepCoroMaceResultFixtures.validV1)).toEqual(
      deepCoroMaceResultFixtures.parsedV1
    );
  });

  test('reads a 1.1.0 result like the 1.0.x result of the same probabilities', () => {
    expect(parseDeepCoroMaceResultPayload(deepCoroMaceResultV110)).toEqual(
      deepCoroMaceResultFixtures.parsedV1
    );
  });

  test.each([
    ['another value', { value: 0.5, group: 'high' }],
    ['another group', { value: 0.742, group: 'low' }],
    ['no group', { value: 0.742 }],
    ['null', null],
  ])('rejects a stored risk score with %s', (_name, riskScore) => {
    expect(
      parseDeepCoroMaceResultPayload({
        ...deepCoroMaceResultV110,
        predictions: { ...deepCoroMaceResultV110.predictions, riskScore },
      })
    ).toBeNull();
  });

  test('supports 1.0.x and 1.1.x only', () => {
    expect(
      ['1.0.0', '1.0.4', '1.0.6', '1.1.0', '1.1.12'].every(isSupportedDeepCoroMaceVersion)
    ).toBe(true);
    expect(
      ['1.2.0', '2.0.0', '1.0', '1.1.0-rc1', '', null, undefined].some(
        isSupportedDeepCoroMaceVersion
      )
    ).toBe(false);
  });

  test('keeps only approved endpoint fields', () => {
    const parsed = parseDeepCoroMaceResultPayload({
      ...deepCoroMaceResultFixtures.validV1,
      futureTopLevelField: 'ignored',
      predictions: {
        ...deepCoroMaceResultFixtures.validV1.predictions,
        primary: {
          ...deepCoroMaceResultFixtures.validV1.predictions.primary,
          compositeMace: {
            ...deepCoroMaceResultFixtures.validV1.predictions.primary.compositeMace,
            futureEndpointField: 'ignored',
          },
        },
      },
    });

    expect(parsed).toEqual(deepCoroMaceResultFixtures.parsedV1);
    expect(parsed).not.toHaveProperty('futureTopLevelField');
    expect(parsed?.predictions.primary.compositeMace).not.toHaveProperty('name');
    expect(parsed?.predictions.primary.compositeMace).not.toHaveProperty('futureEndpointField');
  });

  test.each([
    ...DEEP_CORO_MACE_PRIMARY_ENDPOINTS.map(key => ['primary', key] as const),
    ...DEEP_CORO_MACE_EXPLORATORY_ENDPOINTS.map(key => ['exploratory', key] as const),
  ])('rejects a payload missing %s.%s', (group, key) => {
    const endpoints: Record<string, unknown> = {
      ...deepCoroMaceResultFixtures.validV1.predictions[group],
    };
    delete endpoints[key];

    expect(
      parseDeepCoroMaceResultPayload({
        ...deepCoroMaceResultFixtures.validV1,
        predictions: {
          ...deepCoroMaceResultFixtures.validV1.predictions,
          [group]: endpoints,
        },
      })
    ).toBeNull();
  });

  test.each([
    ['non-finite probability', { probability: Number.NaN }],
    ['probability below zero', { probability: -0.001 }],
    ['probability above one', { probability: 1.001 }],
    ['threshold below zero', { threshold: -0.001 }],
    ['threshold above one', { threshold: 1.001 }],
    ['non-boolean threshold state', { aboveResearchThreshold: 'yes' }],
    ['non-string label', { name: 42 }],
    ['non-string warning', { warning: 42 }],
  ])('rejects an endpoint with %s', (_name, override) => {
    expect(
      parseDeepCoroMaceResultPayload({
        ...deepCoroMaceResultFixtures.validV1,
        predictions: {
          ...deepCoroMaceResultFixtures.validV1.predictions,
          primary: {
            ...deepCoroMaceResultFixtures.validV1.predictions.primary,
            compositeMace: {
              ...deepCoroMaceResultFixtures.validV1.predictions.primary.compositeMace,
              ...override,
            },
          },
        },
      })
    ).toBeNull();
  });

  test.each([
    ['time horizon', { timeHorizon: '5 years' }],
    ['threshold note', { thresholdNote: null }],
  ])('rejects an invalid %s', (_name, override) => {
    expect(
      parseDeepCoroMaceResultPayload({
        ...deepCoroMaceResultFixtures.validV1,
        predictions: { ...deepCoroMaceResultFixtures.validV1.predictions, ...override },
      })
    ).toBeNull();
  });

  test('rejects invalid recommendation metadata', () => {
    expect(
      parseDeepCoroMaceResultPayload({
        ...deepCoroMaceResultFixtures.validV1,
        modelRecommendations: {
          ...deepCoroMaceResultFixtures.validV1.modelRecommendations,
          presentable: 'yes',
        },
      })
    ).toBeNull();
  });

  test('contains no patient or study identifiers in its fixture', () => {
    const fixtureText = JSON.stringify(deepCoroMaceResultFixtures).toLowerCase();
    expect(fixtureText).not.toMatch(/patient|mrn|studyinstanceuid|study_uid/);
  });
});
