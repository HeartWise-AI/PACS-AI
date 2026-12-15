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
  modelName: string;
  startedAt: number;
  // 'failed' rows linger like any ended run, then disappear.
  state: 'starting' | 'failed';
  endedAt: number | null;
}

let waking: WakingModel[] = [];
const listeners = new Set<() => void>();
let counter = 0;

function emit() {
  listeners.forEach(listener => listener());
}

export function addWakingModel(modelName: string, now = Date.now()): string {
  counter += 1;
  const id = `waking:${counter}:${now}`;
  waking = [...waking, { id, modelName, startedAt: now, state: 'starting', endedAt: null }];
  emit();
  return id;
}

/** The model is up (the run row replaces this one) or could not be started. */
export function endWakingModel(id: string, outcome: 'started' | 'failed', now = Date.now()) {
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
  emit();
}
