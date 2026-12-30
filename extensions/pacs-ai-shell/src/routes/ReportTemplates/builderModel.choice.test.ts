import pci from '@pacs-ai/extension-core/src/reportTemplates/testUtils/coroPci.json';
import type { TemplateContent } from '@pacs-ai/extension-core/src/reportTemplates/types';
import { newQuestion, toSave } from './builderModel';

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
});
