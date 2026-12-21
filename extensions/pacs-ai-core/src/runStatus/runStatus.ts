/**
 * The one vocabulary for the status of a model run in the viewer. Every place
 * that shows a run (AI menu, running-jobs card, drawer, work list) is meant to
 * use these words, so one run never reads differently on two screens.
 */
export const RUN_STATUSES = [
  'queued',
  'running',
  'done',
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

/** Status of one model execution, from the backend's `execution.status`. */
export function runStatusFromExecution(status: string | null | undefined): RunStatus | null {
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
