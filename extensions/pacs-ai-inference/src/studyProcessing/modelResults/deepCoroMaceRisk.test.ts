import {
  formatDeepCoroMaceRisk,
  formatDeepCoroMaceSubscore,
  readDeepCoroMaceRisk,
} from './deepCoroMaceRisk';

const risk = (...[revascularization, infarction = 0, occlusion = 0]: number[]) =>
  readDeepCoroMaceRisk({
    primary: {
      urgentRevascularization: { probability: revascularization },
      nonFatalMyocardialInfarction: { probability: infarction },
      completeCoronaryOcclusion: { probability: occlusion },
    },
  });

describe('DeepCORO-MACE risk group', () => {
  test.each([
    [0, 'low'],
    [0.219, 'low'],
    [0.22, 'intermediate'],
    [0.519, 'intermediate'],
    [0.52, 'high'],
    [1, 'high'],
  ])('puts a combined score of %s in the %s group', (value, group) => {
    expect(risk(value)).toEqual({ value, group });
    expect(risk(0, value)).toEqual({ value, group });
    expect(risk(0, 0, value)).toEqual({ value, group });
  });

  // The values that the container's risk_score.py gives.
  test.each([
    [[0.05, 0.1, 0.087], 0.219, 'low'],
    [[0.1, 0.133], 0.22, 'intermediate'],
    [[0.412, 0.203, 0.231], 0.64, 'high'],
    [[0.246, 0.118, 0.097], 0.399, 'intermediate'],
    [[0.25, 0.25], 0.438, 'intermediate'], // exactly 0.4375
  ])('gives the score of the container for %j', (probabilities, value, group) => {
    expect(risk(...(probabilities as number[]))).toEqual({ value, group });
  });

  test.each([[Number.NaN], [-0.1], [1.1]])('has no group for a probability of %s', value => {
    expect(risk(value)).toBeNull();
  });

  test('has no group without the three probabilities', () => {
    expect(readDeepCoroMaceRisk({ primary: {} })).toBeNull();
    expect(readDeepCoroMaceRisk(null)).toBeNull();
  });

  test.each([
    [0.132, '0.13'],
    [0.219, '0.219'],
    [0.22, '0.22'],
    [0.519, '0.519'],
    [0.52, '0.52'],
  ])('shows %s as %s', (value, text) => {
    expect(formatDeepCoroMaceRisk(value, 'en-US')).toBe(text);
    expect(formatDeepCoroMaceRisk(value, 'fr-CA')).toBe(text.replace('.', ','));
  });

  test('shows the subscores as the report does', () => {
    expect([0.004, 0.01, 0.125, 0.375, 1].map(p => formatDeepCoroMaceSubscore(p, 'en-US'))).toEqual(
      ['0.004', '0.01', '0.12', '0.38', '1.00']
    );
  });
});
