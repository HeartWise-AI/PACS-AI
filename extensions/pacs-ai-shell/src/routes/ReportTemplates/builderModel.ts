import { inLanguage, labelled } from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import type {
  ElementLibrary,
  ElementWords,
  ReportLanguage,
  ReportText,
  TemplateCondition,
  TemplateContent,
  TemplateItem,
  TemplateQuestion,
  TemplateSection,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import type { SampleCase } from './samples';

/** Changes to a template, without the page: each returns new content. */

const BREAK: TemplateItem = { type: 'break' };

export const textItem = (value: string, language: ReportLanguage): TemplateItem => ({
  type: 'text',
  text: { fr: '', en: '', [language]: value } as ReportText,
});

/** An id made of a label, not used yet: "Voie d'abord" gives "voie-d-abord". */
export function newId(label: string, taken: string[]): string {
  const slug =
    label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^[^a-z]+|-+$/g, '')
      .slice(0, 32)
      .replace(/-+$/, '') || 'item';
  let id = slug;
  for (let n = 2; taken.includes(id); n++) {
    id = `${slug}-${n}`;
  }
  return id;
}

export interface SectionLine {
  /** Index in the content of the section, and the item. */
  items: { index: number; item: Exclude<TemplateItem, { type: 'break' }> }[];
}

export function sectionLines(section: TemplateSection): SectionLine[] {
  const lines: SectionLine[] = [{ items: [] }];
  section.content.forEach((item, index) => {
    if (item.type === 'break') {
      lines.push({ items: [] });
    } else {
      lines[lines.length - 1].items.push({ index, item });
    }
  });
  return lines;
}

export const updateSection = (
  content: TemplateContent,
  id: string,
  change: (section: TemplateSection) => TemplateSection
): TemplateContent => ({
  ...content,
  sections: content.sections.map(section => (section.id === id ? change(section) : section)),
});

export function addSection(
  content: TemplateContent,
  index: number,
  title: ReportText,
  items: TemplateItem[]
): { content: TemplateContent; id: string } {
  const id = newId(
    title.fr || title.en || 'section',
    content.sections.map(section => section.id)
  );
  const sections = [...content.sections];
  sections.splice(index, 0, {
    id,
    title,
    hidden: false,
    content: items,
    ifNoResult: 'not_assessed',
  });
  return { content: { ...content, sections }, id };
}

export function moveSection(content: TemplateContent, id: string, to: number): TemplateContent {
  const from = content.sections.findIndex(section => section.id === id);
  if (from < 0 || to < 0 || to >= content.sections.length || from === to) {
    return content;
  }
  const sections = [...content.sections];
  sections.splice(to, 0, ...sections.splice(from, 1));
  return { ...content, sections };
}

export const removeSection = (content: TemplateContent, id: string): TemplateContent => ({
  ...content,
  sections: content.sections.filter(section => section.id !== id),
});

/** Where the text cursor is in a section. */
export interface Caret {
  index: number;
  offset: number;
}

function splitText(item: TemplateItem, offset: number, language: ReportLanguage) {
  if (item.type !== 'text') {
    return [[item], []] as [TemplateItem[], TemplateItem[]];
  }
  const value = item.text[language];
  // The other language has no cursor: its text stays before the cut.
  return [
    [{ ...item, text: { ...item.text, [language]: value.slice(0, offset) } }],
    [textItem(value.slice(offset), language)],
  ] as [TemplateItem[], TemplateItem[]];
}

/** Inserts at the cursor, or on a new line at the end of the section. */
export function insertItem(
  section: TemplateSection,
  item: TemplateItem,
  caret: Caret | null,
  language: ReportLanguage
): TemplateSection {
  const at = caret && section.content[caret.index];
  if (!caret || !at) {
    const filled = section.content.some(
      existing => existing.type !== 'text' || hasText(existing.text)
    );
    return { ...section, content: filled ? [...section.content, BREAK, item] : [item] };
  }
  const [before, after] = splitText(at, caret.offset, language);
  return {
    ...section,
    content: [
      ...section.content.slice(0, caret.index),
      ...before,
      item,
      ...after,
      ...section.content.slice(caret.index + 1),
    ],
  };
}

const hasText = (text: ReportText) => !!(text.fr || text.en);

/** Drops empty texts and the line breaks that no longer separate anything. */
export function tidy(items: TemplateItem[]): TemplateItem[] {
  const kept = items.filter(item => item.type !== 'text' || hasText(item.text));
  return kept.filter(
    (item, index) =>
      item.type !== 'break' ||
      (index > 0 && kept[index - 1].type !== 'break' && index < kept.length - 1)
  );
}

export const removeItem = (section: TemplateSection, index: number): TemplateSection => ({
  ...section,
  content: tidy(section.content.filter((_item, place) => place !== index)),
});

/** What is saved: no leftover of the editing, no question that nothing uses. */
export function toSave(content: TemplateContent): TemplateContent {
  const sections = content.sections.map(section => ({
    ...section,
    title: { fr: section.title.fr.trim(), en: section.title.en.trim() },
    content: tidy(section.content),
  }));
  const used = new Set<string>();
  const use = (condition?: TemplateCondition) =>
    condition && 'question' in condition && used.add(condition.question);
  sections.forEach(section => {
    use(section.showIf);
    section.content.forEach(item => item.type === 'question' && used.add(item.question));
  });
  // A question may depend on an earlier one only.
  [...content.questions]
    .reverse()
    .forEach(question => used.has(question.id) && use(question.onlyIf));
  return { sections, questions: content.questions.filter(question => used.has(question.id)) };
}

export interface Preview {
  label: string;
  text: string;
  kind: 'model' | 'predicted' | 'rule' | 'question';
  missing: boolean;
}

export interface LibraryEntry {
  id: string;
  label: ReportText;
  tab: 'models' | 'rules';
  /** The models that can give it, the first to be used first. */
  models: { name: string; measured: boolean }[];
  predicted: boolean;
  sample: ElementWords | null;
  evidence: string;
}

/** What the popover offers, by the order of the registry; the template's exam type first. */
export function libraryEntries(library: ElementLibrary, examType: string): LibraryEntry[] {
  const owner = new Map<string, { name: string; measured: boolean }>();
  library.models.forEach(model =>
    model.elements.forEach(element =>
      owner.set(element.id, { name: model.modelName, measured: model.origin === 'measured' })
    )
  );
  // An element that is the only source of a concept is that concept.
  const same = new Set(
    library.concepts.filter(item => item.sources.length === 1).map(item => item.sources[0])
  );
  const evidenceOf = (evidence: unknown) =>
    Array.isArray(evidence) && evidence.length > 0
      ? evidence.map(item => `${item.metric} ${item.value} (${item.testSet})`).join('; ')
      : '';
  const elements = [...library.models]
    .sort(
      (a, b) => Number(b.modalities.includes(examType)) - Number(a.modalities.includes(examType))
    )
    .flatMap(model => model.elements)
    .filter(element => !element.deprecated);
  // A subject that no model of the exam type gives comes after the elements that they give.
  const given = new Set(
    library.models
      .filter(model => model.modalities.includes(examType))
      .flatMap(model => model.elements.map(element => element.id))
  );
  const ofExamType = (concept: ElementLibrary['concepts'][number]) =>
    concept.sources.some(source => given.has(source));
  const subjects = (concepts: ElementLibrary['concepts']) =>
    concepts.map(concept => ({
      id: concept.id,
      label: concept.label,
      tab: 'models' as const,
      models: concept.sources
        .map(source => owner.get(source))
        .filter((model): model is { name: string; measured: boolean } => !!model),
      predicted: false,
      sample: concept.sample ?? null,
      // Each number with its model; an echo measurement is not a model.
      evidence: library.models
        .filter(model => model.origin !== 'measured')
        .flatMap(model =>
          model.elements
            .filter(element => concept.sources.includes(element.id))
            .map(element => [model.modelName, evidenceOf(element.evidence)])
        )
        .filter(([, evidence]) => evidence)
        .map(([name, evidence]) => `${name}: ${evidence}`)
        .join('. '),
    }));
  return [
    ...subjects(library.concepts.filter(ofExamType)),
    ...elements
      .filter(element => !same.has(element.id))
      .map(element => ({
        id: element.id,
        label: element.label,
        tab: 'models' as const,
        models: [owner.get(element.id)!],
        predicted: !!element.concept?.endsWith('_physiology'),
        sample: element.sample ?? null,
        evidence: evidenceOf(element.evidence),
      })),
    ...subjects(library.concepts.filter(concept => !ofExamType(concept))),
    ...library.rules.map(rule => ({
      id: rule.id,
      label: rule.label,
      tab: 'rules' as const,
      models: [],
      predicted: false,
      sample: rule.sample ?? null,
      evidence: '',
    })),
  ];
}

/** What an element reads in a sample case. */
export function previewElement(
  id: string,
  entry: LibraryEntry | undefined,
  sampleCase: SampleCase,
  language: ReportLanguage,
  notAssessed: string
): Preview {
  const known = Object.prototype.hasOwnProperty.call(sampleCase.words, id);
  const words = known ? sampleCase.words[id] : (entry?.sample ?? null);
  const kind = entry?.predicted ? 'predicted' : entry?.tab === 'rules' ? 'rule' : 'model';
  if (!words) {
    return {
      label: inLanguage(entry?.label, language) || id,
      text: notAssessed,
      kind,
      missing: true,
    };
  }
  return { ...labelled(words, language), kind, missing: false };
}

export function previewQuestion(
  id: string,
  questions: TemplateQuestion[],
  sampleCase: SampleCase,
  language: ReportLanguage
): Preview {
  const question = questions.find(item => item.id === id);
  const option =
    question?.options.find(item => item.id === sampleCase.answers[id]) ?? question?.options[0];
  return {
    label: inLanguage(question?.label, language) || id,
    text: inLanguage(option?.label ?? question?.label, language) || id,
    kind: 'question',
    missing: false,
  };
}
