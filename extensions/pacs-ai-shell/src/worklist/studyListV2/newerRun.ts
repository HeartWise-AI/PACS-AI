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
    /** The oldest end of these runs that is known; null when none is. */
    since: Date | null;
    /** The end of one of them is not known. */
    undated: boolean;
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

/** NaN when it is not known: an imported result has the date of its import. */
const endOf = (run: ProcessingRun | null): number =>
  run && run.trigger !== 'LEGACY_IMPORT' ? Date.parse(run.completedAt ?? '') : NaN;

const datesOf = (ends: number[]) => ends.filter(end => !Number.isNaN(end));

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
  const earlierRuns = earlier.map(line => runs.find(run => run.id === line.runId) ?? null);
  const ends = earlierRuns.map(endOf);
  const dates = datesOf(ends);
  const newestNumber = isListNewer ? summary.runNumber : latest.runNumber;
  const isOlderKnown = earlierRuns.some(run => run !== null && run.runNumber < newestNumber);
  // Runs are numbered from 1, and the newest are loaded: one that is missing is an older one.
  const areOlderMissing = runs.length > 0 && Math.min(...runs.map(run => run.runNumber)) > 1;
  const state = isListNewer
    ? stateOf(summary, provisional, false)
    : stateOf(
        latest,
        provisional,
        latest.modelExecutions.some(({ status }) => status === 'completed')
      );
  if ((state === 'ended' || state === 'other') && !isOlderKnown && !areOlderMissing) {
    // The results may be of a run that is newer than those known here.
    return { failedModels, isProvisional: provisional, newer: null };
  }
  return {
    failedModels,
    isProvisional: provisional,
    newer: {
      state,
      some: earlier.length < lines.length,
      since: dates.length ? new Date(Math.min(...dates)) : null,
      undated: dates.length < ends.length,
    },
  };
}

/** When the results shown were read. */
export interface ReadOn {
  /** The runs they come from. */
  count: number;
  /** The only one, when it is known. */
  run: ProcessingRun | null;
  /** The first and the last end of these runs that are known; null when none is. */
  between: [Date, Date] | null;
  /** The runs whose end is not known. */
  undated: number;
}

export function readOn(lines: readonly HeadlineLine[], runs: readonly ProcessingRun[]): ReadOn {
  const ids = [...new Set(lines.map(line => line.runId))];
  const known = ids.map(id => runs.find(run => run.id === id) ?? null);
  const dates = datesOf(known.map(endOf));
  return {
    count: ids.length,
    run: known.length === 1 ? known[0] : null,
    between: dates.length ? [new Date(Math.min(...dates)), new Date(Math.max(...dates))] : null,
    undated: known.length - dates.length,
  };
}

/**
 * The lines with those of one organ together, under the place of its first: the organs with an
 * abnormal line first, and so within each. No line is left out.
 */
export function byTopic(lines: readonly HeadlineLine[]): HeadlineLine[][] {
  const groups = new Map<string, HeadlineLine[]>();
  lines.forEach(line => {
    const topic = JSON.stringify([line.topic.fr, line.topic.en]);
    groups.set(topic, [...(groups.get(topic) ?? []), line]);
  });
  const isQuiet = (line: HeadlineLine) => Number(line.level !== 'abnormal');
  return [...groups.values()]
    .map(group => [...group].sort((a, b) => isQuiet(a) - isQuiet(b)))
    .sort((a, b) => isQuiet(a[0]) - isQuiet(b[0]));
}
