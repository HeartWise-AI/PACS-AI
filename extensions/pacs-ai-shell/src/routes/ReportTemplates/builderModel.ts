import { inLanguage, labelled } from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import { MAX_AI_PROMPT_CHARS } from '@pacs-ai/extension-core/src/reportTemplates/aiFields';
import type {
  ElementLibrary,
  ElementWords,
  ReportLanguage,
  ReportText,
  TemplateAiField,
  TemplateCondition,
  TemplateContent,
  TemplateItem,
  TemplateQuestion,
  TemplateSection,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import type { SampleCase } from './samples';
import type { NamedLine } from '@pacs-ai/extension-core/src/reportTemplates/reportText';

/** Changes to a template, without the page: each returns new content. */

const BREAK: TemplateItem = { type: 'break' };

const MAX_OPTIONS = 12;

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

/** The lines of a list of choices, as typed. */
const choiceLines = (typed: string): string[] =>
  typed
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);

/** The choices typed, each with its translation if there is one. A choice typed twice is one. */
const typedChoices = (typed: { choices: string; otherChoices: string }) => {
  const choices = choiceLines(typed.choices);
  // Translations of no choice are not part of the question; their field is not on screen.
  const translated = choices.length ? choiceLines(typed.otherChoices) : [];
  const pairs = choices
    .map((choice, index) => ({ choice, translation: translated[index] }))
    .filter(({ choice }, index) => choices.indexOf(choice) === index)
    .slice(0, MAX_OPTIONS);
  return { choices, translated, pairs };
};

/** Key of the string that says why the translated choices cannot be used, or ''. */
export function choicesProblem(typed: { choices: string; otherChoices: string }): string {
  const { choices, translated, pairs } = typedChoices(typed);
  if (!translated.length) {
    return '';
  }
  // A choice would get the words of another.
  if (translated.length !== choices.length) {
    return 'QuestionChoicesMismatch';
  }
  // Two choices would read the same.
  const words = pairs.map(({ translation }) => translation.toLowerCase());
  return new Set(words).size < words.length ? 'QuestionChoicesRepeated' : '';
}

/**
 * A question to insert, in the language being written and, when typed, in the other one. The
 * two lists of choices go together line by line: null when they do not (`choicesProblem`).
 */
export function newQuestion(
  typed: { label: string; choices: string; otherLabel: string; otherChoices: string },
  multiple: boolean,
  language: ReportLanguage,
  taken: string[]
): TemplateQuestion | null {
  const other = language === 'fr' ? 'en' : 'fr';
  const both = (value: string, translated = ''): ReportText =>
    ({ [language]: value, [other]: translated }) as unknown as ReportText;
  const label = typed.label.trim();
  if (!label || choicesProblem(typed)) {
    return null;
  }
  const ids: string[] = [];
  const options = typedChoices(typed).pairs.map(({ choice, translation }) => {
    ids.push(newId(choice, ids));
    return { id: ids[ids.length - 1], label: both(choice, translation) };
  });
  return {
    id: newId(label, taken),
    label: both(label, typed.otherLabel.trim()),
    options,
    ...(multiple && options.length ? { multiple: true } : {}),
  };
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

/**
 * The lines of a section as the report names them; null for a line that is not in the report. As
 * on the server, only an item that is alone on its line is a label and its value.
 */
export const namedLines = (
  lines: SectionLine[],
  preview: (item: TemplateItem, language: ReportLanguage) => Preview
): (NamedLine | null)[] =>
  lines.map(({ items }) => {
    const said = items.filter(({ item }) => item.type !== 'text' || hasText(item.text));
    if (!said.length) {
      return null;
    }
    const [{ item }] = said;
    const labelled = said.length === 1 && (item.type === 'element' || item.type === 'ai');
    return {
      label: labelled
        ? { fr: preview(item, 'fr').label, en: preview(item, 'en').label }
        : undefined,
      paragraph: item.type !== 'element',
    };
  });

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

const FINDINGS: ReportText = { fr: 'Résultats', en: 'Findings' };

/**
 * What is inserted without an open section goes on a new line at the end of the last one. Never of
 * one that the report does not show, or shows on a condition: the line would be missing there.
 * Only without such a section is one made. `id`: the section it went to.
 */
export function insertAtEnd(
  content: TemplateContent,
  item: TemplateItem,
  language: ReportLanguage
): { content: TemplateContent; id: string } {
  const last = [...content.sections].reverse().find(section => !section.hidden && !section.showIf);
  if (last) {
    return {
      content: updateSection(content, last.id, section =>
        insertItem(section, item, null, language)
      ),
      id: last.id,
    };
  }
  const isConclusion =
    item.type === 'ai' && /^conclusion$/i.test(inLanguage(item.ai.label, language).trim());
  return addSection(
    content,
    content.sections.length,
    isConclusion && item.type === 'ai' ? item.ai.label : FINDINGS,
    [item]
  );
}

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

const MAX_AI_LABEL_CHARS = 200;

export interface Preview {
  label: string;
  text: string;
  kind: 'model' | 'predicted' | 'rule' | 'question' | 'ai';
  missing: boolean;
}

/** The AI fields of a template, in order. */
export const aiFields = (content: TemplateContent): TemplateAiField[] =>
  content.sections.flatMap(section =>
    section.content.flatMap(item => (item.type === 'ai' ? [item.ai] : []))
  );

/** One line, without the characters a request may not hold. */
export const tidyPrompt = (prompt: string): string =>
  prompt
    // What is not printed (zero-width, direction marks, soft hyphen) is removed, not spaced:
    // the server refuses it, and a space would split a word in two.
    .replace(/[\p{Cf}\p{Co}]+/gu, '')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * An AI field to insert: a title, the author's request and the results the model reads. Without
 * inputs it reads every result the template writes.
 */
export function aiFieldItem(
  label: ReportText,
  prompt: string,
  inputs: string[],
  taken: string[]
): TemplateItem {
  const chosen = [...new Set(inputs)];
  return {
    type: 'ai',
    ai: {
      id: newId(label.fr || label.en || 'ai', taken),
      label,
      prompt: tidyPrompt(prompt),
      ...(chosen.length ? { inputs: chosen } : {}),
    },
  };
}

/**
 * An AI field with another title or request. Its id stays; the title is that of the language
 * being written, the other one stays as it is, letter for letter. A title left empty in this
 * language stays empty when the other language has one: the report then shows that one, and
 * nothing is copied from one language into the other. `readAll` drops the results it was set
 * to read: it then reads every result the template writes. Null when the field would have no
 * title at all, or no request.
 */
export function editedAiField(
  field: TemplateAiField,
  label: string,
  prompt: string,
  language: ReportLanguage,
  readAll = false
): TemplateAiField | null {
  const title = label.trim().slice(0, MAX_AI_LABEL_CHARS);
  const request = tidyPrompt(prompt.slice(0, MAX_AI_PROMPT_CHARS));
  const other = language === 'fr' ? 'en' : 'fr';
  if ((!title && !(field.label?.[other] ?? '').trim()) || !request) {
    return null;
  }
  const { inputs, ...rest } = field;
  return {
    ...rest,
    label: { ...field.label, [language]: title },
    prompt: request,
    ...(inputs?.length && !readAll ? { inputs } : {}),
  };
}

/** A field is filled by rule from the results, or written by AI from a request. */
export type FieldMode = 'fixed' | 'ai';

/** The results of a fixed field: the existing items of the template, a line each. */
export const fixedItems = (elements: string[]): TemplateItem[] =>
  elements.flatMap((element, index) => [
    ...(index ? [BREAK] : []),
    { type: 'element', element } as TemplateItem,
  ]);

/**
 * Both sides of a field whose type was changed, while the page is open: a template stores the
 * chosen side alone.
 */
export interface KeptField {
  sectionId: string;
  /** Without `inputs` when it reads every result of the template. */
  ai: TemplateAiField;
  elements: string[];
  /** The items that were put in the section for it. */
  items?: TemplateItem[];
}

/** Where these results are written one a line, around this place; -1 when they are not. */
export function runAround(content: TemplateItem[], elements: string[], place: number): number {
  const run = fixedItems(elements);
  const holds = (start: number) =>
    run.every((item, step) => {
      const at = content[start + step];
      return item.type === 'element'
        ? at?.type === 'element' && at.element === item.element
        : at?.type === item.type;
    }) &&
    [content[start - 1], content[start + run.length]].every(next => !next || next.type === 'break');
  for (let start = Math.max(0, place - run.length + 1); run.length && start <= place; start++) {
    if (holds(start)) {
      return start;
    }
  }
  return -1;
}

/** A ready-made AI field. Its request is general: the results it names are only where it reads. */
export interface AiFieldExample {
  id: string;
  /** The exam type it is offered first for. */
  examType: string;
  name: ReportText;
  label: ReportText;
  prompt: ReportText;
  inputs: string[];
}

export const AI_FIELD_EXAMPLES: AiFieldExample[] = [
  {
    id: 'coronary-conclusion',
    examType: 'angiogram',
    name: { fr: 'Conclusion de coronarographie', en: 'Coronary angiogram conclusion' },
    label: { fr: 'Conclusion', en: 'Conclusion' },
    prompt: {
      fr: 'Résumer la maladie coronarienne en une ou deux phrases : sévérité, vaisseaux atteints, tronc commun, score SYNTAX.',
      en: 'Summarize the coronary disease in one or two sentences: severity, diseased vessels, left main, SYNTAX score.',
    },
    inputs: [
      'diseased_vessel_count',
      'deepcoro-jepa.vessel.left-main',
      'deepcoro-jepa.vessel.lad',
      'deepcoro-jepa.vessel.lcx',
      'deepcoro-jepa.vessel.rca',
      'syntax_band',
      'deepcoro-syntax.score',
    ],
  },
  {
    id: 'echo-conclusion',
    examType: 'echocardiogram',
    name: { fr: "Conclusion d'échocardiographie", en: 'Echocardiogram conclusion' },
    label: { fr: 'Conclusion', en: 'Conclusion' },
    prompt: {
      fr: "Résumer l'échocardiographie en une ou deux phrases : fonction du ventricule gauche, puis valve aortique.",
      en: 'Summarize the echocardiogram in one or two sentences: left ventricular function, then the aortic valve.',
    },
    inputs: ['lvef', 'aortic_stenosis', 'av_vmax', 'av_mean_gradient', 'tapse'],
  },
  {
    id: 'ecg-summary',
    examType: 'ecg',
    name: { fr: "Synthèse des dépistages de l'ECG", en: 'ECG screening summary' },
    label: { fr: 'Synthèse', en: 'Summary' },
    prompt: {
      fr: "Résumer les dépistages de l'ECG en une phrase, les résultats anormaux d'abord.",
      en: 'Summarize the ECG screenings in one sentence, abnormal results first.',
    },
    inputs: [
      'deepecg-clip.acute-occlusion',
      'deepecg-clip.structural-disease',
      'deepecg-clip.lvef-40-or-less',
      'deepecg-clip.af-5-years',
    ],
  },
];

/**
 * The examples whose results the registry has, every one of them, those of the template's exam
 * type first. An example that lacks one would still ask for it, and never have it.
 */
export function offeredAiExamples(known: Set<string>, examType: string): AiFieldExample[] {
  return AI_FIELD_EXAMPLES.filter(example => example.inputs.every(id => known.has(id))).sort(
    (a, b) => Number(b.examType === examType) - Number(a.examType === examType)
  );
}

/** What the builder shows for an AI field: its title and its request, never a sample text. */
export const previewAiField = (
  field: TemplateAiField,
  language: ReportLanguage,
  chip: (prompt: string) => string
): Preview => ({
  label: inLanguage(field.label, language),
  text: chip(field.prompt),
  kind: 'ai',
  missing: true,
});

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

/** The name of every result the registry knows, also of those the popover offers as a concept. */
export const libraryNames = (library: ElementLibrary): Map<string, ReportText> =>
  new Map(
    [...library.models.flatMap(model => model.elements), ...library.concepts, ...library.rules].map(
      ({ id, label }) => [id, label]
    )
  );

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
    [sampleCase.answers[id] ?? []]
      .flat()
      .map(answer => question?.options.find(item => item.id === answer))
      .find(Boolean) ?? question?.options[0];
  return {
    label: inLanguage(question?.label, language) || id,
    text:
      (option && !option.exclusive ? inLanguage(question?.before, language) : '') +
        inLanguage(option?.sentence ?? option?.label ?? question?.label, language) || id,
    kind: 'question',
    missing: false,
  };
}
