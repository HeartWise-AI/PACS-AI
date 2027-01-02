import {
  mapExamCoverage,
  mapStoredResultCoverage,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import Api from '@pacs-ai/extension-core/src/pacsAPIAxios';
import type { ChatLanguage } from '@pacs-ai/extension-core/src/service/appLanguage';
import type { ModelExecutionResult } from '@pacs-ai/extension-core/src/studyProcessing/types';
import { procedurePhasesEnabled } from '@pacs-ai/extension-core/src/procedurePhases/flag';
import { isEchoAlignModelName } from '../studyProcessing/modelResults/echoAlignContract';
import { groupPhaseResults, mapPhasePlan, phaseOnlyResults } from './procedurePhases';
import { DIAGNOSTIC_PHASE, isDiagnosticResult, rawStatedPhase } from './resultPhase';
import { isSameModality } from './viewerResultsModel';
import type {
  NotShownModel,
  SelectedView,
  ViewerModelResult,
  ViewerModelRun,
  ViewerModelRunStatus,
} from './types';

interface HTTPResponse<T> {
  data: T;
}

// A stalled GET must release the shared poll so other exams can progress.
const pollOptions = { timeout: 30_000 };

// How long the report of a run is waited for, all its attempts together: api-pacs gives the model
// as long to draw it.
export const REPORT_TIMEOUT_MS = 60_000;

// The largest page of the run history that api-pacs serves, and how many are read at most.
const RUN_HISTORY_PAGE_SIZE = 100;
const RUN_HISTORY_MAX_PAGES = 20;

export interface ViewerResultsHTTPClient {
  get<T>(url: string, options?: { timeout: number }): Promise<HTTPResponse<T>>;
  post<T>(url: string, body?: unknown): Promise<HTTPResponse<T>>;
  delete?<T>(url: string): Promise<HTTPResponse<T>>;
  put?<T>(url: string, body?: unknown): Promise<HTTPResponse<T>>;
}

export interface ViewerModelReport {
  htmlBase64: string;
  contentType: string;
}

// The name of the declared procedure phase in the body of a run request to api-pacs.
export const RUN_PHASE_FIELD = 'runPhase';

export interface RunViewerModelRequest {
  studyInstanceUID: string;
  // Registration id, container id or model-info modelId; the viewer sends the
  // container id because /model/proxy/available has no registration id.
  modelRef: string;
  // DICOM modality, only for models that support several.
  modality?: string | null;
  // Series chosen in the viewer; study-service selects them itself when absent.
  seriesInstanceUIDs?: string[];
  // The procedure phase the user declared for the chosen series ("post_pci"); sent only with them.
  runPhase?: string | null;
  // What started the run (AI usage log); omitted for a click.
  origin?: 'upload-autorun' | 'wake-run';
}

export interface ModelRunHistory {
  runs: ViewerModelResult[];
  // False when the history has more runs than were read.
  isComplete: boolean;
}

// The results of an exam, and beside them the results of another procedure phase whose model has
// no diagnostic result: shown as such by the menu and the drawer, read by nothing else.
export interface LatestResultsByPhase {
  results: ViewerModelResult[];
  phaseOnly: ViewerModelResult[];
  // The models without a result to show, and why. Absent from a backend that does not say it.
  notShown?: NotShownModel[];
}

export interface ViewerResultsRepository {
  loadLatestResults(studyInstanceUID: string): Promise<ViewerModelResult[]>;
  // The same request and results, with the phase-only results beside them. Optional so that
  // older test doubles keep working.
  loadLatestResultsByPhase?(studyInstanceUID: string): Promise<LatestResultsByPhase>;
  // The report in `language`. A model that has no language option draws its usual report.
  loadReport(result: ViewerModelResult, language: ChatLanguage): Promise<ViewerModelReport>;
  // Stored result JSON of a study-service job that has no api-pacs run
  // (automatic legacy runs, study-service results such as echo-sr-measurements).
  // Optional so that older test doubles keep working.
  loadJobResult?(result: ViewerModelResult): Promise<ModelExecutionResult>;
  runModel(request: RunViewerModelRequest): Promise<ViewerModelRun>;
  loadRunStatus(runId: string): Promise<ViewerModelRunStatus>;
  // By model name, the newest run of the study that computes the model, whoever
  // asked for it; a model no run lists is left out. One request for all of
  // them. Optional so that older test doubles keep working.
  findModelRuns?(
    studyInstanceUID: string,
    modelNames: readonly string[]
  ): Promise<Map<string, { runId: string; executionId: string }>>;
  // The completed runs of `reported`'s model and modality in the run history of the study: latest-results
  // lists the newest ones only (LISTED_RUNS_LIMIT). The history has no selected views, series,
  // video counts or labels. Optional so that older test doubles keep working.
  loadModelRuns?(reported: ViewerModelResult): Promise<ModelRunHistory>;
  // Run labels (PACS-447). Each returns the run's labels after the change.
  // Optional so that older test doubles and backends keep working.
  addRunLabel?(run: ViewerModelResult, label: string): Promise<string[]>;
  removeRunLabel?(run: ViewerModelResult, label: string): Promise<string[]>;
  // Puts `replaceWith` in the place of `label`, in one step.
  replaceRunLabel?(run: ViewerModelResult, label: string, replaceWith: string): Promise<string[]>;
  // Makes the run the best result of its exam, model and phase; undoing it gives the result back
  // to the automatic rule.
  chooseBestRun?(run: ViewerModelResult): Promise<void>;
  undoBestRun?(run: ViewerModelResult): Promise<void>;
  // Labels used in the workspace, most recently used first, for suggestions.
  loadRunLabelSuggestions?(): Promise<string[]>;
}

export class ViewerResultsRequestError extends Error {
  readonly status: number | null;
  readonly errorCode: string | null;
  // api-pacs `message` of a coded error response, when present.
  readonly serverMessage: string | null;
  // The request got no HTTP response at all (network error, aborted request).
  readonly noResponse: boolean;
  // api-pacs `data` of a coded error response (the phases of PHASE_REQUIRED).
  readonly details: unknown;

  constructor(
    message: string,
    status: number | null,
    errorCode: string | null = null,
    serverMessage: string | null = null,
    noResponse = false,
    details: unknown = null
  ) {
    super(message);
    this.name = 'ViewerResultsRequestError';
    this.status = status;
    this.errorCode = errorCode;
    this.serverMessage = serverMessage;
    this.noResponse = noResponse;
    this.details = details;
  }
}

export const VIEWER_RESULTS_ERROR_CODES = {
  reportNotAvailable: 'REPORT_NOT_AVAILABLE',
  reportRenderRejected: 'REPORT_RENDER_REJECTED',
  reportRenderFailed: 'REPORT_RENDER_FAILED',
  runAlreadyActive: 'RUN_ALREADY_ACTIVE',
  // A run on ticked series of a model with procedure phases must declare its phase.
  phaseRequired: 'PHASE_REQUIRED',
  // The model has phases, but the server cannot list them: nothing to choose from.
  phasesUnavailable: 'PHASES_UNAVAILABLE',
  studyNotAvailableLocally: 'STUDY_NOT_AVAILABLE_LOCALLY',
  // The exam, or the series picked, are not all stored: nothing was started.
  // One code per cause, so that what is said is true: a retrieval from the
  // PACS is still moving the exam; its upload is still under way; images
  // are missing that nothing is moving; it cannot be compared with its PACS.
  studyStillBeingRetrieved: 'STUDY_STILL_BEING_RETRIEVED',
  studyStillBeingUploaded: 'STUDY_STILL_BEING_UPLOADED',
  studyNotCompleteLocally: 'STUDY_NOT_COMPLETE_LOCALLY',
  studyCannotBeVerified: 'STUDY_CANNOT_BE_VERIFIED',
  // The exam is not complete, and fewer series are stored than the model needs
  // to run on a partial exam; `data` holds both numbers.
  notEnoughSeriesStored: 'NOT_ENOUGH_SERIES_STORED',
} as const;

/**
 * The numbers of a NOT_ENOUGH_SERIES_STORED refusal: how many wholly stored
 * series the model needs, and how many there are. Null when the refusal does
 * not carry two whole numbers, the second below the first.
 */
export function seriesNeededAndStored(details: unknown): { needed: number; stored: number } | null {
  const { needed, stored } = (details ?? {}) as { needed?: unknown; stored?: unknown };
  const whole = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  // Numbers that contradict the refusal (as many stored as needed, none needed) are not shown.
  return whole(needed) && whole(stored) && needed > 0 && stored < needed
    ? { needed, stored }
    : null;
}

// An api-pacs that predates the contract has no route: 404/405/501 without a
// JSON errorCode. The viewer then keeps its previous behaviour. A coded error
// (e.g. 404 MISSING_RECORD) comes from the new endpoint and is not a fallback.
export function isViewerResultsEndpointMissing(error: unknown): boolean {
  return (
    error instanceof ViewerResultsRequestError &&
    !error.errorCode &&
    (error.status === 404 || error.status === 405 || error.status === 501)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function encodedIdentifier(value: string | null | undefined, label: string): string {
  const normalized = value?.trim();
  if (!normalized) {
    throw new ViewerResultsRequestError(`${label} is required.`, 400);
  }
  return encodeURIComponent(normalized);
}

function requestError(error: unknown, fallbackMessage: string): ViewerResultsRequestError {
  if (error instanceof ViewerResultsRequestError) {
    return error;
  }

  const response = isRecord(error) && isRecord(error.response) ? error.response : null;
  const status = typeof response?.status === 'number' ? response.status : null;
  const body = isRecord(response?.data) ? response.data : null;
  const errorCode = optionalString(body?.errorCode);
  return new ViewerResultsRequestError(
    fallbackMessage,
    status,
    errorCode,
    errorCode ? optionalString(body?.message) : null,
    response === null,
    errorCode ? (body?.data ?? null) : null
  );
}

// api-pacs wraps most payloads as {success, message, data}; accept both the
// wrapped and the bare form so either backend style works.
function unwrap(body: unknown): unknown {
  if (isRecord(body) && typeof body.success === 'boolean' && 'data' in body) {
    if (!body.success) {
      throw new ViewerResultsRequestError(
        optionalString(body.message) ?? 'The request failed.',
        null,
        optionalString(body.errorCode),
        optionalString(body.message),
        false,
        // What a coded refusal carries (the numbers of NOT_ENOUGH_SERIES_STORED).
        optionalString(body.errorCode) ? (body.data ?? null) : null
      );
    }
    return body.data;
  }
  return body;
}

// Whether a raw latest-results entry names another procedure phase than the diagnostic one.
function isOtherPhase(value: unknown): boolean {
  const phase = rawStatedPhase(value);
  return phase !== null && phase !== DIAGNOSTIC_PHASE;
}

export function mapSelectedViews(value: unknown): SelectedView[] | null {
  if (!Array.isArray(value)) {
    return null;
  }

  return value
    .filter(isRecord)
    .map((view, index) => ({
      sopInstanceUID: optionalString(view.sopInstanceUID),
      seriesInstanceUID: optionalString(view.seriesInstanceUID),
      viewLabel: optionalString(view.viewLabel),
      order: typeof view.order === 'number' && Number.isFinite(view.order) ? view.order : index,
      role: optionalString(view.role),
      extra: isRecord(view.extra) ? view.extra : null,
    }))
    .filter(view => view.sopInstanceUID || view.seriesInstanceUID)
    .sort((left, right) => left.order - right.order);
}

// A list of UIDs, null ("every series"), or undefined when the backend does
// not report the field (or sends something else).
export function mapDispatchSeriesInstanceUIDs(value: unknown): string[] | null | undefined {
  if (value === null) {
    return null;
  }
  if (!Array.isArray(value)) {
    return undefined;
  }
  const uids = value
    .filter((uid): uid is string => typeof uid === 'string')
    .map(uid => uid.trim())
    .filter(Boolean);
  return uids.length ? [...new Set(uids)] : null;
}

/** Labels as sent by the backend: trimmed, non-empty, without case-insensitive repeats. */
export function mapRunLabels(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const seen = new Set<string>();
  const labels: string[] = [];
  value.forEach(item => {
    const label =
      typeof item === 'string'
        ? item
        : isRecord(item) && typeof item.label === 'string'
          ? item.label
          : null;
    const normalized = label?.split(/\s+/).filter(Boolean).join(' ');
    if (normalized && !seen.has(normalized.toLocaleLowerCase())) {
      seen.add(normalized.toLocaleLowerCase());
      labels.push(normalized);
    }
  });
  return labels;
}

// A recorded count, null when the backend sends null, undefined when it does
// not report the field (or sends something else).
function mapCount(value: unknown): number | null | undefined {
  if (value === null) {
    return null;
  }
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

// What made the run the result, and the choice of a person when it was one.
function mapSelection(
  value: Record<string, unknown>
): Pick<ViewerModelResult, 'selectedBy' | 'choice' | 'labelConflict'> {
  const choice = value.selectedBy === 'person' && isRecord(value.choice) ? value.choice : null;
  const newerRun = isRecord(choice?.newerRun) ? choice.newerRun : null;
  return {
    ...(value.selectedBy === 'person' || value.selectedBy === 'rule'
      ? { selectedBy: value.selectedBy }
      : {}),
    ...(choice
      ? {
          choice: {
            chosenAt: optionalString(choice.chosenAt),
            newerRun: newerRun ? { completedAt: optionalString(newerRun.completedAt) } : null,
          },
        }
      : {}),
    ...(value.labelConflict === true ? { labelConflict: true } : {}),
  };
}

export function mapViewerModelResult(
  value: unknown,
  studyInstanceUID: string,
  // Set when mapping one of a result's listed runs, which have no runs.
  listedRun = false,
  // Set to read the procedure phase and its plan (latest-results?phases=all).
  phases = false,
  // The phase of the result a listed run is listed under: the run's own when it names none.
  listedUnderPhase: string | null = null
): ViewerModelResult | null {
  if (!isRecord(value)) {
    return null;
  }

  const modelName = optionalString(value.modelName);
  if (!modelName) {
    return null;
  }

  const inputVideoCount = mapCount(value.inputVideoCount);
  const labels = mapRunLabels(value.labels);
  const eligibleVideoCount = mapCount(value.eligibleVideoCount);
  // The one place where the phase of a result is decided. A result or a run of another phase
  // than the diagnostic one always carries it in `runPhase` from here on: what it names itself,
  // else the phase of the result it is listed under. Everything downstream reads that value.
  const phase = phases ? (rawStatedPhase(value) ?? listedUnderPhase) : null;
  const otherPhase = phase !== null && phase !== DIAGNOSTIC_PHASE;
  const runPhase = phases
    ? optionalString(value.runPhase)?.trim() || (otherPhase ? phase : null)
    : null;
  const phasePlan = phases ? mapPhasePlan(value.phasePlan) : null;
  // A run of another procedure phase is addressed by its study-service job alone: an execution
  // is the diagnostic run's, and would open the diagnostic report under the other phase. With
  // no job it has no report to open.
  const byJobOnly = otherPhase;
  const job = optionalString(value.studyServiceJobId);
  const runs =
    !listedRun && Array.isArray(value.runs)
      ? value.runs
          // Without the phases, a run of another phase is not a run of the model.
          .filter(run => phases || !isOtherPhase(run))
          .map(run => mapViewerModelResult(run, studyInstanceUID, true, phases, phase))
          .filter((run): run is ViewerModelResult => run !== null)
          // The listed run of the result's own job was planned as the result was: it has the
          // plan (the videos used) when the backend gives it on the result only.
          .map(run =>
            phasePlan && !run.phasePlan && job && run.studyServiceJobId === job
              ? { ...run, phasePlan }
              : run
          )
      : [];

  return {
    studyInstanceUID,
    modelName,
    modelVersion: optionalString(value.modelVersion),
    modality: optionalString(value.modality),
    modelId: optionalString(value.modelId),
    artifactModelId: optionalString(value.artifactModelId),
    containerId: optionalString(value.containerId),
    runId: byJobOnly ? null : optionalString(value.runId),
    executionId: byJobOnly ? null : optionalString(value.executionId),
    studyServiceJobId: optionalString(value.studyServiceJobId),
    completedAt: optionalString(value.completedAt),
    trigger: optionalString(value.trigger),
    selectedViews: mapSelectedViews(value.selectedViews),
    reportAvailable: value.reportAvailable === true,
    dispatchSeriesInstanceUIDs: mapDispatchSeriesInstanceUIDs(value.dispatchSeriesInstanceUIDs),
    ...(inputVideoCount !== undefined ? { inputVideoCount } : {}),
    ...(eligibleVideoCount !== undefined ? { eligibleVideoCount } : {}),
    ...(runs.length ? { runs } : {}),
    ...(listedRun && typeof value.bestRun === 'boolean' ? { bestRun: value.bestRun } : {}),
    ...(labels !== undefined ? { labels } : {}),
    ...mapSelection(value),
    ...(runPhase ? { runPhase } : {}),
    ...(phasePlan ? { phasePlan } : {}),
    ...(byJobOnly && optionalString(value.runId)
      ? { phaseRunId: optionalString(value.runId) as string }
      : {}),
    ...(byJobOnly && optionalString(value.executionId)
      ? { phaseExecutionId: optionalString(value.executionId) as string }
      : {}),
    ...mapExamCoverage(value.examCoverage),
  };
}

/**
 * The models that latest-results lists as not shown. An entry that cannot be read is left out: it
 * never costs the exam its results.
 */
function mapNotShown(value: unknown, phases: boolean): NotShownModel[] {
  return (Array.isArray(value) ? value : []).filter(isRecord).flatMap((entry): NotShownModel[] => {
    const modelName = optionalString(entry.modelName);
    const runPhase = rawStatedPhase(entry) ?? DIAGNOSTIC_PHASE;
    const sentence = isRecord(entry.reason) ? entry.reason : {};
    const reason = { fr: optionalString(sentence.fr), en: optionalString(sentence.en) };
    if (
      !modelName ||
      (entry.kind !== 'withheld' && entry.kind !== 'skipped') ||
      (!reason.fr && !reason.en) ||
      // Not asked for, as the results of another phase.
      (!phases && runPhase !== DIAGNOSTIC_PHASE)
    ) {
      return [];
    }
    return [
      {
        modelName,
        modelId: optionalString(entry.modelId),
        artifactModelId: optionalString(entry.artifactModelId),
        containerId: optionalString(entry.containerId),
        modality: optionalString(entry.modality),
        runPhase,
        kind: entry.kind,
        reason,
      },
    ];
  });
}

function runJobPath(run: ViewerModelResult): string {
  return `/v1/inference/worklist/studies/${encodedIdentifier(
    run.studyInstanceUID,
    'Study Instance UID'
  )}/jobs/${encodedIdentifier(run.studyServiceJobId, 'Study service job ID')}`;
}

const runLabelsPath = (run: ViewerModelResult) => `${runJobPath(run)}/labels`;
const bestRunPath = (run: ViewerModelResult) => `${runJobPath(run)}/best-run`;

function labelsOf(body: unknown): string[] {
  return mapRunLabels(isRecord(body) ? body.labels : null) ?? [];
}

function mapViewerModelRun(value: unknown): ViewerModelRun {
  const runId = isRecord(value) ? optionalString(value.runId) : null;
  if (!isRecord(value) || !runId) {
    throw new ViewerResultsRequestError('The run request returned an invalid response.', null);
  }

  return {
    runId,
    runNumber: typeof value.runNumber === 'number' ? value.runNumber : null,
    trigger: optionalString(value.trigger),
    executionId: optionalString(value.executionId),
    modelName: optionalString(value.modelName),
    modelVersion: optionalString(value.modelVersion),
  };
}

export function createViewerResultsRepository(
  client: ViewerResultsHTTPClient = Api() as ViewerResultsHTTPClient
): ViewerResultsRepository {
  async function loadLatestResultsByPhase(studyInstanceUID: string): Promise<LatestResultsByPhase> {
    const encodedStudyInstanceUID = encodedIdentifier(studyInstanceUID, 'Study Instance UID');
    // The result of every procedure phase is asked for only with the switch on. An api-pacs
    // of before the phases ignores the parameter and answers as it always did.
    const phases = procedurePhasesEnabled();
    let body: unknown;
    try {
      const response = await client.get<unknown>(
        `/v1/inference/worklist/studies/${encodedStudyInstanceUID}/latest-results${
          phases ? '?phases=all' : ''
        }`,
        pollOptions
      );
      body = unwrap(response.data);
    } catch (error: unknown) {
      throw requestError(error, 'Unable to load previous model results.');
    }

    // Never an empty list for an answer that cannot be read: the study would be said to have no
    // measured values.
    const invalid = () =>
      new ViewerResultsRequestError('The latest results response is invalid.', null);
    if (!isRecord(body) || !Array.isArray(body.results)) {
      throw invalid();
    }
    // Not asked for (the switch off): a result of another procedure phase that a backend sends
    // all the same is dropped. Kept without its phase, it would be read as the diagnostic
    // result of its model.
    const entries = phases ? body.results : body.results.filter(value => !isOtherPhase(value));
    const results = entries.map(value => {
      const result = mapViewerModelResult(value, studyInstanceUID.trim(), false, phases);
      if (!result) {
        throw invalid();
      }
      return result;
    });
    // The diagnostic results only: the result of another phase stays on the diagnostic
    // result of its model, so no reader takes it for the reading of the exam.
    const notShown = mapNotShown(body.notShown, phases);
    return {
      ...(phases
        ? { results: groupPhaseResults(results), phaseOnly: phaseOnlyResults(results) }
        : { results, phaseOnly: [] }),
      ...(notShown.length ? { notShown } : {}),
    };
  }

  return {
    async loadLatestResults(studyInstanceUID: string): Promise<ViewerModelResult[]> {
      return (await loadLatestResultsByPhase(studyInstanceUID)).results;
    },

    loadLatestResultsByPhase,

    async loadReport(
      result: ViewerModelResult,
      language: ChatLanguage
    ): Promise<ViewerModelReport> {
      const path =
        result.runId && result.executionId && isDiagnosticResult(result)
          ? `/v1/inference/processing/runs/${encodedIdentifier(
              result.runId,
              'Processing run ID'
            )}/executions/${encodedIdentifier(result.executionId, 'Model execution ID')}/report`
          : `/v1/inference/worklist/studies/${encodedIdentifier(
              result.studyInstanceUID,
              'Study Instance UID'
            )}/jobs/${encodedIdentifier(result.studyServiceJobId, 'Study service job ID')}/report`;

      let body: unknown;
      try {
        const response = await client.get<unknown>(`${path}?language=${language}`, {
          timeout: REPORT_TIMEOUT_MS,
        });
        body = unwrap(response.data);
      } catch (error: unknown) {
        throw requestError(error, 'Unable to load the model report.');
      }

      const htmlBase64 = isRecord(body) ? optionalString(body.htmlBase64) : null;
      if (!htmlBase64) {
        throw new ViewerResultsRequestError('The model report is empty.', null);
      }
      return {
        htmlBase64,
        contentType: (isRecord(body) && optionalString(body.contentType)) || 'text/html',
      };
    },

    async loadJobResult(result: ViewerModelResult): Promise<ModelExecutionResult> {
      const path = `/v1/inference/worklist/studies/${encodedIdentifier(
        result.studyInstanceUID,
        'Study Instance UID'
      )}/jobs/${encodedIdentifier(result.studyServiceJobId, 'Study service job ID')}/result`;
      let body: unknown;
      try {
        const response = await client.get<unknown>(path, pollOptions);
        body = unwrap(response.data);
      } catch (error: unknown) {
        throw requestError(error, 'Unable to load the stored result.');
      }
      if (!isRecord(body) || !('result' in body)) {
        throw new ViewerResultsRequestError('The stored result is empty.', null);
      }
      return {
        runId: '',
        executionId: '',
        studyInstanceUID: optionalString(body.studyInstanceUID) ?? result.studyInstanceUID,
        modelName: optionalString(body.modelName) ?? result.modelName,
        modelVersion: optionalString(body.modelVersion) ?? result.modelVersion,
        status: 'completed',
        completedAt: optionalString(body.completedAt) ?? result.completedAt ?? '',
        result: body.result,
        ...mapStoredResultCoverage(body.examCoverage, body.result),
      };
    },

    async runModel(request: RunViewerModelRequest): Promise<ViewerModelRun> {
      const path = `/v1/inference/worklist/studies/${encodedIdentifier(
        request.studyInstanceUID,
        'Study Instance UID'
      )}/models/${encodedIdentifier(request.modelRef, 'Model ID')}/run`;
      // Without series study-service selects them itself, so the key is omitted.
      const modality = request.modality?.trim();
      const seriesInstanceUIDs = (request.seriesInstanceUIDs ?? [])
        .map(uid => uid?.trim())
        .filter(Boolean);
      const runPhase = request.runPhase?.trim();
      const body = {
        ...(modality ? { modality } : {}),
        ...(seriesInstanceUIDs.length ? { seriesInstanceUIDs } : {}),
        // Declared for the chosen series only: without them the server plans the phases.
        ...(runPhase && seriesInstanceUIDs.length ? { [RUN_PHASE_FIELD]: runPhase } : {}),
        ...(request.origin ? { origin: request.origin } : {}),
      };

      try {
        const response = await client.post<unknown>(path, body);
        return mapViewerModelRun(unwrap(response.data));
      } catch (error: unknown) {
        throw requestError(error, 'Unable to start the model run.');
      }
    },

    async addRunLabel(run: ViewerModelResult, label: string): Promise<string[]> {
      try {
        const response = await client.post<unknown>(runLabelsPath(run), { label });
        return labelsOf(unwrap(response.data));
      } catch (error: unknown) {
        throw requestError(error, 'Unable to add the label.');
      }
    },

    async removeRunLabel(run: ViewerModelResult, label: string): Promise<string[]> {
      const path = `${runLabelsPath(run)}?label=${encodeURIComponent(label.trim())}`;
      try {
        if (!client.delete) {
          throw new ViewerResultsRequestError('Removing labels is not supported.', 405);
        }
        const response = await client.delete<unknown>(path);
        return labelsOf(unwrap(response.data));
      } catch (error: unknown) {
        throw requestError(error, 'Unable to remove the label.');
      }
    },

    async replaceRunLabel(
      run: ViewerModelResult,
      label: string,
      replaceWith: string
    ): Promise<string[]> {
      try {
        if (!client.put) {
          throw new ViewerResultsRequestError('Replacing labels is not supported.', 405);
        }
        const response = await client.put<unknown>(runLabelsPath(run), { label, replaceWith });
        return labelsOf(unwrap(response.data));
      } catch (error: unknown) {
        throw requestError(error, 'Unable to replace the label.');
      }
    },

    async chooseBestRun(run: ViewerModelResult): Promise<void> {
      try {
        if (!client.put) {
          throw new ViewerResultsRequestError('Choosing a run is not supported.', 405);
        }
        unwrap((await client.put<unknown>(bestRunPath(run))).data);
      } catch (error: unknown) {
        throw requestError(error, 'Unable to choose the run.');
      }
    },

    async undoBestRun(run: ViewerModelResult): Promise<void> {
      try {
        if (!client.delete) {
          throw new ViewerResultsRequestError('Undoing the choice is not supported.', 405);
        }
        unwrap((await client.delete<unknown>(bestRunPath(run))).data);
      } catch (error: unknown) {
        throw requestError(error, 'Unable to undo the choice of the run.');
      }
    },

    async loadRunLabelSuggestions(): Promise<string[]> {
      let body: unknown;
      try {
        const response = await client.get<unknown>('/v1/inference/worklist/run-labels');
        body = unwrap(response.data);
      } catch (error: unknown) {
        throw requestError(error, 'Unable to load the labels.');
      }
      return mapRunLabels(isRecord(body) ? body.labels : null) ?? [];
    },

    async findModelRuns(studyInstanceUID: string, modelNames: readonly string[]) {
      const uid = encodedIdentifier(studyInstanceUID, 'Study Instance UID');
      let body: unknown;
      try {
        const response = await client.get<unknown>(
          `/v1/inference/worklist/studies/${uid}/runs?limit=25&offset=0`,
          pollOptions
        );
        body = unwrap(response.data);
      } catch (error: unknown) {
        throw requestError(error, 'Unable to load the runs of the study.');
      }
      const runs = isRecord(body) && Array.isArray(body.runs) ? body.runs.filter(isRecord) : [];
      runs.sort((left, right) => (Number(right.runNumber) || 0) - (Number(left.runNumber) || 0));
      const found = new Map<string, { runId: string; executionId: string }>();
      for (const run of runs) {
        const runId = optionalString(run.runId);
        const executions = Array.isArray(run.executions) ? run.executions.filter(isRecord) : [];
        for (const execution of executions) {
          const executionId = optionalString(execution.executionId);
          const name = optionalString(execution.modelName)?.trim();
          const wanted = modelNames.find(modelName => modelName.trim() === name);
          if (
            runId &&
            executionId &&
            wanted !== undefined &&
            !found.has(wanted) &&
            // Never the run of another procedure phase.
            !isOtherPhase(execution)
          ) {
            found.set(wanted, { runId, executionId });
          }
        }
      }
      return found;
    },

    async loadModelRuns(reported: ViewerModelResult): Promise<ModelRunHistory> {
      const uid = encodedIdentifier(reported.studyInstanceUID, 'Study Instance UID');
      const isModel = (name: string | undefined) =>
        !!name &&
        (name === reported.modelName.trim() ||
          // Renamed: its old runs keep the former name.
          (isEchoAlignModelName(name) && isEchoAlignModelName(reported.modelName)));
      const study = reported.studyInstanceUID.trim();
      // By execution: a run that starts meanwhile moves the others to the next page.
      const found = new Map<string, ViewerModelResult>();
      let offset = 0;
      let isComplete = false;
      for (let page = 0; page < RUN_HISTORY_MAX_PAGES; page++) {
        let body: unknown;
        try {
          const response = await client.get<unknown>(
            `/v1/inference/worklist/studies/${uid}/runs?limit=${RUN_HISTORY_PAGE_SIZE}&offset=${offset}`,
            pollOptions
          );
          body = unwrap(response.data);
        } catch (error: unknown) {
          throw requestError(error, 'Unable to load the runs of the study.');
        }
        if (!isRecord(body) || !Array.isArray(body.runs)) {
          throw new ViewerResultsRequestError('The runs response is invalid.', null);
        }
        for (const run of body.runs.filter(isRecord)) {
          // The report is opened by run, without its exam: a run of another exam would be shown
          // under this patient's name. The history has no patient or tenant to compare.
          const runStudy = optionalString(run.studyInstanceUID)?.trim();
          if (runStudy && runStudy !== study) {
            continue;
          }
          const runId = optionalString(run.runId);
          const executions = Array.isArray(run.executions) ? run.executions.filter(isRecord) : [];
          for (const execution of executions) {
            const executionId = optionalString(execution.executionId);
            if (
              !runId ||
              !executionId ||
              found.has(executionId) ||
              execution.status !== 'completed' ||
              // The run of another procedure phase is not one of the model's diagnostic runs.
              isOtherPhase(execution) ||
              !isModel(optionalString(execution.modelName)?.trim()) ||
              !isSameModality(optionalString(execution.modality), reported.modality)
            ) {
              continue;
            }
            found.set(executionId, {
              studyInstanceUID: reported.studyInstanceUID,
              modelName: reported.modelName,
              modelVersion: optionalString(execution.modelVersion),
              modality: reported.modality,
              modelId: reported.modelId,
              artifactModelId: reported.artifactModelId,
              containerId: reported.containerId,
              runId,
              executionId,
              studyServiceJobId: null,
              completedAt: optionalString(execution.completedAt),
              trigger: optionalString(run.trigger),
              selectedViews: null,
              // As for a run that has just completed: when the page cannot be drawn, the drawer
              // shows the stored result.
              reportAvailable: reported.reportAvailable,
              bestRun: false,
              ...mapExamCoverage(execution.examCoverage),
            });
          }
        }
        isComplete = body.hasMore !== true;
        // The backend may serve smaller pages than asked for.
        offset += body.runs.length;
        if (isComplete || body.runs.length === 0) {
          break;
        }
      }
      return { runs: [...found.values()], isComplete };
    },

    async loadRunStatus(runId: string): Promise<ViewerModelRunStatus> {
      const path = `/v1/inference/processing/runs/${encodedIdentifier(runId, 'Processing run ID')}`;
      let body: unknown;
      try {
        const response = await client.get<unknown>(path, pollOptions);
        body = unwrap(response.data);
      } catch (error: unknown) {
        throw requestError(error, 'Unable to load the model run status.');
      }

      const executions = isRecord(body) && Array.isArray(body.executions) ? body.executions : [];
      return {
        phase: isRecord(body) ? optionalString(body.phase) : null,
        outcome: isRecord(body) ? optionalString(body.outcome) : null,
        executions: executions.filter(isRecord).map(execution => {
          const skipReason = isRecord(execution.skipReason) ? execution.skipReason : null;
          return {
            executionId: optionalString(execution.executionId),
            ...(typeof execution.modelName === 'string' ? { modelName: execution.modelName } : {}),
            status: optionalString(execution.status),
            errorMessage: optionalString(execution.errorMessage),
            skipReasonCode: optionalString(skipReason?.code),
            skipReasonMessage: optionalString(skipReason?.message),
            completedAt: optionalString(execution.completedAt),
            ...mapExamCoverage(execution.examCoverage),
          };
        }),
        ...(isRecord(body) && typeof body.cancelledAt === 'string'
          ? { cancelledAt: body.cancelledAt }
          : {}),
        ...(isRecord(body) && typeof body.cancellable === 'boolean'
          ? { cancellable: body.cancellable }
          : {}),
      };
    },
  };
}
