import type { ModelPower } from './modelPower';
import { isActiveRunStatus, type RunStatus } from './runStatus';

/**
 * State of one (model, exam) row of the AI menu, in the shared vocabularies of
 * runs and of model power. A skipped or cancelled run leaves the model
 * runnable again.
 */
export type ModelRowState =
  | Exclude<ModelPower, 'running'>
  | 'runnable'
  | Extract<RunStatus, 'queued' | 'running' | 'done' | 'failed'>;

export const MODEL_ROW_STATES: readonly ModelRowState[] = [
  'sleeping',
  'waking',
  'idle_stopping',
  'unavailable',
  'runnable',
  'queued',
  'running',
  'done',
  'failed',
];

export const MODEL_ROW_EVENTS = [
  // What the user can ask for on the row.
  'wake',
  // Run or Rerun.
  'run',
  // How a wake from this tab ends.
  'woken',
  'wakeFailed',
  // The list of models was read again and reports the model's power.
  'powerSeen',
  // A run nobody asked for on this row appears: automatic, or another user's.
  'runSeen',
  'started',
  'completed',
  'failed',
  // The run ended without a result or a failure: cancelled or skipped.
  'released',
] as const;

export type ModelRowEvent = (typeof MODEL_ROW_EVENTS)[number];

const ACTIVE = ['queued', 'running'] as const;
// The model's power shows on the row again once no run is active.
const NOT_READY = ['waking', 'idle_stopping', 'unavailable'] as const;

/**
 * The legal moves of a row: every state an event can lead to, the usual one
 * first. An event that is not listed for a state is not possible there, and
 * the menu offers no control for it. A test derives the same table from
 * modelRowState() over every combination of the stores.
 */
export const MODEL_ROW_TRANSITIONS: Readonly<
  Record<ModelRowState, Readonly<Partial<Record<ModelRowEvent, readonly ModelRowState[]>>>>
> = {
  // Running a sleeping model wakes it, then queues the run.
  sleeping: {
    wake: ['waking'],
    run: ['waking'],
    powerSeen: ['runnable', 'failed', ...NOT_READY],
    runSeen: ACTIVE,
  },
  // A row that already had a result or a failed run returns to it.
  waking: {
    woken: ['runnable', 'done', 'failed'],
    wakeFailed: ['sleeping', 'done', 'failed', 'idle_stopping', 'unavailable'],
    powerSeen: ['runnable', 'sleeping', 'done', 'failed', 'idle_stopping', 'unavailable'],
    runSeen: ACTIVE,
  },
  idle_stopping: {
    powerSeen: ['sleeping', 'runnable', 'done', 'failed', 'waking', 'unavailable'],
    runSeen: ACTIVE,
  },
  unavailable: {
    powerSeen: ['sleeping', 'runnable', 'done', 'failed', 'waking', 'idle_stopping'],
    runSeen: ACTIVE,
  },
  // 'running' at once when the backend answers that the model already runs (409).
  runnable: { run: ACTIVE, powerSeen: ['sleeping', ...NOT_READY], runSeen: ACTIVE },
  queued: {
    started: ['running'],
    completed: ['done', ...NOT_READY],
    failed: ['failed', 'sleeping', ...NOT_READY],
    released: ['runnable', 'done', 'sleeping', ...NOT_READY],
  },
  running: {
    completed: ['done', ...NOT_READY],
    failed: ['failed', 'sleeping', ...NOT_READY],
    released: ['runnable', 'done', 'sleeping', ...NOT_READY],
  },
  // Rerun of a model that sleeps wakes it first.
  done: { run: [...ACTIVE, 'waking'], powerSeen: NOT_READY, runSeen: ACTIVE },
  failed: {
    run: [...ACTIVE, 'waking'],
    powerSeen: ['sleeping', ...NOT_READY],
    runSeen: ACTIVE,
  },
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
  power: ModelPower;
  // This tab is already waking the model.
  wakingHere: boolean;
  // The run that counts for the row (latestRun), if any.
  run: RunStatus | null;
  // The exam has a stored result of the model.
  hasResult: boolean;
}

/** The one place that decides the state of an AI menu row. */
export function modelRowState({ power, wakingHere, run, hasResult }: ModelRowInput): ModelRowState {
  if (isActiveRunStatus(run)) {
    return run;
  }
  if (wakingHere) {
    return 'waking';
  }
  if (power !== 'running' && power !== 'sleeping') {
    return power;
  }
  // Rerun wakes the model, so a row with a result stays usable while it sleeps.
  if (power === 'sleeping' && !hasResult && run !== 'done') {
    return 'sleeping';
  }
  if (run === 'failed') {
    return 'failed';
  }
  return hasResult || run === 'done' ? 'done' : 'runnable';
}

export interface KnownRun {
  status: RunStatus;
  // ISO time or epoch milliseconds; null while active or when unknown.
  endedAt: string | number | null;
}

function endTime(run: KnownRun): number {
  const time = typeof run.endedAt === 'string' ? Date.parse(run.endedAt) : run.endedAt;
  return time === null || Number.isNaN(time) ? -Infinity : time;
}

/**
 * Which of two runs of the model counts: an active one, else the one that
 * ended last. `first` wins when that cannot be told.
 */
export function latestRun(first: KnownRun | null, second: KnownRun | null): RunStatus | null {
  if (!first || !second) {
    return (first ?? second)?.status ?? null;
  }
  if (isActiveRunStatus(first.status) || isActiveRunStatus(second.status)) {
    return isActiveRunStatus(first.status) ? first.status : second.status;
  }
  return endTime(second) > endTime(first) ? second.status : first.status;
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
