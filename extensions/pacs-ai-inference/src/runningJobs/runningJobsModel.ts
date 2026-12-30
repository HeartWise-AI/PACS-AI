import {
  isProvisional,
  type ExamCoverage,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import type {
  EndedViewerModelRun,
  PendingViewerModelRun,
  ViewerModelResult,
  ViewerModelRunStatus,
} from '../viewerResults/types';
import { DIAGNOSTIC_PHASE, isDiagnosticResult, resultPhase } from '../viewerResults/resultPhase';
import {
  ENDED_RUN_STATUSES_WORST_FIRST,
  isActiveRun,
  runStatus,
  runStatusFromExecution,
  type ActiveRunStatus,
  type RunStatus,
} from '@pacs-ai/extension-core/src/runStatus';
import { endedRunStatus, pendingRunExecution } from '../viewerResults/viewerResultsModel';
import type { ProcessingRun } from '@pacs-ai/extension-core/src/studyProcessing/types';
import type {
  RunningJobRow,
  RunningJobState,
  RunningJobWaiting,
  RunningJobsCounts,
  RunningJobsSummary,
} from './types';

// How long a finished row stays visible.
export const RUNNING_JOBS_LINGER_MS = 6_000;

const ACTIVE_STATES: RunningJobState[] = ['queued', 'starting', 'running', 'finishing'];

export function isRunningJobStateActive(state: RunningJobState): boolean {
  return ACTIVE_STATES.includes(state);
}

/** mm:ss, or h:mm:ss from one hour. Negative or invalid durations read 00:00. */
export function formatElapsed(elapsedMs: number): string {
  const totalSeconds = Number.isFinite(elapsedMs) ? Math.max(0, Math.floor(elapsedMs / 1000)) : 0;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

/** Local wall-clock time, HH:MM (24 h). Invalid times read --:--. */
export function formatClockTime(timeMs: number): string {
  const date = new Date(timeMs);
  if (Number.isNaN(date.getTime())) {
    return '--:--';
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The worst status among the ended rows; 'done' when there is none. */
export function worstEndedStatus(rows: Pick<RunningJobRow, 'active' | 'state'>[]): RunStatus {
  return (
    ENDED_RUN_STATUSES_WORST_FIRST.find(status =>
      rows.some(row => !row.active && row.state === status)
    ) ?? 'done'
  );
}

/** Active rows split into those computing (or about to) and those only waiting. */
export function countRunningJobs(
  rows: Pick<RunningJobRow, 'active' | 'waiting'>[]
): RunningJobsCounts {
  const active = rows.filter(row => row.active);
  const waiting = active.filter(row => !!row.waiting);
  return {
    running: active.length - waiting.length,
    waiting: waiting.length,
    stale: waiting.filter(row => row.waiting === 'stale').length,
  };
}

export function rowElapsedMs(row: Pick<RunningJobRow, 'startedAt' | 'endedAt'>, now: number) {
  return Math.max(0, (row.endedAt ?? now) - row.startedAt);
}

/**
 * State of a run requested from the viewer, from the run detail the results
 * provider already polls. Without a status yet the run has just been accepted
 * (queued), or was already active when requested (running, ids unknown).
 */
export function pendingRunState(
  run: Pick<PendingViewerModelRun, 'runId' | 'executionId' | 'modelName'>,
  status: ViewerModelRunStatus | null | undefined
): RunningJobState {
  if (!status) {
    return run.runId ? 'queued' : 'running';
  }

  const execution = pendingRunExecution(status, run);

  const ownStatus = runStatusFromExecution(execution?.status);
  if (ownStatus === 'queued' || ownStatus === 'running') {
    return ownStatus;
  }
  if (ownStatus) {
    // The model has ended, whatever the others do; its end is being recorded.
    return 'finishing';
  }

  const wholeRun = runStatus(status);
  if (wholeRun === null || wholeRun === 'running') {
    return 'running';
  }
  return wholeRun === 'queued' ? 'queued' : 'finishing';
}

/** The same, in the shared run vocabulary: storing the result is still running. */
export function pendingRunStatus(
  run: Pick<PendingViewerModelRun, 'runId' | 'executionId' | 'modelName'>,
  status: ViewerModelRunStatus | null | undefined
): ActiveRunStatus {
  return pendingRunState(run, status) === 'queued' ? 'queued' : 'running';
}

type ProcessingRunCounts = Pick<
  ProcessingRun,
  | 'phase'
  | 'outcome'
  | 'expectedModels'
  | 'pendingModels'
  | 'queuedModels'
  | 'runningModels'
  | 'completedModels'
  | 'failedModels'
  | 'skippedModels'
  | 'cancelledModels'
> &
  Pick<ProcessingRun, 'cancelledAt' | 'waitingReason'>;

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Models of the run that have ended, whatever their result. */
export function processingRunEndedModels(run: ProcessingRunCounts): number {
  return (
    count(run.completedModels) +
    count(run.failedModels) +
    count(run.skippedModels) +
    count(run.cancelledModels)
  );
}

export function processingRunState(run: ProcessingRunCounts): RunningJobState {
  const status = runStatus(run) ?? 'running';
  if (status !== 'running') {
    return status;
  }

  const expected = count(run.expectedModels);
  const waiting = count(run.pendingModels) + count(run.queuedModels) + count(run.runningModels);
  return expected > 0 && waiting === 0 && processingRunEndedModels(run) >= expected
    ? 'finishing'
    : 'running';
}

/**
 * Why an active run is not computing, when the backend says so. A run with a
 * model running is never waiting, whatever is reported.
 */
export function processingRunWaiting(run: ProcessingRunCounts): RunningJobWaiting | undefined {
  if (!isActiveRun(run) || count(run.runningModels) > 0) {
    return undefined;
  }
  switch (run.waitingReason) {
    case 'study_growing':
      return 'exam';
    case 'stale':
      return 'stale';
    default:
      return undefined;
  }
}

/** "N of M" for a run of several models; null when the backend gives no total. */
export function processingRunProgress(run: ProcessingRunCounts) {
  const total = count(run.expectedModels);
  if (total < 1) {
    return null;
  }
  return { done: Math.min(processingRunEndedModels(run), total), total };
}

function parseTime(value: string | null | undefined): number | null {
  const time = value ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? null : time;
}

export interface SelectRunningJobsInput {
  studyInstanceUID: string | null;
  pendingRuns: PendingViewerModelRun[];
  pendingRunStatuses?: ReadonlyMap<PendingViewerModelRun, ViewerModelRunStatus>;
  endedRuns?: EndedViewerModelRun[];
  // The run the foreground "Running…" pop-up is showing, if any.
  foregroundRun?: PendingViewerModelRun | null;
  // The study's server processing run, as last polled.
  processingRun?: ProcessingRun | null;
  // When this client first saw the processing run / saw it end.
  processingRunSeenAt?: number | null;
  processingRunEndedAt?: number | null;
  now: number;
  lingerMs?: number;
}

export function pendingRunRowId(run: PendingViewerModelRun): string {
  const phase = run.runPhase && run.runPhase !== DIAGNOSTIC_PHASE ? `:${run.runPhase}` : '';
  return `model:${run.runId ?? 'active'}:${run.key}:${run.requestedAt}${phase}`;
}

// The phase of a run of another procedure phase, from its request or from its result.
function otherPhaseOf(
  run: PendingViewerModelRun,
  result: ViewerModelResult | null
): { runPhase?: string } {
  const phase =
    run.runPhase && run.runPhase !== DIAGNOSTIC_PHASE
      ? run.runPhase
      : result && !isDiagnosticResult(result)
        ? resultPhase(result)
        : null;
  return phase ? { runPhase: phase } : {};
}

// The coverage a finished processing run is shown with: that of its one provisional result,
// or "partial" without numbers when several of its results are provisional. None otherwise.
function provisionalCoverageOf(
  executions: ReadonlyArray<{ status: string; examCoverage?: ExamCoverage }>,
  // What the work list said of the run, when its executions could not be read at its end.
  run: { examCoverage?: ExamCoverage } = {}
): { examCoverage?: ExamCoverage } {
  const provisional = executions.filter(
    execution => execution.status === 'completed' && isProvisional(execution)
  );
  if (!provisional.length) {
    return isProvisional(run) && run.examCoverage ? { examCoverage: run.examCoverage } : {};
  }
  return {
    examCoverage:
      provisional.length === 1 && provisional[0].examCoverage
        ? provisional[0].examCoverage
        : { kind: 'partial', seriesRead: null, seriesAnnounced: null, reason: null },
  };
}

/**
 * Rows of the indicator for the study open in the viewer: runs requested from
 * the viewer that are still pending, the study's server processing run while
 * it is active, and both for `lingerMs` after they end.
 */
export function selectRunningJobs({
  studyInstanceUID,
  pendingRuns,
  pendingRunStatuses,
  endedRuns = [],
  foregroundRun = null,
  processingRun = null,
  processingRunSeenAt = null,
  processingRunEndedAt = null,
  now,
  lingerMs = RUNNING_JOBS_LINGER_MS,
}: SelectRunningJobsInput): RunningJobsSummary {
  const uid = studyInstanceUID?.trim() || null;

  const rows: RunningJobRow[] = [];
  // Runs requested from the viewer, on any exam of the patient (the AI menu
  // runs models on exams that are not the open one, or not even loaded).
  const studyPendingRuns = pendingRuns;

  endedRuns
    .filter(
      ended =>
        // The pop-up already showed how a run the user waited on ended.
        !ended.foreground &&
        now - ended.endedAt < lingerMs &&
        // A newer run of the same model, exam and phase replaces the finished row.
        !studyPendingRuns.some(
          run =>
            run.key === ended.run.key &&
            run.studyInstanceUID === ended.run.studyInstanceUID &&
            (run.runPhase?.trim() || DIAGNOSTIC_PHASE) ===
              (ended.run.runPhase?.trim() || DIAGNOSTIC_PHASE)
        )
    )
    .forEach(ended => {
      rows.push({
        id: pendingRunRowId(ended.run),
        kind: 'model',
        modelName: ended.run.modelName,
        trigger: 'VIEWER_REQUEST',
        state: endedRunStatus(ended),
        active: false,
        startedAt: ended.run.requestedAt,
        endedAt: ended.endedAt,
        progress: null,
        runningModelNames: [],
        result: ended.outcome === 'completed' ? ended.result : null,
        ...otherPhaseOf(ended.run, ended.result),
        ...(ended.outcome === 'completed' && isProvisional(ended.result) && ended.result
          ? { examCoverage: ended.result.examCoverage }
          : {}),
      });
    });

  studyPendingRuns
    // The foreground pop-up is already showing this run.
    .filter(run => run !== foregroundRun)
    .forEach(run => {
      const status = pendingRunStatuses?.get(run);
      const state = pendingRunState(run, status);
      rows.push({
        id: pendingRunRowId(run),
        kind: 'model',
        modelName: run.modelName,
        trigger: 'VIEWER_REQUEST',
        state,
        active: true,
        startedAt: run.requestedAt,
        endedAt: null,
        progress: null,
        runningModelNames: [],
        result: null,
        ...otherPhaseOf(run, null),
        // Never offered once the model is computing, whatever is reported.
        // An adopted run is someone else's and may compute other models too.
        ...(run.runId && !run.adopted && state === 'queued' && status?.cancellable === true
          ? { cancelRunId: run.runId }
          : {}),
      });
    });

  if (uid && processingRun && processingRun.studyInstanceUID === uid) {
    const state = processingRunState(processingRun);
    const active = isRunningJobStateActive(state);
    const viewerRunIds = [
      ...studyPendingRuns.map(run => run.runId),
      ...endedRuns.map(ended => ended.run.runId),
    ];
    // A run requested from the viewer is a processing run too: it is shown
    // once, as its model row. A viewer run whose ids are unknown (it was
    // already active) is the study's single-model viewer run.
    const shownAsModelRow =
      (viewerRunIds.includes(processingRun.id) &&
        // One model of an automatic run can be followed as a viewer run too.
        (processingRun.trigger === 'VIEWER_REQUEST' || processingRun.expectedModels <= 1)) ||
      (processingRun.trigger === 'VIEWER_REQUEST' &&
        studyPendingRuns.some(run => !run.runId) &&
        processingRun.expectedModels <= 1);
    const lingering =
      !active && processingRunEndedAt !== null && now - processingRunEndedAt < lingerMs;

    if (!shownAsModelRow && (active || lingering)) {
      const startedAt =
        parseTime(processingRun.startedAt) ??
        parseTime(processingRun.createdAt) ??
        processingRunSeenAt ??
        now;
      const executions = processingRun.modelExecutions ?? [];
      const single = processingRun.expectedModels === 1 && executions.length === 1;
      const waiting = active ? processingRunWaiting(processingRun) : undefined;
      rows.push({
        id: `processing:${processingRun.id}`,
        kind: 'processing',
        modelName: single ? executions[0].modelName : null,
        trigger: processingRun.trigger ?? null,
        state,
        active,
        startedAt,
        endedAt: active ? null : (processingRunEndedAt ?? now),
        progress: single ? null : processingRunProgress(processingRun),
        runningModelNames: single
          ? []
          : executions
              .filter(execution => execution.status === 'running')
              .map(execution => execution.modelName),
        result: null,
        ...(waiting ? { waiting } : {}),
        ...(!active ? provisionalCoverageOf(executions, processingRun) : {}),
        ...(active && processingRun.cancellable === true ? { cancelRunId: processingRun.id } : {}),
      });
    }
  }

  return { rows, activeCount: rows.filter(row => row.active).length };
}
