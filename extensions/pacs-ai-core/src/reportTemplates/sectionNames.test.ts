import { generating, withAiResult, type AiFieldState } from './aiFields';
import {
  carryReport,
  inLanguage,
  labelled,
  plainReport,
  printedBlocks,
  reportBlocks,
  sectionNames,
} from './reportText';
import coro from './testUtils/coro.json';
import library from './testUtils/library.json';
import { oneLineReport } from './testUtils/oneLineSections';
import type { ElementWords, FilledReport, ReportLanguage, ReportText } from './types';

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
    const blocks = printedBlocks(reportBlocks(report, {}, 'fr'));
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
    const { title: header, labels } = sectionNames(inLanguage(title, language), [
      { label: inLanguage(label, language), paragraph },
    ]);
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

  it('keep the label whole when it says all of the title', () => {
    for (const [title, label] of [
      ['Thrombus', 'LA thrombus'],
      ['Stent', 'Stent DES'],
      ['FEVG', 'FEVG <= 40 %'],
    ]) {
      expect(names(both(title), both(label))).toEqual(['', label]);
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
      // In capitals, a small word is a name: the left atrium, a stent.
      ['LA thrombus on echo', 'Thrombus'],
      ['LA', 'Fonction de la valve'],
      ['DES segments', 'Tableau des segments'],
      ['Stent DES', 'Stent'],
      ['Vmax IA', 'Vmax'],
      // No word goes with a title.
      ['Thrombus signalé', 'Thrombus'],
      ["FEVG à l'échographie (PanEcho)", "FEVG à l'échographie, estimation par IA"],
      ['Catégorie du score SYNTAX', 'Score SYNTAX estimé (gauche + droite)'],
      ['PanEcho', 'FEVG'],
      ['Signalé', 'IVA'],
      ['FEVG <= 40 %', 'FEVG < 40 %'],
      ['Dissection de type A', 'Dissection de type B'],
      ['Dissection de type A', 'Dissection de type'],
      ['Segment D', 'Segment'],
    ]) {
      expect(names(both(title), both(label))).toEqual([title, label]);
    }
    expect(names(both('Tronc commun'), null)).toEqual(['Tronc commun', '']);
  });

  it('are compared in the words on screen only', () => {
    // A word that is the same in both languages says nothing of the other language.
    const thrombus = { fr: 'IVA', en: 'Angiogram thrombus' };
    expect(names(thrombus, both('Thrombus'), 'fr')).toEqual(['IVA', 'Thrombus']);
    expect(names(thrombus, both('Thrombus'), 'en')).toEqual(['', 'Angiogram thrombus']);
    const renamed = { fr: 'Recommandations', en: 'Conclusion' };
    expect(names(renamed, both('Conclusion'), 'fr', true)).toEqual([
      'Recommandations',
      'Conclusion',
    ]);
    expect(names(renamed, both('Conclusion'), 'en', true)).toEqual(['Conclusion', '']);
    // A title written in French only is compared as it is shown.
    const title = { fr: 'Tronc commun', en: '' };
    const label = both('Tronc commun', 'Left main');
    expect(names(title, label, 'fr')).toEqual(['', 'Tronc commun']);
    expect(names(title, label, 'en')).toEqual(['Tronc commun', 'Left main']);
  });

  it('of a paragraph: the title stays, a label that repeats it right under it goes', () => {
    expect(names(both('Conclusion'), both('conclusion'), 'fr', true)).toEqual(['Conclusion', '']);
    for (const [title, label] of [
      ['Résultats', 'Synthèse'],
      ['Thrombus', 'Thrombus signalé'],
      ['Thrombus', 'LA thrombus'],
      ['Volume', 'LA volume'],
      ['Stent', 'DES stent'],
      ['Stent', 'Stent DES'],
      ["FEVG à l'angiographie", 'FEVG'],
    ]) {
      expect(names(both(title), both(label), 'fr', true)).toEqual([title, label]);
    }
    const line = (label: string) => ({ label, paragraph: true });
    const [recommendation, followUp] = [line('Recommandation'), line('Suivi')];
    expect(sectionNames('Recommandation', [recommendation, followUp]).labels).toEqual([
      '',
      'Suivi',
    ]);
    // Further down it would read as part of the line before.
    expect(sectionNames('Recommandation', [followUp, recommendation]).labels).toEqual([
      'Suivi',
      'Recommandation',
    ]);
  });

  it('of several results: the title and every label stay', () => {
    const line = (label: string) => ({ label, paragraph: false });
    const lines = [line('IVA'), line('Physiologie prédite (IVA)')];
    expect(sectionNames('IVA', lines)).toEqual({
      title: 'IVA',
      labels: ['IVA', 'Physiologie prédite (IVA)'],
    });
    expect(sectionNames('IVA', [])).toEqual({ title: 'IVA', labels: [] });
  });
});

describe('any result of the registry under the name of any other', () => {
  const elements: { label: ReportText; sample?: ElementWords | null }[] = [
    ...library.models.flatMap<{ label: ReportText; sample?: ElementWords | null }>(
      model => model.elements
    ),
    ...library.concepts,
    ...library.rules,
  ];
  // Every word: none is left out.
  const split = (name: string) =>
    name
      .replace(/<=/g, '≤')
      .replace(/>=/g, '≥')
      .replace(/(^|[^\p{L}\p{N}])[dl]['’]/giu, '$1')
      .match(/[\p{L}\p{N}]+|[<>≤≥=+]/gu) ?? [];
  const wordsOf = (name: string) => split(name).map(word => word.toLowerCase());
  const missing = (name: string, printed: string) =>
    wordsOf(name).filter(word => !wordsOf(printed).includes(word));
  // All that a title may add to the name of a line.
  const HOW = wordsOf(
    'estimé estimée mesuré mesurée prédite estimated measured predicted angiographie angiogram ' +
      'échographie echo FFR iFR SYNTAX PanEcho'
  );
  const SMALL = 'à au aux de des du en la le les par by from in of on the'.split(' ');
  const mayAdd = (word: string) => SMALL.includes(word) || HOW.includes(word.toLowerCase());

  it.each(['fr', 'en'] as const)('keeps its own name, and no other takes its place (%s)', on => {
    const other = on === 'fr' ? 'en' : 'fr';
    let untitled = 0;
    elements.forEach(({ label: name, sample }) => {
      const said = sample ? labelled(sample, on).label : '';
      // With a value, and without one.
      const labels = [...new Set([said, name[on]])].filter(Boolean);
      const titles = elements
        .map(titled => titled.label[on])
        // The same result, of another chamber or with a stent.
        .concat(
          labels.flatMap(label => [
            `LA ${label}`,
            `LA ${label} on echo`,
            `DES ${label}`,
            'LA',
            'DES',
          ])
        );
      titles.forEach((shown, at) =>
        labels.forEach(label =>
          [false, true].forEach(paragraph =>
            [1, 2].forEach(count => {
              // The title in the other language is of another element: it does not count.
              const title = {
                [on]: shown,
                [other]: elements[(at + 5) % elements.length].label[other],
              } as unknown as ReportText;
              const kind = paragraph ? ('question' as const) : ('model' as const);
              const sentence = (id: string) => ({
                id,
                label: { fr: label, en: label },
                text: { fr: 'x', en: 'x' },
                state: 'written' as const,
                source: { kind },
                sources: [],
              });
              const report = {
                ...oneLineReport(),
                sections: [{ id: 's', title, sentences: ['1', '2'].slice(0, count).map(sentence) }],
              };
              const [block] = printedBlocks(reportBlocks(report, {}, on));
              const all = [block.title, ...block.lines.map(line => line.label)].join(' ');
              const context = [shown, label, all];
              // No word of the title is lost.
              expect([context, missing(shown, all)]).toEqual([context, []]);
              block.lines.forEach((line, index) => {
                const printed = line.label || (index === 0 ? block.title : '');
                // Nor of the name of the line: it is on it, or right above it.
                expect([context, missing(label, printed)]).toEqual([context, []]);
                // Nothing more in its place than how the value was obtained.
                const added = split(printed).filter(
                  word => !wordsOf(label).includes(word.toLowerCase()) && !mayAdd(word)
                );
                expect([context, added]).toEqual([context, []]);
              });
              untitled += block.title ? 0 : 1;
            })
          )
        )
      );
    });
    expect(untitled).toBeGreaterThan(elements.length);
  });
});
