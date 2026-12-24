import type { FilledReport, ReportLanguage, ReportSentence, ReportText } from './types';

export const otherLanguage = (language: ReportLanguage): ReportLanguage =>
  language === 'fr' ? 'en' : 'fr';

/** The text in a language, or in the other one when it was not written. */
export const inLanguage = (text: ReportText | null | undefined, language: ReportLanguage): string =>
  text?.[language] || text?.[otherLanguage(language)] || '';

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
  sentence: ReportSentence;
  edited: boolean;
}

export interface ReportBlock {
  id: string;
  title: string;
  lines: ReportLine[];
}

/** The lines to show or copy. A section with no line left is not shown. */
export function reportBlocks(
  report: FilledReport,
  edits: ReportEdits,
  language: ReportLanguage
): ReportBlock[] {
  return report.sections
    .map(section => ({
      id: section.id,
      title: inLanguage(section.title, language),
      lines: section.sentences
        .map(sentence => {
          const key = sentenceKey(section.id, sentence);
          const edited = Object.prototype.hasOwnProperty.call(edits, key);
          return {
            key,
            label: inLanguage(sentence.label, language),
            // The user's words stay as written in both languages.
            text: edited ? edits[key] : inLanguage(sentence.text, language),
            sentence,
            edited,
          };
        })
        .filter(line => line.text !== ''),
    }))
    .filter(block => block.lines.length > 0);
}

/** The report to paste elsewhere: no mark-up. */
export function plainReport(
  report: FilledReport,
  edits: ReportEdits,
  language: ReportLanguage
): string {
  const blocks = reportBlocks(report, edits, language).map(block =>
    [
      block.title,
      ...block.lines.map(line =>
        line.label ? `${line.label}${labelSeparator(language)}${line.text}` : line.text
      ),
    ].join('\n')
  );
  return [inLanguage(report.template.name, language), ...blocks].join('\n\n');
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
