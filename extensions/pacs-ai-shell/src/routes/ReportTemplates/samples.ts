import type { ElementWords } from '@pacs-ai/extension-core/src/reportTemplates/types';

/**
 * Invented cases that fill the builder. No exam is read there. The sentences were made
 * by the registry of study-service from invented results; an element that a case does
 * not hold shows the registry's own sample.
 */
export interface SampleCase {
  id: string;
  /** Key of the ReportTemplates strings. */
  name: string;
  /** Words by element id; null: the case has no value for it. */
  words: Record<string, ElementWords | null>;
  /**
   * Answer by question id of the built-in templates. Several: the first that the question has, for
   * a copy made of an earlier version.
   */
  answers: Record<string, string | string[]>;
}

/** A sentence, and the short text of a vessel line. */
const text = (fr: string, en: string, shortFr?: string, shortEn?: string): ElementWords => ({
  sentence: { fr, en },
  ...(shortFr && shortEn ? { shortText: { fr: shortFr, en: shortEn } } : {}),
});

export const SAMPLE_CASES: SampleCase[] = [
  {
    id: 'three-vessels',
    name: 'SampleThreeVessels',
    words: {
      'deepcoro-jepa.vessel.left-main': text(
        'Tronc commun : tronc commun sévère ~50 %.',
        'Left main: left main severe ~50%.',
        'sévère ~50 %',
        'severe ~50%'
      ),
      'deepcoro-jepa.vessel.lad': text(
        'IVA : IVA proximale sévère ~80 %, puis IVA moyenne légère à modérée ~40 %.',
        'LAD: prox LAD severe ~80%, then mid LAD mild to moderate ~40%.',
        'proximale sévère ~80 %, puis moyenne légère à modérée ~40 %',
        'prox severe ~80%, then mid mild to moderate ~40%'
      ),
      'deepcoro-jepa.vessel.lcx': text(
        'Cx : Cx moyenne sévère ~80 % ; OM1 légère à modérée ~40 %.',
        'LCx: mid LCx severe ~80%; OM1 mild to moderate ~40%.',
        'moyenne sévère ~80 % ; OM1 légère à modérée ~40 %',
        'mid severe ~80%; OM1 mild to moderate ~40%'
      ),
      'deepcoro-jepa.vessel.rca': text(
        'CD : CD moyenne critique ~90 % ; atteinte légère ailleurs.',
        'RCA: mid RCA critical ~90%; mild disease elsewhere.',
        'moyenne critique ~90 % ; atteinte légère ailleurs',
        'mid critical ~90%; mild disease elsewhere'
      ),
      'deepcoro-jepa.dominance': text('Dominance : droite.', 'Dominance: right.'),
      'deepcoro-jepa.lad.physiology': text(
        'Physiologie prédite (IVA) : FFR prédite 0,71 et iFR prédite 0,84 anormales (IVA proximale et moyenne ; probabilité anormale ~90 % et ~90 %).',
        'Predicted physiology (LAD): predicted FFR 0.71 and iFR 0.84 abnormal (prox and mid LAD; probability abnormal ~90% and ~90%).'
      ),
      lvef: text("FEVG mesurée à l'échographie : 42 %.", 'LVEF measured by echo: 42%.'),
      'echo-sr.lvef': text("FEVG mesurée à l'échographie : 42 %.", 'LVEF measured by echo: 42%.'),
      'deeprv-clip.rv-function': null,
      diseased_vessel_count: text(
        'Maladie coronarienne de 3 vaisseaux avec atteinte du tronc commun.',
        'Three-vessel coronary artery disease with left main involvement.'
      ),
      syntax_band: text(
        'Score SYNTAX de 33 ou plus. Score estimé : 37,6 (gauche 26,7 + droite 10,9).',
        'SYNTAX score 33 or more. Estimated score: 37.6 (left 26.7 + right 10.9).'
      ),
    },
    answers: { treatment: 'cabg', antithrombotic: 'asa' },
  },
  {
    id: 'single-lad',
    name: 'SampleSingleLAD',
    words: {
      'deepcoro-jepa.vessel.left-main': text(
        'Tronc commun : pas de maladie significative.',
        'Left main: no significant disease.',
        'pas de maladie significative',
        'no significant disease'
      ),
      'deepcoro-jepa.vessel.lad': text(
        'IVA : IVA moyenne sévère ~85 % ; atteinte légère ailleurs.',
        'LAD: mid LAD severe ~85%; mild disease elsewhere.',
        'moyenne sévère ~85 % ; atteinte légère ailleurs',
        'mid severe ~85%; mild disease elsewhere'
      ),
      'deepcoro-jepa.vessel.lcx': text(
        'Cx : pas de maladie significative.',
        'LCx: no significant disease.',
        'pas de maladie significative',
        'no significant disease'
      ),
      'deepcoro-jepa.vessel.rca': text(
        'CD : atteinte légère, sans sténose significative.',
        'RCA: mild disease, no significant stenosis.',
        'atteinte légère, sans sténose significative',
        'mild disease, no significant stenosis'
      ),
      'deepcoro-jepa.dominance': text('Dominance : droite.', 'Dominance: right.'),
      'deepcoro-jepa.lad.physiology': null,
      lvef: text(
        "FEVG estimée par IA à l'angiographie : ~55 %.",
        'LVEF estimated by AI from the angiogram: ~55%.'
      ),
      'echo-sr.lvef': null,
      diseased_vessel_count: text(
        "Maladie coronarienne d'un vaisseau (IVA).",
        'Single-vessel coronary artery disease (LAD).'
      ),
      syntax_band: text(
        'Score SYNTAX inférieur à 23. Score estimé : 17,1 (gauche 12,1 + droite 5,0).',
        'SYNTAX score under 23. Estimated score: 17.1 (left 12.1 + right 5.0).'
      ),
    },
    answers: {
      treatment: ['pci-done', 'pci'],
      'stented-vessels': 'lad',
      antithrombotic: 'asa-clopidogrel-12m',
      // Of a copy made of the first version of `.coro`.
      antiplatelet: 'asa-clopidogrel',
    },
  },
];
