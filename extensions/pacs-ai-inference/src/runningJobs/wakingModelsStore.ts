import { useSyncExternalStore } from 'react';
import type { RunningJobRow } from './types';

/**
 * Sleeping models the AI menu is starting (their container wakes up before the
 * requested run can be sent). The bottom-right run card shows them as
 * "starting" rows; once the model is up, the run itself takes over the row.
 * Rows never contain a patient or study identifier.
 */
export interface WakingModel {
  id: string;
  // wakingModelKey(): one model has at most one 'starting' row.
  modelKey: string;
  modelName: string;
  startedAt: number;
  // 'failed' rows linger like any ended run, then disappear.
  state: 'starting' | 'failed';
  endedAt: number | null;
}

let waking: WakingModel[] = [];
const listeners = new Set<() => void>();
let counter = 0;

// The wakes in progress, with the runs that wait for each of them.
const wakes = new Map<string, { promise: Promise<unknown>; runs: Set<string> }>();

function emit() {
  listeners.forEach(listener => listener());
}

/** Identifies a model across its sleep: its container id changes on wake-up. */
export function wakingModelKey(model: {
  registrationId?: string | null;
  modelName: string;
  version?: string | null;
}): string {
  return model.registrationId?.trim() || `${model.modelName}@${model.version ?? ''}`;
}

export function isModelWaking(items: WakingModel[], modelKey: string): boolean {
  return items.some(item => item.modelKey === modelKey && item.state === 'starting');
}

/**
 * The only way to wake a model from this tab. While the model is starting, a
 * second request never starts another wake: it returns null (nothing to do),
 * unless it brings a run (`runKey`) that is not waiting yet, which then joins
 * the wake in progress.
 */
export function wakeModelOnce<T>(
  modelKey: string,
  modelName: string,
  start: () => Promise<T>,
  runKey: string | null = null
): { promise: Promise<T>; joined: boolean } | null {
  const inProgress = wakes.get(modelKey);
  if (inProgress) {
    if (runKey === null || inProgress.runs.has(runKey)) {
      return null;
    }
    inProgress.runs.add(runKey);
    return { promise: inProgress.promise as Promise<T>, joined: true };
  }
  const id = addWakingModel(modelKey, modelName);
  const end = (outcome: 'started' | 'failed') => {
    if (wakes.get(modelKey) === wake) {
      wakes.delete(modelKey);
    }
    endWakingModel(id, outcome);
  };
  const promise = start().then(
    value => {
      end('started');
      return value;
    },
    error => {
      end('failed');
      throw error;
    }
  );
  const wake = { promise, runs: new Set(runKey === null ? [] : [runKey]) };
  wakes.set(modelKey, wake);
  return { promise, joined: false };
}

function addWakingModel(modelKey: string, modelName: string, now = Date.now()): string {
  counter += 1;
  const id = `waking:${counter}:${now}`;
  // A new attempt replaces the row of an earlier, failed one.
  waking = [
    ...waking.filter(item => item.modelKey !== modelKey),
    { id, modelKey, modelName, startedAt: now, state: 'starting', endedAt: null },
  ];
  emit();
  return id;
}

/** The model is up (the run row replaces this one) or could not be started. */
function endWakingModel(id: string, outcome: 'started' | 'failed', now = Date.now()) {
  if (outcome === 'started') {
    waking = waking.filter(item => item.id !== id);
  } else {
    waking = waking.map(item =>
      item.id === id ? { ...item, state: 'failed', endedAt: now } : item
    );
  }
  emit();
}

export function getWakingModels(): WakingModel[] {
  return waking;
}

export function subscribeWakingModels(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useWakingModels(): WakingModel[] {
  return useSyncExternalStore(subscribeWakingModels, getWakingModels, getWakingModels);
}

/** Rows for the run card: starting rows, and failed ones for `lingerMs`. */
export function wakingModelRows(
  items: WakingModel[],
  now: number,
  lingerMs: number
): RunningJobRow[] {
  return items
    .filter(
      item => item.state === 'starting' || (item.endedAt !== null && now - item.endedAt < lingerMs)
    )
    .map(item => ({
      id: item.id,
      kind: 'model' as const,
      modelName: item.modelName,
      trigger: 'VIEWER_REQUEST',
      state: item.state,
      active: item.state === 'starting',
      startedAt: item.startedAt,
      endedAt: item.endedAt,
      progress: null,
      runningModelNames: [],
      result: null,
    }));
}

/** Test helper: forget every waking model. */
export function resetWakingModels() {
  waking = [];
  wakes.clear();
  emit();
}
