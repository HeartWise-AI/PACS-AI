import type { ReportText } from '@pacs-ai/extension-core/src/reportTemplates/types';

/**
 * Invented cases that fill the builder. No exam is read there. The sentences were made
 * by the registry of study-service from invented results; an element that a case does
 * not hold shows the registry's own sample.
 */
export interface SampleCase {
  id: string;
  /** Key of the ReportTemplates strings. */
  name: string;
  /** Sentence by element id; null: the case has no value for it. */
  sentences: Record<string, ReportText | null>;
  /** Answer by question id of the built-in templates. */
  answers: Record<string, string>;
}

const text = (fr: string, en: string): ReportText => ({ fr, en });

export const SAMPLE_CASES: SampleCase[] = [
  {
    id: 'three-vessels',
    name: 'SampleThreeVessels',
    sentences: {
      'deepcoro-jepa.vessel.left-main': text(
        'Tronc commun : tronc commun significatif ~50 %.',
        'Left main: left main significant ~50%.'
      ),
      'deepcoro-jepa.vessel.lad': text(
        'IVA : IVA proximale sévère ~80 %, puis IVA moyenne légère ~40 %.',
        'LAD: prox LAD severe ~80%, then mid LAD mild ~40%.'
      ),
      'deepcoro-jepa.vessel.lcx': text(
        'Cx : Cx moyenne sévère ~80 % ; OM1 légère ~40 %.',
        'LCx: mid LCx severe ~80%; OM1 mild ~40%.'
      ),
      'deepcoro-jepa.vessel.rca': text(
        'CD : CD moyenne critique ~90 % ; atteinte légère ailleurs.',
        'RCA: mid RCA critical ~90%; mild disease elsewhere.'
      ),
      'deepcoro-jepa.dominance': text(
        "Dominance : droite (classificateur d'angiographie, 7 injections sur 8).",
        'Dominance: right (angiogram classifier, 7 of 8 runs).'
      ),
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
        'Score SYNTAX estimé : élevé (≥ 33).',
        'Estimated SYNTAX score: high (≥ 33).'
      ),
    },
    answers: { treatment: 'cabg' },
  },
  {
    id: 'single-lad',
    name: 'SampleSingleLAD',
    sentences: {
      'deepcoro-jepa.vessel.left-main': text(
        'Tronc commun : pas de maladie significative.',
        'Left main: no significant disease.'
      ),
      'deepcoro-jepa.vessel.lad': text(
        'IVA : IVA moyenne sévère ~90 % ; atteinte légère ailleurs.',
        'LAD: mid LAD severe ~90%; mild disease elsewhere.'
      ),
      'deepcoro-jepa.vessel.lcx': text(
        'Cx : pas de maladie significative.',
        'LCx: no significant disease.'
      ),
      'deepcoro-jepa.vessel.rca': text(
        'CD : atteinte légère, sans sténose significative.',
        'RCA: mild disease, no significant stenosis.'
      ),
      'deepcoro-jepa.dominance': text(
        "Dominance : droite (classificateur d'angiographie, 7 injections sur 8).",
        'Dominance: right (angiogram classifier, 7 of 8 runs).'
      ),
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
        'Score SYNTAX estimé : faible (1 à 22).',
        'Estimated SYNTAX score: low (1-22).'
      ),
    },
    answers: { treatment: 'pci', antiplatelet: 'asa-clopidogrel' },
  },
];
