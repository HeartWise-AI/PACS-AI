import type { HeadlineLine } from '@pacs-ai/extension-core/src/studyList/headlines';
import type {
  ModelExecution,
  ProcessingRun,
  StudyProcessingSummary,
} from '@pacs-ai/extension-core/src/studyProcessing/types';
import { isProvisional } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import { runStatus } from '@pacs-ai/extension-core/src/runStatus';
import { hasProvisionalResult } from '@pacs-ai/extension-inference/src/studyProcessing/provisionalRun';

export type NewerRunState =
  | 'failed'
  | 'partly_failed'
  | 'running'
  | 'cancelled'
  | 'provisional'
  | 'no_result'
  | 'ended'
  /** There is one: no more is certain. */
  | 'other';

export interface NewestRun {
  /** Of the newest run, also when the results shown are those of an earlier one. */
  failedModels: ModelExecution[];
  /** The newest run read a part of the exam only. */
  isProvisional: boolean;
  /** Set when results shown are of an earlier run than the newest. */
  newer: {
    state: NewerRunState;
    /** Only some of the results shown are of an earlier run. */
    some: boolean;
    /** When the oldest of these runs ended; null when it is not known. */
    since: Date | null;
  } | null;
}

/** "Ended" is said only of a run whose results are known, and are of the whole exam. */
function stateOf(
  run: ProcessingRun | StudyProcessingSummary,
  provisional: boolean,
  hasResults: boolean
): NewerRunState {
  switch (run.trigger === 'LEGACY_IMPORT' ? null : runStatus(run)) {
    case 'failed':
      return 'failed';
    case 'partial':
      return 'partly_failed';
    case 'cancelled':
      return 'cancelled';
    case 'queued':
    case 'running':
      return 'running';
    case 'skipped':
      return 'no_result';
    case 'done':
    case 'done_with_skips':
      if (provisional) {
        return 'provisional';
      }
      return hasResults ? 'ended' : 'other';
    default:
      return provisional ? 'provisional' : 'other';
  }
}

/**
 * What an opened study says of its newest run beside its results. The runs come from the
 * history; the status of the list may know a newer one, and is all there is without it.
 */
export function newestRun(
  lines: readonly HeadlineLine[],
  runs: readonly ProcessingRun[],
  summary: StudyProcessingSummary | null | undefined
): NewestRun {
  const latest = runs.reduce<ProcessingRun | null>(
    (newest, run) => (newest && newest.runNumber > run.runNumber ? newest : run),
    null
  );
  const isListNewer = Boolean(
    summary?.runId && summary.runNumber !== null && summary.runNumber > (latest?.runNumber ?? 0)
  );
  const id = isListNewer ? summary.runId : latest?.id;
  const failedModels = isListNewer
    ? []
    : (latest?.modelExecutions.filter(({ status }) => status === 'failed') ?? []);
  const provisional = isListNewer
    ? isProvisional(summary)
    : Boolean(latest) &&
      (hasProvisionalResult(latest) || (summary?.runId === latest.id && isProvisional(summary)));
  // A run that api-pacs did not start has no id, and no place among the others.
  const earlier = lines.filter(line => line.runId && line.runId !== id);
  if (!id || earlier.length === 0) {
    return { failedModels, isProvisional: provisional, newer: null };
  }
  const ends = earlier.map(line =>
    Date.parse(runs.find(run => run.id === line.runId)?.completedAt ?? '')
  );
  const since = Math.min(...ends);
  const state = isListNewer
    ? stateOf(summary, provisional, false)
    : stateOf(
        latest,
        provisional,
        latest.modelExecutions.some(({ status }) => status === 'completed')
      );
  if ((state === 'ended' || state === 'other') && Number.isNaN(since)) {
    // The results may be of a run that is newer than those known here.
    return { failedModels, isProvisional: provisional, newer: null };
  }
  return {
    failedModels,
    isProvisional: provisional,
    newer: {
      state,
      some: earlier.length < lines.length,
      since: Number.isNaN(since) ? null : new Date(since),
    },
  };
}
