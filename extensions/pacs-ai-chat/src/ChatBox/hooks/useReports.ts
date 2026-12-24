import { useCallback, useEffect, useRef, useState } from 'react';
import i18n from 'i18next';
import reportTemplatesRepository from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import type { ReportTemplateError } from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { chatLanguageFor } from '@pacs-ai/extension-core/src/service/appLanguage';
import type { ReportEdits } from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import type {
  FilledReport,
  ReportAnswer,
  ReportLanguage,
  ReportTemplate,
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
  /** Key of the ReportTemplates strings. */
  error?: string;
  answers: Record<string, ReportAnswer>;
  report?: FilledReport;
  edits: ReportEdits;
  confirmed: boolean;
}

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

/** The answers of one question card: a question left empty counts as skipped. */
export function toAnswers(
  report: FilledReport,
  language: ReportLanguage,
  responses: Record<string, QuestionResponse> | null
): Record<string, ReportAnswer> {
  return Object.fromEntries(
    report.pending.map(question => {
      const response = responses?.[question.id];
      const other = response?.other?.replace(/\s+/g, ' ').trim();
      const chosen = question.options.find(
        option => optionLabel(option.label, language) === response?.selected[0]
      );
      if (other) {
        return [question.id, { text: other }];
      }
      return [question.id, chosen ? { option: chosen.id } : { skipped: true as const }];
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

  const update = useCallback((id: string, change: Partial<ReportState>) => {
    if (mounted.current) {
      setReports(all => (all[id] ? { ...all, [id]: { ...all[id], ...change } } : all));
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
        update(
          state.id,
          same ? { status: 'ready', report } : { status: 'error', error: 'ErrorNetwork' }
        );
      } catch (error: unknown) {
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
        edits: {},
        confirmed: false,
      };
      setReports(all => ({ ...all, [state.id]: state }));
      void fill(state);
      return state.id;
    },
    [fill, getStudyInstanceUID]
  );

  const answer = useCallback(
    (state: ReportState, responses: Record<string, QuestionResponse> | null) => {
      if (state.report) {
        void fill({
          ...state,
          answers: { ...state.answers, ...toAnswers(state.report, state.language, responses) },
        });
      }
    },
    [fill]
  );

  return { reports, start, answer, retry: fill, update };
}
