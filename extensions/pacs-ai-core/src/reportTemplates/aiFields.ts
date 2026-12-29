import type { AiFieldResult, ReportLanguage, ReportText, SentenceSource } from './types';

/**
 * AI fields of a report: lines the chat model writes from the results of the exam, when the
 * report opens or on "Generate". They live with the report in this browser. A text is the
 * model's until the user edits or accepts it, and it is marked so until then.
 */
export interface AiFieldState {
  status: 'generating' | AiFieldResult['state'];
  /** The language the text was asked in: it is not shown in the other one. */
  language: ReportLanguage;
  text: string;
  /** Why the field is empty. */
  reason?: ReportText | null;
  /** The results the field reads that this exam does not have. */
  missing: AiFieldResult['missing'];
  sources: SentenceSource[];
  /** The user accepted the text as it is. */
  accepted: boolean;
  /** Which request this state is of: a late answer of an earlier one is dropped. */
  request: number;
}

/** By the id of the AI field, which stays the same when the report is filled again. */
export type AiFields = Record<string, AiFieldState>;

export const MAX_AI_PROMPT_CHARS = 500;
export const MAX_AI_FIELDS = 5;

/** The state of a field for the language on screen. */
export const aiStateIn = (
  ai: AiFields | undefined,
  fieldId: string | undefined,
  language: ReportLanguage
): AiFieldState | undefined => {
  const state = fieldId ? ai?.[fieldId] : undefined;
  return state?.language === language ? state : undefined;
};

/** A field is asked for by itself once, and never over a line the user wrote. */
export const generatesByItself = (state: AiFieldState | undefined, edited: boolean): boolean =>
  !edited && !state;

/** Generating again never replaces words of the user without asking: also words that were accepted. */
export const replacesUserText = (
  state: AiFieldState | undefined,
  edited: boolean,
  editedText: string | undefined
): boolean => (edited && (editedText ?? '').trim() !== '') || !!state?.accepted;

export const generating = (language: ReportLanguage, request: number): AiFieldState => ({
  status: 'generating',
  language,
  text: '',
  missing: [],
  sources: [],
  accepted: false,
  request,
});

/**
 * The state after an answer, or the current one when the answer is late (another request was
 * made since, or the field was removed). Only a written answer has a text.
 */
export function withAiResult(
  current: AiFieldState | undefined,
  request: number,
  result: AiFieldResult | null
): AiFieldState | undefined {
  if (!current || current.request !== request) {
    return current;
  }
  const written = result?.state === 'written' && !!result.text?.trim();
  return {
    ...current,
    status: !result
      ? 'unavailable'
      : result.state === 'written' && !written
        ? 'refused'
        : result.state,
    text: written && result ? result.text.trim() : '',
    reason: result?.reason ?? null,
    missing: result?.missing ?? [],
    sources: written && result ? (result.sources ?? []) : [],
    accepted: false,
  };
}
