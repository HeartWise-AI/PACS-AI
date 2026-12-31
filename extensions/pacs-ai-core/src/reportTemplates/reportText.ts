import { escapeRegExp } from '../utils/escapeRegExp';
import { withoutModelFlag, withoutSyntaxFlag } from '../utils/modelFlag';
import { aiStateFor, aiStateIn, toReview, type AiFields, type AiFieldState } from './aiFields';
import { reportTemplateAiFieldsEnabled } from './flag';
import type {
  ElementWords,
  FilledReport,
  ReportLanguage,
  ReportSentence,
  ReportText,
} from './types';

export const otherLanguage = (language: ReportLanguage): ReportLanguage =>
  language === 'fr' ? 'en' : 'fr';

/** The text in a language, or in the other one when it was not written, as written. */
export const inLanguage = (text: ReportText | null | undefined, language: ReportLanguage): string =>
  text?.[language] || text?.[otherLanguage(language)] || '';

/**
 * The same for the words of a model or a rule, which are shown without the flag of the model.
 * `ofSyntax`: they are the value of a SYNTAX label.
 */
export const modelWords = (
  text: ReportText | null | undefined,
  language: ReportLanguage,
  ofSyntax = false
): string => withoutModelFlag(inLanguage(text, language), ofSyntax);

/** Whether a source is DeepCORO-SYNTAX, or its line in a report. */
const isSyntaxSource = (source: ReportSentence['source'] | undefined): boolean =>
  source?.modelName === 'DeepCORO-SYNTAX' ||
  /^(?:deepcoro-syntax\.|syntax_)/.test(source?.element ?? '');

/**
 * The words of a line. Those of the user stay as written: an answer, and the text of a template,
 * which can stand beside a value in a line that has no label.
 */
function sentenceWords(sentence: ReportSentence, language: ReportLanguage): string {
  const { source, sources, label, text } = sentence;
  const all = sources?.length ? [source, ...sources] : [source];
  if (all.some(item => item?.kind === 'question' || item?.kind === 'text')) {
    return inLanguage(text, language);
  }
  // Every source of the line is the SYNTAX score.
  const ofSyntax = all.every(isSyntaxSource);
  const said = inLanguage(label, language);
  if (said) {
    return modelWords(text, language, ofSyntax || /SYNTAX/i.test(said));
  }
  // A line without a label can hold words of the user beside those of a model, so it stays as
  // written; in a line of the SYNTAX score alone, which a report filled before 2026-12-29 has
  // with the flag, only the flag right after the score goes.
  return ofSyntax ? withoutSyntaxFlag(inLanguage(text, language)) : inLanguage(text, language);
}

export const labelSeparator = (language: ReportLanguage): string =>
  language === 'fr' ? ' : ' : ': ';

/** Edited lines by "section/sentence"; an empty text removes the line. */
export type ReportEdits = Record<string, string>;

export const sentenceKey = (sectionId: string, sentence: ReportSentence): string =>
  `${sectionId}/${sentence.id}`;

export interface ReportLine {
  key: string;
  label: string;
  text: string;
  /** What the line says without the words of the user. */
  unedited: string;
  sentence: ReportSentence;
  edited: boolean;
  /**
   * Of an AI field: its id, and what the model answered for the language on screen. `stale`: the
   * answer is of an earlier report (other results, another run, other answers): it is not shown.
   * Under words of the user, the state is as it is: it names the runs behind them.
   */
  ai?: { field: string; state?: AiFieldState; stale: boolean };
}

export interface ReportBlock {
  id: string;
  title: string;
  /** The title in both languages: the layout is the same in both. */
  titles: ReportText;
  lines: ReportLine[];
}

/** The service, a word processor or a PDF can write line breaks other than "\n". */
export const sameBreaks = (text: string): string => text.replace(/\r\n?|[\v\f\u2028\u2029]/g, '\n');

/**
 * "IVA | IVA proximale..., puis IVA moyenne..." without the name that the label already
 * says. Only when the text starts with it; after that, only where a new segment starts.
 * For an api-pacs or a registry that sends no short text: a short text does not start
 * with its label and is left as it is.
 */
export function withoutLabel(label: string, text: string): string {
  const name = label && `${escapeRegExp(label)} (?=\\S)`;
  // "tronc commun : sténose signalée": the line has one colon, that of its label.
  const start = new RegExp(`^${escapeRegExp(label)}(?:\\s*:\\s*| )(?=\\S)`, 'i');
  if (!name || !start.test(text)) {
    return text;
  }
  return text.replace(start, '').replace(new RegExp(`((?:[;,]|puis|then) )${name}`, 'gi'), '$1');
}

/** What a line is about, whatever it says: of its AI field, its results, its question, or its label. */
function subject({ aiField, label, source, sources }: ReportSentence): string {
  const all = sources?.length ? sources : [source];
  const of = (key: 'element' | 'question') => all.map(item => item?.[key]).filter(Boolean);
  const about = [aiField ? [aiField] : [], of('element'), of('question')];
  const found = about.findIndex(ids => ids.length > 0);
  return found >= 0
    ? JSON.stringify([found, about[found]])
    : label?.fr || label?.en
      ? JSON.stringify([label.fr, label.en])
      : '';
}

/**
 * A report filled again, with the words the user wrote in the one before. They are never dropped:
 * they stay on their line, also when the line changed; when the line is no longer there, it stays
 * for them (`gone`). `held`: the lines whose words were written before such a change, which the
 * user keeps or replaces before the report is confirmed. A line the user took out has no words to
 * keep: it is there again once it changed.
 */
export function carryReport(
  before: FilledReport,
  after: FilledReport,
  edits: ReportEdits,
  held: string[] = []
): { report: FilledReport; edits: ReportEdits; held: string[] } {
  // The lines of AI fields all have an empty text: such a line is itself by its field and by
  // what its text is written from.
  const said = (line: ReportSentence) =>
    JSON.stringify([line.label, line.text, line.state, line.aiField ?? '', line.aiBasis ?? '']);
  const lines = (report: FilledReport) =>
    report.sections.flatMap(section =>
      section.sentences.map(sentence => ({
        section,
        sentence,
        key: sentenceKey(section.id, sentence),
      }))
    );
  const now = lines(after);
  // Two lines may read the same: each one is matched once.
  const free = new Set(now);
  const take = (match: (line: (typeof now)[number]) => boolean) => {
    const line = now.find(candidate => free.has(candidate) && match(candidate));
    if (line) {
      free.delete(line);
    }
    return line;
  };
  const kept: ReportEdits = {};
  const keptHeld: string[] = [];
  const changed = lines(before).filter(({ section, sentence, key }) => {
    const line =
      !sentence.gone &&
      take(other => other.section.id === section.id && said(other.sentence) === said(sentence));
    if (line && edits[key] !== undefined) {
      kept[line.key] = edits[key];
      if (held.includes(key)) {
        keptHeld.push(line.key);
      }
    }
    return !line && !!edits[key]?.trim();
  });

  const sections = after.sections.map(section => ({
    ...section,
    sentences: [...section.sentences],
  }));
  changed.forEach(({ section, sentence, key }) => {
    const about = subject(sentence);
    const same = (other: ReportSentence) => !!about && subject(other) === about;
    const line =
      take(other => other.section.id === section.id && same(other.sentence)) ??
      take(other => same(other.sentence));
    let place = line?.key;
    if (!place) {
      let home = sections.find(({ id }) => id === section.id);
      if (!home) {
        home = { ...section, sentences: [] };
        sections.push(home);
      }
      let id = sentence.id;
      while (home.sentences.some(other => other.id === id)) {
        id = `kept.${id}`;
      }
      const stays: ReportSentence = {
        ...sentence,
        id,
        text: { fr: '', en: '' },
        // Not a question to answer, nor a field to generate.
        state: 'written',
        gone: true,
      };
      home.sentences.push(stays);
      place = sentenceKey(home.id, stays);
    }
    kept[place] = edits[key];
    keptHeld.push(place);
  });
  return { report: { ...after, sections }, edits: kept, held: keptHeld };
}

/** Whether a line is the place of an AI field. */
export const isAiLine = (sentence: ReportSentence): boolean =>
  sentence.state === 'ai_field' && !!sentence.aiField;

/**
 * The lines to show or copy. A section with no line left is not shown. The line of an AI field
 * stays while it is empty, to say why or to ask for its text; with the switch off it is not a
 * line at all. Its text is the model's, in the language it was asked in, or the user's edit.
 */
export function reportBlocks(
  report: FilledReport,
  edits: ReportEdits,
  language: ReportLanguage,
  ai: AiFields = {}
): ReportBlock[] {
  const withAi = reportTemplateAiFieldsEnabled();
  return report.sections
    .map(section => ({
      id: section.id,
      title: inLanguage(section.title, language),
      titles: section.title,
      lines: section.sentences
        // A line of an AI field that does not name its field is not a line of the report.
        .filter(sentence => sentence.state !== 'ai_field' || (withAi && !!sentence.aiField))
        .map(sentence => {
          const key = sentenceKey(section.id, sentence);
          const edited = Object.prototype.hasOwnProperty.call(edits, key);
          const label = inLanguage(sentence.label, language);
          if (isAiLine(sentence)) {
            // Only the text written from the results of this report is its text.
            const own = aiStateIn(ai, sentence.aiField, language);
            const { state, stale } = edited
              ? { state: own, stale: false }
              : aiStateFor(own, sentence.aiBasis);
            // The lines it is made of are a model's: shown as every line of a model is.
            const unedited =
              state?.status === 'written' ? withoutModelFlag(sameBreaks(state.text)) : '';
            return {
              key,
              label,
              text: edited ? edits[key] : unedited,
              unedited,
              sentence,
              edited,
              ai: { field: sentence.aiField as string, state, stale },
            };
          }
          // That of the service has the line breaks that a field, a count and a copy have.
          const unedited = withoutLabel(label, sameBreaks(sentenceWords(sentence, language)));
          return {
            key,
            label,
            // The user's words stay as written in both languages.
            text: edited ? edits[key] : unedited,
            unedited,
            sentence,
            edited,
          };
        })
        // A line the user emptied is removed, also that of an AI field.
        .filter(line => line.text !== '' || ((!!line.ai || !!line.sentence.gone) && !line.edited)),
    }))
    .filter(block => block.lines.length > 0);
}

/** The words two names are compared by: case, accents, punctuation and small words do not count. */
const SMALL_WORDS = new Set(
  (
    'a au aux d de des du en l la le les par by from in of on the ' +
    // Of an element that is a flag: what its line says anyway.
    'signale signalee signales signalees flag flagged'
  ).split(' ')
);
const nameWords = (name: string): string[] =>
  (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+|[<>≤≥]/gu) ?? []
  ).filter(word => !SMALL_WORDS.has(word));

/** What the registry adds to the name of an element, and its sentence does not repeat. */
const NAME_ONLY = new Set(['panecho', 'categorie', 'band']);
/** Words that say how a value was obtained: they never make a name that of another thing. */
const HOW = new Set([
  ...NAME_ONLY,
  ...(
    'estime estimee estimes estimees estimation estimate estimated mesure mesuree mesures mesurees ' +
    'measured predit predite predits predites predicted calcule calculee calculated ia ai ' +
    'angiographie angiogram angiography coronarographie echographie echocardiographie echo ' +
    'echocardiogram ecg'
  ).split(' '),
]);
/** Words that say how only beside another: "IVA (FFR)" is not the stenosis of the "IVA". */
const saysHow = (word: string, label: string[]) =>
  HOW.has(word) ||
  (/^(ffr|ifr)$/.test(word) && label.some(said => /^physiolog/.test(said))) ||
  (word === 'syntax' && label.includes('score'));

/** Which of two names of one thing says more; null: they are not known to be of one thing. */
type SameName = 'same' | 'title' | 'label' | null;

function sameName(title: string, label: string): SameName {
  const [ofTitle, ofLabel] = [nameWords(title), nameWords(label)];
  if (!ofTitle.length || !ofLabel.length) {
    return null;
  }
  const more = ofLabel.some(word => !ofTitle.includes(word));
  const left = ofTitle.filter(
    word => !ofLabel.includes(word) && !(more && NAME_ONLY.has(word) && ofTitle.length > 1)
  );
  if (!left.length) {
    return more ? 'label' : 'same';
  }
  // "IVA proximale" over the line of the whole "IVA": the value is not that of the title.
  return !more && left.every(word => saysHow(word, ofLabel)) ? 'title' : null;
}

/**
 * The same for both languages, so that the layout is that of both. A name written in one language
 * only stands in the other one too, where it cannot be compared.
 */
function sameNames(title: ReportText, label: ReportText, language: ReportLanguage): SameName {
  const compare = (one: ReportLanguage) => sameName(inLanguage(title, one), inLanguage(label, one));
  const inOneLanguage = (name: ReportText) =>
    nameWords(inLanguage(name, 'fr')).join() === nameWords(inLanguage(name, 'en')).join();
  const [here, there] = [compare(language), compare(otherLanguage(language))];
  return (here && there) || inOneLanguage(title) || inOneLanguage(label) ? (here ?? there) : null;
}

/** A line as the layout sees it. */
export interface NamedLine {
  label?: ReportText | null;
  /** The text of an AI field or an answer: it stands under a title, not after a label. */
  paragraph: boolean;
}

/**
 * The title of a section and the labels of its lines as they are printed, without saying a name
 * twice. A section of one result that says its own name has no title: it is "Tronc commun : ...",
 * with the more exact of the two names. A paragraph keeps the title and loses the label.
 */
export function sectionNames(
  title: ReportText,
  lines: NamedLine[],
  language: ReportLanguage
): { title: string; labels: string[] } {
  const shown = inLanguage(title, language);
  const labels = lines.map(({ label }) => inLanguage(label, language));
  const same = lines.map(({ label }) => label && sameNames(title, label, language));
  if (lines.length === 1 && !lines[0].paragraph && same[0]) {
    return {
      title: '',
      labels: [same[0] === 'title' ? shown.replace(/[\s.:;,]+$/, '') : labels[0]],
    };
  }
  return {
    title: shown,
    labels: labels.map((label, index) =>
      lines[index].paragraph && same[index] === 'same' ? '' : label
    ),
  };
}

export interface PrintedBlock {
  block: ReportBlock;
  /** Empty: the line says it. */
  title: string;
  lines: { line: ReportLine; label: string }[];
  /** Without a title, like the one before: the two stand together. */
  joined: boolean;
}

/** The report as it is printed: on the card and in the copied text. */
export function printedBlocks(blocks: ReportBlock[], language: ReportLanguage): PrintedBlock[] {
  const printed = blocks.map(block => {
    const { title, labels } = sectionNames(
      block.titles,
      block.lines.map(({ sentence: { label, aiField, source } }) => ({
        label,
        paragraph: !!aiField || (source?.kind === 'question' && !source.element),
      })),
      language
    );
    return { block, title, lines: block.lines.map((line, at) => ({ line, label: labels[at] })) };
  });
  return printed.map((block, index) => ({
    ...block,
    joined: index > 0 && !block.title && !printed[index - 1].title,
  }));
}

/**
 * The report to paste elsewhere: no mark-up. `before` and `after` are said around it.
 * An empty line that the user wrote in a line is copied as written, although an empty line
 * also stands between sections.
 */
export function plainReport(
  report: FilledReport,
  edits: ReportEdits,
  language: ReportLanguage,
  { before = '', after = '', ai = {} as AiFields, aiMark = '', ruleMark = '' } = {}
): string {
  // A text that the user has not accepted says so on its own line: the notes
  // around the report can be lost when it is pasted.
  const marked = (line: ReportLine) => {
    const mark = line.ai?.state?.byRule ? ruleMark || aiMark : aiMark;
    return mark && line.ai && toReview(line.ai.state, line.edited)
      ? `${line.text} [${mark}]`
      : line.text;
  };
  const written = reportBlocks(report, edits, language, ai)
    // An AI field without a text is not part of the text.
    .map(block => ({ ...block, lines: block.lines.filter(line => line.text !== '') }))
    .filter(block => block.lines.length > 0);
  const blocks = printedBlocks(written, language).reduce<string[]>((texts, block) => {
    const text = [
      ...(block.title ? [block.title] : []),
      ...block.lines.map(({ line, label }) =>
        label ? `${label}${labelSeparator(language)}${marked(line)}` : marked(line)
      ),
    ].join('\n');
    return block.joined ? [...texts.slice(0, -1), `${texts.at(-1)}\n${text}`] : [...texts, text];
  }, []);
  return [before, inLanguage(report.template.name, language), ...blocks, after]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * "IVA : ..." as label and value, by the rule of the server (Render.go,
 * splitLabel): both languages split, or neither does.
 */
export function splitLabel(sentence: ReportText): { label: ReportText | null; text: ReportText } {
  const stop = (value: string) => value.trim().replace(/\.$/, '');
  const text = { fr: stop(sentence.fr ?? ''), en: stop(sentence.en ?? '') };
  const fr = text.fr.indexOf(' : ');
  const en = text.en.indexOf(': ');
  if (fr < 0 || en < 0) {
    return { label: null, text };
  }
  const label = { fr: text.fr.slice(0, fr), en: text.en.slice(0, en) };
  return /[.;]/.test(label.fr + label.en)
    ? { label: null, text }
    : { label, text: { fr: text.fr.slice(fr + 3), en: text.en.slice(en + 2) } };
}

/** What an element reads: its label, and beside it the short text of the registry if it has one. */
export function labelled(
  { sentence, shortText }: ElementWords,
  language: ReportLanguage
): { label: string; text: string } {
  const split = splitLabel(sentence);
  const label = modelWords(split.label, language);
  const ofSyntax = /SYNTAX/i.test(label);
  return {
    label,
    text:
      label && shortText?.fr && shortText.en
        ? modelWords(shortText, language, ofSyntax)
        : withoutLabel(label, modelWords(split.text, language, ofSyntax)),
  };
}
