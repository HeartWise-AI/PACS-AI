import { type ExamCoverage, isProvisional } from '../examCoverage/examCoverage';
import {
  PROCESSING_RUN_OUTCOMES,
  type ProcessingRunOutcome,
  type ProcessingRunPhase,
} from '../studyProcessing/types';

/**
 * The one vocabulary for the status of a run in the viewer. Every place that
 * shows a run (AI menu, running-jobs card, drawer, work list) uses these words
 * and RUN_STATUS_LABELS, so one run never reads differently on two screens.
 */
export const RUN_STATUSES = [
  'queued',
  'running',
  'done',
  // Every model that applied to the exam completed; the others were skipped.
  'done_with_skips',
  // Some models completed, others failed or were cancelled.
  'partial',
  'failed',
  // The model did not apply to the exam: no result, but nothing went wrong.
  'skipped',
  'cancelled',
] as const;

export type RunStatus = (typeof RUN_STATUSES)[number];

export type ActiveRunStatus = Extract<RunStatus, 'queued' | 'running'>;

export function isActiveRunStatus(status: string | null | undefined): status is ActiveRunStatus {
  return status === 'queued' || status === 'running';
}

/** The statuses one model of a run can have; the others describe several models. */
export type ExecutionRunStatus = Exclude<RunStatus, 'done_with_skips' | 'partial'>;

/** Status of one model execution, from the backend's `execution.status`. */
export function runStatusFromExecution(
  status: string | null | undefined
): ExecutionRunStatus | null {
  switch (status?.trim().toLowerCase()) {
    case 'pending':
    case 'queued':
      return 'queued';
    case 'running':
      return 'running';
    case 'completed':
      return 'done';
    case 'failed':
      return 'failed';
    case 'skipped':
      return 'skipped';
    case 'cancelled':
      return 'cancelled';
    default:
      return null;
  }
}

/** What the backend says of a run, on any of its payloads. */
export interface RunFacts {
  phase?: string | null;
  outcome?: string | null;
  outcomeRank?: number | null;
  cancelledAt?: string | null;
  expectedModels?: number;
  completedModels?: number;
  failedModels?: number;
  skippedModels?: number;
  cancelledModels?: number;
  // Read when the payload carries no counts.
  executions?: ReadonlyArray<{ status: string | null }>;
  modelExecutions?: ReadonlyArray<{ status: string | null }>;
  // What is said of the result shown for the study (see examCoverage).
  examCoverage?: ExamCoverage | null;
}

const OUTCOME_STATUS: Record<ProcessingRunOutcome, RunStatus> = {
  SUCCESS: 'done',
  SUCCESS_WITH_SKIPS: 'done_with_skips',
  PARTIAL_SUCCESS: 'partial',
  NO_RESULT: 'skipped',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
};

function endedModels(run: RunFacts) {
  if (run.expectedModels) {
    return {
      expected: run.expectedModels,
      completed: run.completedModels ?? 0,
      failed: run.failedModels ?? 0,
      skipped: run.skippedModels ?? 0,
      cancelled: run.cancelledModels ?? 0,
    };
  }
  const statuses = (run.executions ?? run.modelExecutions ?? []).map(item =>
    runStatusFromExecution(item.status)
  );
  const count = (wanted: RunStatus) => statuses.filter(status => status === wanted).length;
  return {
    expected: statuses.length,
    completed: count('done'),
    failed: count('failed'),
    skipped: count('skipped'),
    cancelled: count('cancelled'),
  };
}

/**
 * The outcome of an ended run for which the backend sent none. It mirrors
 * aggregateProcessingRunOutcome() of api-pacs
 * (InferenceIngestionProcessingRunAggregation.go), rule by rule and in the same
 * order, and is the only place in the viewer that does.
 */
export function deriveRunOutcome(run: RunFacts): ProcessingRunOutcome {
  const { expected, completed, failed, skipped, cancelled } = endedModels(run);
  // Models cancelled without a user cancelling the run count as failed. Runs of
  // before the cancel button are the exception, and always carry their outcome.
  if (run.cancelledAt && cancelled > 0 && completed === 0) {
    return 'CANCELLED';
  }
  if (expected > 0 && completed === expected) {
    return 'SUCCESS';
  }
  if (completed > 0 && failed + cancelled > 0) {
    return 'PARTIAL_SUCCESS';
  }
  if (completed > 0 && skipped > 0) {
    return 'SUCCESS_WITH_SKIPS';
  }
  if (expected > 0 && skipped === expected) {
    return 'NO_RESULT';
  }
  return 'FAILED';
}

/** The outcome in a payload; null when there is none or it is not one this viewer knows. */
export function knownRunOutcome(outcome: string | null | undefined): ProcessingRunOutcome | null {
  const sent = outcome?.trim().toUpperCase();
  return PROCESSING_RUN_OUTCOMES.find(known => known === sent) ?? null;
}

/** How the run ended; null while it is active, or when there is no run. */
export function runOutcome(run: RunFacts): ProcessingRunOutcome | null {
  if (run.phase?.trim().toUpperCase() !== 'TERMINAL') {
    return null;
  }
  return knownRunOutcome(run.outcome) ?? deriveRunOutcome(run);
}

/** The one place that decides the status of a run; null when there is no run. */
export function runStatus(run: RunFacts): RunStatus | null {
  const outcome = runOutcome(run);
  if (outcome) {
    return OUTCOME_STATUS[outcome];
  }
  switch (run.phase?.trim().toUpperCase() as ProcessingRunPhase | undefined) {
    case 'QUEUED':
      return 'queued';
    case 'PROCESSING':
      return 'running';
    default:
      return null;
  }
}

/** A run that is queued or running: its study cannot be reprocessed meanwhile. */
export function isActiveRun(run: RunFacts | null | undefined): boolean {
  return !!run && isActiveRunStatus(runStatus(run));
}

/** Status of a study on the work list: its run's, or what happens before one. */
export type StudyRunStatus = RunStatus | 'waiting' | 'retrieving';

export function studyRunStatus(study: RunFacts & { lifecycle: string }): StudyRunStatus {
  return runStatus(study) ?? (study.lifecycle === 'RETRIEVING' ? 'retrieving' : 'waiting');
}

/**
 * Sort order of the statuses, the same as the backend's `outcomeRank`: from
 * nothing yet, through failures, to a complete result.
 */
export const RUN_STATUS_RANK: Readonly<Record<StudyRunStatus, number>> = {
  waiting: 0,
  retrieving: 10,
  queued: 20,
  running: 30,
  failed: 40,
  cancelled: 50,
  skipped: 60,
  partial: 70,
  done_with_skips: 80,
  done: 90,
};

// Below a run that completed with skips: a provisional result read a part of the exam only.
export const PROVISIONAL_RANK = 75;

export function studyRunRank(study: RunFacts & { lifecycle: string }): number {
  // The rank sent for an ended run without a usable outcome (40) does not know
  // the outcome derived here: the row must sort by the status it shows.
  const derived = runOutcome(study) !== null && knownRunOutcome(study.outcome) === null;
  const rank =
    Number.isInteger(study.outcomeRank) && !derived
      ? (study.outcomeRank as number)
      : RUN_STATUS_RANK[studyRunStatus(study)];
  // A row that says "Provisional" does not sort with the completed ones.
  return isProvisional(study) ? Math.min(rank, PROVISIONAL_RANK) : rank;
}

/**
 * The statuses of ended runs, worst first. Not RUN_STATUS_RANK, which sorts by
 * how much result there is: a partial run had a failure, a skipped one had none.
 */
export const ENDED_RUN_STATUSES_WORST_FIRST: readonly RunStatus[] = [
  'failed',
  'partial',
  'cancelled',
  'skipped',
  'done_with_skips',
  'done',
];

/** Translation key (namespace included) and English text of each status. */
export const RUN_STATUS_LABELS: Readonly<
  Record<StudyRunStatus, { key: string; defaultValue: string }>
> = {
  waiting: { key: 'RunStatus:waiting', defaultValue: 'Waiting' },
  retrieving: { key: 'RunStatus:retrieving', defaultValue: 'Retrieving' },
  queued: { key: 'RunStatus:queued', defaultValue: 'Queued' },
  running: { key: 'RunStatus:running', defaultValue: 'Running' },
  done: { key: 'RunStatus:done', defaultValue: 'Completed' },
  done_with_skips: {
    key: 'RunStatus:done_with_skips',
    defaultValue: 'Completed, models skipped',
  },
  partial: { key: 'RunStatus:partial', defaultValue: 'Partial' },
  failed: { key: 'RunStatus:failed', defaultValue: 'Failed' },
  skipped: { key: 'RunStatus:skipped', defaultValue: 'Skipped' },
  cancelled: { key: 'RunStatus:cancelled', defaultValue: 'Cancelled' },
};
