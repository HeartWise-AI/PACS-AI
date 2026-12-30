import pci from '@pacs-ai/extension-core/src/reportTemplates/testUtils/coroPci.json';
import type { TemplateContent } from '@pacs-ai/extension-core/src/reportTemplates/types';
import coro from '@pacs-ai/extension-core/src/reportTemplates/testUtils/coro.json';
import { choicesProblem, newQuestion, previewQuestion, toSave } from './builderModel';
import { SAMPLE_CASES } from './samples';

const typed = (change = {}) => ({
  label: 'Accès',
  choices: 'radial\nfémoral',
  otherLabel: '',
  otherChoices: '',
  ...change,
});

describe('a question with choices, made in the builder', () => {
  it('has its words in both languages, line by line', () => {
    expect(
      newQuestion(
        typed({ otherLabel: 'Access', otherChoices: 'radial\n\nfemoral' }),
        true,
        'fr',
        []
      )
    ).toEqual({
      id: 'acces',
      label: { fr: 'Accès', en: 'Access' },
      options: [
        { id: 'radial', label: { fr: 'radial', en: 'radial' } },
        { id: 'femoral', label: { fr: 'fémoral', en: 'femoral' } },
      ],
      multiple: true,
    });
  });

  it('is refused when a choice could get the words of another', () => {
    expect(newQuestion(typed({ otherChoices: 'femoral' }), false, 'fr', [])).toBeNull();
    // A choice typed twice goes with its own translation.
    const question = newQuestion(
      typed({ choices: 'a\na\nb', otherChoices: 'x\ny\nz' }),
      false,
      'fr',
      []
    );
    expect(question?.options.map(option => option.label)).toEqual([
      { fr: 'a', en: 'x' },
      { fr: 'b', en: 'z' },
    ]);
  });

  it('says nothing of several choices when it takes one, or has none', () => {
    expect(newQuestion(typed(), false, 'fr', [])).not.toHaveProperty('multiple');
    expect(newQuestion(typed({ choices: '' }), true, 'fr', [])).not.toHaveProperty('multiple');
  });

  it('keeps the several choices of a stored template when it is saved', () => {
    const content = pci.template.content as unknown as TemplateContent;
    expect(toSave(content).questions).toEqual(content.questions);
  });

  it('refuses two choices with the same translation', () => {
    const same = typed({ choices: 'IVA proximale\nIVA moyenne', otherChoices: 'LAD\nlad' });
    expect(choicesProblem(same)).toBe('QuestionChoicesRepeated');
    expect(newQuestion(same, true, 'fr', [])).toBeNull();
    // The same choice typed twice, translated the same, is one choice.
    expect(choicesProblem(typed({ choices: 'IVA\nIVA', otherChoices: 'LAD\nLAD' }))).toBe('');
  });

  it('forgets the translations when its choices are cleared', () => {
    const cleared = typed({ choices: ' \n', otherChoices: 'Hematoma' });
    expect(choicesProblem(cleared)).toBe('');
    expect(newQuestion(cleared, true, 'fr', [])?.options).toEqual([]);
  });
});

it('shows PCI in the sample of one vessel, in the present template and in an earlier copy', () => {
  const read = (template: { content: unknown }, id: string, language: 'fr' | 'en') =>
    previewQuestion(
      id,
      (template.content as TemplateContent).questions,
      SAMPLE_CASES.find(item => item.id === 'single-lad')!,
      language
    ).text;
  expect(read(pci.template, 'treatment', 'en')).toBe('PCI performed during the exam');
  expect(read(coro.template, 'treatment', 'en')).toBe('Percutaneous coronary intervention (PCI)');
  expect(read(coro.template, 'antiplatelet', 'en')).toBe('ASA and clopidogrel');
  expect(read(pci.template, 'stented-vessels', 'fr')).toBe('Implantation de stent : IVA');
});
