import coro from '@pacs-ai/extension-core/src/reportTemplates/testUtils/coro.json';
import library from '@pacs-ai/extension-core/src/reportTemplates/testUtils/library.json';
import type {
  ElementLibrary,
  TemplateContent,
  TemplateSection,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import {
  addSection,
  insertItem,
  libraryEntries,
  moveSection,
  newId,
  previewElement,
  previewQuestion,
  removeItem,
  sectionLines,
  textItem,
  toSave,
} from './builderModel';
import { findHeadings } from './pastReport';
import { SAMPLE_CASES } from './samples';
import { storedDeepCoroSyntaxV620 } from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/deepCoroSyntaxFixtures';

const content = coro.template.content as unknown as TemplateContent;
const entries = libraryEntries(library as unknown as ElementLibrary, 'angiogram');
const entry = (id: string) => entries.find(item => item.id === id);
const section = (...items: TemplateSection['content']): TemplateSection => ({
  id: 's',
  title: { fr: 'S', en: '' },
  hidden: false,
  content: items,
  ifNoResult: 'not_assessed',
});
const lvef = { type: 'element' as const, element: 'lvef' };

it('offers what the exam type has first, and the echo subjects last', () => {
  const words = { fr: 'Vmax aortique', en: 'Aortic valve Vmax' };
  const base = library as unknown as ElementLibrary;
  const withEcho = {
    ...base,
    models: [
      ...base.models,
      {
        modelName: 'EchoOnly',
        modalities: ['echocardiogram'],
        origin: 'model',
        elements: [{ id: 'echo-only.vmax', label: words, evidence: 'not stated' }],
      },
    ],
    concepts: [
      { id: 'av_vmax', label: words, sources: ['x.y', 'echo-only.vmax'] },
      ...base.concepts,
    ],
  } as ElementLibrary;
  const ids = (examType: string) => libraryEntries(withEcho, examType).map(item => item.id);
  const lad = 'deepcoro-jepa.vessel.lad';
  expect(ids('angiogram').indexOf('av_vmax')).toBeGreaterThan(ids('angiogram').indexOf(lad));
  expect(ids('angiogram')[0]).toBe(base.concepts[0].id);
  expect(ids('echocardiogram')[0]).toBe('av_vmax');
});

describe('the content of a template', () => {
  it('gives ids the server accepts, each once', () => {
    expect(newId("Voie d'abord", [])).toBe('voie-d-abord');
    expect(newId('Résultats', ['resultats', 'resultats-2'])).toBe('resultats-3');
    expect(newId('123 ?', [])).toBe('item');
    expect(newId('x'.repeat(80), [])).toMatch(/^[a-z0-9][a-z0-9_-]{0,47}$/);
  });

  it('adds and moves sections without changing the others', () => {
    const { content: added, id } = addSection(content, 2, { fr: 'FEVG', en: 'LVEF' }, [lvef]);
    expect(added.sections.map(item => item.id)).toEqual([
      'procedure',
      'findings',
      'fevg',
      'conclusion',
      'recommendation',
    ]);
    expect(content.sections).toHaveLength(4);
    expect(moveSection(added, id, 0).sections[0].id).toBe('fevg');
    expect(moveSection(added, id, 9)).toBe(added);
  });

  it('inserts at the cursor of the text, else on a new line', () => {
    const text = section(textItem('Fonction  du VG', 'fr'));
    expect(insertItem(text, lvef, { index: 0, offset: 9 }, 'fr').content).toEqual([
      textItem('Fonction ', 'fr'),
      lvef,
      textItem(' du VG', 'fr'),
    ]);
    expect(sectionLines(insertItem(text, lvef, null, 'fr'))).toHaveLength(2);
    expect(insertItem(section(textItem('', 'fr')), lvef, null, 'fr').content).toEqual([lvef]);
  });

  it('drops the line of a removed item, the empty texts and the unused questions', () => {
    const three = section(lvef, { type: 'break' }, textItem('a', 'fr'), { type: 'break' }, lvef);
    expect(removeItem(three, 2).content).toEqual([lvef, { type: 'break' }, lvef]);
    const saved = toSave({
      ...content,
      sections: [
        { ...content.sections[3], content: [textItem('', 'fr'), { type: 'break' }] },
        { ...section(lvef), showIf: { question: 'access', in: ['right-radial'] } },
      ],
    });
    expect(saved.sections[0].content).toEqual([]);
    expect(saved.questions.map(question => question.id)).toEqual(['access']);
    expect(toSave(content)).toEqual(content);
  });
});

describe('the library', () => {
  it('offers each value once, measured before estimated, with its evidence', () => {
    expect(entries.filter(item => item.id === 'syntax_band')).toHaveLength(1);
    expect(entry('deepcoro-syntax.band')).toBeUndefined();
    expect(entry('lvef')?.models.map(model => model.measured)).toEqual([true, false, false]);
    expect(entry('deepcoro-jepa.lad.physiology')?.predicted).toBe(true);
    expect(entry('diseased_vessel_count')?.tab).toBe('rules');
    expect(entry('deepcoro-jepa.vessel.lad')?.evidence).toContain('0.879');
    expect(entry('lvef')?.evidence).toMatch(/CathEF-CLIP: MAE/);
    expect(entry('lvef')?.evidence).not.toContain('sonographer');
    const mace = entries.find(item => item.models[0]?.name === 'DeepCORO-MACE');
    expect(mace?.evidence).toBe('');
  });

  it('reads "not assessed" where the sample case has no value', () => {
    const [threeVessels, single] = SAMPLE_CASES;
    const read = (id: string, sample = threeVessels) =>
      previewElement(id, entry(id), sample, 'fr', 'non évalué');
    expect(read('deepcoro-jepa.vessel.lad')).toMatchObject({
      label: 'IVA',
      kind: 'model',
      missing: false,
    });
    expect(read('deeprv-clip.rv-function')).toMatchObject({ text: 'non évalué', missing: true });
    expect(read('deepcoro-jepa.lad.physiology', single)).toMatchObject({
      text: 'non évalué',
      kind: 'predicted',
    });
    expect(read('gone.element')).toMatchObject({ label: 'gone.element', text: 'non évalué' });
    expect(previewQuestion('treatment', content.questions, threeVessels, 'en').text).toBe(
      'CABG, for Heart Team discussion'
    );
    SAMPLE_CASES.forEach(sample =>
      expect(read('deepcoro-jepa.lad.physiology', sample).text).not.toMatch(/sévère/i)
    );
  });
});

describe('the SYNTAX sentence of a sample case', () => {
  // What study-service writes of a result that 6.2.0 stored (cardio-agent, producers.py).
  const withoutFlag = (text: string) =>
    text
      .replace(
        /SYNTAX score (\d+) or more \(flagged by the model, to verify\)/,
        'Flagged for SYNTAX ≥ $1, to verify'
      )
      .replace(
        /Score SYNTAX de (\d+) ou plus \(signalé par le modèle, à vérifier\)/,
        'Signalé pour SYNTAX ≥ $1, à vérifier'
      );

  it.each([
    [0, '31.0'],
    [1, '12.0'],
  ] as const)(
    'is the one DeepCORO-SYNTAX 6.2.0 stores, a positive screen in the words of the owner (case %s)',
    (index, sum) => {
      const { fr, en } = storedDeepCoroSyntaxV620[sum].modelRecommendations;
      const { sentence } = SAMPLE_CASES[index].words.syntax_band!;
      expect(`${sentence.fr} ${sentence.en}`).not.toMatch(/par le modèle|by the model/);
      expect(withoutFlag(fr)).toContain(`<strong>${sentence.fr}</strong>`);
      expect(withoutFlag(en)).toContain(`<strong>${sentence.en}</strong>`);
    }
  );

  it('says a positive screen as "Flagged for SYNTAX ≥ 33, to verify"', () => {
    expect(SAMPLE_CASES[0].words.syntax_band!.sentence).toEqual({
      fr: 'Signalé pour SYNTAX ≥ 33, à vérifier. Score estimé : 37,6 (gauche 26,7 + droite 10,9).',
      en: 'Flagged for SYNTAX ≥ 33, to verify. Estimated score: 37.6 (left 26.7 + right 10.9).',
    });
  });
});

describe('a pasted report', () => {
  it('gives its headings only', () => {
    const report = [
      'HÔPITAL INVENTÉ',
      'NOM: EXEMPLE ALPHA',
      'Dossier : 0000000',
      'Médecin : Dre Exemple',
      'INDICATION: douleur à l’effort depuis deux mois.',
      'Technique',
      'Voie radiale droite.',
      '1. Résultats :',
      'Tronc commun sans lésion.',
      'CONCLUSION',
      'Maladie d’un vaisseau.',
      '**Recommandations**',
      '2026-01-01',
    ].join('\n');
    expect(findHeadings(report)).toEqual([
      { title: 'Hôpital inventé', usual: false },
      { title: 'Indication', usual: true },
      { title: 'Technique', usual: true },
      { title: 'Résultats', usual: true },
      { title: 'Conclusion', usual: true },
      { title: 'Recommandations', usual: true },
    ]);
    expect(
      findHeadings('FINDINGS: normal.\nImpression\nNo stenosis.').map(item => item.title)
    ).toEqual(['Findings', 'Impression']);
    expect(findHeadings('rien ici. vraiment rien.')).toEqual([]);
  });
});
