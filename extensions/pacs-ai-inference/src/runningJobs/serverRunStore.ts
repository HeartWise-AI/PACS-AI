import { useSyncExternalStore } from 'react';
import type { ProcessingRun } from '@pacs-ai/extension-core/src/studyProcessing/types';

// The study's server processing run (automatic, or another user's), model by
// model. The running-jobs indicator already polls that run and publishes it
// here, so the AI menu can show which models it is computing without polling
// anything itself. Listeners hear about real changes only, not every poll.

export interface ServerModelRun {
  executionId: string;
  modelName: string;
  modelVersion: string | null;
  // The backend's execution status.
  status: string;
  completedAt: string | null;
}

export interface ServerRun {
  studyInstanceUID: string;
  runId: string;
  active: boolean;
  models: ServerModelRun[];
}

let current: { run: ServerRun; signature: string } | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach(listener => listener());
}

export function publishServerRun(run: ProcessingRun | null | undefined): void {
  if (!run) {
    if (current) {
      current = null;
      emit();
    }
    return;
  }
  const next: ServerRun = {
    studyInstanceUID: run.studyInstanceUID,
    runId: run.id,
    active: run.phase !== 'TERMINAL',
    models: (run.modelExecutions ?? []).map(execution => ({
      executionId: execution.id,
      modelName: execution.modelName,
      modelVersion: execution.modelVersion ?? null,
      status: execution.status,
      completedAt: execution.completedAt ?? null,
    })),
  };
  const signature = JSON.stringify(next);
  if (current?.signature === signature) {
    return;
  }
  current = { run: next, signature };
  emit();
}

export function getServerRun(): ServerRun | null {
  return current?.run ?? null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useServerRun(): ServerRun | null {
  return useSyncExternalStore(subscribe, getServerRun, getServerRun);
}

// Opening the AI menu asks the indicator for one more look at the study's run:
// it only polls while it knows of an active one, so a run that started after
// the viewer opened would otherwise stay unknown.
let checkRequests = 0;
const checkListeners = new Set<() => void>();

export function requestServerRunCheck(): void {
  checkRequests += 1;
  checkListeners.forEach(listener => listener());
}

function subscribeChecks(listener: () => void): () => void {
  checkListeners.add(listener);
  return () => checkListeners.delete(listener);
}

const getCheckRequests = () => checkRequests;

export function useServerRunCheckRequests(): number {
  return useSyncExternalStore(subscribeChecks, getCheckRequests, getCheckRequests);
}
