import type { AiFieldResult, ReportLanguage, ReportText, SentenceSource } from './types';

/**
 * AI fields of a report: lines in which the chat model summarizes results of the exam, when the
 * report first opens or on "Generate". They live with the report in this browser. When no text
 * of the model passes the check of the service, the text is made by rule, and is said to be. A
 * text is marked with who wrote it until the user accepts it or edits it: the report cannot be
 * confirmed before. A text belongs to the report it was written from (its basis): when
 * the report is filled again from other results, another run or other answers, the text is out
 * of date; it is not shown, and the report cannot be confirmed until it is written again.
 */
export interface AiFieldState {
  /** left_out: the user wants no text here, in this language and for this report. */
  status: 'generating' | 'left_out' | AiFieldResult['state'];
  text: string;
  /** The text was made by rule from the results: AI did not write it. */
  byRule: boolean;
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
  /** The basis of the line the text was asked for (ReportSentence.aiBasis). */
  basis: string;
  /** It arrived while the report was filled again: the user has not seen it yet. */
  whileFilling?: boolean;
  /** While a text is asked for: the words of the user that it may take the place of, as they agreed. */
  replaces?: string;
  /** While a text is asked for: the text there was. It comes back when no new one is written. */
  before?: AiFieldState;
  /** Why no new text took the place of the one there is. */
  failed?: {
    status: AiFieldState['status'] | 'not_used' | 'not_used_editing';
    reason?: ReportText | null;
  };
  /** The results the model read and left out of the text. */
  notIncluded: NonNullable<AiFieldResult['notIncluded']>;
}

const STATES: ReadonlySet<string> = new Set([
  'written',
  'refused',
  'missing_inputs',
  'unavailable',
  'limited',
  'out_of_date',
]);

/**
 * The state as the line with this basis may show it. A text of another basis is out of date:
 * no text, no source, nothing accepted. `stale` says that it is the report that moved on, not
 * the service that refused. A field that had no text for another basis is an empty field.
 */
export function aiStateFor(
  state: AiFieldState | undefined,
  basis: string | undefined
): { state?: AiFieldState; stale: boolean } {
  if (!state || (state.basis ?? '') === (basis ?? '')) {
    return { state, stale: false };
  }
  if (state.status !== 'written') {
    return { stale: false };
  }
  return {
    stale: true,
    state: {
      ...state,
      status: 'out_of_date',
      text: '',
      byRule: false,
      reason: null,
      missing: [],
      sources: [],
      cautions: [],
      predicted: false,
      accepted: false,
      notIncluded: [],
    },
  };
}

/**
 * By the id of the AI field, which stays the same when the report is filled again, then by
 * language: a text asked for in one language is never replaced by asking in the other.
 */
export type AiFields = Record<string, Partial<Record<ReportLanguage, AiFieldState>>>;

export const MAX_AI_PROMPT_CHARS = 500;
export const MAX_AI_FIELDS = 5;
export const MAX_AI_INPUTS = 40;

/** A text is being written for this line. Under words of the user, only when they agreed to it. */
export const isBeingWritten = (state: AiFieldState | undefined, edited: boolean): boolean =>
  state?.status === 'generating' && (!edited || state.replaces !== undefined);

/**
 * No new text came: the one there was stays, or the words of the user do, and why is said. A
 * field that had neither shows the answer itself.
 */
export function withoutNewText(asked: AiFieldState, answer: AiFieldState): AiFieldState {
  const { status, reason } = answer;
  return replacesTheirs(asked)
    ? { ...(asked.before ?? answer), failed: { status, reason } }
    : answer;
}

/** The text that was asked for would take the place of one that the user wrote or accepted. */
export const replacesTheirs = ({ before, replaces }: AiFieldState): boolean =>
  !!before || replaces !== undefined;

/**
 * The same when a new text came and the report was no longer as it was when the user agreed, or
 * was open in the editor.
 */
export const withNewTextUnused = (
  asked: AiFieldState,
  status: 'not_used' | 'not_used_editing' = 'not_used'
): AiFieldState | undefined =>
  replacesTheirs(asked)
    ? {
        ...(asked.before ?? {
          ...asked,
          status: 'unavailable',
          before: undefined,
          replaces: undefined,
        }),
        failed: { status },
      }
    : undefined;

/**
 * When the report is filled again: a field whose request was refused because the report was old,
 * or whose text arrived meanwhile for the report of before (`basisOf`: the basis of its line now),
 * never had a text, and is an empty field again, asked for by the user. A text that was being
 * replaced for the report of before is there again, and is said to be out of date.
 */
export const withoutOldRefusals = (ai: AiFields, basisOf: (fieldId: string) => string): AiFields =>
  Object.fromEntries(
    Object.entries(ai ?? {}).map(([field, byLanguage]) => [
      field,
      Object.fromEntries(
        Object.entries(byLanguage).flatMap(([language, asked]) => {
          const old = !!asked && asked.basis !== basisOf(field);
          const state = old && asked.status === 'generating' ? withNewTextUnused(asked) : asked;
          if (!state || state.status === 'out_of_date' || (state.whileFilling && old)) {
            return [];
          }
          const failed = state.failed?.status === 'out_of_date' ? undefined : state.failed;
          return [[language, { ...state, failed, whileFilling: false }]];
        })
      ),
    ])
  );

/** The report is on screen again as it was: the user sees every text there is. */
export const withAllSeen = (ai: AiFields): AiFields =>
  Object.fromEntries(
    Object.entries(ai ?? {}).map(([field, byLanguage]) => [
      field,
      Object.fromEntries(
        Object.entries(byLanguage).map(([language, state]) => [
          language,
          state && { ...state, whileFilling: false },
        ])
      ),
    ])
  );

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
  state: AiFieldState | undefined
): AiFields => ({ ...ai, [fieldId]: { ...ai[fieldId], [language]: state } });

/**
 * A field is asked for by itself once, when the report first opens, and never over a line the
 * user wrote. In the other language it is asked for by the user only.
 */
export const generatesByItself = (
  ai: AiFields | undefined,
  fieldId: string,
  edited: boolean
): boolean => !edited && !ai?.[fieldId];

/** Generating again never replaces words of the user without asking: also words that were accepted. */
export const replacesUserText = (
  state: AiFieldState | undefined,
  edited: boolean,
  editedText: string | undefined
): boolean => (edited && (editedText ?? '').trim() !== '') || !!state?.accepted;

/** The text is the model's or made by rule, and the user has neither accepted nor edited it. */
export const toReview = (state: AiFieldState | undefined, edited: boolean): boolean =>
  !edited && state?.status === 'written' && !state.accepted;

export const generating = (request: number, basis = ''): AiFieldState => ({
  status: 'generating',
  basis,
  notIncluded: [],
  text: '',
  byRule: false,
  missing: [],
  sources: [],
  cautions: [],
  predicted: false,
  accepted: false,
  request,
});

/** The user wants no text in this field, which has none. What the exam does not have is still said. */
export const leftOut = (basis = '', missing: AiFieldState['missing'] = []): AiFieldState => ({
  ...generating(0, basis),
  status: 'left_out',
  missing,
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
  // A text written from another basis than the one asked for is not the text of this line.
  const sameBasis = (result?.basis ?? '') === (current.basis ?? '');
  const written = result?.state === 'written' && !!result.text?.trim() && sameBasis;
  const known = !!result && STATES.has(result.state);
  return {
    ...current,
    status:
      !result || !known
        ? 'unavailable'
        : result.state === 'written' && !sameBasis
          ? 'out_of_date'
          : result.state === 'written' && !written
            ? 'refused'
            : result.state,
    text: written && result ? result.text.trim() : '',
    byRule: written && result?.writtenBy === 'rule',
    reason: known ? (result?.reason ?? null) : null,
    notIncluded: written && result ? (result.notIncluded ?? []) : [],
    missing: result?.missing ?? [],
    sources: written && result ? (result.sources ?? []) : [],
    cautions: written && result ? (result.cautions ?? []) : [],
    predicted: written && !!result?.predicted,
    accepted: false,
  };
}
