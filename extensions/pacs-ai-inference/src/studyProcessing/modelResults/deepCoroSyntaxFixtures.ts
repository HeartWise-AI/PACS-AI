import type { DeepCoroSyntaxResultPayload } from './deepCoroSyntaxContract';

export const deepCoroSyntaxResultFixtures = {
  validV5: {
    diagnosis: 'Synthetic modified SYNTAX result for component testing.',
    predictions: {
      syntax: { value: 24.5, unit: 'points', band: 'Intermediate (23-32)', bandIndex: 2 },
      territory: { left: 17.2, right: 7.3, unit: 'points' },
      severityHead: {
        class: '23-32',
        probabilities: { '0': 0.03, '1-22': 0.17, '23-32': 0.68, '>=33': 0.12 },
      },
      intermediateToHigh: {
        positive: true,
        threshold: 16.902657,
        note: 'Synthetic model-authored note that must not be displayed.',
      },
    },
    modelRecommendations: {
      en: '<strong>Synthetic recommendation that must not be displayed.</strong>',
      fr: '<strong>Recommandation synthétique qui ne doit pas être affichée.</strong>',
    },
  } satisfies DeepCoroSyntaxResultPayload,
};

/**
 * A synthetic result as 6.0.0 to 6.0.4 stored it. The screening threshold is below 23, so the
 * summary said "Above" for a score of the low category.
 */
export function storedDeepCoroSyntaxV604(value: number, band: string, bandIndex: number) {
  const above = value >= 16.979706;
  return {
    diagnosis: `DeepCORO-SYNTAX: modified SYNTAX = ${value.toFixed(1)} points (${band}) | left 0.0, right 0.0`,
    predictions: {
      ...deepCoroSyntaxResultFixtures.validV5.predictions,
      syntax: { value, unit: 'points', band, bandIndex },
      intermediateToHigh: { positive: above, threshold: 16.979706, note: 'Rule-out use.' },
    },
    modelRecommendations: {
      en: above
        ? `<strong>Estimated modified SYNTAX ${value.toFixed(1)} points (${band}).</strong> Above the intermediate-to-high operating threshold. Confirm the score against the images before it informs any decision, and refer to the Heart Team for PCI-versus-CABG discussion if confirmed. This estimate is a triage aid: its positive predictive value is modest, and it is biased downward in occlusive and multivessel disease.`
        : `<strong>Estimated modified SYNTAX ${value.toFixed(1)} points (${band}).</strong> Below the intermediate-to-high operating threshold. The model's value here is rule-out: negative predictive value was 0.99 and 0.97 in the two held-out cohorts. Confirm against the images; the score is biased downward, so a borderline result deserves a closer look.`,
      fr: above
        ? `<strong>Score SYNTAX modifié estimé à ${value.toFixed(1)} points (${band}).</strong> Au-dessus du seuil intermédiaire-à-élevé. Confirmer le score sur les images avant toute décision et référer à l'équipe cardiaque pour la discussion ICP-versus-PAC si confirmé. Cette estimation est une aide au triage : sa valeur prédictive positive est modeste et le score est sous-estimé en cas de maladie occlusive ou pluritronculaire.`
        : `<strong>Score SYNTAX modifié estimé à ${value.toFixed(1)} points (${band}).</strong> Sous le seuil intermédiaire-à-élevé. L'utilité du modèle ici est l'exclusion : valeur prédictive négative de 0,99 et 0,97 dans les deux cohortes de test. Confirmer sur les images ; le score étant sous-estimé, un résultat limite mérite un examen attentif.`,
      presentable: null,
    },
  };
}
