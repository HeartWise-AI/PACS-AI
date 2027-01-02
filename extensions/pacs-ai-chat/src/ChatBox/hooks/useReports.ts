import { useCallback, useEffect, useRef, useState } from 'react';
import i18n from 'i18next';
import reportTemplatesRepository from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import type { ReportTemplateError } from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { chatLanguageFor } from '@pacs-ai/extension-core/src/service/appLanguage';
import {
  carryReport,
  sentenceKey,
  type ReportEdits,
} from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import {
  aiStateIn,
  generating,
  replacesTheirs,
  withAllSeen,
  withoutNewText,
  withNewTextUnused,
  withoutOldRefusals,
  withAiResult,
  withAiState,
  type AiFields,
} from '@pacs-ai/extension-core/src/reportTemplates/aiFields';
import { reportTemplateAiFieldsEnabled } from '@pacs-ai/extension-core/src/reportTemplates/flag';
import type {
  AiFieldResult,
  FilledReport,
  ReportAnswer,
  ReportLanguage,
  ReportTemplate,
  TemplateOption,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import type { QuestionResponse } from '../utils/questionCard';

/**
 * Reports made from a dot phrase. They live in this browser only: the chat backend
 * neither receives the phrase nor the report, and nothing is written to the exam.
 */
export interface ReportState {
  id: string;
  templateId: string;
  dotPhrase: string;
  /** The exam open when the phrase was chosen; it does not follow the viewer. */
  studyInstanceUID: string | null;
  language: ReportLanguage;
  status: 'loading' | 'ready' | 'error';
  /**
   * Key of the ReportTemplates strings. With `ready`: the server refused the last answers, and
   * the report on screen is the one before them.
   */
  error?: string;
  answers: Record<string, ReportAnswer>;
  /** The answers `report` was filled with. */
  filledWith?: Record<string, ReportAnswer>;
  /** Questions the user went past without an answer: they are not asked again by themselves. */
  left: string[];
  report?: FilledReport;
  /** The edits are as typed, not yet tidied. Kept here: closing the chat unmounts the card. */
  editing: boolean;
  edits: ReportEdits;
  /**
   * The lines whose words the user wrote before the results or the template changed: each one is
   * kept or replaced by the user before the report is confirmed.
   */
  held?: string[];
  confirmed: boolean;
  /** The AI fields of the report, by field id and by language. */
  ai: AiFields;
  /**
   * The lines of AI fields typed in since Edit. Kept here, not in the card: closing the chat
   * while editing unmounts the card, and Done must still know them.
   */
  typedAi?: string[];
  /** The words of the user when they opened the editor. */
  editedFrom?: ReportEdits;
  /**
   * The exam has other results than the report on screen: the service said so when it was asked
   * for a field. It is of the whole report, in both languages and whatever the user wrote, until
   * the report is filled again.
   */
  outOfDate?: boolean;
}

/** The questions are on screen, not the report. */
export const asksQuestions = ({ report, left }: ReportState): boolean =>
  !!report?.pending.some(question => !left.includes(question.id));

/** The basis of the line of an AI field in the report on screen. */
export const aiBasisOf = (report: FilledReport | undefined, fieldId: string): string =>
  report?.sections
    .flatMap(section => section.sentences)
    .find(sentence => sentence.state === 'ai_field' && sentence.aiField === fieldId)?.aiBasis ?? '';

/** The key of the line of an AI field. */
const aiKeyOf = (report: FilledReport | undefined, fieldId: string): string | undefined =>
  report?.sections.flatMap(section =>
    section.sentences
      .filter(sentence => sentence.state === 'ai_field' && sentence.aiField === fieldId)
      .map(sentence => sentenceKey(section.id, sentence))
  )[0];

/** What the user wrote in the line of an AI field: empty when they took it out. */
const wordsOfUser = ({ report, edits }: ReportState, fieldId: string): string | undefined =>
  edits[aiKeyOf(report, fieldId) ?? ''];

/**
 * The server read the answers and refused them: the template is not the one the report was
 * begun with. Asking again would be refused again.
 */
const isRefused = (error: ReportTemplateError): boolean =>
  error?.errorCode === 'REPORT_TEMPLATE_INVALID' || error?.status === 400 || error?.status === 422;

export const renderErrorKey = (error: ReportTemplateError): string => {
  switch (error?.status) {
    case 403:
      return 'ErrorForbidden';
    case 404:
      return 'ErrorNotFound';
    case 503:
      return 'ErrorUnavailable';
    default:
      return 'ErrorNetwork';
  }
};

/** The answers of one question card, whose choices are named by their option ids. A question left empty is skipped only when the user says so. */
export function toAnswers(
  report: FilledReport,
  responses: Record<string, QuestionResponse>,
  skipRest: boolean
): Record<string, ReportAnswer> {
  return Object.fromEntries(
    report.pending.flatMap<[string, ReportAnswer]>(question => {
      const response = responses[question.id];
      const other = response?.other?.replace(/\s+/g, ' ').trim();
      const isChosen = (option: TemplateOption) => !!response?.selected.includes(option.id);
      if (question.multiple) {
        const options = question.options.filter(isChosen).map(option => option.id);
        if (options.length) {
          return [[question.id, { options, ...(other ? { text: other } : {}) }]];
        }
      }
      const chosen = question.options.find(isChosen);
      if (other) {
        return [[question.id, { text: other }]];
      }
      if (chosen) {
        return [[question.id, { option: chosen.id }]];
      }
      return skipRest ? [[question.id, { skipped: true }]] : [];
    })
  );
}

export const optionLabel = (label: { fr: string; en: string }, language: ReportLanguage): string =>
  (label[language] || label.fr || label.en).trim();

export function useReports(getStudyInstanceUID: () => string | null) {
  const [reports, setReports] = useState<Record<string, ReportState>>({});
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** `seen`: the report the user decided on. The decision is not one on a report that changed since. */
  const update = useCallback((id: string, change: Partial<ReportState>, seen?: ReportState) => {
    if (mounted.current) {
      setReports(all =>
        all[id] && (!seen || all[id] === seen) ? { ...all, [id]: { ...all[id], ...change } } : all
      );
    }
  }, []);

  const fill = useCallback(
    async (state: ReportState) => {
      if (!state.studyInstanceUID) {
        return;
      }
      update(state.id, { status: 'loading', answers: state.answers, error: undefined });
      try {
        const report = await reportTemplatesRepository.Render(
          state.templateId,
          state.studyInstanceUID,
          state.answers
        );
        const same = !!report && report.studyInstanceUID === state.studyInstanceUID;
        if (!same) {
          update(state.id, { status: 'error', error: 'ErrorNetwork' });
          return;
        }
        if (!mounted.current) {
          return;
        }
        // From the report of now, not of when the filling started: a text of the model or words of
        // the user may have come in between.
        setReports(all => {
          const current = all[state.id];
          const carried = current?.report
            ? carryReport(current.report, report, current.edits, current.held)
            : { report };
          return current
            ? {
                ...all,
                [state.id]: {
                  ...current,
                  status: 'ready',
                  ...carried,
                  // Words typed before these results are words of before, in an open editor too.
                  editedFrom:
                    current.editing && 'edits' in carried ? carried.edits : current.editedFrom,
                  ai: current.report
                    ? withoutOldRefusals(current.ai, field => aiBasisOf(report, field))
                    : current.ai,
                  filledWith: state.answers,
                  confirmed: false,
                  outOfDate: false,
                },
              }
            : all;
        });
      } catch (error: unknown) {
        const { status } = (error ?? {}) as ReportTemplateError;
        const refused = isRefused(error as ReportTemplateError);
        if (state.report && (refused || status === 403 || status === 404)) {
          // Trying again would be refused again: the answers are not those of the template of now,
          // or it is gone or no longer shared. The draft stays, with the words of the user and the
          // answers it was made from.
          const left = state.report.pending.map(question => question.id);
          if (mounted.current) {
            setReports(all =>
              all[state.id]
                ? {
                    ...all,
                    [state.id]: {
                      ...all[state.id],
                      status: 'ready',
                      error: refused
                        ? 'ErrorTemplateChanged'
                        : renderErrorKey(error as ReportTemplateError),
                      answers: state.filledWith ?? {},
                      left,
                      ai: withAllSeen(all[state.id].ai),
                    },
                  }
                : all
            );
          }
          return;
        }
        update(state.id, { status: 'error', error: renderErrorKey(error as ReportTemplateError) });
      }
    },
    [update]
  );

  /** Starts a report and returns its id. */
  const start = useCallback(
    (template: ReportTemplate): string => {
      const studyInstanceUID = getStudyInstanceUID();
      const app = chatLanguageFor(i18n.language);
      const state: ReportState = {
        id: `report-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        templateId: template.id,
        dotPhrase: template.dotPhrase,
        studyInstanceUID,
        language: template.languages.includes(app) ? app : (template.languages[0] ?? app),
        status: studyInstanceUID ? 'loading' : 'error',
        error: studyInstanceUID ? undefined : 'NoStudy',
        answers: {},
        left: [],
        editing: false,
        edits: {},
        confirmed: false,
        ai: {},
      };
      setReports(all => ({ ...all, [state.id]: state }));
      void fill(state);
      return state.id;
    },
    [fill, getStudyInstanceUID]
  );

  const answer = useCallback(
    (state: ReportState, responses: Record<string, QuestionResponse>, skipRest: boolean) => {
      if (state.report) {
        const given = toAnswers(state.report, responses, skipRest);
        update(state.id, {
          left: state.report.pending.map(question => question.id).filter(id => !given[id]),
        });
        void fill({ ...state, answers: { ...state.answers, ...given } });
      }
    },
    [fill, update]
  );

  const requests = useRef(0);
  /**
   * Asks for the text of one AI field, in the language of the report. The caller decides
   * whether a text of the user may be replaced: the text leaves the line when the new one is
   * there, not before, and only in the report they agreed for: on screen and not in the
   * editor, in that language, a draft, up to date, with that same text. Otherwise it stays, and the new one is not used. Asking makes the report a draft again; the
   * answer does not: a late answer, or one under words the user wrote meanwhile, changes
   * nothing of what was confirmed. Except an answer that says that the report on screen is old:
   * then all of it is.
   */
  const generate = useCallback(async (state: ReportState, fieldId: string) => {
    if (!reportTemplateAiFieldsEnabled() || !state.studyInstanceUID || !mounted.current) {
      return;
    }
    const request = ++requests.current;
    const { language, studyInstanceUID, templateId, id } = state;
    // The text is asked for the report on screen, and belongs to it.
    const basis = aiBasisOf(state.report, fieldId);
    setReports(all => {
      if (!all[id]) {
        return all;
      }
      const now = aiStateIn(all[id].ai, fieldId, language);
      const replaces = wordsOfUser(all[id], fieldId);
      // A text the user accepted, or changed, is theirs: only a new text takes its place.
      const isTheirs = now?.status === 'written' && (now.accepted || replaces !== undefined);
      const asked = {
        ...generating(request, basis),
        replaces,
        before: isTheirs ? { ...now, failed: undefined } : now?.before,
      };
      return {
        ...all,
        [id]: {
          ...all[id],
          ai: withAiState(all[id].ai, fieldId, language, asked),
          confirmed: false,
        },
      };
    });
    const result = await reportTemplatesRepository
      .GenerateAiField(templateId, fieldId, studyInstanceUID, language, basis, state.answers)
      .then(
        answer => (answer?.field === fieldId && answer.language === language ? answer : null),
        // Too many requests is a state the user can wait out; any other failure is not.
        (error: ReportTemplateError): AiFieldResult | null =>
          error?.status === 429
            ? { field: fieldId, language, state: 'limited', text: '', missing: [], sources: [] }
            : null
      );
    if (!mounted.current) {
      return;
    }
    setReports(all => {
      const current = all[id] && aiStateIn(all[id].ai, fieldId, language);
      const next = withAiResult(current, request, result);
      if (!current || !next || next === current) {
        return all;
      }
      const isWritten = next.status === 'written';
      const typed = wordsOfUser(all[id], fieldId);
      const isNewBasis = aiBasisOf(all[id].report, fieldId) !== basis;
      const isUnchanged =
        !isNewBasis &&
        all[id].status === 'ready' &&
        !asksQuestions(all[id]) &&
        !all[id].confirmed &&
        !all[id].outOfDate &&
        all[id].language === language &&
        typed === current.replaces;
      const isAsAgreed = isUnchanged && !all[id].editing;
      const theirs = replacesTheirs(current);
      if (isNewBasis || (isWritten && (theirs ? !isAsAgreed : typed !== undefined))) {
        // Asked for a report that was filled again since: it says nothing of this one, that may
        // be confirmed by now. The field stays empty. Or the user wrote the line meanwhile: the
        // text was never shown, and its models are not behind the words of the user.
        return {
          ...all,
          [id]: {
            ...all[id],
            ai: withAiState(
              all[id].ai,
              fieldId,
              language,
              withNewTextUnused(current, isUnchanged ? 'not_used_editing' : 'not_used')
            ),
          },
        };
      }
      if (isWritten && !theirs && all[id].editing) {
        // It would come into the editor under the hands of the user, and leave it as their words.
        const unused = {
          ...current,
          status: 'unavailable',
          failed: { status: 'not_used' },
        } as const;
        return {
          ...all,
          [id]: { ...all[id], ai: withAiState(all[id].ai, fieldId, language, unused) },
        };
      }
      const old = next.status === 'out_of_date';
      // The new text takes the line: the words that the user agreed to replace leave it now.
      const key = isWritten ? aiKeyOf(all[id].report, fieldId) : undefined;
      const { [key ?? '']: _replaced, ...edits } = all[id].edits;
      const answered = isWritten
        ? { ...next, before: undefined, replaces: undefined }
        : withoutNewText(current, { ...next, before: undefined, replaces: undefined });
      return {
        ...all,
        [id]: {
          ...all[id],
          edits,
          held: all[id].held?.filter(line => line !== key),
          ai: withAiState(all[id].ai, fieldId, language, {
            ...answered,
            // The text of the user that is there again is one they have seen.
            whileFilling: all[id].status !== 'ready' && !theirs,
          }),
          ...(old ? { outOfDate: true, confirmed: false } : {}),
        },
      };
    });
  }, []);

  return { reports, start, answer, retry: fill, update, generate };
}
