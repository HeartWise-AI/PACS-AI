import type { ExamCoverage } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import type { RunStatus } from '@pacs-ai/extension-core/src/runStatus';
import type { ViewerModelResult } from '../viewerResults/types';

// The shared run statuses, and two moments only this card tells apart.
export type RunningJobState =
  | RunStatus
  // A sleeping model is being started for this run (its container wakes up).
  | 'starting'
  // The models are done; the result is being stored.
  | 'finishing';

// Why an active run computes nothing: 'exam' while the study still receives
// images (the exam is in progress), 'stale' when its models were never started.
export type RunningJobWaiting = 'exam' | 'stale';

// 'model': one model run requested from the viewer. 'processing': a server
// processing run of the study (automatic or reprocess), usually several models.
export type RunningJobKind = 'model' | 'processing';

// Counts reported by the backend for a processing run. Never estimated.
export interface RunningJobProgress {
  done: number;
  total: number;
}

export interface RunningJobRow {
  // Stable across polls; never contains a patient or study identifier.
  id: string;
  kind: RunningJobKind;
  // Model name for 'model' rows; null for 'processing' rows, which are
  // titled from the trigger.
  modelName: string | null;
  trigger: string | null;
  state: RunningJobState;
  active: boolean;
  // Epoch milliseconds the elapsed time counts from.
  startedAt: number;
  // Epoch milliseconds the run ended (elapsed time stops there), else null.
  endedAt: number | null;
  progress: RunningJobProgress | null;
  // Names of the models running right now in a 'processing' row.
  runningModelNames: string[];
  // Stored result a finished 'model' row opens, when there is one.
  result: ViewerModelResult | null;
  // The procedure phase of a run of another phase than the diagnostic one: said on the row,
  // with the warning of such a reading.
  runPhase?: string;
  // Set only when the backend says why the active run is not computing.
  waiting?: RunningJobWaiting;
  // Backend run to cancel; set only while the backend reports it cancellable.
  cancelRunId?: string;
  // Set on a finished row whose result was made while the exam was still arriving: the row
  // says so, and is not the green of a completed run.
  examCoverage?: ExamCoverage;
}

// Where the inline cancellation of a row stands.
export interface RunningJobCancelState {
  phase: 'confirming' | 'submitting' | 'error' | 'cancelled';
  // With 'error': 'tooLate' when nothing can be cancelled any more,
  // 'forbidden' when this user may not cancel it.
  error?: 'failed' | 'tooLate' | 'forbidden';
  // With 'cancelled': epoch milliseconds the cancellation was confirmed.
  at?: number;
}

export interface RunningJobsCounts {
  // Active rows that are computing or about to.
  running: number;
  // Active rows that only wait (exam in progress, or never started).
  waiting: number;
  stale: number;
}

export interface RunningJobsSummary {
  rows: RunningJobRow[];
  activeCount: number;
}
