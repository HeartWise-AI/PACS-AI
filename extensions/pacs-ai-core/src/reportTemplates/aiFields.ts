import type { AiFieldResult, ReportLanguage, ReportText, SentenceSource } from './types';

/**
 * AI fields of a report: lines assembled by the chat model from lines of the report, when the
 * report first opens or on "Generate". They live with the report in this browser. A text is
 * the model's until the user accepts it or edits it, and it is marked so until then: the report
 * cannot be confirmed before.
 */
export interface AiFieldState {
  status: 'generating' | AiFieldResult['state'];
  text: string;
  /** Why the field is empty. */
  reason?: ReportText | null;
  /** The results the field reads that this exam does not have. */
  missing: AiFieldResult['missing'];
  sources: SentenceSource[];
  /** The cautions of the results in the text. */
  cautions: ReportText[];
  /** One of the results in the text is a prediction of a measurement. */
  predicted: boolean;
  /** The user accepted the text as it is. */
  accepted: boolean;
  /** Which request this state is of: a late answer of an earlier one is dropped. */
  request: number;
}

/**
 * By the id of the AI field, which stays the same when the report is filled again, then by
 * language: a text asked for in one language is never replaced by asking in the other.
 */
export type AiFields = Record<string, Partial<Record<ReportLanguage, AiFieldState>>>;

export const MAX_AI_PROMPT_CHARS = 500;
export const MAX_AI_FIELDS = 5;

/** The state of a field for the language on screen. */
export const aiStateIn = (
  ai: AiFields | undefined,
  fieldId: string | undefined,
  language: ReportLanguage
): AiFieldState | undefined => (fieldId ? ai?.[fieldId]?.[language] : undefined);

export const withAiState = (
  ai: AiFields,
  fieldId: string,
  language: ReportLanguage,
  state: AiFieldState
): AiFields => ({ ...ai, [fieldId]: { ...ai[fieldId], [language]: state } });

/**
 * A field is asked for by itself once, when the report first opens, and never over a line the
 * user wrote. In the other language it is asked for by the user only.
 */
export const generatesByItself = (
  ai: AiFields | undefined,
  fieldId: string,
  edited: boolean
): boolean => !edited && Object.keys(ai?.[fieldId] ?? {}).length === 0;

/** Generating again never replaces words of the user without asking: also words that were accepted. */
export const replacesUserText = (
  state: AiFieldState | undefined,
  edited: boolean,
  editedText: string | undefined
): boolean => (edited && (editedText ?? '').trim() !== '') || !!state?.accepted;

/** The text is the model's, and the user has neither accepted nor edited it. */
export const toReview = (state: AiFieldState | undefined, edited: boolean): boolean =>
  !edited && state?.status === 'written' && !state.accepted;

export const generating = (request: number): AiFieldState => ({
  status: 'generating',
  text: '',
  missing: [],
  sources: [],
  cautions: [],
  predicted: false,
  accepted: false,
  request,
});

/**
 * The state after an answer, or the current one, the same object, when the answer is late
 * (another request was made since, or the field was removed). Only a written answer has a text.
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
    cautions: written && result ? (result.cautions ?? []) : [],
    predicted: written && !!result?.predicted,
    accepted: false,
  };
}
