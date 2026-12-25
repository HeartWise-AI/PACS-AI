import { joinSourceParts } from './ReportCard';

describe('joinSourceParts', () => {
  it('puts one full stop between a caution that ends with one and the next', () => {
    expect(
      joinSourceParts([
        'DeepCORO-SYNTAX 6.0.6',
        'Sert à exclure : un résultat positif ne confirme pas.',
        'La tête de sévérité du même modèle donne une autre catégorie.',
      ])
    ).toBe(
      'DeepCORO-SYNTAX 6.0.6. Sert à exclure : un résultat positif ne confirme pas. La tête de sévérité du même modèle donne une autre catégorie.'
    );
  });

  it('keeps parts without a full stop and drops empty ones', () => {
    expect(joinSourceParts(['A', '', null, ' B ', undefined])).toBe('A. B');
  });

  it('keeps a bracket before the stop', () => {
    expect(joinSourceParts(['(33 ou plus).', 'Suite'])).toBe('(33 ou plus). Suite');
  });
});
