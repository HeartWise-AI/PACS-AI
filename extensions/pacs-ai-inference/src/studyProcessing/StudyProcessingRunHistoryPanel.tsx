import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  KnownProcessingAttentionReasonCode,
  ModelExecution,
  ProcessingRun,
} from '@pacs-ai/extension-core/src/studyProcessing/types';
import { useStudyProcessing } from '@pacs-ai/extension-core/src/studyProcessing/StudyProcessingProvider';
import type { StudyProcessingRunHistoryTransport } from '@pacs-ai/extension-core/src/studyProcessing/runHistoryTransport';
import {
  createRunHistorySynchronizationCoordinator,
  getRunHistorySynchronizationTarget,
} from './runHistorySynchronization';
import {
  RUN_STATUS_LABELS,
  runStatus,
  runStatusFromExecution,
} from '@pacs-ai/extension-core/src/runStatus';
import { getRunStatusPresentation, type StudyProcessingStatusTone } from './statusPresentation';
import { StudyReprocessAction } from './StudyReprocessAction';
import type { ModelExecutionResultSelection } from './executionResultQuery';
import { createModelExecutionResultSelection } from './executionResultSelection';
import { skipReasonKey } from '@pacs-ai/extension-core/src/utils/runEndReason';
import { formatViewerDate } from '@pacs-ai/extension-core/src/utils/viewerDate';
import {
  isProvisional,
  PROVISIONAL_NAMESPACE,
  provisionalText,
  provisionalWord,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';

// What a stored code looks like: a new one is shown as is, any other text is not.
const CODE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;

function readCode(stored: string | null | undefined): string | null {
  const code = stored?.trim().toUpperCase() ?? '';
  return code.length <= 64 && CODE.test(code) ? code : null;
}

/** Why a model was skipped, by its code. The stored message is never shown. */
function skipText(
  execution: ModelExecution,
  t: (key: string, options: { defaultValue: string }) => string
): string {
  const key = skipReasonKey(execution.skipReason?.code, execution.modelName);
  return key
    ? t(`AiPredictions:${key}`, { defaultValue: key })
    : t('ProcessingModelSkipped', { defaultValue: 'Model was skipped' });
}

const executionToneClassNames: Record<ModelExecution['status'], string> = {
  pending: 'text-[#c3c9c3]',
  queued: 'text-[#c3c9c3]',
  running: 'text-[#60a5fa]',
  completed: 'text-[#4ade80]',
  failed: 'text-[#f87171]',
  skipped: 'text-[#facc15]',
  cancelled: 'text-[#b2bac2]',
};

const attentionReasonPresentations: Record<
  KnownProcessingAttentionReasonCode,
  { key: string; label: string }
> = {
  DISPATCH_FAILED: {
    key: 'ProcessingAttentionReason.DISPATCH_FAILED',
    label: 'Model dispatch failed',
  },
  EXPECTED_JOB_MISSING: {
    key: 'ProcessingAttentionReason.EXPECTED_JOB_MISSING',
    label: 'An expected model job is missing',
  },
  PENDING_STALE: {
    key: 'ProcessingAttentionReason.PENDING_STALE',
    label: 'A model has remained pending too long',
  },
  QUEUE_STALE: {
    key: 'ProcessingAttentionReason.QUEUE_STALE',
    label: 'A model has remained queued too long',
  },
  PROCESSING_STALE: {
    key: 'ProcessingAttentionReason.PROCESSING_STALE',
    label: 'Model processing appears stalled',
  },
  CALLBACK_DEAD_LETTERED: {
    key: 'ProcessingAttentionReason.CALLBACK_DEAD_LETTERED',
    label: 'A model callback could not be delivered',
  },
  STUDY_SERVICE_JOB_MISSING: {
    key: 'ProcessingAttentionReason.STUDY_SERVICE_JOB_MISSING',
    label: 'The study-service job is missing',
  },
  STATE_CONFLICT: {
    key: 'ProcessingAttentionReason.STATE_CONFLICT',
    label: 'Conflicting processing states were detected',
  },
  RECONCILIATION_FAILED: {
    key: 'ProcessingAttentionReason.RECONCILIATION_FAILED',
    label: 'Processing state reconciliation failed',
  },
  EMPTY_MODEL_PLAN: {
    key: 'ProcessingAttentionReason.EMPTY_MODEL_PLAN',
    label: 'No models were selected for this study',
  },
};

function formatTimestamp(timestamp: string | null): string {
  if (!timestamp) {
    return '—';
  }

  return (
    formatViewerDate(timestamp, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) || '—'
  );
}

function formatDateTime(timestamp: string | null): string {
  return formatViewerDate(timestamp) || '—';
}

function formatDuration(startedAt: string | null, completedAt: string | null): string {
  if (!startedAt || !completedAt) {
    return '—';
  }

  const durationSeconds = Math.max(
    0,
    Math.round((Date.parse(completedAt) - Date.parse(startedAt)) / 1000)
  );
  if (durationSeconds < 60) {
    return `${durationSeconds} s`;
  }

  const minutes = Math.floor(durationSeconds / 60);
  return `${minutes} m ${durationSeconds % 60} s`;
}

/**
 * True for an execution whose result was made while the exam was still arriving. Only an
 * execution that has a result (completed) can be provisional: one that waits, runs, failed,
 * was skipped or cancelled has nothing to qualify. Read on the execution itself, never by
 * the name of its model.
 */
export function isProvisionalExecution(execution: ModelExecution): boolean {
  return execution.status === 'completed' && isProvisional(execution);
}

/**
 * True for a run that ended well and has a provisional result: its header is never the green
 * "Completed" of a run on the whole exam, also when its models are folded away.
 */
export function isProvisionalRun(run: ProcessingRun): boolean {
  const status = run.trigger === 'LEGACY_IMPORT' ? null : runStatus(run);
  return (
    (status === 'done' || status === 'done_with_skips') &&
    (run.modelExecutions.some(isProvisionalExecution) || isProvisional(run))
  );
}

function runLabel(run: ProcessingRun): { key: string; label: string } {
  if (run.trigger === 'LEGACY_IMPORT') {
    return { key: 'ProcessingRunLegacy', label: 'Legacy import' };
  }
  const { translationKey, label } = getRunStatusPresentation(runStatus(run) ?? 'queued');
  return { key: translationKey, label };
}

const RUN_TONE_CLASS_NAMES: Partial<Record<StudyProcessingStatusTone, string>> = {
  queued: 'border-[#3f75a8] bg-[#24384c] text-[#78b7f5]',
  processing: 'border-[#3f75a8] bg-[#24384c] text-[#78b7f5]',
  partial: 'border-[#8f7617] bg-[#403917] text-[#f8d84a]',
  failed: 'border-[#9a4545] bg-[#482828] text-[#ff8d8d]',
  cancelled: 'border-[#65717c] bg-[#343b40] text-[#c3cbd3]',
  completed: 'border-[#318d52] bg-[#20442d] text-[#5bea8f]',
};

function runToneClassName(run: ProcessingRun): string {
  const { tone } = getRunStatusPresentation(
    run.trigger === 'LEGACY_IMPORT' ? 'cancelled' : (runStatus(run) ?? 'queued')
  );
  return RUN_TONE_CLASS_NAMES[isProvisionalRun(run) ? 'partial' : tone] ?? '';
}

export interface StudyProcessingRunHistoryPanelProps {
  studyInstanceUID: string;
  runHistoryTransport?: StudyProcessingRunHistoryTransport;
  canReprocessStudy?: boolean;
  reprocessingDisabled?: boolean;
  refreshVisibleStudySnapshot?: () => Promise<void> | void;
  onSelectExecutionResult?: (
    selection: ModelExecutionResultSelection,
    trigger: HTMLButtonElement
  ) => void;
  /** The earlier runs are not folded away when the panel opens. */
  showEarlierRuns?: boolean;
}

export function StudyProcessingRunHistoryPanel({
  studyInstanceUID,
  runHistoryTransport,
  canReprocessStudy = false,
  reprocessingDisabled = false,
  refreshVisibleStudySnapshot,
  onSelectExecutionResult,
  showEarlierRuns = false,
}: StudyProcessingRunHistoryPanelProps) {
  const { t } = useTranslation('StudyList');
  const { t: tProvisional } = useTranslation(PROVISIONAL_NAMESPACE);
  const { ensureRunHistory, getLatestStudySummary, getRunHistoryEntry, refreshRunHistory } =
    useStudyProcessing();
  const entry = getRunHistoryEntry(studyInstanceUID);
  const history = entry.history;
  const latestSummary = getLatestStudySummary(studyInstanceUID);
  const orderedRuns = useMemo(
    () => [...(history?.runs ?? [])].sort((left, right) => right.runNumber - left.runNumber),
    [history]
  );
  const [expandedRunIds, setExpandedRunIds] = useState<Record<string, boolean>>({});
  // Earlier runs stay folded away so the latest result and the study actions
  // are visible without scrolling through the whole history.
  const [earlierRunsOpen, setEarlierRunsOpen] = useState(showEarlierRuns);
  const earlierRunCount = Math.max(0, orderedRuns.length - 1);
  const visibleRuns = earlierRunsOpen ? orderedRuns : orderedRuns.slice(0, 1);
  const initializedLatestRunId = useRef<string | null>(null);
  const synchronizationCoordinatorRef = useRef(createRunHistorySynchronizationCoordinator());
  const synchronizationCoordinator = synchronizationCoordinatorRef.current;
  const hadLoadedHistoryRef = useRef(false);

  useEffect(() => {
    synchronizationCoordinator.reset();
    hadLoadedHistoryRef.current = false;

    return () => synchronizationCoordinator.reset();
  }, [studyInstanceUID, synchronizationCoordinator]);

  useEffect(() => {
    if (history) {
      hadLoadedHistoryRef.current = true;
      return;
    }

    if (hadLoadedHistoryRef.current) {
      synchronizationCoordinator.reset();
      hadLoadedHistoryRef.current = false;
    }
  }, [history, synchronizationCoordinator]);

  useEffect(() => {
    void ensureRunHistory(studyInstanceUID, runHistoryTransport);
  }, [ensureRunHistory, runHistoryTransport, studyInstanceUID]);

  useEffect(() => {
    const target = getRunHistorySynchronizationTarget(latestSummary, history);
    if (!target) {
      return;
    }

    void synchronizationCoordinator.request(target, () =>
      refreshRunHistory(studyInstanceUID, runHistoryTransport)
    );
  }, [
    history,
    latestSummary,
    refreshRunHistory,
    runHistoryTransport,
    studyInstanceUID,
    synchronizationCoordinator,
  ]);

  useEffect(() => {
    // Open the newest run once, and again whenever a newer run takes its place,
    // so the run on screen is never a collapsed header.
    const latestRunId = orderedRuns[0]?.id;
    if (!history || !latestRunId || initializedLatestRunId.current === latestRunId) {
      return;
    }

    initializedLatestRunId.current = latestRunId;
    setExpandedRunIds(current => ({ ...current, [latestRunId]: true }));
  }, [history, orderedRuns]);

  const isInitialLoading = !history && (entry.status === 'idle' || entry.status === 'loading');
  const hasLoadError = entry.status === 'error' || entry.status === 'unavailable';
  const retry = () =>
    history
      ? refreshRunHistory(studyInstanceUID, runHistoryTransport)
      : ensureRunHistory(studyInstanceUID, runHistoryTransport);
  const toggleRun = (runId: string) => {
    setExpandedRunIds(current => ({
      ...current,
      [runId]: !current[runId],
    }));
  };

  const executionStatusLabel = (status: ModelExecution['status']): string => {
    const known = runStatusFromExecution(status);
    if (!known) {
      return status;
    }
    const { key, defaultValue } = RUN_STATUS_LABELS[known];
    return t(key, { defaultValue });
  };

  return (
    <section
      className="min-w-0 max-w-full overflow-hidden"
      aria-label={t('ProcessingRunHistory', { defaultValue: 'Processing run history' })}
    >
      <div className="mb-2 flex min-h-[28px] items-center">
        <h2 className="text-primary text-sm font-bold">
          {t('ProcessingLatestRun', { defaultValue: 'Latest AI run' })}
        </h2>
        {entry.status === 'partial' && (
          <span
            className="ml-3 text-xs text-[#f8d84a]/80"
            role="status"
            data-testid="study-processing-run-history-partial"
          >
            {t('ProcessingHistoryPartial', {
              defaultValue: 'Some run-history information is unavailable.',
            })}
          </span>
        )}
        <span className="ml-auto" />
        <StudyReprocessAction
          studyInstanceUID={studyInstanceUID}
          authorized={canReprocessStudy}
          disabled={reprocessingDisabled}
          refreshVisibleStudySnapshot={refreshVisibleStudySnapshot}
          runHistoryTransport={runHistoryTransport}
        />
        {(history || entry.status === 'ready') && (
          <button
            type="button"
            className="text-white/55 ml-3 rounded-md px-2 py-1 text-xs font-semibold hover:text-white disabled:cursor-wait disabled:opacity-50"
            onClick={() => void refreshRunHistory(studyInstanceUID, runHistoryTransport)}
            disabled={entry.status === 'refreshing'}
            data-testid="study-processing-run-history-refresh"
          >
            {entry.status === 'refreshing'
              ? t('ProcessingHistoryRefreshing', { defaultValue: 'Refreshing…' })
              : t('ProcessingHistoryRefresh', { defaultValue: 'Refresh' })}
          </button>
        )}
      </div>

      {isInitialLoading && (
        <div
          className="rounded-lg bg-[#252925] px-5 py-5"
          role="status"
          aria-label={t('ProcessingHistoryLoading', {
            defaultValue: 'Loading processing run history',
          })}
          data-testid="study-processing-run-history-loading"
        >
          <div className="h-4 w-56 animate-pulse rounded bg-white/10" />
          <div className="mt-3 h-3 w-full max-w-xl animate-pulse rounded bg-white/10" />
        </div>
      )}

      {hasLoadError && (
        <div
          className="border-[#f87171]/35 mb-3 flex items-center rounded-md border bg-[#482828] px-4 py-3 text-xs text-[#ffb0b0]"
          role="alert"
          data-testid="study-processing-run-history-error"
        >
          <span>
            {entry.status === 'unavailable'
              ? t('ProcessingHistoryUnavailable', {
                  defaultValue: 'Processing run history is currently unavailable.',
                })
              : t('ProcessingHistoryError', {
                  defaultValue: 'Processing run history could not be loaded.',
                })}
          </span>
          {entry.retryable && (
            <button
              type="button"
              className="ml-auto rounded border border-current px-3 py-1 font-semibold hover:bg-white/10"
              onClick={() => void retry()}
              data-testid="study-processing-run-history-retry"
            >
              {t('ProcessingHistoryRetry', { defaultValue: 'Retry' })}
            </button>
          )}
        </div>
      )}

      {history && history.runs.length === 0 ? (
        <div className="rounded-lg bg-[#252925] px-5 py-6 text-sm text-[#c5cbc5]">
          {t('ProcessingNoRunHistory', { defaultValue: 'No processing runs yet.' })}
        </div>
      ) : history ? (
        <div className="min-w-0 max-w-full space-y-2">
          {visibleRuns.map((run, runIndex) => {
            const label = runLabel(run);
            const isExpanded = Boolean(expandedRunIds[run.id]);
            const detailsId = `study-processing-run-details-${run.id}`;

            return (
              <React.Fragment key={run.id}>
                <article
                  className={`min-w-0 max-w-full overflow-hidden rounded-lg text-[#d9ded9] ${
                    runIndex === 0 ? 'bg-[#252925]' : 'bg-[#252925]/60'
                  }`}
                >
                  <header
                    title={`${formatDateTime(run.startedAt)} → ${formatDateTime(run.completedAt)}`}
                  >
                    <button
                      type="button"
                      className={`flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 text-left ${
                        runIndex === 0 ? 'min-h-[44px] py-2.5' : 'min-h-[34px] py-1.5'
                      } ${isExpanded ? 'border-b border-[#404640]' : ''}`}
                      onClick={() => toggleRun(run.id)}
                      aria-expanded={isExpanded}
                      aria-controls={detailsId}
                      data-testid={`study-processing-run-toggle-${run.id}`}
                    >
                      <span
                        className={`font-bold text-white ${runIndex === 0 ? 'text-sm' : 'text-xs'}`}
                      >
                        {t('ProcessingRunNumber', {
                          runNumber: run.runNumber,
                          defaultValue: 'Run #{{runNumber}}',
                        })}
                      </span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${runToneClassName(
                          run
                        )}`}
                        data-testid={`study-processing-run-status-${run.id}`}
                      >
                        {isProvisionalRun(run)
                          ? provisionalWord(tProvisional)
                          : t(label.key, { defaultValue: label.label })}
                      </span>
                      <span className="text-xs text-[#c0c7c0]">
                        {run.trigger === 'MANUAL_REPROCESS'
                          ? t('ProcessingManualRun', { defaultValue: 'Manual · operator re-run' })
                          : run.trigger === 'VIEWER_REQUEST'
                            ? t('ProcessingViewerRun', { defaultValue: 'Manual · run from viewer' })
                            : run.trigger === 'LEGACY_IMPORT'
                              ? t('ProcessingLegacyRun', {
                                  defaultValue: 'Reconstructed from archive',
                                })
                              : t('ProcessingAutomaticRun', {
                                  defaultValue: 'Auto · study arrival',
                                })}
                      </span>
                      <span className="text-xs text-[#c0c7c0]">
                        {run.completedModels} / {run.expectedModels}{' '}
                        {t('ProcessingModelsComplete', { defaultValue: 'models complete' })}
                      </span>
                      <span className="ml-auto text-xs text-[#aeb6ae]">
                        {formatDateTime(run.updatedAt)}
                      </span>
                      <span
                        className="text-base text-[#aeb6ae]"
                        aria-hidden="true"
                      >
                        {isExpanded ? '⌃' : '⌄'}
                      </span>
                    </button>
                  </header>

                  {isExpanded && (
                    <div
                      id={detailsId}
                      className="ohif-scrollbar min-w-0 max-w-full overflow-x-auto px-4 pb-3 pt-1"
                      data-testid={`study-processing-run-details-${run.id}`}
                    >
                      {run.attentionRequired && run.attentionReasons.length > 0 && (
                        <div
                          className="mb-3 mt-2 rounded-md border border-[#8f7617] bg-[#403917] px-4 py-3 text-sm text-[#f8d84a]"
                          role="status"
                          data-testid={`study-processing-run-attention-${run.id}`}
                        >
                          <div className="font-semibold">
                            {t('ProcessingRunRequiresAttention', {
                              defaultValue: 'This run requires attention',
                            })}
                          </div>
                          <ul className="mt-1 list-disc pl-5 text-xs text-[#f6df7d]">
                            {run.attentionReasons.map((reason, index) => {
                              // The stored message is never shown.
                              const presentation = attentionReasonPresentations[
                                readCode(reason.code) as KnownProcessingAttentionReasonCode
                              ] ?? {
                                key: 'ProcessingAttentionReason.UNKNOWN',
                                label: 'Reason not known to this viewer',
                              };
                              return (
                                <li key={`${reason.code}-${index}`}>
                                  {t(presentation.key, { defaultValue: presentation.label })}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}

                      {run.trigger === 'LEGACY_IMPORT' && (
                        <div
                          className="my-2 rounded-md border border-[#65717c] bg-[#343b40] px-4 py-4 text-sm text-[#d0d6dc]"
                          role="note"
                          data-testid="study-processing-legacy-history-message"
                        >
                          {run.modelExecutions.length > 0
                            ? t('ProcessingLegacyExecutionSnapshotAvailable', {
                                defaultValue:
                                  'This legacy import shows the available execution snapshot. Earlier attempts and unavailable history were not reconstructed.',
                              })
                            : t('ProcessingLegacyHistoryUnavailable', {
                                defaultValue:
                                  'Model-level history was not recorded for this legacy import and cannot be reconstructed.',
                              })}
                        </div>
                      )}

                      {(run.trigger !== 'LEGACY_IMPORT' || run.modelExecutions.length > 0) && (
                        <table className="w-full min-w-[560px] table-fixed bg-transparent text-left">
                          <thead className="bg-transparent text-[10px] uppercase tracking-wide text-[#aeb6ae]">
                            <tr>
                              <th className="py-2">
                                {t('ProcessingModel', { defaultValue: 'Model' })}
                              </th>
                              <th>{t('ProcessingVersionLabel', { defaultValue: 'Version' })}</th>
                              <th>{t('Status')}</th>
                              <th>{t('ProcessingDuration', { defaultValue: 'Duration' })}</th>
                              <th>{t('ProcessingDetails', { defaultValue: 'Details' })}</th>
                            </tr>
                          </thead>
                          <tbody className="border-t border-[#4b514b] bg-transparent text-xs">
                            {run.modelExecutions.map(execution => {
                              const resultSelection = createModelExecutionResultSelection(
                                run,
                                execution
                              );

                              const errorCode = readCode(execution.error?.code);
                              const skipCode = readCode(execution.skipReason?.code);
                              const isSkipped =
                                execution.status === 'skipped' || !!execution.skipReason;

                              const provisional = isProvisionalExecution(execution);
                              const statusWord = provisional
                                ? provisionalWord(tProvisional)
                                : executionStatusLabel(execution.status);

                              return (
                                <tr
                                  key={execution.id}
                                  className="bg-transparent"
                                  style={{ backgroundColor: 'transparent' }}
                                >
                                  <td className="py-2.5 font-semibold text-white">
                                    {execution.modelName}
                                    {provisional ? (
                                      <div
                                        className="text-[11px] font-normal text-[#e0b25c]"
                                        data-testid={`study-processing-provisional-${execution.id}`}
                                      >
                                        {provisionalText(tProvisional, execution)}
                                      </div>
                                    ) : null}
                                  </td>
                                  <td className="font-mono text-[#b8c0b8]">
                                    {execution.modelVersion ? `v${execution.modelVersion}` : '—'}
                                  </td>
                                  <td
                                    // A provisional result is never the green of a final one.
                                    className={`font-semibold ${
                                      provisional
                                        ? 'text-[#e0b25c]'
                                        : executionToneClassNames[execution.status]
                                    }`}
                                    data-testid={`study-processing-execution-status-${execution.id}`}
                                  >
                                    ● {statusWord}
                                  </td>
                                  <td
                                    className="text-[#b8c0b8]"
                                    title={`${formatTimestamp(execution.startedAt)} → ${formatTimestamp(
                                      execution.completedAt
                                    )}`}
                                  >
                                    {formatDuration(execution.startedAt, execution.completedAt)}
                                  </td>
                                  <td
                                    className="max-w-[360px] truncate text-[#c5cbc5]"
                                    // The cell cuts a long text.
                                    title={
                                      isSkipped && !execution.error
                                        ? [
                                            skipText(execution, t),
                                            skipCode &&
                                              `${t('ProcessingSkipReason', { defaultValue: 'Skip reason' })}: ${skipCode}`,
                                          ]
                                            .filter(Boolean)
                                            .join(' · ')
                                        : undefined
                                    }
                                  >
                                    {resultSelection && onSelectExecutionResult ? (
                                      <button
                                        type="button"
                                        className="rounded border border-[#60a5fa]/70 px-3 py-1 font-semibold text-[#78b7f5] hover:bg-[#24384c] focus:outline-none focus:ring-2 focus:ring-[#78b7f5] focus:ring-offset-2 focus:ring-offset-[#252925]"
                                        onClick={event =>
                                          onSelectExecutionResult(
                                            resultSelection,
                                            event.currentTarget
                                          )
                                        }
                                        aria-label={t('ProcessingViewModelResultFor', {
                                          modelName: execution.modelName,
                                          defaultValue: 'View result for {{modelName}}',
                                        })}
                                        data-testid={`study-processing-view-result-${execution.id}`}
                                      >
                                        {t('ProcessingViewModelResult', {
                                          defaultValue: 'View result',
                                        })}
                                      </button>
                                    ) : execution.error ? (
                                      <span
                                        className="text-[#f87171]"
                                        data-testid={`study-processing-model-error-${execution.id}`}
                                      >
                                        {t('ProcessingModelExecutionFailed', {
                                          defaultValue: 'Model execution failed',
                                        })}
                                        {errorCode && (
                                          <>
                                            {' · '}
                                            {t('ProcessingErrorCode', {
                                              defaultValue: 'Error code',
                                            })}
                                            : <code className="font-mono">{errorCode}</code>
                                          </>
                                        )}
                                      </span>
                                    ) : isSkipped ? (
                                      <span
                                        className="text-[#facc15]"
                                        data-testid={`study-processing-model-skip-${execution.id}`}
                                      >
                                        {skipText(execution, t)}
                                        {skipCode && (
                                          <>
                                            {' · '}
                                            {t('ProcessingSkipReason', {
                                              defaultValue: 'Skip reason',
                                            })}
                                            : <code className="font-mono">{skipCode}</code>
                                          </>
                                        )}
                                      </span>
                                    ) : execution.status === 'running' ? (
                                      t('ProcessingModelRunning', {
                                        defaultValue: 'Model is running',
                                      })
                                    ) : (
                                      t('ProcessingNoAdditionalDetails', { defaultValue: '—' })
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                </article>
                {runIndex === 0 && earlierRunCount > 0 && (
                  <button
                    type="button"
                    className="text-white/55 flex w-full items-center gap-2 rounded-md px-4 py-1.5 text-left text-xs font-semibold hover:text-white"
                    onClick={() => setEarlierRunsOpen(open => !open)}
                    aria-expanded={earlierRunsOpen}
                    data-testid="study-processing-earlier-runs-toggle"
                  >
                    <span aria-hidden="true">{earlierRunsOpen ? '⌃' : '⌄'}</span>
                    {t('ProcessingEarlierRuns', {
                      count: earlierRunCount,
                      defaultValue: 'Earlier runs ({{count}})',
                    })}
                  </button>
                )}
              </React.Fragment>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

export default StudyProcessingRunHistoryPanel;
