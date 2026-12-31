import { generating, withAiResult, type AiFieldState } from './aiFields';
import { carryReport, plainReport, printedBlocks, reportBlocks, sectionNames } from './reportText';
import coro from './testUtils/coro.json';
import { oneLineReport } from './testUtils/oneLineSections';
import type { FilledReport, ReportLanguage, ReportText } from './types';

const CONCLUSION = { fr: 'Atteinte significative de l’IVA.', en: 'Significant LAD disease.' };
const written = (language: ReportLanguage) =>
  withAiResult(generating(1), 1, {
    field: 'conclusion',
    language,
    state: 'written',
    text: CONCLUSION[language],
    missing: [],
    sources: [],
  }) as AiFieldState;
const ai = () => ({ conclusion: { fr: written('fr'), en: written('en') } });
const both = (fr: string, en = fr) => ({ fr, en });
const setAi = (aiFields: boolean) => {
  (window as any).config = { reportTemplates: { enabled: true, aiFields } };
};
beforeEach(() => setAi(true));
afterAll(() => delete (window as any).config);

describe('a template of one result in each section', () => {
  it('says each name once, the results together, in French', () => {
    expect(plainReport(oneLineReport(), {}, 'fr', { ai: ai() })).toBe(
      [
        'Ma coro',
        '',
        'Tronc commun : pas de maladie significative',
        'IVA : moyenne sévère ~80 %',
        'Cx : atteinte légère',
        'CD : proximale modérée ~50 %',
        'Score SYNTAX estimé (gauche + droite) : ~12 points',
        "Fonction systolique du VD estimée par IA à l'angiographie : aucune anomalie signalée",
        "FEVG estimée à l'angiographie : 30 %",
        '',
        'Conclusion',
        CONCLUSION.fr,
      ].join('\n')
    );
  });

  it('has the same layout in English', () => {
    expect(plainReport(oneLineReport(), {}, 'en', { ai: ai() })).toBe(
      [
        'My angiogram',
        '',
        'Left main: no significant disease',
        'LAD: mid severe ~80%',
        'LCx: mild disease',
        'RCA: prox moderate ~50%',
        'Estimated SYNTAX score (left + right): ~12 points',
        'RV systolic function estimated by AI from the angiogram: no abnormality flagged',
        'LVEF estimated from the angiogram: 30%',
        '',
        'Conclusion',
        CONCLUSION.en,
      ].join('\n')
    );
  });

  it('keeps the edits, the removed lines and the keys as they are', () => {
    const report = oneLineReport();
    const before = JSON.stringify(report);
    const edits = { 'iva/iva.1': 'occluse', 'cx/cx.1': '' };
    const said = plainReport(report, edits, 'fr');
    expect(said).toContain(
      'Tronc commun : pas de maladie significative\nIVA : occluse\nCD : proximale modérée ~50 %'
    );
    expect(JSON.stringify(report)).toBe(before);
    expect(carryReport(report, oneLineReport(), edits).edits).toEqual(edits);
  });

  it('without AI fields, has neither the conclusion nor its title', () => {
    setAi(false);
    expect(plainReport(oneLineReport(), {}, 'fr', { ai: ai() })).not.toContain('Conclusion');
  });

  it('keeps the title of a conclusion that has no text yet, on the card only', () => {
    const report = oneLineReport();
    const blocks = printedBlocks(reportBlocks(report, {}, 'fr'), 'fr');
    expect(blocks.map(({ title, joined }) => [title, joined])).toEqual([
      ['', false],
      ...Array(6).fill(['', true]),
      ['Conclusion', false],
    ]);
    expect(blocks[7].lines[0].label).toBe('');
    // The name of the line itself stays, for the notes and the buttons.
    expect(blocks[7].lines[0].line.label).toBe('Conclusion');
    expect(plainReport(report, {}, 'fr')).not.toContain('Conclusion');
  });
});

describe('a template with real categories', () => {
  const report = (kind: 'filled' | 'singleVessel' | 'asked') =>
    coro[kind] as unknown as FilledReport;
  /** Each title, and under it each line with its label. */
  const inFull = (filled: FilledReport, language: ReportLanguage) =>
    [
      filled.template.name[language],
      ...reportBlocks(filled, {}, language).map(({ title, lines }) =>
        [
          title,
          ...lines.map(({ label, text }) =>
            label ? `${label}${language === 'fr' ? ' : ' : ': '}${text}` : text
          ),
        ].join('\n')
      ),
    ].join('\n\n');

  it.each(['fr', 'en'] as const)('is as it was (%s)', language => {
    for (const kind of ['filled', 'singleVessel'] as const) {
      expect(plainReport(report(kind), {}, language)).toBe(inFull(report(kind), language));
    }
    expect(inFull(report('filled'), 'fr')).toContain(
      '\n\nRésultats\nTronc commun : sévère ~50 %\n'
    );
  });

  it('does not repeat its title before an answer that is still to be given', () => {
    const said = plainReport(report('asked'), {}, 'fr');
    expect(said).toContain(
      '\n\nRecommandation\nà préciser\nTraitement antiplaquettaire : à préciser'
    );
    expect(said).toBe(
      inFull(report('asked'), 'fr').replace('\nRecommandation : à préciser', '\nà préciser')
    );
  });
});

describe('the names of a section', () => {
  const names = (
    title: { fr: string; en: string },
    label: { fr: string; en: string } | null,
    language: ReportLanguage = 'fr',
    paragraph = false
  ) => {
    const { title: header, labels } = sectionNames(title, [{ label, paragraph }], language);
    return [header, labels[0]];
  };

  it('are one when the line says the title, whatever the case, accents and punctuation', () => {
    expect(names(both('TRONC COMMUN :'), both('Tronc commun'))).toEqual(['', 'Tronc commun']);
    expect(names(both('Synthese.'), both('Synthèse'))).toEqual(['', 'Synthèse']);
  });

  it('keep the more exact one', () => {
    expect(
      names(both('FEVG', 'LVEF'), both("FEVG mesurée à l'échographie", 'LVEF by echo'))
    ).toEqual(['', "FEVG mesurée à l'échographie"]);
    expect(
      names(both("FEVG à l'angiographie :", 'LVEF, angiogram:'), both('FEVG', 'LVEF'))
    ).toEqual(['', "FEVG à l'angiographie"]);
    // Names of the registry beside the labels of its sentences.
    for (const [title, label, printed] of [
      [
        both("Physiologie prédite de l'IVA (FFR/iFR)", 'LAD predicted physiology (FFR/iFR)'),
        both('Physiologie prédite (IVA)', 'Predicted physiology (LAD)'),
        "Physiologie prédite de l'IVA (FFR/iFR)",
      ],
      [both('Thrombus signalé', 'Thrombus flag'), both('Thrombus'), 'Thrombus'],
      [
        both("FEVG à l'échographie (PanEcho)", 'LVEF from the echo (PanEcho)'),
        both("FEVG à l'échographie, estimation par IA", 'LVEF from the echo, AI estimate'),
        "FEVG à l'échographie, estimation par IA",
      ],
      [
        both('Catégorie du score SYNTAX', 'SYNTAX score band'),
        both('Score SYNTAX estimé (gauche + droite)', 'Estimated SYNTAX score (left + right)'),
        'Score SYNTAX estimé (gauche + droite)',
      ],
      [
        both(
          "Dépistage d'un score SYNTAX de 23 ou plus",
          'Screening for a SYNTAX score of 23 or more'
        ),
        both("Dépistage d'un score de 23 ou plus", 'Screening for a score of 23 or more'),
        "Dépistage d'un score SYNTAX de 23 ou plus",
      ],
    ] as [ReportText, ReportText, string][]) {
      expect(names(title, label)).toEqual(['', printed]);
      expect(names(title, label, 'en')[0]).toBe('');
    }
  });

  it('stay two when the title is another thing than the line', () => {
    for (const [title, label] of [
      ['Résultats', 'IVA'],
      ['Ventricule gauche', 'FEVG'],
      // The value of the line is not that of the title.
      ['IVA proximale', 'IVA'],
      ['Tronc commun et IVA', 'IVA'],
      ['IVA (FFR)', 'IVA'],
      ["FEVG estimée à l'angiographie", "FEVG mesurée à l'échographie"],
      ['Score < 23', 'Score ≥ 23'],
      ['De la', 'IVA'],
    ]) {
      expect(names(both(title), both(label))).toEqual([title, label]);
    }
    expect(names(both('Tronc commun'), null)).toEqual(['Tronc commun', '']);
  });

  it('are laid out the same in both languages', () => {
    // A title written in French only, over the label of the registry.
    const title = { fr: 'Tronc commun', en: '' };
    const label = both('Tronc commun', 'Left main');
    expect(names(title, label, 'fr')).toEqual(['', 'Tronc commun']);
    expect(names(title, label, 'en')).toEqual(['', 'Left main']);
    // The same name in one language, and another thing in the other one.
    const other = both('Conclusion', 'Follow-up');
    expect(names(other, both('Conclusion', 'Summary'), 'fr')[0]).toBe('Conclusion');
    expect(names(other, both('Conclusion', 'Summary'), 'en')[0]).toBe('Follow-up');
  });

  it('of a paragraph: the title stays, a label that repeats it goes', () => {
    expect(names(both('Conclusion'), both('conclusion'), 'fr', true)).toEqual(['Conclusion', '']);
    expect(names(both('Résultats'), both('Synthèse'), 'fr', true)).toEqual([
      'Résultats',
      'Synthèse',
    ]);
    const label = both('Recommandation', 'Recommendation');
    expect(
      sectionNames(
        label,
        [
          { label, paragraph: true },
          { label: both('Suivi', 'Follow-up'), paragraph: true },
        ],
        'fr'
      )
    ).toEqual({ title: 'Recommandation', labels: ['', 'Suivi'] });
  });

  it('of several results: the title and every label stay', () => {
    expect(
      sectionNames(
        both('IVA'),
        [
          { label: both('IVA'), paragraph: false },
          { label: both('Physiologie prédite (IVA)'), paragraph: false },
        ],
        'fr'
      )
    ).toEqual({ title: 'IVA', labels: ['IVA', 'Physiologie prédite (IVA)'] });
  });
});
