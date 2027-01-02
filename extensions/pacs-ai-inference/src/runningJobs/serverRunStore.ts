import { useSyncExternalStore } from 'react';
import {
  isActiveRun,
  isActiveRunStatus,
  runStatusFromExecution,
} from '@pacs-ai/extension-core/src/runStatus';
import type { ExamCoverage } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import type { ProcessingRun } from '@pacs-ai/extension-core/src/studyProcessing/types';

// The server processing run (automatic, or another user's) of each open exam,
// model by model. The running-jobs indicator already polls those runs and
// publishes them here, so the AI menu can show which models they compute
// without polling anything itself. Listeners hear about real changes only,
// not every poll.

export interface ServerModelRun {
  executionId: string;
  modelName: string;
  modelVersion: string | null;
  // The backend's execution status.
  status: string;
  // When it ended; null while it has not, or when the backend does not say.
  endedAt: string | null;
  // The procedure phase of an execution of another phase than the diagnostic one.
  runPhase?: string;
  // Whether its result was made on the whole exam; absent when the backend does not say.
  examCoverage?: ExamCoverage;
}

export interface ServerRun {
  studyInstanceUID: string;
  runId: string;
  active: boolean;
  models: ServerModelRun[];
}

// By study instance UID.
export type ServerRuns = ReadonlyMap<string, ServerRun>;

let current: ServerRuns = new Map();
let signature = '[]';
const listeners = new Set<() => void>();

function toServerRun(run: ProcessingRun): ServerRun {
  return {
    studyInstanceUID: run.studyInstanceUID,
    runId: run.id,
    active: isActiveRun(run),
    models: (run.modelExecutions ?? []).map(execution => ({
      executionId: execution.id,
      modelName: execution.modelName,
      modelVersion: execution.modelVersion ?? null,
      ...(execution.runPhase?.trim() ? { runPhase: execution.runPhase.trim() } : {}),
      ...(execution.examCoverage ? { examCoverage: execution.examCoverage } : {}),
      status: execution.status,
      // A failed execution often carries no completion time.
      endedAt: isActiveRunStatus(runStatusFromExecution(execution.status))
        ? null
        : (execution.completedAt ?? execution.updatedAt ?? null),
    })),
  };
}

export function publishServerRuns(runs: ProcessingRun[]): void {
  const next = runs.map(toServerRun);
  const nextSignature = JSON.stringify(next);
  if (nextSignature === signature) {
    return;
  }
  signature = nextSignature;
  current = new Map(next.map(run => [run.studyInstanceUID, run]));
  listeners.forEach(listener => listener());
}

export function getServerRuns(): ServerRuns {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useServerRuns(): ServerRuns {
  return useSyncExternalStore(subscribe, getServerRuns, getServerRuns);
}

// Opening the AI menu asks the indicator for one more look at the exams' runs:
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
