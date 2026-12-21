import { useSyncExternalStore } from 'react';
import { onAuthenticatedSessionCleared } from '@pacs-ai/extension-core/src/utils/authenticatedSession';
import type { RunningJobRow } from './types';

/**
 * Sleeping models the AI menu is starting (their container wakes up before the
 * requested run can be sent). The bottom-right run card shows them as
 * "starting" rows; once the model is up, the run itself takes over the row.
 * Rows never contain a patient or study identifier.
 */
/** What identifies a registered model from one list to the next. */
export interface ModelIdentity {
  modelName: string;
  version?: string | null;
  modelId?: string | null;
  registrationId?: string | null;
}

export interface WakingModel {
  id: string;
  // One model has at most one 'starting' row.
  model: ModelIdentity;
  modelName: string;
  startedAt: number;
  // 'failed' rows linger like any ended run, then disappear.
  state: 'starting' | 'failed';
  endedAt: number | null;
}

let waking: WakingModel[] = [];
const listeners = new Set<() => void>();
let counter = 0;

interface Wake {
  model: ModelIdentity;
  abort: AbortController;
  // The runs that wait for the model, by exam.
  runs: Map<string, (value: unknown) => Promise<void> | void>;
}

let wakes: Wake[] = [];

function emit() {
  listeners.forEach(listener => listener());
}

/**
 * Whether two entries are the same registered model. The ids are compared only
 * when both have them: the plain list of running models carries no
 * registration id.
 */
export function isSameModel(a: ModelIdentity, b: ModelIdentity): boolean {
  return (
    a.modelName === b.modelName &&
    (!a.version || !b.version || a.version === b.version) &&
    (!a.modelId || !b.modelId || a.modelId === b.modelId) &&
    (!a.registrationId || !b.registrationId || a.registrationId === b.registrationId)
  );
}

export function isModelWaking(items: WakingModel[], model: ModelIdentity): boolean {
  return items.some(item => item.state === 'starting' && isSameModel(item.model, model));
}

export interface WakeRequest<T> {
  model: ModelIdentity;
  // Name shown on the run card.
  label: string;
  // Starts the model and resolves once it is up.
  start: (signal: AbortSignal) => Promise<T>;
  // A run to send as soon as the model is up; `key` is its exam.
  run?: { key: string; onUp: (value: T) => Promise<void> | void };
}

/**
 * The only way to wake a model from this tab. While the model is starting, a
 * second request never starts another wake: it returns null, and a run it
 * brings joins the wake in progress (once per exam). The model counts as
 * waking until the runs that wait for it are sent, so its row never offers
 * them again in between.
 *
 * The promise rejects when the model could not be started. It resolves without
 * running anything when the session ended meanwhile.
 */
export function wakeModelOnce<T>({
  model,
  label,
  start,
  run,
}: WakeRequest<T>): Promise<void> | null {
  const inProgress = wakes.find(wake => isSameModel(wake.model, model));
  if (inProgress) {
    if (run && !inProgress.runs.has(run.key)) {
      inProgress.runs.set(run.key, run.onUp);
    }
    return null;
  }

  const id = addWakingModel(model, label);
  const abort = new AbortController();
  const wake: Wake = { model, abort, runs: new Map() };
  if (run) {
    wake.runs.set(run.key, run.onUp);
  }
  wakes = [...wakes, wake];
  const end = (outcome: 'started' | 'failed') => {
    wakes = wakes.filter(item => item !== wake);
    endWakingModel(id, outcome);
  };
  const drive = async () => {
    let value: T;
    try {
      value = await start(abort.signal);
    } catch (error) {
      if (abort.signal.aborted) {
        return;
      }
      end('failed');
      throw error;
    }
    const sent = new Set<string>();
    const nextRun = () => [...wake.runs].find(([key]) => !sent.has(key));
    // A run can join while the ones before it are being sent.
    for (let next = nextRun(); next && !abort.signal.aborted; next = nextRun()) {
      const [key, onUp] = next;
      sent.add(key);
      await Promise.resolve(value)
        .then(onUp)
        .catch(() => undefined);
    }
    end('started');
  };
  return drive();
}

function addWakingModel(model: ModelIdentity, modelName: string, now = Date.now()): string {
  counter += 1;
  const id = `waking:${counter}:${now}`;
  // A new attempt replaces the row of an earlier, failed one.
  waking = [
    ...waking.filter(item => !isSameModel(item.model, model)),
    { id, model, modelName, startedAt: now, state: 'starting', endedAt: null },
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

/** Forgets every waking model and stops waiting for them. */
export function resetWakingModels() {
  wakes.forEach(wake => wake.abort.abort());
  wakes = [];
  waking = [];
  emit();
}

// A wake belongs to the session that asked for it.
onAuthenticatedSessionCleared(resetWakingModels);
