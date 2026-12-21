import {
  isActiveRunStatus,
  modelRowSection,
  modelRowState,
  runStatusFromExecution,
  type ModelRowSection,
  type ModelRowState,
  type RunStatus,
} from '@pacs-ai/extension-core/src/runStatus';
import type { ServerRun } from '../runningJobs/serverRunStore';
import { isModelWaking, wakingModelKey, type WakingModel } from '../runningJobs/wakingModelsStore';
import type { ViewerModelResultsContextValue } from '../viewerResults/ViewerModelResultsProvider';
import type {
  EndedViewerModelRun,
  ViewerModelResult,
  ViewerResultModelIdentity,
} from '../viewerResults/types';
import {
  isSameResultRun,
  listResultRuns,
  newestCompletedAt,
  viewerModelKey,
} from '../viewerResults/viewerResultsModel';

export interface MenuModel extends ViewerResultModelIdentity {
  registrationId?: string;
  state?: string;
}

/** The stores a row is read from. */
export interface ModelRowSources {
  viewerResults: Pick<
    ViewerModelResultsContextValue,
    'getLatestResult' | 'getPendingRun' | 'getResultRuns' | 'getPendingRunStatus' | 'getLastRunEnd'
  > | null;
  waking: WakingModel[];
  serverRun: ServerRun | null;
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
}

export function modelRowKey(model: ViewerResultModelIdentity, studyUID: string | null): string {
  return `${studyUID ?? ''}|${viewerModelKey(model)}`;
}

function isNewer(time: string | null | undefined, than: string | null | undefined): boolean {
  const left = time ? Date.parse(time) : NaN;
  const right = than ? Date.parse(than) : NaN;
  return !Number.isNaN(left) && (Number.isNaN(right) || left > right);
}

/** How the last viewer run ended, unless a newer result has replaced it. */
function endedRunStatus(
  ended: EndedViewerModelRun | null,
  newestResultAt: string | null
): RunStatus | null {
  if (!ended || isNewer(newestResultAt, ended.run.baselineCompletedAt)) {
    return null;
  }
  return ended.outcome === 'completed' ? 'done' : ended.outcome;
}

function serverRunStatus(
  model: MenuModel,
  studyUID: string | null,
  serverRun: ServerRun | null,
  ended: EndedViewerModelRun | null,
  latest: ViewerModelResult | null
): RunStatus | null {
  if (
    !serverRun ||
    serverRun.studyInstanceUID !== studyUID ||
    // This viewer's own run, already seen to end: that poll is behind.
    ended?.run.runId === serverRun.runId
  ) {
    return null;
  }
  const execution = serverRun.models.find(item => item.modelName.trim() === model.modelName.trim());
  const status = runStatusFromExecution(execution?.status);
  if (!execution || !status) {
    return null;
  }
  if (listResultRuns(latest).some(run => run.executionId === execution.executionId)) {
    // Its result is already listed.
    return null;
  }
  if (isActiveRunStatus(status)) {
    // The backend refuses a second run by model name, whatever the version.
    return serverRun.active ? status : null;
  }
  const otherVersion =
    !!execution.modelVersion && !!model.version && execution.modelVersion !== model.version;
  return otherVersion || isNewer(newestCompletedAt(latest), execution.completedAt) ? null : status;
}

/** One (model, exam) row of the AI menu, from the stores the menu reads. */
export function describeModelRow<Model extends MenuModel>(
  model: Model,
  studyUID: string | null,
  { viewerResults, waking, serverRun }: ModelRowSources
): ModelRow<Model> {
  const stored = viewerResults?.getLatestResult(model, studyUID) ?? null;
  const pending = viewerResults?.getPendingRun(model, studyUID) ?? null;
  const ended = viewerResults?.getLastRunEnd?.(model, studyUID) ?? null;
  // A run that has just completed and that the backend does not list yet.
  const latest = stored ?? (ended?.outcome === 'completed' ? ended.result : null);
  const newest = viewerResults?.getResultRuns?.(model, studyUID)?.[0] ?? null;

  const server = serverRunStatus(model, studyUID, serverRun, ended, stored);
  let viewerRun: RunStatus | null;
  if (pending) {
    // A run that was already active when requested (409) has no ids to follow:
    // the study's server run knows more about it.
    viewerRun =
      !pending.runId && isActiveRunStatus(server)
        ? server
        : (viewerResults?.getPendingRunStatus?.(model, studyUID) ?? 'running');
  } else {
    viewerRun = endedRunStatus(ended, newestCompletedAt(stored));
  }

  const state = modelRowState({
    power: model.state === 'sleeping' || model.state === 'waking' ? model.state : 'running',
    wakingHere: isModelWaking(waking, wakingModelKey(model)),
    viewerRun,
    serverRun: server,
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
  };
}
