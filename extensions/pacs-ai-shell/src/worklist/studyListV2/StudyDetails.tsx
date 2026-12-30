import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createModelExecutionResultSelection,
  StudyProcessingAttention,
  StudyProcessingRunHistoryPanel,
  StudyReprocessAction,
  useStudyProcessing,
  type StudyProcessingRunHistoryPanelProps,
} from '@pacs-ai/extension-inference/src/studyProcessing';
import type { ModelExecutionResultSelection } from '@pacs-ai/extension-inference/src/studyProcessing/executionResultQuery';
import {
  isProvisional,
  PROVISIONAL_NAMESPACE,
  provisionalText,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import type { HeadlineLine, StudyHeadline } from '@pacs-ai/extension-core/src/studyList/headlines';
import type {
  ProcessingRun,
  StudyProcessingSummary,
} from '@pacs-ai/extension-core/src/studyProcessing/types';
import { RUN_STATUS_LABELS } from '@pacs-ai/extension-core/src/runStatus';
import { formatViewerDate, shortDayOptions } from '@pacs-ai/extension-core/src/utils/viewerDate';
import { newestRun, type NewerRunState } from './newerRun';
import { headlineIn } from './StudyTable';

const LINE =
  'grid min-h-10 grid-cols-[172px_minmax(0,1fr)_minmax(120px,190px)_56px] items-center gap-x-4 border-b border-white/10 py-1.5 text-[14px] last:border-b-0';
const OUTLINED =
  'h-9 rounded-md border border-white/30 px-3 text-[14px] font-medium text-white hover:border-white/60 disabled:cursor-not-allowed disabled:border-white/15 disabled:text-white/35';
const PLAIN =
  'h-9 rounded-md px-2 text-[14px] font-medium text-white hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

const NEWER_RUN: Record<NewerRunState, { key: string; defaultValue: string }> = {
  failed: { key: 'StudyNewerRunFailed', defaultValue: 'A more recent run failed' },
  partly_failed: {
    key: 'StudyNewerRunPartlyFailed',
    defaultValue: 'A more recent run failed in part',
  },
  running: { key: 'StudyNewerRunRunning', defaultValue: 'A more recent run is in progress' },
  cancelled: { key: 'StudyNewerRunCancelled', defaultValue: 'A more recent run was cancelled' },
  provisional: {
    key: 'StudyNewerRunProvisional',
    defaultValue: 'A more recent run is provisional',
  },
  no_result: {
    key: 'StudyNewerRunNoResult',
    defaultValue: 'A more recent run gave no result',
  },
  other: { key: 'StudyNewerRunOther', defaultValue: 'There is a more recent run' },
  ended: { key: 'StudyNewerRunEnded', defaultValue: 'A more recent run has ended' },
};

/** The stored result of a line, as the run history would open it when it is loaded. */
export function selectionOfLine(
  studyInstanceUID: string,
  line: HeadlineLine,
  runs: readonly ProcessingRun[],
  summary: StudyProcessingSummary | null | undefined
): ModelExecutionResultSelection | null {
  const run = runs.find(({ id }) => id === line.runId);
  const execution = run?.modelExecutions.find(({ id }) => id === line.executionId);
  if (run && execution) {
    return createModelExecutionResultSelection(run, execution);
  }
  if (!line.runId || !line.executionId || !line.modelName) {
    return null;
  }
  return {
    studyInstanceUID,
    runId: line.runId,
    executionId: line.executionId,
    modelName: line.modelName,
    modelVersion: line.modelVersion,
    status: 'completed',
    ...(summary?.runId === line.runId && summary.examCoverage
      ? { examCoverage: summary.examCoverage }
      : {}),
  };
}

export interface StudyDetailsProps
  extends Pick<
    StudyProcessingRunHistoryPanelProps,
    | 'studyInstanceUID'
    | 'canReprocessStudy'
    | 'reprocessingDisabled'
    | 'refreshVisibleStudySnapshot'
    | 'runHistoryTransport'
  > {
  /** Undefined while the server is asked; null when there is nothing, or no such route. */
  headline: StudyHeadline | null | undefined;
  /** The server could not read the results: what asks for them again. */
  onRetryHeadline?: () => void;
  showProcessing: boolean;
  /** Also says whether results can be opened, as in today's list. */
  showRunHistory: boolean;
  onOpenResult: (selection: ModelExecutionResultSelection, trigger: HTMLButtonElement) => void;
  onOpenViewer: () => void;
  onOpenSegmentation: () => void;
  openViewerTourId?: string;
  /** Position and width: in view when the table is scrolled sideways. */
  className: string;
}

/**
 * An opened study: a line per result, then what can be done with the exam. Without lines, the
 * runs of today's list are in their place.
 */
export function StudyDetails({
  studyInstanceUID,
  headline,
  onRetryHeadline,
  showProcessing,
  showRunHistory,
  canReprocessStudy = false,
  reprocessingDisabled,
  refreshVisibleStudySnapshot,
  runHistoryTransport,
  onOpenResult,
  onOpenViewer,
  onOpenSegmentation,
  openViewerTourId,
  className,
}: StudyDetailsProps) {
  const { t, i18n } = useTranslation('StudyList');
  const { t: tProvisional } = useTranslation(PROVISIONAL_NAMESPACE);
  const { getRunHistoryEntry, getStudySummary } = useStudyProcessing();
  const [runsToggled, setRunsToggled] = useState(false);
  const summary = getStudySummary(studyInstanceUID);
  const { history } = getRunHistoryEntry(studyInstanceUID);
  const runs = history?.runs ?? [];
  const lines = headline?.lines ?? [];
  const hasRuns = showProcessing && showRunHistory;
  const details = useRef<HTMLDivElement>(null);
  const loading = headline === undefined && !onRetryHeadline;
  const runsFold = loading || lines.length > 0;
  const runsShown = !runsFold || runsToggled;
  const runsId = `study-runs-${studyInstanceUID}`;

  // The one run that all lines come from: what is said of it is said of the lines.
  const [runId] = new Set(lines.map(line => line.runId));
  const run = lines.every(line => line.runId === runId)
    ? runs.find(({ id }) => id === runId)
    : null;
  // Not before the runs are there, for who may see them: they say when the results were read.
  const {
    failedModels,
    newer,
    isProvisional: isNewestProvisional,
  } = history || !hasRuns
    ? newestRun(lines, runs, summary)
    : { failedModels: [], newer: null, isProvisional: false };
  // Also beside results of an earlier run: the exam may still be arriving.
  const provisional = !lines.length
    ? null
    : isProvisional(summary)
      ? provisionalText(tProvisional, summary)
      : isNewestProvisional || headline?.provisional
        ? provisionalText(tProvisional, { examCoverage: { kind: 'partial' } })
        : null;

  const newerRunText = () => {
    const { key, defaultValue } = NEWER_RUN[newer.state];
    const said = t(key, { defaultValue });
    if (!newer.since) {
      return `${said}.`;
    }
    const options = {
      run: said,
      date: formatViewerDate(newer.since, shortDayOptions(newer.since)),
      time: formatViewerDate(newer.since, { hour: '2-digit', minute: '2-digit' }),
    };
    return newer.some
      ? t('StudyNewerRunSomeResults', {
          ...options,
          defaultValue: '{{run}}; some results are from {{date}}, {{time}}.',
        })
      : t('StudyNewerRunResults', {
          ...options,
          defaultValue: '{{run}}; results from {{date}}, {{time}}.',
        });
  };

  const readOn = () => {
    const date = run?.completedAt ? new Date(run.completedAt) : null;
    if (!run || !date || Number.isNaN(date.getTime()) || run.trigger === 'LEGACY_IMPORT') {
      return null;
    }
    const when = {
      date: formatViewerDate(date, shortDayOptions(date)),
      time: formatViewerDate(date, { hour: '2-digit', minute: '2-digit' }),
    };
    return run.trigger === 'AUTO'
      ? t('StudyResultsReadAutomatically', {
          ...when,
          defaultValue: 'Read automatically on {{date}} at {{time}}.',
        })
      : t('StudyResultsReadOnRequest', {
          ...when,
          defaultValue: 'Read on request on {{date}} at {{time}}.',
        });
  };

  return (
    <div
      ref={details}
      tabIndex={-1}
      className={`pb-4 pr-3 focus:outline-none ${className}`}
      data-testid="study-details"
    >
      {showProcessing && <StudyProcessingAttention studyInstanceUID={studyInstanceUID} />}
      {loading && (
        <p
          className="py-2 text-[14px] text-white/60"
          role="status"
        >
          {t('StudyResultsLoading', { defaultValue: 'Loading results…' })}
        </p>
      )}
      {onRetryHeadline && (
        <p className="py-2 text-[14px] text-white/60">
          {t('StudyResultsNotLoaded', { defaultValue: 'Not loaded' })}
          <button
            type="button"
            className="focus-visible:ring-primary hover:text-primary ml-3 rounded text-white underline underline-offset-2 focus:outline-none focus-visible:ring-2"
            onClick={() => {
              // The button goes away: the focus stays in the opened study.
              details.current?.focus({ preventScroll: true });
              onRetryHeadline();
            }}
          >
            {t('StudyResultsRetry', { defaultValue: 'Try again' })}
          </button>
        </p>
      )}
      {provisional && <p className="pb-1 text-[13px] text-[#facc15]">{provisional}</p>}
      {newer && (
        <p
          className="pb-1 text-[13px] text-[#facc15]"
          data-testid="study-newer-run"
        >
          {newerRunText()}
        </p>
      )}
      {(lines.length > 0 || (runsFold && failedModels.length > 0)) && (
        <ul data-testid="study-result-lines">
          {lines.map((line, index) => {
            const topic = headlineIn(line.topic, i18n.language);
            const selection = hasRuns
              ? selectionOfLine(studyInstanceUID, line, runs, summary)
              : null;
            const model = [line.modelName, line.modelVersion].filter(Boolean).join(' ');
            return (
              <li
                key={`${line.executionId}-${index}`}
                className={LINE}
              >
                <span className="font-medium text-white">{topic}</span>
                <span className="text-white/90">{headlineIn(line.text, i18n.language)}</span>
                <span
                  className="truncate text-[13px] text-white/60"
                  title={model}
                >
                  {model}
                </span>
                {selection && (
                  <button
                    type="button"
                    className="focus-visible:ring-primary hover:text-primary justify-self-end rounded text-white underline underline-offset-2 focus:outline-none focus-visible:ring-2"
                    onClick={event => onOpenResult(selection, event.currentTarget)}
                  >
                    {t('StudyResultOpen', { defaultValue: 'Open' })}
                    <span className="sr-only"> {topic}</span>
                  </button>
                )}
              </li>
            );
          })}
          {failedModels.map(execution => (
            <li
              key={execution.id}
              className={LINE}
            >
              <span
                className="truncate font-medium text-white"
                title={execution.modelName}
              >
                {execution.modelName}
              </span>
              <span className="text-[#f87171]">
                {t(RUN_STATUS_LABELS.failed.key, {
                  defaultValue: RUN_STATUS_LABELS.failed.defaultValue,
                })}
              </span>
              <span className="truncate text-[13px] text-white/60">{execution.modelVersion}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-3">
        <span
          className="inline-flex"
          data-tour-id={openViewerTourId}
        >
          <button
            type="button"
            className="bg-primary focus-visible:ring-primary h-9 rounded-md px-3 text-[14px] font-medium text-black hover:brightness-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[#151815]"
            title={t('BasicViewer')}
            onClick={onOpenViewer}
          >
            {t('StudyOpenExam', { defaultValue: 'Open the exam' })}
          </button>
        </span>
        <button
          type="button"
          className={OUTLINED}
          title={t('Tools')}
          onClick={onOpenSegmentation}
        >
          {t('Segmentation')}
        </button>
        {hasRuns && (
          <StudyReprocessAction
            studyInstanceUID={studyInstanceUID}
            authorized={canReprocessStudy}
            disabled={reprocessingDisabled}
            refreshVisibleStudySnapshot={refreshVisibleStudySnapshot}
            runHistoryTransport={runHistoryTransport}
            label={t('StudyRunModelsAgain', { defaultValue: 'Run the models again' })}
            buttonClassName={OUTLINED}
          />
        )}
        {hasRuns && runsFold && (
          <button
            type="button"
            className={PLAIN}
            aria-expanded={runsShown}
            aria-controls={runsId}
            onClick={() => setRunsToggled(shown => !shown)}
          >
            {runs.length > 1
              ? t('ProcessingEarlierRuns', {
                  count: runs.length - 1,
                  defaultValue: 'Earlier runs ({{count}})',
                })
              : t('StudyRunDetails', { defaultValue: 'Run details' })}
          </button>
        )}
        {lines.length > 0 && (
          <span className="ml-auto text-[13px] text-white/60">
            {[
              readOn(),
              t('StudyResultsCaution', {
                defaultValue: 'AI results, to be confirmed on the images.',
              }),
            ]
              .filter(Boolean)
              .join(' ')}
          </span>
        )}
      </div>
      {/* Also when folded away: it loads the runs, and again when a newer one has ended. */}
      {hasRuns && (
        <div
          id={runsId}
          hidden={!runsShown}
          className="pt-4"
        >
          <StudyProcessingRunHistoryPanel
            studyInstanceUID={studyInstanceUID}
            runHistoryTransport={runHistoryTransport}
            refreshVisibleStudySnapshot={refreshVisibleStudySnapshot}
            onSelectExecutionResult={onOpenResult}
            showEarlierRuns={runsFold}
          />
        </div>
      )}
    </div>
  );
}

export default StudyDetails;
