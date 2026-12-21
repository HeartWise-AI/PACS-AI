import { isActiveRunStatus, type RunStatus } from './runStatus';

/**
 * State of one (model, exam) row of the AI menu. The run part reuses the
 * shared run vocabulary; a run that was skipped or cancelled leaves the model
 * runnable again.
 */
export type ModelRowState =
  | 'sleeping'
  | 'waking'
  | 'runnable'
  | Extract<RunStatus, 'queued' | 'running' | 'done' | 'failed'>;

export const MODEL_ROW_STATES: readonly ModelRowState[] = [
  'sleeping',
  'waking',
  'runnable',
  'queued',
  'running',
  'done',
  'failed',
];

export const MODEL_ROW_EVENTS = [
  'wake',
  'woken',
  'wakeFailed',
  // Run or Rerun.
  'run',
  'started',
  'completed',
  'failed',
  // The run ended without a result or a failure: cancelled or skipped.
  'released',
] as const;

export type ModelRowEvent = (typeof MODEL_ROW_EVENTS)[number];

/**
 * The legal moves of a row. An event that is not listed for a state is not
 * possible there, and the menu offers no control for it. The first target is
 * the usual one; the others apply to a row that already had a result or a
 * failed run (it returns to it), or whose model sleeps (Rerun wakes it first).
 */
export const MODEL_ROW_TRANSITIONS: Readonly<
  Record<ModelRowState, Readonly<Partial<Record<ModelRowEvent, readonly ModelRowState[]>>>>
> = {
  // Running a sleeping model wakes it, then queues the run.
  sleeping: { wake: ['waking'], run: ['waking'] },
  waking: {
    woken: ['runnable', 'done', 'failed'],
    wakeFailed: ['sleeping', 'done', 'failed'],
  },
  runnable: { run: ['queued'] },
  queued: {
    started: ['running'],
    completed: ['done'],
    failed: ['failed'],
    released: ['runnable', 'done'],
  },
  running: { completed: ['done'], failed: ['failed'], released: ['runnable', 'done'] },
  done: { run: ['queued', 'waking'] },
  failed: { run: ['queued', 'waking'] },
};

/** Where `event` can take a row in `state`; empty when it is not possible. */
export function modelRowTargets(
  state: ModelRowState,
  event: ModelRowEvent
): readonly ModelRowState[] {
  return MODEL_ROW_TRANSITIONS[state][event] ?? [];
}

export function modelRowAllows(state: ModelRowState, event: ModelRowEvent): boolean {
  return modelRowTargets(state, event).length > 0;
}

export interface ModelRowInput {
  // The model's container, as the available-models list reports it.
  power: 'running' | 'sleeping' | 'waking';
  // This tab is already waking the model.
  wakingHere: boolean;
  // The run requested from this viewer: its status, or how the last one ended.
  // Null when there is none, or when a newer result has replaced it.
  viewerRun: RunStatus | null;
  // The same for the exam's server run (automatic, or another user's).
  serverRun: RunStatus | null;
  // The exam has a stored result of the model.
  hasResult: boolean;
}

/** The one place that decides the state of an AI menu row. */
export function modelRowState({
  power,
  wakingHere,
  viewerRun,
  serverRun,
  hasResult,
}: ModelRowInput): ModelRowState {
  if (isActiveRunStatus(viewerRun)) {
    return viewerRun;
  }
  if (isActiveRunStatus(serverRun)) {
    return serverRun;
  }
  if (wakingHere || power === 'waking') {
    return 'waking';
  }
  const last = viewerRun ?? serverRun;
  if (power === 'sleeping' && !hasResult && last !== 'done') {
    return 'sleeping';
  }
  if (last === 'failed') {
    return 'failed';
  }
  return hasResult || last === 'done' ? 'done' : 'runnable';
}

export type ModelRowSection = 'run' | 'running' | 'results';

/**
 * The menu section of a row. A model that already has a result stays in the
 * results while it runs again, so the earlier result remains reachable.
 */
export function modelRowSection(state: ModelRowState, hasResult: boolean): ModelRowSection {
  if (hasResult || state === 'done') {
    return 'results';
  }
  return isActiveRunStatus(state) ? 'running' : 'run';
}
