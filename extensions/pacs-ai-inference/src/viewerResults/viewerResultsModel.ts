import {
  isProvisional,
  type ExamCoverage,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import type { FeedbackQuestionnaire } from '@pacs-ai/extension-core/src/feedback/defaultRejectQuestionnaire';
import { isInferenceSeriesEligible } from '@pacs-ai/ui/src/components/SelectSeriesModal/isInferenceSeriesEligible';
import {
  runStatus,
  runStatusFromExecution,
  type ExecutionRunStatus,
} from '@pacs-ai/extension-core/src/runStatus';
import { knownErrorKey, skipReasonKey } from '@pacs-ai/extension-core/src/utils/runEndReason';
import type {
  EndedViewerModelRun,
  PendingRunEnd,
  PendingRunFailure,
  PendingViewerModelRun,
  ResultInput,
  ResultInputSeries,
  ResultSeriesInfo,
  ResultSeriesScope,
  SelectedView,
  SelectedViewBadge,
  ViewerModelResult,
  ViewerModelRunStatus,
  ViewerResultModelIdentity,
} from './types';
import { formatViewerDate } from '@pacs-ai/extension-core/src/utils/viewerDate';
import { isDiagnosticResult, resultPhase } from './resultPhase';

function sameText(left: string | null | undefined, right: string | null | undefined): boolean {
  const normalizedLeft = left?.trim();
  return !!normalizedLeft && normalizedLeft === right?.trim();
}

function completedTime(result: ViewerModelResult): number {
  const time = result.completedAt ? Date.parse(result.completedAt) : NaN;
  return Number.isNaN(time) ? 0 : time;
}

/**
 * Whether `candidate` is kept in place of `kept` as the result of a model: a result of the
 * whole exam always beats a provisional one, whichever finished last; then the newest.
 */
export function isBetterResult(candidate: ViewerModelResult, kept: ViewerModelResult): boolean {
  const provisional = isProvisional(candidate);
  return provisional !== isProvisional(kept)
    ? !provisional
    : completedTime(candidate) > completedTime(kept);
}

function newest(results: ViewerModelResult[]): ViewerModelResult | null {
  return results.reduce<ViewerModelResult | null>(
    (latest, result) => (!latest || isBetterResult(result, latest) ? result : latest),
    null
  );
}

/**
 * What is stored of an available model: by container id, then by the model's
 * id against the model-info or registration id, then by model name and
 * version, then by model name alone.
 */
export function entriesOfModel<
  Entry extends Pick<
    ViewerModelResult,
    'containerId' | 'artifactModelId' | 'modelId' | 'modelName'
  > & { modelVersion?: string | null },
>(model: ViewerResultModelIdentity, results: Entry[]): Entry[] {
  const byContainer = results.filter(result => sameText(model.containerId, result.containerId));
  if (byContainer.length) {
    return byContainer;
  }

  const byId = results.filter(
    result =>
      sameText(model.modelId, result.artifactModelId) || sameText(model.modelId, result.modelId)
  );
  if (byId.length) {
    return byId;
  }

  const byName = results.filter(result => sameText(model.modelName, result.modelName));
  const byNameAndVersion = byName.filter(result => sameText(model.version, result.modelVersion));
  return byNameAndVersion.length ? byNameAndVersion : byName;
}

/** Finds the latest stored result for an available model (entriesOfModel). */
export function findLatestResultForModel(
  model: ViewerResultModelIdentity,
  results: ViewerModelResult[]
): ViewerModelResult | null {
  return newest(entriesOfModel(model, results));
}

export function viewerModelKey(model: ViewerResultModelIdentity): string {
  return (
    model.containerId?.trim() ||
    model.modelId?.trim() ||
    `${model.modelName}@${model.version ?? ''}`
  );
}

export function viewerResultKey(result: ViewerModelResult): string {
  return JSON.stringify([
    result.studyInstanceUID,
    result.modelName,
    result.runId,
    result.executionId,
    result.studyServiceJobId,
    result.completedAt,
    // A result of another procedure phase is never the diagnostic one, whatever its ids.
    ...(isDiagnosticResult(result) ? [] : [resultPhase(result)]),
  ]);
}

/**
 * A model's completed runs for the study, newest first: the runs the backend
 * lists with the result, or the result alone when it lists none.
 */
export function listResultRuns(result: ViewerModelResult | null): ViewerModelResult[] {
  if (!result) {
    return [];
  }
  if (!result.runs?.length) {
    return [result];
  }
  return [...result.runs].sort((left, right) => completedTime(right) - completedTime(left));
}

/**
 * The runs of `reported`'s model with the `unlisted` ones of the same study
 * and model added: runs that completed in this viewer session and that the
 * backend does not list. Newest first.
 */
export function mergeResultRuns(
  reported: ViewerModelResult | null,
  unlisted: ViewerModelResult[]
): ViewerModelResult[] {
  const runs = listResultRuns(reported);
  if (!reported) {
    return runs;
  }
  const extra = unlisted.filter(
    run =>
      run.studyInstanceUID === reported.studyInstanceUID &&
      run.modelName === reported.modelName &&
      isSameModality(run.modality, reported.modality) &&
      !runs.some(listed => isSameResultRun(listed, run))
  );
  return extra.length
    ? [...runs, ...extra].sort((left, right) => completedTime(right) - completedTime(left))
    : runs;
}

// How many runs of a model latest-results lists at most: MAX_REPORTED_RUNS_PER_MODEL of
// study-service (best_run.py). A full list may leave runs out.
export const LISTED_RUNS_LIMIT = 10;

/** The runs of the history that are neither listed with the result nor completed in this session. */
export function withoutKnownRuns(
  history: ViewerModelResult[],
  known: ViewerModelResult[]
): ViewerModelResult[] {
  return history.filter(
    run =>
      !known.some(
        item =>
          isSameResultRun(item, run) ||
          // Listed without its execution.
          (!item.executionId &&
            !!item.runId &&
            item.runId === run.runId &&
            item.studyInstanceUID === run.studyInstanceUID &&
            item.modelName === run.modelName)
      )
  );
}

/** True when both results are the same run of the same study and model. */
export function isSameResultRun(left: ViewerModelResult, right: ViewerModelResult): boolean {
  if (left.studyInstanceUID !== right.studyInstanceUID || left.modelName !== right.modelName) {
    return false;
  }
  // Two procedure phases are two runs, also when a backend gives them one execution; a run of
  // another phase than the diagnostic one is its study-service job.
  if (resultPhase(left) !== resultPhase(right)) {
    return false;
  }
  if (!isDiagnosticResult(left) && (left.studyServiceJobId || right.studyServiceJobId)) {
    return left.studyServiceJobId === right.studyServiceJobId;
  }
  if (left.executionId && right.executionId) {
    return left.executionId === right.executionId;
  }
  if (left.studyServiceJobId && right.studyServiceJobId) {
    return left.studyServiceJobId === right.studyServiceJobId;
  }
  return viewerResultKey(left) === viewerResultKey(right);
}

/**
 * The reported result whose run list holds `result`, so the other runs of the
 * same model can be offered next to it; null when no loaded result does.
 */
export function findResultGroup(
  result: ViewerModelResult,
  results: ViewerModelResult[]
): ViewerModelResult | null {
  const sameModel = results.filter(
    item =>
      item.studyInstanceUID === result.studyInstanceUID &&
      item.modelName === result.modelName &&
      (!item.modality || !result.modality || item.modality === result.modality)
  );
  return (
    sameModel.find(item => listResultRuns(item).some(run => isSameResultRun(run, result))) ??
    sameModel[0] ??
    null
  );
}

/**
 * The stored result of one run, searched by execution id and then run id in
 * the reported results and in the runs listed with them. Null when the
 * backend does not (yet) list that run.
 */
export function findRunResult(
  results: ViewerModelResult[],
  ids: { executionId?: string | null; runId?: string | null; modelName?: string | null }
): ViewerModelResult | null {
  const all = results.flatMap(result => (result.runs?.length ? result.runs : [result]));
  if (ids.executionId) {
    const byExecution = all.find(result => result.executionId === ids.executionId);
    if (byExecution) {
      return byExecution;
    }
  }
  if (ids.runId) {
    return (
      all.find(
        result =>
          result.runId === ids.runId &&
          !(ids.executionId && result.executionId) &&
          (!ids.modelName || result.modelName === ids.modelName)
      ) ?? null
    );
  }
  return null;
}

/**
 * True when `result` is the outcome of the pending run: it carries the run or
 * execution id returned by the run request, or (when the backend omits them)
 * it completed after the result that was current when the run was requested
 * (also used when the run was already active and its ids are unknown).
 */
export function isResultForPendingRun(
  result: ViewerModelResult,
  pending: PendingViewerModelRun
): boolean {
  if (pending.executionId && result.executionId) {
    return pending.executionId === result.executionId;
  }
  if (pending.runId && result.runId) {
    return pending.runId === result.runId;
  }

  const completed = completedTime(result);
  const baseline = pending.baselineCompletedAt ? Date.parse(pending.baselineCompletedAt) : NaN;
  return (
    completed > 0 &&
    (Number.isNaN(baseline) ? completed >= pending.requestedAt : completed > baseline)
  );
}

/**
 * The stored result of a pending run among the loaded results. The reported
 * result of a model is its best run, which is often not the run the user has
 * just requested (an earlier run may have used more videos), so every listed
 * run is searched, not only the reported one.
 */
export function findResultForPendingRun(
  pending: PendingViewerModelRun,
  results: ViewerModelResult[]
): ViewerModelResult | null {
  const studyResults = results.filter(
    result => result.studyInstanceUID === pending.studyInstanceUID
  );
  const byId = findRunResult(studyResults, {
    executionId: pending.executionId,
    runId: pending.runId,
    modelName: pending.modelName,
  });
  if (byId) {
    return byId;
  }

  const reported = findLatestResultForModel(
    {
      modelId: pending.modelId,
      containerId: pending.containerId,
      modelName: pending.modelName,
      version: pending.modelVersion,
    },
    studyResults
  );
  return listResultRuns(reported).find(run => isResultForPendingRun(run, pending)) ?? null;
}

/** The newest completion time among a model's runs, for a pending run's baseline. */
export function newestCompletedAt(result: ViewerModelResult | null): string | null {
  return listResultRuns(result)[0]?.completedAt ?? null;
}

// study-service refuses a model it has no registry entry for (422 "Model X is not
// configured"): the viewer says so in words instead of showing the raw response body.
export function isModelNotConfiguredReason(reason: string | null | undefined): boolean {
  return !!reason && /is not configured/i.test(reason);
}

/**
 * The execution of the pending run's model. A run that was already active when
 * it was requested has no execution id: its model's name finds it, if unique.
 */
export function pendingRunExecution(
  status: Pick<ViewerModelRunStatus, 'executions'>,
  pending: Pick<PendingViewerModelRun, 'executionId' | 'modelName'>
): ViewerModelRunStatus['executions'][number] | undefined {
  const { executions } = status;
  if (pending.executionId) {
    return executions.find(item => item.executionId === pending.executionId);
  }
  if (executions.length === 1) {
    return executions[0];
  }
  const name = pending.modelName?.trim();
  const sameModel = name ? executions.filter(item => item.modelName?.trim() === name) : [];
  return sameModel.length === 1 ? sameModel[0] : undefined;
}

/**
 * How the pending run ended according to its run detail, or null while it is
 * still running. The run's own execution decides when it can be identified;
 * otherwise the outcome of the terminal run does. A completed run is reported
 * as such from here: the caller must not wait for the latest results to show
 * it, because they keep reporting the model's best run.
 */
export function findPendingRunEnd(
  status: ViewerModelRunStatus,
  pending: PendingViewerModelRun
): PendingRunEnd | null {
  const execution = pendingRunExecution(status, pending);

  switch (runStatusFromExecution(execution?.status)) {
    case 'done':
      return { kind: 'completed', completedAt: execution?.completedAt ?? null };
    case 'skipped':
      return {
        kind: 'skipped',
        reason: skipReasonKey(execution?.skipReasonCode, execution?.modelName ?? pending.modelName),
      };
    case 'failed':
      return {
        kind: 'failed',
        reason: knownErrorKey(execution?.errorMessage),
        ...(isModelNotConfiguredReason(execution?.errorMessage) && { notConfigured: true }),
      };
    case 'cancelled':
      return { kind: 'cancelled', reason: null };
    default:
      break;
  }

  const wholeRun = runStatus(status);
  switch (wholeRun) {
    case 'cancelled':
    case 'skipped':
    case 'failed':
      return { kind: wholeRun, reason: null };
    case 'done':
    case 'done_with_skips':
    case 'partial':
      // A finished run whose execution is not listed: its result, if any, is
      // looked up by run id.
      return { kind: 'completed', completedAt: null };
    default:
      return null;
  }
}

/** Status of a run requested from this viewer that has ended. */
export function endedRunStatus(ended: Pick<EndedViewerModelRun, 'outcome'>): ExecutionRunStatus {
  return ended.outcome === 'completed' ? 'done' : ended.outcome;
}

/**
 * Why the pending run will never produce a result, or null while it may
 * still do so (or has produced one).
 */
export function findPendingRunFailure(
  status: ViewerModelRunStatus,
  pending: PendingViewerModelRun
): PendingRunFailure | null {
  const end = findPendingRunEnd(status, pending);
  return end && end.kind !== 'completed' ? end.kind : null;
}

/**
 * A result for a run that has completed but that the backend does not list
 * (an api-pacs or study-service that predates the run list). It carries what
 * is needed to open the run's report; `reported` is the model's reported
 * result, used for what the run request does not return.
 */
export function resultFromPendingRun(
  pending: PendingViewerModelRun,
  completedAt: string | null,
  reported: ViewerModelResult | null,
  // What the run detail says of the execution's exam coverage, when it says it.
  examCoverage?: ExamCoverage
): ViewerModelResult | null {
  if (!pending.runId || !pending.executionId) {
    return null;
  }
  return {
    studyInstanceUID: pending.studyInstanceUID,
    modelName: pending.modelName,
    modelVersion: pending.modelVersion,
    modality: reported?.modality ?? null,
    modelId: reported?.modelId ?? null,
    // /model/proxy/available returns the model-info id as modelId.
    artifactModelId: pending.modelId ?? reported?.artifactModelId ?? null,
    containerId: pending.containerId ?? reported?.containerId ?? null,
    runId: pending.runId,
    executionId: pending.executionId,
    studyServiceJobId: null,
    completedAt: completedAt ?? new Date().toISOString(),
    trigger: 'VIEWER_REQUEST',
    selectedViews: null,
    // Without a reported result the drawer falls back to the stored result
    // when the report cannot be rendered.
    reportAvailable: reported?.reportAvailable ?? true,
    ...(pending.seriesInstanceUIDs !== undefined
      ? { dispatchSeriesInstanceUIDs: pending.seriesInstanceUIDs }
      : {}),
    provisional: true,
    ...(examCoverage ? { examCoverage } : {}),
  };
}

export type ResultRunTrigger = 'auto' | 'viewer' | 'manual' | 'imported' | 'legacy' | 'planned';

/**
 * A diagnostic run study-service planned itself for a procedure phase: it has a phase plan and
 * no api-pacs run. It is an automatic run of today, not one from before the runs existed.
 */
export function isPhasePlannedRun(run: ViewerModelResult): boolean {
  return !run.trigger && !!run.phasePlan && !run.phasePlan.declared;
}

export interface ResultRunDescription {
  // Epoch milliseconds of the run's completion; null when unknown.
  completedTime: number | null;
  trigger: ResultRunTrigger;
  // Series the run was dispatched with: a count, 'all', or null when unknown.
  series: number | 'all' | null;
  eligibleVideoCount: number | null;
  inputVideoCount: number | null;
  // The model version, only when the listed runs do not all share one.
  version: string | null;
  // The run reported by default.
  best: boolean;
}

const RUN_TRIGGERS: Record<string, ResultRunTrigger> = {
  AUTO: 'auto',
  VIEWER_REQUEST: 'viewer',
  MANUAL_REPROCESS: 'manual',
  LEGACY_IMPORT: 'imported',
};

/** Whether a person chose the run as the model's result, before the automatic rule. */
export function isChosenRun(run: ViewerModelResult): boolean {
  return run.selectedBy === 'person';
}

/**
 * Results read before a label or a choice was changed (`change`: that change's number), their runs
 * and phases included: which run is chosen or the best one, and of which phase each is, is not
 * known until the next read.
 */
export function withoutStanding(results: ViewerModelResult[], change: number): ViewerModelResult[] {
  return results.map(({ choice: _choice, selectedBy: _selectedBy, ...result }) => ({
    ...result,
    bestRun: false,
    phaseUnconfirmed: change,
    ...(result.runs ? { runs: withoutStanding(result.runs, change) } : {}),
    ...(result.phaseResults ? { phaseResults: withoutStanding(result.phaseResults, change) } : {}),
  }));
}

// What an exam's results say of a run that a label or a choice can change.
const saidOfRun = (run: ViewerModelResult) =>
  JSON.stringify([
    resultPhase(run),
    run.phaseUnconfirmed ?? null,
    run.phasePlan,
    run.labels ?? [],
    !!run.labelConflict,
    run.runId,
    run.executionId,
    run.phaseRunId,
    run.phaseExecutionId,
    isChosenRun(run) ? run.choice : null,
    isChosenRun(run),
  ]);

// A run of the run history has no job: its execution, or its run, names it. The result of another
// phase has them apart.
function isRunOfHistory(run: ViewerModelResult, item: ViewerModelResult): boolean {
  const executionId = item.executionId ?? item.phaseExecutionId;
  const runId = item.runId ?? item.phaseRunId;
  return (
    item.modelName === run.modelName &&
    isSameModality(item.modality, run.modality) &&
    (executionId ? executionId === run.executionId : !!runId && runId === run.runId)
  );
}

/**
 * A run kept apart from the results of its exam (opened, completed in this session, or read from
 * the run history), as `results`, the exam's results as last read, say it: its phase, labels,
 * execution and choice are those of one read. A run they do not list is not the chosen one: its
 * choice was undone, given to another run, or ended by a label. With `unlisted`, it is not the best
 * one either, and its phase is not confirmed. The number of that mark is `read`, the read that does
 * not list the run: it stays while the run is not listed, but not over a later `change` of a label
 * or a choice. A run that is listed and drops out again gets another number.
 *
 * Given its own answer and the same exam, it returns that very object: the provider keeps the
 * answer, and would render without end otherwise.
 */
export function withCurrentRun(
  run: ViewerModelResult,
  results: ViewerModelResult[],
  unlisted?: { read: number; change?: number }
): ViewerModelResult {
  const sameRun = results
    .flatMap(result => [result, ...(result.phaseResults ?? [])])
    .flatMap(result => [result, ...(result.runs ?? [])])
    .filter(
      item =>
        item.studyInstanceUID === run.studyInstanceUID &&
        (run.studyServiceJobId
          ? item.studyServiceJobId === run.studyServiceJobId
          : isRunOfHistory(run, item) || isSameResultRun(item, run))
    );
  // Should two runs name one job, the one of the same execution is this run.
  const listed = sameRun.find(item => item.executionId === run.executionId) ?? sameRun[0];
  if (listed) {
    return saidOfRun(listed) === saidOfRun(run) ? run : listed;
  }
  if (unlisted) {
    // The mark given is one that stays: the run returned is returned as it is the next time. While
    // the exam is read again the change is later than the read.
    const change = unlisted.change ?? 0;
    const isMarked = run.phaseUnconfirmed !== undefined && run.phaseUnconfirmed >= change;
    return isMarked ? run : withoutStanding([run], Math.max(unlisted.read, change))[0];
  }
  if (!isChosenRun(run)) {
    return run;
  }
  const { choice: _choice, selectedBy: _selectedBy, ...rest } = run;
  return { ...rest, bestRun: false };
}

/**
 * What tells one run of a model from another in the run switcher. `runs` are
 * the runs it is listed with; a single run is the default one.
 */
export function describeResultRun(
  run: ViewerModelResult,
  runs: ViewerModelResult[]
): ResultRunDescription {
  const time = completedTime(run);
  const versions = new Set(runs.map(item => item.modelVersion ?? ''));
  const series = run.dispatchSeriesInstanceUIDs;
  return {
    completedTime: time || null,
    // A null trigger means study-service ran the model without an api-pacs run.
    // The job of another procedure phase never has one: it is an automatic run, not an old one.
    trigger: run.trigger
      ? (RUN_TRIGGERS[run.trigger] ?? 'legacy')
      : !isDiagnosticResult(run)
        ? 'auto'
        : isPhasePlannedRun(run)
          ? 'planned'
          : 'legacy',
    series:
      series === undefined
        ? null
        : series === null || !series.length
          ? 'all'
          : new Set(series).size,
    eligibleVideoCount: run.eligibleVideoCount ?? null,
    inputVideoCount: run.inputVideoCount ?? null,
    version: versions.size > 1 ? run.modelVersion : null,
    // Without a flag, the run reported by latest-results is the default one;
    // a provisional run is one the backend has not listed yet.
    // A run on an exam that was still arriving is never called the best run.
    // Except when a person chose it.
    best: isChosenRun(run) || (!isProvisional(run) && (run.bestRun ?? !run.provisional)),
  };
}

/** Date and time of a run, in the language of the viewer and the time zone of the browser. */
export function formatRunDateTime(time: number | string | null | undefined): string {
  const value = typeof time === 'string' ? Date.parse(time) : time;
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '';
  }
  return formatViewerDate(value);
}

interface SelectedViewDisplaySet {
  displaySetInstanceUID: string;
  SeriesInstanceUID?: string;
  instances?: Array<{ SOPInstanceUID?: string } | undefined>;
  instance?: { SOPInstanceUID?: string };
}

function firstSOPInstanceUID(displaySet: SelectedViewDisplaySet): string | undefined {
  return displaySet.instances?.[0]?.SOPInstanceUID ?? displaySet.instance?.SOPInstanceUID;
}

/**
 * Display sets that show a selected view. Each multiframe instance is its own
 * display set, so the SOP Instance UID of its first instance identifies the
 * clip; the series UID is only used when no display set matches the SOP UID.
 */
export function findDisplaySetsForSelectedView(
  view: SelectedView,
  displaySets: SelectedViewDisplaySet[]
): SelectedViewDisplaySet[] {
  if (view.sopInstanceUID) {
    const bySOP = displaySets.filter(
      displaySet => firstSOPInstanceUID(displaySet) === view.sopInstanceUID
    );
    if (bySOP.length) {
      return bySOP;
    }
  }

  if (view.seriesInstanceUID) {
    return displaySets.filter(
      displaySet => displaySet.SeriesInstanceUID === view.seriesInstanceUID
    );
  }

  return [];
}

export function buildSelectedViewBadges(
  selectedViews: SelectedView[] | null,
  displaySets: SelectedViewDisplaySet[]
): Record<string, SelectedViewBadge> {
  const badges: Record<string, SelectedViewBadge> = {};
  (selectedViews ?? []).forEach((view, index) => {
    findDisplaySetsForSelectedView(view, displaySets).forEach(displaySet => {
      if (!badges[displaySet.displaySetInstanceUID]) {
        badges[displaySet.displaySetInstanceUID] = {
          number: index + 1,
          viewLabel: view.viewLabel,
        };
      }
    });
  });
  return badges;
}

interface SeriesScopeDisplaySet {
  StudyInstanceUID?: string;
  SeriesInstanceUID?: string;
  Modality?: string;
  modality?: string;
  SeriesNumber?: number | string | null;
  SeriesDescription?: string | null;
  description?: string | null;
  excludeFromThumbnailBrowser?: boolean;
}

interface LoadedSeries {
  modality: string;
  eligible: boolean;
  seriesNumber: string | null;
  description: string | null;
}

function textOrNull(value: unknown): string | null {
  if (typeof value === 'number') {
    return String(value);
  }
  return (typeof value === 'string' && value.trim()) || null;
}

/**
 * Which series a stored result covers. The backend records the dispatched
 * series for every run requested from the viewer, picked or not, so a subset
 * is recognized by comparing that list with the study's series loaded in the
 * viewer: the series of the same DICOM modalities as the used ones that the
 * series pop-up would offer. Returns null when the backend does not report
 * the dispatched series.
 */
export function resolveResultSeriesScope(
  result: Pick<ViewerModelResult, 'studyInstanceUID' | 'dispatchSeriesInstanceUIDs'>,
  displaySets: SeriesScopeDisplaySet[]
): ResultSeriesScope | null {
  const dispatched = result.dispatchSeriesInstanceUIDs;
  const used = dispatched ? [...new Set(dispatched)] : dispatched;
  if (used === undefined) {
    return null;
  }
  if (used === null || used.length === 0) {
    return { kind: 'all', series: [] };
  }

  // One entry per series: a series can have several display sets.
  const loaded = new Map<string, LoadedSeries>();
  displaySets.forEach(displaySet => {
    const uid = displaySet?.SeriesInstanceUID;
    if (!uid || displaySet.StudyInstanceUID !== result.studyInstanceUID) {
      return;
    }
    const current = loaded.get(uid);
    loaded.set(uid, {
      modality:
        current?.modality || (displaySet.Modality || displaySet.modality || '').toUpperCase(),
      eligible:
        !!current?.eligible ||
        (!displaySet.excludeFromThumbnailBrowser && isInferenceSeriesEligible(displaySet)),
      seriesNumber: current?.seriesNumber ?? textOrNull(displaySet.SeriesNumber),
      description:
        current?.description ??
        textOrNull(displaySet.SeriesDescription) ??
        textOrNull(displaySet.description),
    });
  });

  const usedSet = new Set(used);
  const series: ResultSeriesInfo[] = [];
  const modalities = new Set<string>();
  used.forEach(uid => {
    const entry = loaded.get(uid);
    if (!entry) {
      return;
    }
    series.push({
      seriesInstanceUID: uid,
      seriesNumber: entry.seriesNumber,
      description: entry.description,
    });
    if (entry.modality) {
      modalities.add(entry.modality);
    }
  });
  if (!modalities.size) {
    return { kind: 'count', used: used.length, series };
  }

  let unused = 0;
  loaded.forEach((entry, uid) => {
    if (!usedSet.has(uid) && entry.eligible && modalities.has(entry.modality)) {
      unused += 1;
    }
  });
  return unused
    ? { kind: 'subset', used: used.length, total: used.length + unused, series }
    : { kind: 'all', series };
}

// DICOM modalities of the series a model of a given result modality reads.
const RESULT_DICOM_MODALITIES: Record<string, string[]> = {
  angiogram: ['XA'],
  angiography: ['XA'],
  xa: ['XA'],
  echo: ['US'],
  echocardiogram: ['US'],
  us: ['US'],
  ecg: ['ECG'],
  ct: ['CT'],
  mr: ['MR'],
};

/** DICOM modalities of a result modality ("angiogram" -> XA); null when unknown. */
export function resultDicomModalities(modality: string | null | undefined): string[] | null {
  return RESULT_DICOM_MODALITIES[modality?.trim().toLowerCase() ?? ''] ?? null;
}

// What else study-service (modality.py) and api-pacs (study_service_modality.go) call them: one
// name for CR and DX, and "unknown" for the modalities that have no name of their own.
const STORED_DICOM_MODALITIES = new Map([
  ['chest_xray', ['CR', 'DX']],
  ['cr', ['CR', 'DX']],
  ['dx', ['CR', 'DX']],
  ['unknown', ['CT', 'MR', 'PT', 'NM', 'OT', 'SR']],
]);

/** False when two runs read different modalities, by a stored name or a DICOM one; true when one is not known. */
export function isSameModality(
  left: string | null | undefined,
  right: string | null | undefined
): boolean {
  const [ofLeft, ofRight] = [left, right].map(value => {
    const name = value?.trim() ?? '';
    return (
      STORED_DICOM_MODALITIES.get(name.toLowerCase()) ??
      resultDicomModalities(name) ??
      (name ? [name.toUpperCase()] : null)
    );
  });
  return !ofLeft || !ofRight || ofLeft.some(modality => ofRight.includes(modality));
}

interface InputInstance {
  StudyDate?: unknown;
  SeriesDate?: unknown;
  SeriesTime?: unknown;
  AcquisitionDate?: unknown;
  AcquisitionTime?: unknown;
  AcquisitionDateTime?: unknown;
  ContentDate?: unknown;
  ContentTime?: unknown;
}

export interface InputDisplaySet extends SeriesScopeDisplaySet, InputInstance {
  instance?: InputInstance;
  instances?: Array<InputInstance | undefined>;
}

function firstText(value: unknown): string | null {
  return textOrNull(Array.isArray(value) ? value[0] : value);
}

/** DICOM DA ("20230123") as "2023-01-23". */
export function formatDicomDate(value: unknown): string | null {
  const digits = (firstText(value) ?? '').replace(/[^0-9]/g, '');
  return digits.length >= 8
    ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
    : null;
}

/** DICOM TM ("102047.000000", "10:20:47") as "10:20". */
export function formatDicomTime(value: unknown): string | null {
  const match = /^(\d{2}):?(\d{2})?/.exec(firstText(value) ?? '');
  if (!match || Number(match[1]) > 23 || Number(match[2] ?? 0) > 59) {
    return null;
  }
  return `${match[1]}:${match[2] ?? '00'}`;
}

function dicomDateTime(date: unknown, time: unknown): string | null {
  const day = formatDicomDate(date);
  const clock = formatDicomTime(time);
  return day && clock ? `${day} ${clock}` : null;
}

// Acquisition date and time of a series: its acquisition, else its content,
// else the series date and time.
export function seriesAcquiredAt(displaySet: InputDisplaySet): string | null {
  const instance = displaySet.instance ?? displaySet.instances?.[0] ?? {};
  const pick = (key: keyof InputInstance) => instance[key] ?? displaySet[key];
  const combined = firstText(pick('AcquisitionDateTime'));
  return (
    dicomDateTime(pick('AcquisitionDate'), pick('AcquisitionTime')) ??
    (combined ? dicomDateTime(combined.slice(0, 8), combined.slice(8)) : null) ??
    dicomDateTime(pick('ContentDate'), pick('ContentTime')) ??
    dicomDateTime(pick('SeriesDate'), pick('SeriesTime'))
  );
}

function seriesNumberOrder(series: ResultInputSeries): number {
  const number = Number(series.seriesNumber);
  return Number.isFinite(number) ? number : Number.MAX_SAFE_INTEGER;
}

/**
 * The input a stored result was computed from, described from the DICOM
 * metadata loaded in the viewer: the clips the model selected when it
 * recorded them (matched by SOP Instance UID first, like the view badges),
 * else the series the run was dispatched with, else every eligible series of
 * the model's modality. Returns null when none of the study's series are
 * loaded and the run names none.
 */
export function resolveResultInput(
  result: Pick<
    ViewerModelResult,
    'studyInstanceUID' | 'modality' | 'selectedViews' | 'dispatchSeriesInstanceUIDs'
  >,
  displaySets: InputDisplaySet[]
): ResultInput | null {
  const studySets = displaySets.filter(
    displaySet =>
      !!displaySet?.SeriesInstanceUID && displaySet.StudyInstanceUID === result.studyInstanceUID
  );
  // Every display set of a series: a series can hold several cine clips.
  const bySeries = new Map<string, InputDisplaySet[]>();
  studySets.forEach(displaySet => {
    const uid = displaySet.SeriesInstanceUID as string;
    bySeries.set(uid, [...(bySeries.get(uid) ?? []), displaySet]);
  });

  const unique = (uids: Array<string | null | undefined>) => [
    ...new Set(uids.filter((uid): uid is string => !!uid)),
  ];
  const wanted = RESULT_DICOM_MODALITIES[(result.modality ?? '').trim().toLowerCase()];
  const modalityOf = (displaySet: InputDisplaySet) =>
    (displaySet.Modality || displaySet.modality || '').toUpperCase();
  // Waveforms (ECG) have no frames; the cine checks only apply to images.
  const eligible = (displaySet: InputDisplaySet) =>
    !displaySet.excludeFromThumbnailBrowser &&
    (!wanted || wanted.includes(modalityOf(displaySet))) &&
    (modalityOf(displaySet) === 'ECG' || isInferenceSeriesEligible(displaySet));

  // Clips used per series; undefined = every clip of the series.
  const clips = new Map<string, InputDisplaySet[] | undefined>();
  let source: ResultInput['source'];
  let uids: string[];
  const views = result.selectedViews ?? [];
  const viewClips = views.map(
    view => findDisplaySetsForSelectedView(view, studySets as never) as InputDisplaySet[]
  );
  const viewSeries = unique(
    views.map((view, index) => view.seriesInstanceUID ?? viewClips[index][0]?.SeriesInstanceUID)
  );
  const dispatched = unique(result.dispatchSeriesInstanceUIDs ?? []);
  if (viewSeries.length) {
    source = 'views';
    uids = viewSeries;
    viewClips.flat().forEach(clip => {
      const uid = clip.SeriesInstanceUID as string;
      const used = clips.get(uid) ?? [];
      if (!used.includes(clip)) {
        clips.set(uid, [...used, clip]);
      }
    });
  } else if (dispatched.length) {
    source = 'dispatched';
    uids = dispatched;
  } else {
    source = 'all';
    uids = [...bySeries.entries()].filter(([, sets]) => sets.some(eligible)).map(([uid]) => uid);
    uids.forEach(uid => clips.set(uid, bySeries.get(uid)?.filter(eligible)));
  }
  if (!uids.length) {
    return null;
  }

  const loadedUIDs = uids.filter(uid => bySeries.has(uid));
  const timesOf = (uid: string) =>
    (clips.get(uid) ?? bySeries.get(uid) ?? [])
      .map(seriesAcquiredAt)
      .filter((time): time is string => !!time)
      .sort();
  const series = loadedUIDs
    .map(uid => {
      const [first] = bySeries.get(uid) as InputDisplaySet[];
      return {
        seriesInstanceUID: uid,
        seriesNumber: textOrNull(first.SeriesNumber),
        description: textOrNull(first.SeriesDescription) ?? textOrNull(first.description),
        acquiredAt: timesOf(uid)[0] ?? null,
      };
    })
    .sort((left, right) => seriesNumberOrder(left) - seriesNumberOrder(right));
  const times = loadedUIDs.flatMap(timesOf).sort();
  const modalities = unique(loadedUIDs.map(uid => modalityOf(bySeries.get(uid)[0])));
  const studyDisplaySet = bySeries.get(loadedUIDs[0])?.[0] ?? studySets[0];
  const studyInstance = studyDisplaySet?.instance ?? studyDisplaySet?.instances?.[0];

  return {
    source,
    series,
    seriesCount: uids.length,
    modality: modalities.length === 1 ? modalities[0] : wanted?.length === 1 ? wanted[0] : null,
    studyDate: formatDicomDate(studyInstance?.StudyDate ?? studyDisplaySet?.StudyDate),
    acquiredFrom: times[0] ?? null,
    acquiredTo: times[times.length - 1] ?? null,
  };
}

interface FeedbackQuestionnaireFields {
  approveFeedbackQuestionnaires?: FeedbackQuestionnaire[] | null;
  rejectFeedbackQuestionnaires?: FeedbackQuestionnaire[] | null;
}

export type FeedbackModel<T> = Partial<T> & {
  modelId: string;
  version: string;
  approveFeedbackQuestionnaires: FeedbackQuestionnaire[];
  rejectFeedbackQuestionnaires: FeedbackQuestionnaire[];
};

/**
 * The model descriptor the feedback thumbs use for a stored result. Feedback
 * records are keyed by the model-info id and version ("{modelId}-{version}"),
 * so the id comes from the result's artifactModelId (not its Firestore
 * registration id) and falls back to the matching available model; the
 * questionnaires come from that version when it is available. A model
 * with the same name but a different artifact cannot supply the questions.
 */
export function resolveFeedbackModel<
  T extends ViewerResultModelIdentity & FeedbackQuestionnaireFields,
>(result: ViewerModelResult, availableModels: T[]): FeedbackModel<T> | null {
  const models = (availableModels ?? []).filter(
    model =>
      (!result.artifactModelId?.trim() || sameText(model.modelId, result.artifactModelId)) &&
      (!result.modelVersion?.trim() ||
        !model.version?.trim() ||
        sameText(model.version, result.modelVersion))
  );
  const match =
    models.find(model => sameText(model.containerId, result.containerId)) ??
    models.find(model => sameText(model.modelId, result.artifactModelId)) ??
    models.find(model => sameText(model.modelName, result.modelName));

  const modelId = result.artifactModelId?.trim() || match?.modelId?.trim() || '';
  if (!modelId) {
    return null;
  }

  return {
    ...match,
    modelId,
    version: result.modelVersion?.trim() || match?.version?.trim() || '',
    approveFeedbackQuestionnaires: match?.approveFeedbackQuestionnaires ?? [],
    rejectFeedbackQuestionnaires: match?.rejectFeedbackQuestionnaires ?? [],
  } as FeedbackModel<T>;
}

// --- Run labels (PACS-447) ----------------------------------------------------

/** Longest label, in characters, once trimmed (the backend applies the same rule). */
export const RUN_LABEL_MAX_LENGTH = 40;

/** Labels offered before the workspace has used any. */
export const DEFAULT_RUN_LABEL_SUGGESTIONS = ['DIAGNOSTIC', 'POST-PCI', 'PRE-PCI', 'LEFT', 'RIGHT'];

/**
 * A label as stored: trimmed, inner whitespace collapsed. Null when the text
 * cannot be a label (empty, longer than RUN_LABEL_MAX_LENGTH, control characters).
 */
export function normalizeRunLabel(text: string | null | undefined): string | null {
  const label = (text ?? '').split(/\s+/).filter(Boolean).join(' ');
  if (!label || [...label].length > RUN_LABEL_MAX_LENGTH) {
    return null;
  }
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f-\u009f]/.test(label) ? null : label;
}

/** Labels are matched without case, as the backend does. */
export function sameRunLabel(left: string, right: string): boolean {
  return left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase();
}

export function runHasLabel(run: ViewerModelResult, label: string): boolean {
  return (run.labels ?? []).some(item => sameRunLabel(item, label));
}

/** Every label carried by the runs, once each, in the order first met. */
export function collectRunLabels(runs: ViewerModelResult[]): string[] {
  const labels: string[] = [];
  runs.forEach(run =>
    (run.labels ?? []).forEach(label => {
      if (!labels.some(known => sameRunLabel(known, label))) {
        labels.push(label);
      }
    })
  );
  return labels;
}

/**
 * The run shown by default among the runs carrying `label`: the one a person chose, else with
 * the backend's best-run rule: the most eligible videos; the newest on a tie, or when a
 * labelled run recorded no count. Null when no run carries the label.
 */
export function bestRunWithLabel(
  runs: ViewerModelResult[],
  label: string
): ViewerModelResult | null {
  const withLabel = runs.filter(run => runHasLabel(run, label));
  if (!withLabel.length) {
    return null;
  }
  const chosen = withLabel.find(isChosenRun);
  if (chosen) {
    return chosen;
  }
  // A run on the whole exam always beats a provisional one, whatever their counts and dates.
  const whole = withLabel.filter(run => !isProvisional(run));
  const labelled = whole.length ? whole : withLabel;
  const counts = labelled.map(run => run.eligibleVideoCount);
  if (counts.some(count => typeof count !== 'number')) {
    return newest(labelled);
  }
  const most = Math.max(...(counts as number[]));
  return newest(labelled.filter(run => run.eligibleVideoCount === most));
}

/** `results` with the labels of `run` (wherever it is listed) replaced by `labels`. */
export function withRunLabels(
  results: ViewerModelResult[],
  run: ViewerModelResult,
  labels: string[]
): ViewerModelResult[] {
  const relabel = (item: ViewerModelResult): ViewerModelResult =>
    isSameResultRun(item, run) ? { ...item, labels } : item;
  return results.map(result => {
    const updated = relabel(result);
    return {
      ...updated,
      ...(result.runs ? { runs: result.runs.map(relabel) } : {}),
      // The results of the model's other procedure phases, and their runs.
      ...(result.phaseResults
        ? { phaseResults: withRunLabels(result.phaseResults, run, labels) }
        : {}),
    };
  });
}

/** The labels that name a procedure phase, offered first where a label is edited in place. */
export const PHASE_LABELS = ['DIAGNOSTIC', 'PRE-PCI', 'POST-PCI'];

/**
 * Suggestions for a new label: `first`, the workspace's labels, then the defaults, minus `current`.
 */
export function runLabelSuggestions(
  workspaceLabels: string[],
  current: string[],
  first: string[] = []
): string[] {
  const suggestions: string[] = [];
  [...first, ...workspaceLabels, ...DEFAULT_RUN_LABEL_SUGGESTIONS].forEach(label => {
    if (
      !current.some(item => sameRunLabel(item, label)) &&
      !suggestions.some(item => sameRunLabel(item, label))
    ) {
      suggestions.push(label);
    }
  });
  return suggestions;
}

/**
 * The place of a result among the results of an exam: its study, model, modality and
 * procedure phase. The result of the whole exam takes the place of a provisional one.
 */
export function isSameResultPlace(left: ViewerModelResult, right: ViewerModelResult): boolean {
  return (
    left.studyInstanceUID === right.studyInstanceUID &&
    left.modelName === right.modelName &&
    isSameModality(left.modality, right.modality) &&
    resultPhase(left) === resultPhase(right)
  );
}

/**
 * The result of the whole exam that replaces a provisional one, among the results read for
 * the exam. The result api-pacs reports for the place, when it is not provisional: the whole
 * exam beats a part of it whichever run finished last (two runs may overlap, and the one on
 * the whole exam end first). Otherwise a run listed with it that is not provisional and was
 * not made before the provisional one. Null while there is none, and for a result that is
 * not provisional.
 */
export function findFinalResultFor(
  shown: ViewerModelResult,
  results: ViewerModelResult[],
  phaseOnly: ViewerModelResult[] = []
): ViewerModelResult | null {
  if (!isProvisional(shown)) {
    return null;
  }
  const since = completedTime(shown);
  const replaces = (result: ViewerModelResult) =>
    isSameResultPlace(result, shown) && !isProvisional(result) && !isSameResultRun(result, shown);
  const notOlder = (result: ViewerModelResult) =>
    !since || !completedTime(result) || completedTime(result) >= since;
  const reported = [
    ...results,
    ...results.flatMap(result => result.phaseResults ?? []),
    ...phaseOnly,
  ].filter(result => isSameResultPlace(result, shown));
  return (
    reported.find(replaces) ??
    reported
      .flatMap(result => listResultRuns(result))
      .find(result => replaces(result) && notOlder(result)) ??
    null
  );
}

/** One notice per place once a provisional one is shown: what `incoming` leaves of `shown`. */
export function withoutReplacedNotices(
  shown: ViewerModelResult[],
  incoming: ViewerModelResult[]
): ViewerModelResult[] {
  return shown.filter(
    item =>
      !incoming.some(
        result =>
          viewerResultKey(result) === viewerResultKey(item) ||
          // The newer result of the place evicts the provisional notice, whatever it is.
          (isProvisional(item) && isSameResultPlace(result, item))
      )
  );
}
