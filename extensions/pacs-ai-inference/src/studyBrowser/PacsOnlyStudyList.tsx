import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatViewerDay } from '@pacs-ai/extension-core/src/utils/viewerDate';
import {
  pacsRetrieveFailureOf,
  pacsRetrieveFailureText,
  type PacsRetrieveTranslate,
} from '../studyRefresh/pacsRetrieveFailure';
import type { PacsRetrievalState, PacsStudy } from './pacsStudies';

export interface PacsOnlyStudyListProps {
  studies: readonly PacsStudy[];
  retrievals: ReadonlyMap<string, PacsRetrievalState>;
  onRetrieve: (studyInstanceUID: string) => void;
}

/**
 * The patient's exams that are only on the PACS (their images left the local
 * store, or never came): listed below the local studies; one click retrieves.
 */
export function PacsOnlyStudyList({ studies, retrievals, onRetrieve }: PacsOnlyStudyListProps) {
  const { t } = useTranslation('AIModelButton');
  if (!studies.length) {
    return null;
  }
  return (
    <section
      className="mt-1 flex flex-col gap-1 px-1 pb-2"
      aria-label={t('PacsOnlyTitle')}
      data-testid="pacs-only-studies"
    >
      <div className="flex items-center gap-1.5 px-2 pt-2 text-[11px] font-semibold uppercase tracking-wide text-[#A9B0A8]">
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6 9a4.5 4.5 0 0 0 1 9z" />
        </svg>
        {t('PacsOnlyTitle')} ({studies.length})
      </div>
      {studies.map(study => {
        const state = retrievals.get(study.studyInstanceUid);
        const retrieving = state?.phase === 'retrieving';
        const failed = state?.phase === 'failed';
        const mods = study.modalities.replace(/\\/g, '/');
        // Stays until the retry starts.
        const failure = failed
          ? pacsRetrieveFailureText(
              pacsRetrieveFailureOf(state?.failure),
              t as PacsRetrieveTranslate
            )
          : null;
        return (
          <button
            key={study.studyInstanceUid}
            type="button"
            disabled={retrieving}
            onClick={() => onRetrieve(study.studyInstanceUid)}
            onDoubleClick={() => onRetrieve(study.studyInstanceUid)}
            className="flex w-full items-center gap-2 rounded-md border border-dashed border-[#3A4140] bg-[#181C1D] px-2.5 py-2 text-left text-white hover:border-[#C8F03C] disabled:cursor-progress"
            data-testid="pacs-only-study"
            title={failure ? failure.title : t('PacsOnlyRetrieveHint')}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12px] font-semibold">
                {formatViewerDay(study.rawDate)}
                <span className="ml-1.5 font-normal text-[#A9B0A8]">{mods}</span>
              </span>
              <span className="block truncate text-[11px] text-[#A9B0A8]">
                {study.description || t('PacsOnlyNoDescription')}
              </span>
              {failure && (
                <span
                  role="alert"
                  className="mt-1 block whitespace-normal text-[11px] leading-snug text-[#FFB4AB]"
                  data-testid="pacs-only-study-failure"
                >
                  {failure.message}
                </span>
              )}
              {retrieving && (
                <span
                  className="mt-1 block h-1 overflow-hidden rounded bg-[#2C3B52]"
                  aria-hidden="true"
                >
                  <span
                    className="block h-full rounded bg-[#6EA8FF] transition-all"
                    style={{ width: `${Math.max(8, state?.progress ?? 0)}%` }}
                  />
                </span>
              )}
            </span>
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                failed
                  ? 'bg-[#4A1F1F] text-[#FFB4AB]'
                  : retrieving
                    ? 'text-[#B8CCEA]'
                    : 'bg-[#2B3B12] text-[#C8F03C]'
              }`}
              data-testid="pacs-only-study-action"
            >
              {failed
                ? t('PacsOnlyRetry')
                : retrieving
                  ? state && state.total
                    ? t('PacsOnlyRetrievingCount', { done: state.completed, total: state.total })
                    : t('PacsOnlyRetrieving')
                  : t('PacsOnlyRetrieve')}
            </span>
          </button>
        );
      })}
    </section>
  );
}

export default PacsOnlyStudyList;
