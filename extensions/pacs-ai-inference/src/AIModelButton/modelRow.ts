import {
  isActiveRunStatus,
  latestRun,
  modelPowerOf,
  modelRowSection,
  modelRowState,
  runStatusFromExecution,
  type KnownRun,
  type ModelRowSection,
  type ModelRowState,
} from '@pacs-ai/extension-core/src/runStatus';
import type { ServerRun, ServerRuns } from '../runningJobs/serverRunStore';
import { DIAGNOSTIC_PHASE, isDiagnosticResult } from '../viewerResults/resultPhase';
import { isModelWaking, type WakingModel } from '../runningJobs/wakingModelsStore';
import type { ViewerModelResultsContextValue } from '../viewerResults/ViewerModelResultsProvider';
import type {
  EndedViewerModelRun,
  NotShownModel,
  ViewerModelResult,
  ViewerResultModelIdentity,
} from '../viewerResults/types';
import {
  endedRunStatus,
  isSameResultRun,
  listResultRuns,
  newestCompletedAt,
  viewerModelKey,
} from '../viewerResults/viewerResultsModel';

export interface MenuModel extends ViewerResultModelIdentity {
  registrationId?: string;
  state?: string;
  power?: string;
}

/** The stores a row is read from. */
export interface ModelRowSources {
  viewerResults:
    | (Pick<
        ViewerModelResultsContextValue,
        | 'getLatestResult'
        | 'getPendingRun'
        | 'getResultRuns'
        | 'getPendingRunStatus'
        | 'getLastRunEnd'
      > &
        Partial<Pick<ViewerModelResultsContextValue, 'canViewResults' | 'getNotShown'>>)
    | null;
  waking: WakingModel[];
  serverRuns: ServerRuns;
}

export interface ModelRow<Model> {
  key: string;
  model: Model;
  studyUID: string | null;
  state: ModelRowState;
  section: ModelRowSection;
  // What "View result" opens: the default (best) run.
  latest: ViewerModelResult | null;
  // The newest run, when it is not the default one.
  newer: ViewerModelResult | null;
  // Why the model has no result to show: for the exam, or for another procedure phase of it.
  notShown: NotShownModel[];
}

export function modelRowKey(model: ViewerResultModelIdentity, studyUID: string | null): string {
  return `${studyUID ?? ''}|${viewerModelKey(model)}`;
}

function isNewer(time: string | null | undefined, than: string | null | undefined): boolean {
  const left = time ? Date.parse(time) : NaN;
  const right = than ? Date.parse(than) : NaN;
  return !Number.isNaN(left) && (Number.isNaN(right) || left > right);
}

function isOtherPhaseRun(ended: EndedViewerModelRun): boolean {
  return (
    (!!ended.run.runPhase && ended.run.runPhase !== DIAGNOSTIC_PHASE) ||
    (!!ended.result && !isDiagnosticResult(ended.result))
  );
}

/** The run requested from this viewer, unless a newer result has replaced it. */
function viewerRunOf(
  ended: EndedViewerModelRun | null,
  newestResultAt: string | null
): KnownRun | null {
  // A run declared of another procedure phase says nothing of the model's (diagnostic) row:
  // its result is drawn on the line of its phase, with its tag and its warning.
  if (!ended || isOtherPhaseRun(ended) || isNewer(newestResultAt, ended.run.baselineCompletedAt)) {
    return null;
  }
  return {
    status: endedRunStatus(ended),
    endedAt: ended.endedAt,
  };
}

/** What the exam's server run (automatic, or another user's) says of the model. */
function serverRunOf(
  model: MenuModel,
  serverRun: ServerRun | null,
  ended: EndedViewerModelRun | null,
  latest: ViewerModelResult | null,
  canViewResults: boolean
): KnownRun | null {
  // This viewer's own run, already seen to end: that poll is behind.
  if (!serverRun || ended?.run.runId === serverRun.runId) {
    return null;
  }
  const execution = serverRun.models.find(
    item =>
      item.modelName.trim() === model.modelName.trim() &&
      // An execution of another procedure phase is not the model's run for the exam.
      (!item.runPhase || item.runPhase === DIAGNOSTIC_PHASE)
  );
  const status = runStatusFromExecution(execution?.status);
  if (
    !execution ||
    !status ||
    // Its result is already listed.
    listResultRuns(latest).some(run => run.executionId === execution.executionId)
  ) {
    return null;
  }
  if (isActiveRunStatus(status)) {
    // The backend refuses a second run by model name, whatever the version.
    return serverRun.active ? { status, endedAt: null } : null;
  }
  const otherVersion =
    !!execution.modelVersion && !!model.version && execution.modelVersion !== model.version;
  const replaced = !!execution.endedAt && isNewer(newestCompletedAt(latest), execution.endedAt);
  // A user who may not see results would get a finished row with nothing to open.
  const hidden = status === 'done' && !canViewResults;
  return otherVersion || replaced || hidden ? null : { status, endedAt: execution.endedAt };
}

/** One (model, exam) row of the AI menu, from the stores the menu reads. */
export function describeModelRow<Model extends MenuModel>(
  model: Model,
  studyUID: string | null,
  { viewerResults, waking, serverRuns }: ModelRowSources
): ModelRow<Model> {
  const stored = viewerResults?.getLatestResult(model, studyUID) ?? null;
  const pendingRun = viewerResults?.getPendingRun(model, studyUID) ?? null;
  // A pending run of another procedure phase is not the model's run for the exam: the row
  // keeps its result and its Rerun; the running-jobs card follows that run with its phase.
  const pending =
    pendingRun?.runPhase && pendingRun.runPhase !== DIAGNOSTIC_PHASE ? null : pendingRun;
  const ended = viewerResults?.getLastRunEnd?.(model, studyUID) ?? null;
  // A run that has just completed and that the backend does not list yet.
  // Never the result of another procedure phase: it would stand as the model's result,
  // without the tag and the warning of its phase.
  const latest =
    stored ??
    (ended?.outcome === 'completed' && ended.result && !isOtherPhaseRun(ended)
      ? ended.result
      : null);
  const newest = viewerResults?.getResultRuns?.(model, studyUID)?.[0] ?? null;

  const notShown = (viewerResults?.getNotShown?.(model, studyUID) ?? []).filter(
    entry => !latest || entry.runPhase !== DIAGNOSTIC_PHASE
  );

  const serverRun = serverRunOf(
    model,
    (studyUID && serverRuns.get(studyUID)) || null,
    ended,
    stored,
    viewerResults?.canViewResults !== false
  );
  // A completed run whose result is withheld leaves nothing to open and nothing to wait for:
  // the model can be run, and the row says why there is no result.
  const withheld = notShown.some(
    entry => entry.kind === 'withheld' && entry.runPhase === DIAGNOSTIC_PHASE
  );
  const server = withheld && serverRun?.status === 'done' ? null : serverRun;
  let viewerRun = viewerRunOf(ended, newestCompletedAt(stored));
  if (pending) {
    // Until a run that was already active (409) is identified, the exam's
    // server run knows more about it.
    const status =
      !pending.runId && server && isActiveRunStatus(server.status)
        ? server.status
        : (viewerResults?.getPendingRunStatus?.(model, studyUID) ?? 'running');
    viewerRun = { status, endedAt: null };
  }

  const state = modelRowState({
    power: modelPowerOf(model),
    wakingHere: isModelWaking(waking, model),
    run: latestRun(viewerRun, server),
    hasResult: !!latest,
  });
  return {
    key: modelRowKey(model, studyUID),
    model,
    studyUID,
    state,
    section: modelRowSection(state, !!latest),
    latest,
    newer: latest && newest && !isSameResultRun(newest, latest) ? newest : null,
    notShown,
  };
}
