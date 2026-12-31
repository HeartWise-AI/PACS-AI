import type { FilledReport, ReportSentence, ReportText, TemplateContent } from '../types';

/**
 * A template as the builder made them until 2026-12-30: each result in a section of its own that
 * has its name. The values are invented.
 */
const text = (fr: string, en: string): ReportText => ({ fr, en });

const lines: {
  id: string;
  element?: string;
  title: ReportText;
  label: ReportText;
  says: ReportText;
}[] = [
  {
    id: 'tronc-commun',
    element: 'deepcoro-jepa.vessel.left-main',
    title: text('Tronc commun', 'Left main'),
    label: text('Tronc commun', 'Left main'),
    says: text('pas de maladie significative', 'no significant disease'),
  },
  {
    id: 'iva',
    element: 'deepcoro-jepa.vessel.lad',
    title: text('IVA', 'LAD'),
    label: text('IVA', 'LAD'),
    says: text('moyenne sévère ~80 %', 'mid severe ~80%'),
  },
  {
    id: 'cx',
    element: 'deepcoro-jepa.vessel.lcx',
    title: text('Cx', 'LCx'),
    label: text('Cx', 'LCx'),
    says: text('atteinte légère', 'mild disease'),
  },
  {
    id: 'cd',
    element: 'deepcoro-jepa.vessel.rca',
    title: text('CD', 'RCA'),
    label: text('CD', 'RCA'),
    says: text('proximale modérée ~50 %', 'prox moderate ~50%'),
  },
  {
    id: 'score-syntax-estime',
    element: 'deepcoro-syntax.score',
    title: text('Score SYNTAX estimé', 'Estimated SYNTAX score'),
    label: text('Score SYNTAX estimé (gauche + droite)', 'Estimated SYNTAX score (left + right)'),
    says: text('~12 points', '~12 points'),
  },
  {
    id: 'fonction-systolique-du-vd',
    element: 'deeprv-clip.rv-function',
    title: text(
      "Fonction systolique du VD à l'angiographie",
      'RV systolic function from the angiogram'
    ),
    label: text(
      "Fonction systolique du VD estimée par IA à l'angiographie",
      'RV systolic function estimated by AI from the angiogram'
    ),
    says: text('aucune anomalie signalée', 'no abnormality flagged'),
  },
  {
    id: 'fevg-estimee',
    element: 'cathef-clip.lvef',
    title: text("FEVG estimée à l'angiographie", 'LVEF estimated from the angiogram'),
    label: text('FEVG', 'LVEF'),
    says: text('30 %', '30%'),
  },
  {
    id: 'conclusion',
    title: text('Conclusion', 'Conclusion'),
    label: text('Conclusion', 'Conclusion'),
    says: text('', ''),
  },
];

export const oneLineReport = (): FilledReport => ({
  template: { id: 'm8', name: text('Ma coro', 'My angiogram'), dotPhrase: '.ma', version: 1 },
  studyInstanceUID: '2.25.4242',
  renderedAt: '2026-12-30T12:00:00Z',
  sections: lines.map(({ id, element, title, label, says }) => {
    const source = element
      ? ({ kind: 'model', element, modelName: 'Invented', modelVersion: '1.0.0' } as const)
      : ({ kind: 'ai' } as const);
    const sentence: ReportSentence = {
      id: `${id}.1`,
      label,
      text: says,
      state: element ? 'written' : 'ai_field',
      ...(element ? {} : { aiField: 'conclusion' }),
      source,
      sources: [source],
    };
    return { id, title, sentences: [sentence] };
  }),
  pending: [],
  omitted: [],
});

export const oneLineContent = (): TemplateContent => ({
  sections: lines.map(({ id, element, title, label }) => ({
    id,
    title,
    hidden: false,
    content: [
      element
        ? { type: 'element', element }
        : { type: 'ai', ai: { id: 'conclusion', label, prompt: 'Résumer en une phrase.' } },
    ],
    ifNoResult: 'not_assessed',
  })),
  questions: [],
});
