import library from '@pacs-ai/extension-core/src/reportTemplates/testUtils/library.json';
import type {
  ElementLibrary,
  TemplateContent,
  TemplateSection,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import {
  AI_FIELD_EXAMPLES,
  aiFieldItem,
  aiFields,
  editedAiField,
  insertItem,
  libraryEntries,
  offeredAiExamples,
  previewAiField,
  sectionLines,
  tidyPrompt,
  toSave,
} from './builderModel';

const entries = libraryEntries(library as unknown as ElementLibrary, 'angiogram');
const known = new Set(entries.map(entry => entry.id));
const label = { fr: 'Conclusion', en: '' };
const section = (...content: TemplateSection['content']): TemplateSection => ({
  id: 's',
  title: { fr: 'Conclusion', en: '' },
  hidden: false,
  content,
  ifNoResult: 'not_assessed',
});

it('makes an AI field of a title, a request and the results it reads', () => {
  expect(
    aiFieldItem(label, '  Conclusion\n en une\tphrase ', ['lvef', 'lvef', 'syntax_band'], [])
  ).toEqual({
    type: 'ai',
    ai: {
      id: 'conclusion',
      label,
      prompt: 'Conclusion en une phrase',
      inputs: ['lvef', 'syntax_band'],
    },
  });
  // Without inputs it reads what the template writes; a second field has another id.
  expect(aiFieldItem(label, 'Résumé', [], ['conclusion'])).toEqual({
    type: 'ai',
    ai: { id: 'conclusion-2', label, prompt: 'Résumé' },
  });
  expect(tidyPrompt('a\u0000b\u0085c')).toBe('a b c');
  // What is not printed is removed, not spaced: the server refuses it, and a record number
  // split by a zero-width space is still one number.
  expect(tidyPrompt('Con\u200bclu\u00adsion\u202e 4021\u200b3377\u2028fin')).toBe(
    'Conclusion 40213377 fin'
  );
});

it('is a line of its own in a section, kept when the template is saved', () => {
  const field = aiFieldItem(label, 'Conclusion en une phrase', [], []);
  const filled = insertItem(section({ type: 'element', element: 'lvef' }), field, null, 'fr');
  expect(sectionLines(filled).map(line => line.items.map(({ item }) => item.type))).toEqual([
    ['element'],
    ['ai'],
  ]);
  const content: TemplateContent = { sections: [filled], questions: [] };
  expect(toSave(content).sections[0].content).toEqual(filled.content);
  expect(aiFields(content)).toEqual([field.type === 'ai' && field.ai]);
});

it('is shown in the builder by its title and its request, never by a sample text', () => {
  const field = aiFieldItem(label, 'Conclusion en une phrase', [], []);
  const shown =
    field.type === 'ai' && previewAiField(field.ai, 'fr', prompt => `Champ IA : ${prompt}`);
  expect(shown).toEqual({
    label: 'Conclusion',
    text: 'Champ IA : Conclusion en une phrase',
    kind: 'ai',
    missing: true,
  });
});

describe('the ready-made examples', () => {
  it('cover several kinds of exam, in French and English, within the limits of a request', () => {
    expect(AI_FIELD_EXAMPLES.map(example => example.examType)).toEqual([
      'angiogram',
      'echocardiogram',
      'ecg',
    ]);
    for (const example of AI_FIELD_EXAMPLES) {
      for (const language of ['fr', 'en'] as const) {
        expect(example.prompt[language].length).toBeGreaterThan(20);
        expect(example.prompt[language].length).toBeLessThanOrEqual(500);
        expect(example.label[language]).toBeTruthy();
        // A request holds no number: nothing in it can pass for a result.
        expect(example.prompt[language]).not.toMatch(/\d/);
      }
      expect(new Set(example.inputs).size).toBe(example.inputs.length);
      expect(example.inputs.length).toBeLessThanOrEqual(40);
    }
  });

  it('are offered only when the registry has every result they name, the exam type of the template first', () => {
    const angiogram = offeredAiExamples(known, 'angiogram');
    // This registry has no aortic stenosis subject and no ECG model: an echo conclusion that
    // promises the aortic valve and reads only the LVEF is not offered.
    expect(angiogram.map(example => example.id)).toEqual(['coronary-conclusion']);
    expect(angiogram[0].inputs).toEqual([
      'diseased_vessel_count',
      'deepcoro-jepa.vessel.left-main',
      'deepcoro-jepa.vessel.lad',
      'deepcoro-jepa.vessel.lcx',
      'deepcoro-jepa.vessel.rca',
      'syntax_band',
      'deepcoro-syntax.score',
    ]);
    const whole = new Set(AI_FIELD_EXAMPLES.flatMap(example => example.inputs));
    expect(offeredAiExamples(whole, 'echocardiogram').map(example => example.id)).toEqual([
      'echo-conclusion',
      'coronary-conclusion',
      'ecg-summary',
    ]);
    whole.delete('syntax_band');
    expect(offeredAiExamples(whole, 'angiogram').map(example => example.id)).toEqual([
      'echo-conclusion',
      'ecg-summary',
    ]);
    expect(offeredAiExamples(new Set(), 'angiogram')).toEqual([]);
  });
});

it('changes the title and the request of a field, not its id or the results it reads', () => {
  const field = { id: 'conclusion', label, prompt: 'Conclusion en une phrase', inputs: ['lvef'] };
  expect(editedAiField(field, ' Synthèse ', 'Deux\nphrases ', 'fr')).toEqual({
    id: 'conclusion',
    label: { fr: 'Synthèse', en: '' },
    prompt: 'Deux phrases',
    inputs: ['lvef'],
  });
  expect(editedAiField(field, 'Summary', 'Two sentences', 'en')?.label).toEqual({
    fr: 'Conclusion',
    en: 'Summary',
  });
  expect(editedAiField(field, 'Synthèse', 'x'.repeat(900), 'fr')?.prompt).toHaveLength(500);
  expect(editedAiField(field, '  ', 'Deux phrases', 'fr')).toBeNull();
  expect(editedAiField(field, 'Synthèse', ' \n ', 'fr')).toBeNull();
});

it('keeps the results a field reads when it is edited, unless the author reads every result', () => {
  const field = { id: 'synthese', label: { fr: 'Synthèse', en: '' }, prompt: 'Une phrase' };
  const reads = { ...field, inputs: ['lvef', 'aortic_stenosis'] };
  expect(editedAiField(reads, 'Synthèse', 'Deux phrases', 'fr')?.inputs).toEqual([
    'lvef',
    'aortic_stenosis',
  ]);
  expect(editedAiField(reads, 'Synthèse', 'Deux phrases', 'fr', true)).not.toHaveProperty('inputs');
  expect(editedAiField(field, 'Synthèse', 'Deux phrases', 'fr')).not.toHaveProperty('inputs');
});

// The second review: the title of one language was shown in the form of the other, and written
// into it on Done.
it('never copies the title of one language into the other', () => {
  const english = { id: 'summary', label: { fr: '', en: 'Summary' }, prompt: 'One sentence' };
  // Only the request changes, while the template is written in French: no French title appears.
  expect(editedAiField(english, '', 'Two sentences', 'fr')).toEqual({
    id: 'summary',
    label: { fr: '', en: 'Summary' },
    prompt: 'Two sentences',
  });
  // A French title is written beside the English one, which stays letter for letter.
  expect(editedAiField(english, 'Synthèse', 'One sentence', 'fr')?.label).toEqual({
    fr: 'Synthèse',
    en: 'Summary',
  });
  // A field has a title in one language at least.
  expect(editedAiField(english, '', 'Two sentences', 'en')).toBeNull();
  expect(
    editedAiField({ ...english, label: { fr: ' ', en: '' } }, '', 'Two sentences', 'fr')
  ).toBeNull();
});
