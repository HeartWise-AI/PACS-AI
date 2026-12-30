import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createStudyProcessingRESTRepository,
  type StudyProcessingRESTRepository,
} from '@pacs-ai/extension-core/src/studyProcessing/restRepository';
import { isActiveRun } from '@pacs-ai/extension-core/src/runStatus';
import type {
  ProcessingRun,
  StudyProcessingSummary,
} from '@pacs-ai/extension-core/src/studyProcessing/types';

export const STUDY_PROCESSING_RUN_POLL_INTERVAL_MS = 5_000;
// Longest wait between retries of a status check that failed.
export const STUDY_PROCESSING_RUN_RETRY_MAX_MS = 60_000;

export type StudyProcessingRunPollRepository = Pick<
  StudyProcessingRESTRepository,
  'loadWorklistStudyStatuses' | 'loadProcessingRunDetail'
>;

export interface StudyProcessingRunPollState {
  run: ProcessingRun | null;
  // Client time the run was first seen / seen to have ended.
  seenAt: number | null;
  endedAt: number | null;
}

export interface UseStudyProcessingRunPollOptions {
  studyInstanceUID: string | null;
  enabled: boolean;
  repository?: StudyProcessingRunPollRepository;
  pollIntervalMs?: number;
  // Changing this value asks for one more check of the study's status.
  refreshKey?: unknown;
}

export const IDLE: StudyProcessingRunPollState = { run: null, seenAt: null, endedAt: null };

// The worklist status carries the run's counts but not its executions.
function runFromSummary(summary: StudyProcessingSummary): ProcessingRun | null {
  if (!summary.runId || !summary.phase) {
    return null;
  }
  return {
    id: summary.runId,
    studyInstanceUID: summary.studyInstanceUID,
    runNumber: summary.runNumber ?? 0,
    trigger: summary.trigger ?? 'AUTO',
    phase: summary.phase,
    outcome: summary.outcome,
    ...(summary.outcomeRank === undefined ? {} : { outcomeRank: summary.outcomeRank }),
    attentionRequired: summary.attentionRequired,
    attentionReasons: summary.attentionReasons,
    version: summary.version ?? 0,
    startedAt: summary.startedAt,
    completedAt: summary.completedAt,
    createdAt: summary.startedAt ?? summary.updatedAt,
    updatedAt: summary.updatedAt,
    expectedModels: summary.expectedModels,
    pendingModels: summary.pendingModels,
    queuedModels: summary.queuedModels,
    runningModels: summary.runningModels,
    completedModels: summary.completedModels,
    failedModels: summary.failedModels,
    skippedModels: summary.skippedModels,
    cancelledModels: summary.cancelledModels,
    activeModels: summary.activeModels,
    modelExecutions: [],
    ...(summary.examCoverage ? { examCoverage: summary.examCoverage } : {}),
  };
}

/** False while the browser tab is hidden. */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
  );
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return visible;
}

const NO_RUNS: ReadonlyMap<string, StudyProcessingRunPollState> = new Map();
// Studies one status request may ask for.
const MAX_STUDIES = 100;
const DEFAULT_PAGE_SIZE = 25;

/** What is known of a study's run after a check that found `run`. */
function nextState(
  previous: StudyProcessingRunPollState,
  found: ProcessingRun | null
): StudyProcessingRunPollState {
  const sameRun = !!found && previous.run?.id === found.id;
  // The study's status carries no executions: keep the ones last read.
  const run =
    found && sameRun && !found.modelExecutions.length
      ? {
          ...found,
          modelExecutions: previous.run?.modelExecutions ?? [],
          // Nor does a status that says nothing undo what was said of the run.
          ...(found.examCoverage || !previous.run?.examCoverage
            ? {}
            : { examCoverage: previous.run.examCoverage }),
        }
      : found;
  if (run && isActiveRun(run)) {
    return { run, seenAt: sameRun ? previous.seenAt : Date.now(), endedAt: null };
  }
  // Only a run that was seen active is shown as finished.
  if (run && sameRun) {
    return isActiveRun(previous.run)
      ? { run, seenAt: previous.seenAt, endedAt: Date.now() }
      : previous;
  }
  // The study moved on: what was known of an earlier run no longer holds.
  return previous.run ? IDLE : previous;
}

export interface UseStudyProcessingRunsOptions
  extends Omit<UseStudyProcessingRunPollOptions, 'studyInstanceUID'> {
  studyInstanceUIDs: readonly string[];
}

/**
 * Follows the server processing runs of the studies open in the viewer, where
 * the work list's live status stream is not connected. The studies' status is
 * read once, in one request (again when the tab becomes visible or
 * `refreshKey` changes); only runs that are queued or processing are then
 * polled, and never while the tab is hidden.
 */
export function useStudyProcessingRuns({
  studyInstanceUIDs,
  enabled,
  repository: providedRepository,
  pollIntervalMs = STUDY_PROCESSING_RUN_POLL_INTERVAL_MS,
  refreshKey,
}: UseStudyProcessingRunsOptions): ReadonlyMap<string, StudyProcessingRunPollState> {
  const repository = useMemo(
    () => (enabled ? (providedRepository ?? createStudyProcessingRESTRepository()) : null),
    [enabled, providedRepository]
  );
  const studiesKey = [...new Set(studyInstanceUIDs.map(uid => uid.trim()).filter(Boolean))]
    .slice(0, MAX_STUDIES)
    .join('\n');
  const visible = usePageVisible();
  const [states, setStates] = useState(NO_RUNS);
  // Consecutive failed full checks. One is retried (with backoff) until it
  // succeeds: what the studies without a known active run compute is unknown.
  const [failedChecks, setFailedChecks] = useState(0);
  const statesRef = useRef(states);
  const generation = useRef(0);
  // Generation of the check in flight; one of other studies does not count.
  const inFlight = useRef<number | null>(null);
  // A full check was asked for during another check.
  const fullCheckWanted = useRef(false);
  statesRef.current = states;

  // `full` reads the status of every study; otherwise only known active runs
  // are looked at.
  const check = useCallback(
    async (full: boolean) => {
      const requestGeneration = generation.current;
      if (!studiesKey || !repository) {
        return;
      }
      if (inFlight.current === requestGeneration) {
        fullCheckWanted.current = fullCheckWanted.current || full;
        return;
      }
      inFlight.current = requestGeneration;
      const uids = studiesKey.split('\n');
      try {
        // A run detail that cannot be loaded falls back to the study's status,
        // whose counts are enough to show the run.
        const loadDetail = (runId: string) =>
          repository.loadProcessingRunDetail(runId).catch(() => null);

        const found = new Map<string, ProcessingRun | null>();
        const activeUids = uids.filter(uid => isActiveRun(statesRef.current.get(uid)?.run ?? null));
        await Promise.all(
          activeUids.map(async uid => {
            const detail = await loadDetail(statesRef.current.get(uid)?.run?.id ?? '');
            if (detail) {
              found.set(uid, detail);
            }
          })
        );

        const unknown = (full ? uids : activeUids).filter(uid => !found.has(uid));
        if (unknown.length) {
          const { summaries } = await repository.loadWorklistStudyStatuses({
            studyInstanceUIDs: unknown,
            ...(unknown.length > DEFAULT_PAGE_SIZE ? { limit: unknown.length } : {}),
          });
          await Promise.all(
            unknown.map(async uid => {
              const summary = summaries.find(item => item.studyInstanceUID === uid);
              const run = summary ? runFromSummary(summary) : null;
              const detail = run && isActiveRun(run) ? await loadDetail(run.id) : null;
              found.set(uid, detail ?? run);
            })
          );
        }

        if (requestGeneration !== generation.current) {
          return;
        }
        if (full) {
          setFailedChecks(0);
        }
        setStates(previous => {
          const next = new Map(previous);
          found.forEach((run, uid) => next.set(uid, nextState(previous.get(uid) ?? IDLE, run)));
          return next;
        });
      } catch (error: unknown) {
        // The poll looks at the active runs again; a full check is retried below.
        if (full && requestGeneration === generation.current) {
          setFailedChecks(count => count + 1);
        }
      } finally {
        if (inFlight.current === requestGeneration) {
          inFlight.current = null;
          if (fullCheckWanted.current) {
            fullCheckWanted.current = false;
            void check(true);
          }
        }
      }
    },
    [repository, studiesKey]
  );

  useEffect(() => {
    generation.current += 1;
    fullCheckWanted.current = false;
    // Another exam opened: what is known of the ones still open stays.
    const open = new Set(enabled ? studiesKey.split('\n') : []);
    const kept = new Map([...statesRef.current].filter(([uid]) => open.has(uid)));
    statesRef.current = kept;
    setStates(kept);
    setFailedChecks(0);
    return () => {
      generation.current += 1;
    };
  }, [studiesKey, enabled]);

  useEffect(() => {
    if (enabled && studiesKey && visible) {
      void check(true);
    }
  }, [check, enabled, studiesKey, visible, refreshKey]);

  const active = [...states.values()].some(state => isActiveRun(state.run));
  useEffect(() => {
    if (!enabled || !studiesKey || !visible || !active) {
      return undefined;
    }
    const interval = window.setInterval(() => {
      void check(false);
    }, pollIntervalMs);
    return () => window.clearInterval(interval);
  }, [active, check, enabled, pollIntervalMs, studiesKey, visible]);

  useEffect(() => {
    if (!enabled || !studiesKey || !visible || failedChecks === 0) {
      return undefined;
    }
    const delay = Math.min(
      pollIntervalMs * 2 ** (failedChecks - 1),
      Math.max(pollIntervalMs, STUDY_PROCESSING_RUN_RETRY_MAX_MS)
    );
    const timer = window.setTimeout(() => {
      void check(true);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [check, enabled, failedChecks, pollIntervalMs, studiesKey, visible]);

  return enabled && studiesKey ? states : NO_RUNS;
}

/** The same for one study. */
export function useStudyProcessingRunPoll({
  studyInstanceUID,
  ...options
}: UseStudyProcessingRunPollOptions): StudyProcessingRunPollState {
  const uid = studyInstanceUID?.trim() || null;
  const states = useStudyProcessingRuns({ ...options, studyInstanceUIDs: uid ? [uid] : [] });
  return (uid && states.get(uid)) || IDLE;
}
