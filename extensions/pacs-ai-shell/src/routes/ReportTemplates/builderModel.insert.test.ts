import { aiFieldItem, insertAtEnd } from './builderModel';
import type {
  TemplateContent,
  TemplateItem,
} from '@pacs-ai/extension-core/src/reportTemplates/types';

const both = (fr: string, en = fr) => ({ fr, en });
const element = (id: string): TemplateItem => ({ type: 'element', element: id });
const section = (id: string, change = {}) => ({
  id,
  title: both(id),
  hidden: false,
  content: [element(`${id}.1`)],
  ifNoResult: 'not_assessed' as const,
  ...change,
});
const content = (...sections: ReturnType<typeof section>[]): TemplateContent => ({
  sections,
  questions: [],
});
const EMPTY = content();

describe('what is inserted without an open section', () => {
  it('goes on a new line at the end of the last section', () => {
    const before = content(section('a'), section('b'));
    const { content: after, id } = insertAtEnd(before, element('x'), 'fr');
    expect(id).toBe('b');
    expect(after.sections[0]).toBe(before.sections[0]);
    expect(after.sections[1].content).toEqual([element('b.1'), { type: 'break' }, element('x')]);
  });

  it('never goes where the report would not show it', () => {
    const showIf = { element: 'lvef', is: 'assessed' as const };
    const before = content(section('a'), section('b', { hidden: true }), section('c', { showIf }));
    expect(insertAtEnd(before, element('x'), 'fr').id).toBe('a');
    const hidden = insertAtEnd(content(section('b', { hidden: true })), element('x'), 'fr');
    expect(hidden.content.sections.map(one => one.title.fr)).toEqual(['b', 'Résultats']);
  });

  it('makes one section of findings in an empty template, for all the results', () => {
    const first = insertAtEnd(EMPTY, element('x'), 'en');
    expect(first.content.sections).toHaveLength(1);
    expect(first.content.sections[0].title).toEqual(both('Résultats', 'Findings'));
    const second = insertAtEnd(first.content, { type: 'question', question: 'q' }, 'en');
    expect(second.content.sections).toHaveLength(1);
    expect(second.id).toBe(first.id);
  });

  it('gives a conclusion its own title in an empty template, and no other AI field', () => {
    const titled = (label: string) =>
      insertAtEnd(EMPTY, aiFieldItem(both(label), 'Résumer.', [], []), 'fr').content.sections[0]
        .title.fr;
    expect(titled('Conclusion')).toBe('Conclusion');
    expect(titled('Synthèse')).toBe('Résultats');
  });
});
