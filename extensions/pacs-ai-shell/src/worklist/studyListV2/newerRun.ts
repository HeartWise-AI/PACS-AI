import type { HeadlineLine } from '@pacs-ai/extension-core/src/studyList/headlines';
import type {
  ModelExecution,
  ProcessingRun,
  StudyProcessingSummary,
} from '@pacs-ai/extension-core/src/studyProcessing/types';
import { isProvisional } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import { runStatus } from '@pacs-ai/extension-core/src/runStatus';

export type NewerRunState =
  | 'failed'
  | 'partly_failed'
  | 'running'
  | 'cancelled'
  | 'provisional'
  | 'ended';

export interface NewestRun {
  /** Of the newest run, also when the results shown are those of an earlier one. */
  failedModels: ModelExecution[];
  /** Set when results shown are of an earlier run than the newest. */
  newer: {
    state: NewerRunState;
    /** Only some of the results shown are of an earlier run. */
    some: boolean;
    /** When the oldest of these runs ended; null when it is not known. */
    since: Date | null;
  } | null;
}

function stateOf(run: ProcessingRun | StudyProcessingSummary): NewerRunState {
  switch (runStatus(run)) {
    case 'failed':
      return 'failed';
    case 'partial':
      return 'partly_failed';
    case 'cancelled':
      return 'cancelled';
    case 'done':
    case 'done_with_skips':
    case 'skipped':
      return isProvisional(run) ? 'provisional' : 'ended';
    default:
      return 'running';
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
  // A run that api-pacs did not start has no id, and no place among the others.
  const earlier = lines.filter(line => line.runId && line.runId !== id);
  if (!id || earlier.length === 0) {
    return { failedModels, newer: null };
  }
  const ends = earlier.map(line =>
    Date.parse(runs.find(run => run.id === line.runId)?.completedAt ?? '')
  );
  const since = Math.min(...ends);
  const state = stateOf(isListNewer ? summary : latest);
  if (state === 'ended' && Number.isNaN(since)) {
    // The results may be of a run that is newer than those known here.
    return { failedModels, newer: null };
  }
  return {
    failedModels,
    newer: {
      state,
      some: earlier.length < lines.length,
      since: Number.isNaN(since) ? null : new Date(since),
    },
  };
}
