import { isProvisional } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import { useOptionalInferenceProcessing } from '@pacs-ai/extension-core/src/inferenceProcessing/InferenceProcessingProvider';
import { pacsAiStudyContextService } from '@pacs-ai/extension-core/src/services/PacsAiStudyContextService';
import { STATE_CHANGED } from '@pacs-ai/extension-core/src/services/createStore';
import { inferenceStudyUIDs } from '../buildInferenceStudyModalities';
import {
  createViewerResultsRepository,
  isViewerResultsEndpointMissing,
  VIEWER_RESULTS_ERROR_CODES,
  ViewerResultsRequestError,
  type LatestResultsByPhase,
  type ViewerResultsRepository,
} from './viewerResultsRepository';
import { procedurePhasesEnabled } from '@pacs-ai/extension-core/src/procedurePhases/flag';
import { runChoiceEnabled } from '@pacs-ai/extension-core/src/runChoice/flag';
import { phasesOfRefusal } from '../runPhases/runPhaseSource';
import {
  entriesOfModel,
  findDisplaySetsForSelectedView,
  findLatestResultForModel,
  findPendingRunEnd,
  findResultForPendingRun,
  findResultGroup,
  findRunResult,
  findFinalResultFor,
  withoutReplacedNotices,
  isResultForPendingRun,
  isSameResultRun,
  LISTED_RUNS_LIMIT,
  listResultRuns,
  mergeResultRuns,
  withoutKnownRuns,
  withRunLabels,
  isChosenRun,
  withCurrentRun,
  withoutStanding,
  newestCompletedAt,
  resolveResultInput,
  resolveResultSeriesScope,
  pendingRunExecution,
  resultFromPendingRun,
  viewerModelKey,
  viewerResultKey,
} from './viewerResultsModel';
import type {
  EndedViewerModelRun,
  NotShownModel,
  OlderRuns,
  PendingRunEnd,
  PendingRunFailure,
  PendingViewerModelRun,
  ResultSeriesScope,
  SelectedView,
  ViewerModelResult,
  ViewerModelRunStatus,
  ViewerResultModelIdentity,
} from './types';
import {
  DIAGNOSTIC_PHASE,
  findPhaseOnlyEntry,
  findPhaseOwner,
  isDiagnosticResult,
  phaseEntries,
  resultPhaseTabs,
  type ResultPhaseTab,
} from './procedurePhases';
import { ChatCitationHostContext, type ChatCitationHost } from '@pacs-ai/extension-chat/citations';
import {
  createModelExecutionResultClient,
  type ModelExecutionResultClient,
} from '../studyProcessing/executionResultClient';
import { resolveCitationResultActions } from './chatCitations';
import { getSafeCustomization } from '@pacs-ai/extension-core/src/ohifCompat/customization';
import { getActiveDisplaySets } from '@pacs-ai/extension-core/src/ohifCompat/displaySets';
import { getCachedUserAccess } from '@pacs-ai/extension-core/src/access/userAccessService';
import { Permission } from '@pacs-ai/extension-core/src/access/permissions';
import ViewerModelResultDrawer from './ViewerModelResultDrawer';
import { patientSexFromDisplaySets } from './patientSex';
import { ECHO_SR_MODEL_NAME } from '../studyProcessing/modelResults/echoSrContract';
import ViewerModelResultReadyNotice from './ViewerModelResultReadyNotice';
import { ViewerRunningJobsIndicator } from '../runningJobs/ViewerRunningJobsIndicator';
import { pendingRunStatus } from '../runningJobs/runningJobsModel';
import type { ActiveRunStatus } from '@pacs-ai/extension-core/src/runStatus';
import { runRefusalWording } from '../AIModelButton/predictErrorMessage';

// Results study-service computes itself, listed apart from the models.
export const STUDY_SERVICE_RESULT_MODELS = new Set([ECHO_SR_MODEL_NAME]);

export type LatestResultsStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';

interface ExamResults {
  request: number;
  status: LatestResultsStatus;
  results: ViewerModelResult[];
  // Results of another procedure phase whose model has no diagnostic result: never among
  // `results`, so no reader takes one for the result of its model.
  phaseOnly?: ViewerModelResult[];
  // The models without a result to show, and why: only the menu reads them.
  notShown?: NotShownModel[];
  // The request that followed the last change of a label or a choice by the user, if any.
  change?: number;
  // From that change until the exam has been read again, or could not be.
  isReadAgain?: boolean;
}

/**
 * A run kept apart from the results of its exam, as those say it now. When runs can be chosen and
 * moved by a label, the phase of a run they do not list is not confirmed.
 */
function currentRun(run: ViewerModelResult, exam: ExamResults | undefined): ViewerModelResult {
  if (!exam || (exam.status !== 'ready' && exam.change === undefined)) {
    return run;
  }
  return withCurrentRun(
    run,
    [...exam.results, ...(exam.phaseOnly ?? [])],
    runChoiceEnabled() ? { read: exam.request, change: exam.change } : undefined
  );
}

export type ManagedRunOutcome = 'queued' | 'fallback';

export interface StartManagedRunRequest {
  model: ViewerResultModelIdentity;
  // DICOM modality, only for models that support several.
  modality?: string | null;
  // Series chosen in the series pop-up; study-service selects when absent.
  seriesInstanceUIDs?: string[];
  // The procedure phase the user declared for those series (series pop-up).
  runPhase?: string | null;
  // Study chosen in the series pop-up; defaults to the viewer's study.
  studyInstanceUID?: string | null;
  // Open the result when it is ready if no other result is open (auto-run).
  openWhenReady?: boolean;
  // What started the run, for the AI usage log: a click (default), the
  // auto-run after an upload, or a run after waking a sleeping model.
  origin?: ViewerRunOrigin;
}

export type ViewerRunOrigin = 'viewer-request' | 'upload-autorun' | 'wake-run';

// How a run the user is waiting on ended. 'completed' means the provider
// has opened the result; 'dismissed' means the run continues in the
// background and its result is offered through the ready notice.
export type ForegroundRunOutcome =
  | { status: 'fallback' }
  | { status: 'completed'; result: ViewerModelResult }
  // The run ended without a result; `reason` is a key of the AiPredictions locale.
  | { status: 'failed'; failure: PendingRunFailure; reason: string | null }
  | { status: 'timedOut' }
  | { status: 'dismissed' };

export interface OpenViewerModelResult {
  result: ViewerModelResult;
  minimized: boolean;
}

export interface ViewerModelResultsContextValue {
  canViewResults: boolean;
  canRunManaged: boolean;
  /** False until the user's access is known; canRunManaged is not final before. */
  accessResolved: boolean;
  latestResultsStatus: LatestResultsStatus;
  getLatestResultsStatus: (studyUID: string) => LatestResultsStatus;
  refreshLatestResults: () => Promise<void>;
  // studyInstanceUID: one of the open exams; the primary exam when omitted.
  getLatestResult: (
    model: ViewerResultModelIdentity,
    studyInstanceUID?: string | null
  ) => ViewerModelResult | null;
  // The model's completed runs for the study, newest first. getLatestResult
  // returns the default one (the best run); the others stay reachable here.
  getResultRuns: (
    model: ViewerResultModelIdentity,
    studyInstanceUID?: string | null
  ) => ViewerModelResult[];
  // Which of the study's loaded series the result's run used; null when the
  // backend does not report it.
  getResultSeriesScope: (result: ViewerModelResult) => ResultSeriesScope | null;
  getPendingRun: (
    model: ViewerResultModelIdentity,
    studyInstanceUID?: string | null
  ) => PendingViewerModelRun | null;
  // Whether the pending run waits or computes; null when there is none.
  // Optional, like getLastRunEnd, so that test doubles keep working.
  getPendingRunStatus?: (
    model: ViewerResultModelIdentity,
    studyInstanceUID?: string | null
  ) => ActiveRunStatus | null;
  // How the last run requested from this viewer ended, if one did.
  getLastRunEnd?: (
    model: ViewerResultModelIdentity,
    studyInstanceUID?: string | null
  ) => EndedViewerModelRun | null;
  startManagedRun: (request: StartManagedRunRequest) => Promise<ManagedRunOutcome>;
  // Starts a managed run and resolves when it ends or is dismissed. Rejects
  // like startManagedRun when the run cannot be started.
  startForegroundRun: (request: StartManagedRunRequest) => Promise<ForegroundRunOutcome>;
  // Stops waiting on the foreground run; the run itself keeps going.
  dismissForegroundRun: () => void;
  openResult: (result: ViewerModelResult) => void;
  closeResult: () => void;
  setResultMinimized: (minimized: boolean) => void;
  openedResult: OpenViewerModelResult | null;
  loadSelectedView: (view: SelectedView) => boolean;
  // Results study-service computes itself (no registered model, e.g. the echo
  // SR measurements) for one open exam; the primary exam when omitted.
  // Optional so that test doubles of the context keep working.
  getStudyServiceResults?: (studyInstanceUID?: string | null) => ViewerModelResult[];
  // The same results for every open exam, whether or not a model of its
  // modality is available (the menu lists them even then).
  getOpenStudyServiceResults?: () => ViewerModelResult[];
  // The model's results of another procedure phase (post-PCI) for an exam where it has no
  // diagnostic result. getLatestResult and getResultRuns never return them: only the menu
  // lists them, as what they are.
  getPhaseOnlyResults?: (
    model: ViewerResultModelIdentity,
    studyInstanceUID?: string | null
  ) => ViewerModelResult[];
  // Why the model has no result to show for the exam: at most one entry per procedure phase.
  // Optional so that test doubles of the context keep working.
  getNotShown?: (
    model: ViewerResultModelIdentity,
    studyInstanceUID?: string | null
  ) => NotShownModel[];
}

const ViewerModelResultsContext = createContext<ViewerModelResultsContextValue | null>(null);

// Returns null outside the viewer so shared components keep their previous
// behaviour when the provider is not mounted.
export function useViewerModelResults(): ViewerModelResultsContextValue | null {
  return useContext(ViewerModelResultsContext);
}

export const VIEWER_RESULTS_POLL_INTERVAL_MS = 10_000;
// While the user is waiting on a run in the series pop-up.
export const VIEWER_RESULTS_FOREGROUND_POLL_INTERVAL_MS = 3_000;
export const VIEWER_RESULTS_MAX_PENDING_MS = 30 * 60_000;
// Ended runs kept for the running-jobs indicator.
const ENDED_RUNS_LIMIT = 10;

const subscribeStudyContext = (onChange: () => void) =>
  pacsAiStudyContextService.subscribe(STATE_CHANGED, onChange).unsubscribe;

const getContextStudyUIDsKey = () =>
  inferenceStudyUIDs(pacsAiStudyContextService.getState().selectedModalities).join('\n');

export interface ViewerModelResultsProviderProps {
  children: React.ReactNode;
  // The primary exam (first in the URL).
  studyInstanceUID: string | null;
  // Every exam open in the viewer, primary included. Results are loaded for
  // all of them as soon as the viewer opens.
  studyInstanceUIDs?: readonly string[];
  servicesManager: AppTypes.ServicesManager;
  commandsManager?: unknown;
  appConfig?: unknown;
  repository?: ViewerResultsRepository;
  pollIntervalMs?: number;
  foregroundPollIntervalMs?: number;
  maxPendingMs?: number;
}

const pendingPhase = (run: PendingViewerModelRun) => run.runPhase?.trim() || DIAGNOSTIC_PHASE;
const isOtherPhasePending = (run: PendingViewerModelRun) => pendingPhase(run) !== DIAGNOSTIC_PHASE;
const isSamePendingSlot = (left: PendingViewerModelRun, right: PendingViewerModelRun) =>
  left.key === right.key &&
  left.studyInstanceUID === right.studyInstanceUID &&
  pendingPhase(left) === pendingPhase(right);

export function ViewerModelResultsProvider({
  children,
  studyInstanceUID,
  studyInstanceUIDs,
  servicesManager,
  commandsManager,
  appConfig,
  repository: providedRepository,
  pollIntervalMs = VIEWER_RESULTS_POLL_INTERVAL_MS,
  foregroundPollIntervalMs = VIEWER_RESULTS_FOREGROUND_POLL_INTERVAL_MS,
  maxPendingMs = VIEWER_RESULTS_MAX_PENDING_MS,
}: ViewerModelResultsProviderProps) {
  const { t } = useTranslation('AIModelButton');
  const showAlert = useContext(AlertContext) as
    | ((message: string, variant: string, options?: { stays: boolean }) => void)
    | undefined;
  const inferenceProcessing = useOptionalInferenceProcessing();
  const canViewResults = !!inferenceProcessing?.canViewStudyProcessingRunHistory;
  // Queued runs are only useful when their result can be viewed afterwards.
  const canRunManaged = canViewResults && !!inferenceProcessing?.canUseStudyProcessingREST;
  const accessResolved = !inferenceProcessing || inferenceProcessing.accessResolved !== false;
  // Run labels can be changed with models.use (the backend also checks the
  // run's model). Access not loaded yet: let the backend decide.
  const cachedAccess = getCachedUserAccess();
  const canEditLabels =
    canViewResults && (!cachedAccess || cachedAccess.permissions.has(Permission.MODELS_USE));
  const repository = useMemo(
    () => providedRepository ?? createViewerResultsRepository(),
    [providedRepository]
  );

  const nextRequest = useRef(0);
  const [resultsByExam, setResultsByExam] = useState<Map<string, ExamResults>>(() => new Map());
  const latestResults = useMemo(
    () => [...resultsByExam.values()].flatMap(exam => exam.results),
    [resultsByExam]
  );
  const getLatestResultsStatus = useCallback(
    (uid: string): LatestResultsStatus => resultsByExam.get(uid)?.status ?? 'idle',
    [resultsByExam]
  );
  // For the drawer: the results of an exam that is not open are not asked for, so they are not waited for.
  const listStatusOf = (uid: string): LatestResultsStatus => {
    const status = getLatestResultsStatus(uid);
    const isAsked = canViewResults && openStudyUIDs.includes(uid);
    return status === 'idle' && !isAsked ? 'unavailable' : status;
  };
  // Citations use the overall state. Automatic runs check their own exam.
  const latestResultsStatus = useMemo((): LatestResultsStatus => {
    const statuses = new Set([...resultsByExam.values()].map(exam => exam.status));
    for (const state of ['ready', 'loading', 'error', 'unavailable'] as const) {
      if (statuses.has(state)) return state;
    }
    return 'idle';
  }, [resultsByExam]);
  const [pendingRuns, setPendingRuns] = useState<PendingViewerModelRun[]>([]);
  const [readyResults, setReadyResults] = useState<ViewerModelResult[]>([]);
  // Runs completed in this viewer session that the backend does not list (an
  // api-pacs or study-service without the run list): kept so the user can
  // still open them after looking at another run.
  const [unlistedRuns, setUnlistedRuns] = useState<ViewerModelResult[]>([]);
  // Runs read from the run history when the user asks for those that the backend does not list.
  const [historyRuns, setHistoryRuns] = useState<ViewerModelResult[]>([]);
  // By the list of runs it was asked for (of one model of one exam): a new list may leave out
  // another run.
  const [historyLoads, setHistoryLoads] = useState<ReadonlyMap<string, OlderRuns['status']>>(
    () => new Map()
  );
  // The request that each of them waits for. Emptied with the runs, so that a late answer is dropped.
  const historyRequests = useRef(new Map<string, number>());
  // For the running-jobs indicator only: the last polled detail of each
  // pending run, and the runs that ended recently.
  const [pendingRunStatuses, setPendingRunStatuses] = useState<
    ReadonlyMap<PendingViewerModelRun, ViewerModelRunStatus>
  >(() => new Map());
  const [endedRuns, setEndedRuns] = useState<EndedViewerModelRun[]>([]);
  const [storedOpenedResult, setOpenedResult] = useState<OpenViewerModelResult | null>(null);
  // The phase, the labels, the execution and the choice of the open run are what the results of
  // its exam say now, never what they said when it was opened.
  const openedResult = useMemo(() => {
    const exam =
      storedOpenedResult && resultsByExam.get(storedOpenedResult.result.studyInstanceUID);
    if (!storedOpenedResult || !exam) {
      return storedOpenedResult;
    }
    const result = currentRun(storedOpenedResult.result, exam);
    return result === storedOpenedResult.result
      ? storedOpenedResult
      : { ...storedOpenedResult, result };
  }, [storedOpenedResult, resultsByExam]);
  useEffect(() => {
    // Kept, for when the results of the exam cannot be read any more.
    setOpenedResult(current => (current === storedOpenedResult ? openedResult : current));
  }, [storedOpenedResult, openedResult]);
  const openedResultRef = useRef<OpenViewerModelResult | null>(null);
  // The provisional runs the user opened although the result of the whole exam was there.
  const openedOnPurposeRef = useRef<ViewerModelResult[]>([]);
  openedResultRef.current = openedResult;
  const resultsByExamRef = useRef(resultsByExam);
  resultsByExamRef.current = resultsByExam;
  const latestResultsRef = useRef<ViewerModelResult[]>([]);
  const pendingRunsRef = useRef<PendingViewerModelRun[]>([]);
  // The run the user is waiting on in the series pop-up, if any.
  const foregroundRunRef = useRef<{
    run: PendingViewerModelRun;
    resolve: (outcome: ForegroundRunOutcome) => void;
  } | null>(null);
  const [foregroundRunActive, setForegroundRunActive] = useState(false);
  // A foreground run whose start request has not returned yet, and whether
  // the user stopped waiting in the meantime.
  const foregroundRunStarting = useRef<{ dismissed: boolean } | null>(null);
  const pollInFlight = useRef(false);

  latestResultsRef.current = latestResults;
  pendingRunsRef.current = pendingRuns;
  // Runs the user cancelled from the running-jobs indicator: a poll that was
  // already in flight must not report them as failed.
  const cancelledRunsRef = useRef(new WeakSet<PendingViewerModelRun>());
  // Runs whose cancellation was sent from the card and not yet answered.
  const cancellingRunsRef = useRef(new WeakSet<PendingViewerModelRun>());

  const alert = useCallback(
    (message: string, variant: 'error' | 'success' | 'info', options?: { stays: boolean }) => {
      if (typeof showAlert === 'function') {
        showAlert(message, variant, ...(options ? [options] : []));
      }
    },
    [showAlert]
  );

  // Subscribe only to the primitive UID key from study context so publishing
  // fresh selectedModalities/displaySets objects for the same exam(s) never
  // re-renders the viewer layout or study browser in a loop.
  const contextStudyKey = useSyncExternalStore(
    subscribeStudyContext,
    getContextStudyUIDsKey,
    getContextStudyUIDsKey
  );

  // The primary exam first, then the other open exams, without duplicates.
  const openStudyKey = [
    studyInstanceUID,
    ...(studyInstanceUIDs ?? []),
    ...(contextStudyKey ? contextStudyKey.split('\n') : []),
  ]
    .map(uid => uid?.trim())
    .filter((uid): uid is string => !!uid)
    .filter((uid, index, all) => all.indexOf(uid) === index)
    .join('\n');
  const openStudyUIDs = useMemo(
    () => (openStudyKey ? openStudyKey.split('\n') : []),
    [openStudyKey]
  );

  // Polls and menu refreshes share the same ordering for each study. A slow
  // response cannot replace a newer read or bring back a closed exam.
  // The phase-only results last read per exam, for the poll of the pending runs.
  const phaseOnlyRef = useRef(new Map<string, ViewerModelResult[]>());
  // The models without a result to show, read with them.
  const notShownRef = useRef(new Map<string, NotShownModel[]>());
  const phaseOnlyRequestRef = useRef(new Map<string, number>());
  // The last read asked for because the user changed a label or a choice, per exam: the answer to
  // a read asked for before it may be from before the change, and is not used.
  const changeRequestRef = useRef(new Map<string, number>());
  const loadExam = useCallback(
    async (uid: string, source: 'menu' | 'poll' | 'change') => {
      const request = ++nextRequest.current;
      const isSuperseded = () => request < (changeRequestRef.current.get(uid) ?? 0);
      if (source === 'change') {
        changeRequestRef.current.set(uid, request);
        // Nothing read before the change says any more which run is chosen or the best one, or of
        // which phase a run is: not while the exam is read again, nor when that fails.
        setResultsByExam(current => {
          const active = current.get(uid);
          return active
            ? new Map(current).set(uid, {
                ...active,
                change: request,
                isReadAgain: true,
                results: withoutStanding(active.results, request),
                ...(active.phaseOnly
                  ? { phaseOnly: withoutStanding(active.phaseOnly, request) }
                  : {}),
              })
            : current;
        });
        // An answer of the run history still to come may be from before the change.
        historyRequests.current.clear();
      }
      // The run history is dropped once the exam has been read again, or could not be: until then
      // its rows stay where they are. It is offered again.
      const dropHistory = () => {
        if (source !== 'change' || isSuperseded()) return;
        setHistoryRuns([]);
        setHistoryLoads(new Map());
        historyRequests.current.clear();
      };
      if (source === 'menu') {
        setResultsByExam(current => {
          const previous = current.get(uid);
          return new Map(current).set(
            uid,
            previous?.status === 'ready'
              ? { ...previous, request }
              : { status: 'loading', results: [], request, change: previous?.change }
          );
        });
      }
      let exam: ExamResults;
      try {
        const { results, phaseOnly, notShown }: LatestResultsByPhase =
          repository.loadLatestResultsByPhase
            ? await repository.loadLatestResultsByPhase(uid)
            : { results: await repository.loadLatestResults(uid), phaseOnly: [] };
        exam = {
          status: 'ready',
          results,
          request,
          ...(phaseOnly.length ? { phaseOnly } : {}),
          ...(notShown?.length ? { notShown } : {}),
        };
      } catch (error) {
        if (source === 'poll') return null; // Retry on the next tick.
        const known = resultsByExamRef.current.get(uid);
        if (source === 'change' && known?.status === 'ready') {
          dropHistory();
          // Shown without what the change may have made wrong, until the next read.
          setResultsByExam(current => {
            const active = current.get(uid);
            return active?.change === request && active.request <= request
              ? new Map(current).set(uid, { ...active, isReadAgain: false })
              : current;
          });
          return null;
        }
        exam = {
          status: isViewerResultsEndpointMissing(error) ? 'unavailable' : 'error',
          results: [],
          request,
        };
      }
      if (isSuperseded()) return null;
      dropHistory();
      setResultsByExam(current => {
        const active = current.get(uid);
        return active && active.request <= request
          ? new Map(current).set(uid, { ...exam, change: active.change })
          : current;
      });
      // As the results: an earlier read that answers late does not replace a later one.
      if (exam.status === 'ready' && request >= (phaseOnlyRequestRef.current.get(uid) ?? 0)) {
        phaseOnlyRequestRef.current.set(uid, request);
        phaseOnlyRef.current.set(uid, exam.phaseOnly ?? []);
        notShownRef.current.set(uid, exam.notShown ?? []);
      }
      return exam.results;
    },
    [repository]
  );

  const refreshLatestResults = useCallback(async () => {
    if (canViewResults) await Promise.all(openStudyUIDs.map(uid => loadExam(uid, 'menu')));
  }, [canViewResults, loadExam, openStudyUIDs]);

  useEffect(() => {
    // Different exams (or losing access) invalidate everything shown; load
    // the new exams' results right away instead of on the first menu open.
    setResultsByExam(new Map());
    phaseOnlyRef.current = new Map();
    notShownRef.current = new Map();
    phaseOnlyRequestRef.current = new Map();
    setOpenedResult(null);
    setReadyResults([]);
    setUnlistedRuns([]);
    setHistoryRuns([]);
    setHistoryLoads(new Map());
    historyRequests.current.clear();
    openedOnPurposeRef.current = [];
    void refreshLatestResults();
  }, [refreshLatestResults]); // eslint-disable-line react-hooks/exhaustive-deps

  const getLatestResult = useCallback(
    (model: ViewerResultModelIdentity, forStudyInstanceUID?: string | null) => {
      if (!canViewResults) {
        return null;
      }
      const study = forStudyInstanceUID?.trim() || studyInstanceUID?.trim();
      return findLatestResultForModel(model, resultsByExam.get(study)?.results ?? []);
    },
    [canViewResults, resultsByExam, studyInstanceUID]
  );

  const getPhaseOnlyResults = useCallback(
    (model: ViewerResultModelIdentity, forStudyInstanceUID?: string | null) => {
      if (!canViewResults) {
        return [];
      }
      const study = forStudyInstanceUID?.trim() || studyInstanceUID?.trim();
      return (resultsByExam.get(study)?.phaseOnly ?? []).filter(
        result => findLatestResultForModel(model, [result]) !== null
      );
    },
    [canViewResults, resultsByExam, studyInstanceUID]
  );

  const getNotShown = useCallback(
    (model: ViewerResultModelIdentity, forStudyInstanceUID?: string | null) => {
      if (!canViewResults) {
        return [];
      }
      const study = forStudyInstanceUID?.trim() || studyInstanceUID?.trim();
      return entriesOfModel(model, resultsByExam.get(study)?.notShown ?? []);
    },
    [canViewResults, resultsByExam, studyInstanceUID]
  );

  const getStudyServiceResults = useCallback(
    (forStudyInstanceUID?: string | null) => {
      if (!canViewResults) {
        return [];
      }
      const study = forStudyInstanceUID?.trim() || studyInstanceUID?.trim();
      return latestResults.filter(
        result =>
          result.studyInstanceUID === study && STUDY_SERVICE_RESULT_MODELS.has(result.modelName)
      );
    },
    [canViewResults, latestResults, studyInstanceUID]
  );

  const getOpenStudyServiceResults = useCallback(
    () =>
      canViewResults
        ? latestResults.filter(result => STUDY_SERVICE_RESULT_MODELS.has(result.modelName))
        : [],
    [canViewResults, latestResults]
  );

  const getResultRuns = useCallback(
    (model: ViewerResultModelIdentity, forStudyInstanceUID?: string | null) =>
      mergeResultRuns(
        getLatestResult(model, forStudyInstanceUID),
        // A label may have moved one of them to another phase since.
        unlistedRuns
          .map(run => currentRun(run, resultsByExam.get(run.studyInstanceUID)))
          .filter(isDiagnosticResult)
      ),
    [getLatestResult, unlistedRuns, resultsByExam]
  );

  const getPendingRun = useCallback(
    (model: ViewerResultModelIdentity, forStudyInstanceUID?: string | null) => {
      const study = forStudyInstanceUID?.trim() || studyInstanceUID?.trim();
      const runs = pendingRuns.filter(
        run => run.key === viewerModelKey(model) && run.studyInstanceUID === study
      );
      // The model's (diagnostic) run first: a run of another phase may be pending beside it.
      return runs.find(run => !isOtherPhasePending(run)) ?? runs[0] ?? null;
    },
    [pendingRuns, studyInstanceUID]
  );

  const getPendingRunStatus = useCallback(
    (model: ViewerResultModelIdentity, forStudyInstanceUID?: string | null) => {
      const run = getPendingRun(model, forStudyInstanceUID);
      return run ? pendingRunStatus(run, pendingRunStatuses.get(run)) : null;
    },
    [getPendingRun, pendingRunStatuses]
  );

  const getLastRunEnd = useCallback(
    (model: ViewerResultModelIdentity, forStudyInstanceUID?: string | null) => {
      const study = forStudyInstanceUID?.trim() || studyInstanceUID?.trim();
      const key = viewerModelKey(model);
      return (
        [...endedRuns]
          .reverse()
          // The end of a run of another phase is not the end of the model's row.
          .find(
            ended =>
              ended.run.key === key &&
              ended.run.studyInstanceUID === study &&
              !isOtherPhasePending(ended.run)
          ) ?? null
      );
    },
    [endedRuns, studyInstanceUID]
  );

  // Resolves the foreground wait when `run` is the run being waited on.
  const settleForegroundRun = useCallback(
    (run: PendingViewerModelRun | null, outcome: ForegroundRunOutcome): boolean => {
      const foreground = foregroundRunRef.current;
      if (!foreground || (run && foreground.run !== run)) {
        return false;
      }
      foregroundRunRef.current = null;
      setForegroundRunActive(false);
      foreground.resolve(outcome);
      return true;
    },
    []
  );

  const dismissForegroundRun = useCallback(() => {
    if (foregroundRunStarting.current) {
      foregroundRunStarting.current.dismissed = true;
    }
    settleForegroundRun(null, { status: 'dismissed' });
  }, [settleForegroundRun]);

  // Starts the run and tracks it as pending; null when the viewer has to
  // fall back to interactive predict.
  const beginManagedRun = useCallback(
    async ({
      model,
      modality,
      seriesInstanceUIDs,
      runPhase: requestedPhase,
      studyInstanceUID: requestedStudyInstanceUID,
      openWhenReady,
      origin,
    }: StartManagedRunRequest): Promise<PendingViewerModelRun | null> => {
      const modelRef = model.containerId?.trim() || model.modelId?.trim();
      const runStudyInstanceUID = requestedStudyInstanceUID?.trim() || studyInstanceUID?.trim();
      if (!canRunManaged || !modelRef || !runStudyInstanceUID) {
        return null;
      }

      // Declared with the picked series only.
      const runPhase = (seriesInstanceUIDs?.length && requestedPhase?.trim()) || null;
      const otherPhase = runPhase && runPhase !== DIAGNOSTIC_PHASE ? runPhase : null;
      const queue = (
        runId: string | null,
        executionId: string | null,
        name?: string | null,
        version?: string | null
      ) => {
        const reported = findLatestResultForModel(
          model,
          latestResultsRef.current.filter(result => result.studyInstanceUID === runStudyInstanceUID)
        );
        const pending: PendingViewerModelRun = {
          key: viewerModelKey(model),
          studyInstanceUID: runStudyInstanceUID,
          modelId: model.modelId?.trim() || null,
          containerId: model.containerId?.trim() || null,
          modelName: name ?? model.modelName,
          modelVersion: version ?? model.version ?? null,
          runId,
          executionId,
          requestedAt: Date.now(),
          // The newest of the model's runs, not the reported (best) one: the
          // run's result is recognized as the one completed after it.
          // A run declared of another phase is listed with that phase's runs.
          // A run that was already active (409) is of the phase asked for: api-pacs refuses
          // a second run per model and phase.
          baselineCompletedAt: otherPhase
            ? (phaseEntries(
                { studyInstanceUID: runStudyInstanceUID, modelName: name ?? model.modelName },
                otherPhase,
                latestResultsRef.current,
                phaseOnlyRef.current.get(runStudyInstanceUID) ?? []
              )
                .map(newestCompletedAt)
                .filter((time): time is string => !!time)
                .sort((left, right) => Date.parse(left) - Date.parse(right))
                .at(-1) ?? null)
            : newestCompletedAt(reported),
          // A 409 identifies someone else's active run, not our requested series.
          seriesInstanceUIDs: runId
            ? seriesInstanceUIDs?.length
              ? [...seriesInstanceUIDs]
              : null
            : undefined,
          ...(runId ? {} : { adopted: true }),
          ...(runPhase ? { runPhase } : {}),
          ...(openWhenReady ? { openWhenReady: true } : {}),
        };
        // One pending run per model, exam and phase: a diagnostic run and a post-PCI run of the
        // same model are followed side by side.
        setPendingRuns(current => [
          ...current.filter(item => !isSamePendingSlot(item, pending)),
          pending,
        ]);
        return pending;
      };

      try {
        const run = await repository.runModel({
          studyInstanceUID: runStudyInstanceUID,
          modelRef,
          modality,
          ...(seriesInstanceUIDs?.length ? { seriesInstanceUIDs } : {}),
          ...(runPhase ? { runPhase } : {}),
          ...(origin && origin !== 'viewer-request' ? { origin } : {}),
        });
        return queue(run.runId, run.executionId, run.modelName, run.modelVersion);
      } catch (error: unknown) {
        if (isViewerResultsEndpointMissing(error)) {
          return null;
        }
        const requestError = error instanceof ViewerResultsRequestError ? error : null;
        const errorCode = requestError?.errorCode ?? null;
        const status = requestError?.status ?? null;
        if (errorCode === VIEWER_RESULTS_ERROR_CODES.runAlreadyActive) {
          // Track the run that is already active so its result is offered
          // too, unless it is already tracked: a second click on Run must not
          // replace the run that carries the ids with one that has none.
          const tracked = pendingRunsRef.current.some(
            item =>
              item.key === viewerModelKey(model) &&
              item.studyInstanceUID === runStudyInstanceUID &&
              pendingPhase(item) === (runPhase ?? DIAGNOSTIC_PHASE)
          );
          if (!tracked) {
            queue(null, null);
          }
          throw new ViewerResultsRequestError(t('ViewerRunAlreadyActive'), status, errorCode);
        }
        if (errorCode === VIEWER_RESULTS_ERROR_CODES.phasesUnavailable) {
          throw new ViewerResultsRequestError(t('ViewerRunPhasesUnavailable'), status, errorCode);
        }
        if (errorCode === VIEWER_RESULTS_ERROR_CODES.phaseRequired) {
          // The caller asks the phase (the refusal lists them) and sends the request again.
          // Said in the viewer's words, never the server's. A viewer that does not ask the
          // phase (switch off) cannot choose one: it says what can be done instead.
          throw new ViewerResultsRequestError(
            t(
              procedurePhasesEnabled() && phasesOfRefusal(requestError?.details).length > 1
                ? 'ViewerRunPhaseRequired'
                : 'ViewerRunPhasesUnavailable'
            ),
            status,
            errorCode,
            null,
            false,
            requestError?.details
          );
        }
        // Refused because of its exam: worded by the viewer, one sentence per cause,
        // with the two numbers of a model that runs on a partial exam.
        const refusal = runRefusalWording(errorCode, requestError?.details);
        if (refusal) {
          throw new ViewerResultsRequestError(t(refusal.key, refusal.options), status, errorCode);
        }
        if (status === 429) {
          throw new ViewerResultsRequestError(t('ViewerRunQuotaExceeded'), status, errorCode);
        }
        throw new ViewerResultsRequestError(
          requestError?.serverMessage ?? t('ViewerRunFailed'),
          status,
          errorCode
        );
      }
    },
    [canRunManaged, repository, studyInstanceUID, t]
  );

  const startManagedRun = useCallback(
    async (request: StartManagedRunRequest): Promise<ManagedRunOutcome> => {
      const pending = await beginManagedRun(request);
      if (!pending) {
        return 'fallback';
      }
      // The running-jobs card (bottom right) shows the run from now on.
      return 'queued';
    },
    [beginManagedRun]
  );

  const startForegroundRun = useCallback(
    async (request: StartManagedRunRequest): Promise<ForegroundRunOutcome> => {
      const starting = { dismissed: false };
      foregroundRunStarting.current = starting;
      let pending: PendingViewerModelRun | null;
      try {
        pending = await beginManagedRun(request);
      } finally {
        if (foregroundRunStarting.current === starting) {
          foregroundRunStarting.current = null;
        }
      }
      if (starting.dismissed) {
        return { status: 'dismissed' };
      }
      if (!pending) {
        return { status: 'fallback' };
      }
      // Only one run is waited on at a time.
      settleForegroundRun(null, { status: 'dismissed' });
      return new Promise<ForegroundRunOutcome>(resolve => {
        foregroundRunRef.current = { run: pending, resolve };
        setForegroundRunActive(true);
      });
    },
    [beginManagedRun, settleForegroundRun]
  );

  // A run that was already active when it was requested (409) comes without
  // ids. Its ids are looked up once, so it is followed to its end like any
  // other: otherwise a failed or skipped one would look active until it times
  // out. Returns the pending runs as they now are.
  const identifyAdoptedRuns = useCallback(async () => {
    const identified = new Map<PendingViewerModelRun, PendingViewerModelRun>();
    // The run history lists diagnostic runs only: a run of another phase is not looked up
    // there (it would be taken for an earlier diagnostic run); it ends on its phase's result.
    const unidentified = pendingRunsRef.current.filter(
      run => !run.runId && !isOtherPhasePending(run)
    );
    // One request per study, however many of its models were adopted.
    await Promise.all(
      [...new Set(unidentified.map(run => run.studyInstanceUID))].map(async uid => {
        const adopted = unidentified.filter(run => run.studyInstanceUID === uid);
        // Not found or not readable this time: tried again on the next poll.
        const found = await repository
          .findModelRuns?.(
            uid,
            adopted.map(run => run.modelName)
          )
          .catch(() => null);
        adopted.forEach(run => {
          const ids = found?.get(run.modelName);
          if (ids) {
            identified.set(run, { ...run, ...ids });
          }
        });
      })
    );
    if (identified.size) {
      const replace = (runs: PendingViewerModelRun[]) =>
        runs.map(run => identified.get(run) ?? run);
      pendingRunsRef.current = replace(pendingRunsRef.current);
      setPendingRuns(replace);
    }
    return pendingRunsRef.current;
  }, [repository]);

  const pollPendingRuns = useCallback(async () => {
    if (!pendingRunsRef.current.length || pollInFlight.current) {
      return;
    }

    pollInFlight.current = true;
    try {
      const pending = await identifyAdoptedRuns();
      const studies = [...new Set(pending.map(run => run.studyInstanceUID))];
      const resultsByStudy = new Map<string, ViewerModelResult[]>();
      const loadStudyResults = async (uid: string) => {
        const results = await loadExam(uid, 'poll');
        if (results) resultsByStudy.set(uid, results);
      };

      // The run detail says when a run has ended and how. The latest results
      // cannot: they report the model's best run, which stays an earlier run
      // when that one used more videos than the run just requested.
      const statuses = new Map<PendingViewerModelRun, ViewerModelRunStatus>();
      const ends = new Map<PendingViewerModelRun, PendingRunEnd>();
      // Several models can belong to one run: its status is read once.
      const statusRequests = new Map<string, Promise<ViewerModelRunStatus>>();
      const loadStatus = (runId: string) => {
        const request = statusRequests.get(runId) ?? repository.loadRunStatus(runId);
        statusRequests.set(runId, request);
        return request;
      };
      await Promise.all([
        ...studies.map(loadStudyResults),
        ...pending
          .filter(run => run.runId)
          .map(run =>
            loadStatus(run.runId as string).then(
              status => {
                statuses.set(run, status);
                const end = findPendingRunEnd(status, run);
                if (end) {
                  ends.set(run, end);
                }
              },
              (error: unknown) => {
                // A run the backend no longer knows will never report anything;
                // other failures keep the run tracked until it times out.
                if (
                  error instanceof ViewerResultsRequestError &&
                  error.status === 404 &&
                  error.errorCode
                ) {
                  ends.set(run, { kind: 'failed', reason: null });
                }
              }
            )
          ),
      ]);

      // A run declared of another phase than the diagnostic one is listed with the runs of that
      // phase, never among the model's diagnostic runs. Its ids are not kept there (a result of
      // another phase is its job): it is the run of the phase completed after the request.
      const declaredPhase = (run: PendingViewerModelRun) =>
        run.runPhase && run.runPhase !== DIAGNOSTIC_PHASE ? run.runPhase : null;
      const storedResult = (run: PendingViewerModelRun) => {
        const phase = declaredPhase(run);
        const results = resultsByStudy.get(run.studyInstanceUID) ?? [];
        if (!phase) {
          return findResultForPendingRun(run, results);
        }
        const listed = phaseEntries(
          run,
          phase,
          results,
          phaseOnlyRef.current.get(run.studyInstanceUID) ?? []
        ).flatMap(listResultRuns);
        return (
          // The result api-pacs names with this request's execution or run.
          listed.find(item =>
            run.executionId && item.phaseExecutionId
              ? item.phaseExecutionId === run.executionId
              : !!run.runId && item.phaseRunId === run.runId
          ) ??
          // A result that names neither (an api-pacs that keeps them for the diagnostic run):
          // the one of the phase completed after the request.
          listed.find(
            item =>
              // A run that was already active (409) has no ids to compare: the result of the
              // phase completed after the request is its result, whatever ids it names.
              ((!run.executionId && !run.runId) || (!item.phaseExecutionId && !item.phaseRunId)) &&
              isResultForPendingRun(item, { ...run, runId: null, executionId: null })
          ) ??
          null
        );
      };
      // A run that completed after its study's results were read is listed
      // by a second read.
      const unlisted = studies.filter(uid =>
        pending.some(
          run =>
            run.studyInstanceUID === uid &&
            ends.get(run)?.kind === 'completed' &&
            !storedResult(run)
        )
      );
      await Promise.all(unlisted.map(loadStudyResults));

      const now = Date.now();
      const completed = new Map<PendingViewerModelRun, ViewerModelResult>();
      const failed = new Map<
        PendingViewerModelRun,
        { failure: PendingRunFailure; reason: string | null; notConfigured?: boolean }
      >();
      const timedOut: PendingViewerModelRun[] = [];
      const stillPending = pending.filter(run => {
        const end = ends.get(run);
        const stored = storedResult(run);
        if (stored) {
          completed.set(run, stored);
          return false;
        }
        // An automatic run that was already active when the user asked for one: it completed, and
        // its result is withheld. There is nothing to open or announce; the menu says why.
        if (
          end?.kind === 'completed' &&
          run.adopted &&
          entriesOfModel(
            { ...run, version: run.modelVersion },
            notShownRef.current.get(run.studyInstanceUID) ?? []
          ).some(entry => entry.kind === 'withheld' && entry.runPhase === pendingPhase(run))
        ) {
          return false;
        }
        if (end?.kind === 'completed' && !declaredPhase(run)) {
          // Completed, but not listed by this backend: open the run's own
          // report from its ids instead of waiting for the reported result
          // to change, which it never does when an earlier run stays best.
          const status = statuses.get(run);
          const execution = status && pendingRunExecution(status, run);
          const provisional = resultFromPendingRun(
            {
              ...run,
              executionId: run.executionId ?? execution?.executionId ?? null,
            },
            end.completedAt,
            findLatestResultForModel(
              {
                modelId: run.modelId,
                containerId: run.containerId,
                modelName: run.modelName,
                version: run.modelVersion,
              },
              resultsByStudy.get(run.studyInstanceUID) ?? []
            ),
            execution?.examCoverage
          );
          if (provisional) {
            completed.set(run, provisional);
            return false;
          }
        }
        // A cancellation awaiting its answer settles the run itself.
        if (end && end.kind !== 'completed' && !cancellingRunsRef.current.has(run)) {
          failed.set(run, {
            failure: end.kind,
            reason: end.reason,
            notConfigured: end.notConfigured,
          });
          return false;
        }
        if (now - run.requestedAt > maxPendingMs) {
          timedOut.push(run);
          return false;
        }
        return true;
      });

      // A run whose detail could not be loaded this time keeps its last one.
      setPendingRunStatuses(current => {
        const next = new Map<PendingViewerModelRun, ViewerModelRunStatus>();
        stillPending.forEach(run => {
          const status = statuses.get(run) ?? current.get(run);
          if (status) {
            next.set(run, status);
          }
        });
        return next;
      });

      if (stillPending.length === pending.length) {
        return;
      }

      setPendingRuns(current =>
        current.filter(run => stillPending.includes(run) || !pending.includes(run))
      );

      const ready: ViewerModelResult[] = [];
      const ended: EndedViewerModelRun[] = [];
      // A foreground result takes priority regardless of the order of the poll.
      const waiting = foregroundRunRef.current?.run;
      let canAutoOpen = !openedResultRef.current && !(waiting && completed.has(waiting));
      completed.forEach((result, run) => {
        const foreground = settleForegroundRun(run, { status: 'completed', result });
        if (foreground || (run.openWhenReady && canAutoOpen)) {
          canAutoOpen = false;
          setOpenedResult({ result, minimized: false });
        } else {
          ready.push(result);
        }
        ended.push({ run, outcome: 'completed', result, endedAt: now, foreground });
      });
      const provisional = [...completed.values()].filter(result => result.provisional);
      if (provisional.length) {
        setUnlistedRuns(current => [
          ...current.filter(item => !provisional.some(result => isSameResultRun(result, item))),
          ...provisional,
        ]);
      }
      if (ready.length) {
        setReadyResults(current => [...withoutReplacedNotices(current, ready), ...ready]);
      }
      failed.forEach(({ failure, reason, notConfigured }, run) => {
        if (cancelledRunsRef.current.has(run)) {
          return;
        }
        const foreground = settleForegroundRun(run, { status: 'failed', failure, reason });
        ended.push({ run, outcome: failure, reason, result: null, endedAt: now, foreground });
        const messageKey =
          failure === 'cancelled'
            ? 'ViewerRunEndedCancelled'
            : notConfigured
              ? 'ViewerRunEndedNotConfigured'
              : failure === 'skipped'
                ? reason
                  ? 'ViewerRunEndedSkippedReason'
                  : 'ViewerRunEndedSkipped'
                : reason
                  ? 'ViewerRunEndedFailedReason'
                  : 'ViewerRunEndedFailed';
        alert(
          t(messageKey, {
            modelName: run.modelName,
            reason: reason && t(`AiPredictions:${reason}`, { defaultValue: reason }),
          }),
          failure === 'failed' ? 'error' : 'info',
          // Not a failure, but the user has to know that no result will come.
          failure === 'skipped' ? { stays: true } : undefined
        );
      });
      timedOut.forEach(run => {
        settleForegroundRun(run, { status: 'timedOut' });
        alert(t('ViewerRunStillRunning', { modelName: run.modelName }), 'info');
      });
      if (ended.length) {
        setEndedRuns(current => [...current, ...ended].slice(-ENDED_RUNS_LIMIT));
      }
    } finally {
      pollInFlight.current = false;
    }
  }, [alert, identifyAdoptedRuns, loadExam, maxPendingMs, repository, settleForegroundRun, t]);

  // Poll faster while the user is waiting on a run in the series pop-up.
  const activePollIntervalMs = foregroundRunActive
    ? Math.min(pollIntervalMs, foregroundPollIntervalMs)
    : pollIntervalMs;

  useEffect(() => {
    if (!pendingRuns.length) {
      return;
    }
    const interval = window.setInterval(() => {
      void pollPendingRuns();
    }, activePollIntervalMs);
    return () => window.clearInterval(interval);
  }, [pendingRuns.length, activePollIntervalMs, pollPendingRuns]);

  const isOpenedOnPurpose = useCallback(
    (result: ViewerModelResult) =>
      openedOnPurposeRef.current.some(run => isSameResultRun(run, result)),
    []
  );

  const openResult = useCallback(
    (result: ViewerModelResult) => {
      if (!canViewResults) {
        return;
      }
      // A provisional run opened although the result of the whole exam is already there (from
      // the list of runs, knowing what it is): it stays open, and is not replaced.
      const exam = resultsByExamRef.current.get(result.studyInstanceUID);
      if (exam && findFinalResultFor(result, exam.results, exam.phaseOnly ?? [])) {
        openedOnPurposeRef.current.push(result);
      }
      setOpenedResult({ result, minimized: false });
      setReadyResults(current =>
        current.filter(item => viewerResultKey(item) !== viewerResultKey(result))
      );
    },
    [canViewResults]
  );

  const closeResult = useCallback(() => setOpenedResult(null), []);

  // After a choice or a label, another run may be the result, and the run may count as one of
  // another phase: the exam is read again, and the open run is shown as that read says it.
  const reloadRun = useCallback(
    (run: ViewerModelResult) => void loadExam(run.studyInstanceUID, 'change'),
    [loadExam]
  );

  // A run's labels changed in the drawer: shown at once everywhere the run is
  // listed, without waiting for the next latest-results refresh.
  const handleRunLabelsChanged = useCallback(
    (run: ViewerModelResult, labels: string[]) => {
      setResultsByExam(current => {
        const exam = current.get(run.studyInstanceUID);
        if (!exam) return current;
        return new Map(current).set(run.studyInstanceUID, {
          ...exam,
          results: withRunLabels(exam.results, run, labels),
          ...(exam.phaseOnly ? { phaseOnly: withRunLabels(exam.phaseOnly, run, labels) } : {}),
        });
      });
      setUnlistedRuns(current => withRunLabels(current, run, labels));
      setOpenedResult(current =>
        current && isSameResultRun(current.result, run)
          ? { ...current, result: { ...current.result, labels } }
          : current
      );
      if (runChoiceEnabled()) reloadRun(run);
    },
    [reloadRun]
  );

  // A result opened from a run that had just completed is replaced by the
  // listed one (selected views, video counts) once the backend reports it.
  useEffect(() => {
    setUnlistedRuns(current => {
      const kept = current.filter(
        run =>
          !findRunResult(
            latestResults.filter(result => result.studyInstanceUID === run.studyInstanceUID),
            { executionId: run.executionId, runId: run.runId, modelName: run.modelName }
          )
      );
      return kept.length === current.length ? current : kept;
    });
    setOpenedResult(current => {
      if (!current?.result.provisional) {
        return current;
      }
      const listed = findRunResult(
        latestResults.filter(result => result.studyInstanceUID === current.result.studyInstanceUID),
        {
          executionId: current.result.executionId,
          runId: current.result.runId,
          modelName: current.result.modelName,
        }
      );
      return listed ? { ...current, result: listed } : current;
    });
  }, [latestResults]);

  // A provisional result is replaced by the result of the whole exam once it is read: in the
  // open drawer, in the minimised card, in the ready notices and in the running-jobs card.
  // Nobody keeps reading a provisional report after the final one exists: looked at when the
  // results of an exam arrive and when something is shown, whichever comes last (a run's end
  // is read apart from the results, and may be shown after them).
  useEffect(() => {
    const finalFor = (result: ViewerModelResult) => {
      const exam = resultsByExam.get(result.studyInstanceUID);
      return exam ? findFinalResultFor(result, exam.results, exam.phaseOnly ?? []) : null;
    };
    setOpenedResult(current => {
      if (!current || isOpenedOnPurpose(current.result)) {
        return current;
      }
      const final = finalFor(current.result);
      return final ? { ...current, result: final } : current;
    });
    setReadyResults(current => {
      const replaced = current.map(item => finalFor(item) ?? item);
      if (replaced.every((item, index) => item === current[index])) {
        return current;
      }
      // Two notices of one place became the same final result: one is kept.
      return replaced.filter(
        (item, index) =>
          replaced.findIndex(other => viewerResultKey(other) === viewerResultKey(item)) === index
      );
    });
    setEndedRuns(current => {
      const replaced = current.map(ended => {
        const final = ended.result && finalFor(ended.result);
        return final ? { ...ended, result: final } : ended;
      });
      return replaced.every((item, index) => item === current[index]) ? current : replaced;
    });
  }, [resultsByExam, openedResult, readyResults, endedRuns, isOpenedOnPurpose]);

  // While a provisional result is shown for an open exam (opened, minimised, announced, or
  // listed in the menu), its results are read again: the result of the whole exam is made by
  // the server on its own, and no run of this viewer is pending to notice it.
  const provisionalStudyKey = useMemo(() => {
    const shown = [
      ...(openedResult ? [openedResult.result] : []),
      ...readyResults,
      ...endedRuns.flatMap(ended => (ended.result ? [ended.result] : [])),
      ...[...resultsByExam.values()].flatMap(exam => [
        ...exam.results,
        ...exam.results.flatMap(result => result.phaseResults ?? []),
        ...(exam.phaseOnly ?? []),
      ]),
    ];
    return [
      ...new Set(
        shown
          .filter(result => isProvisional(result))
          // One opened although the final one is there waits for nothing.
          .filter(result => !isOpenedOnPurpose(result))
          .map(result => result.studyInstanceUID)
      ),
    ]
      .filter(uid => openStudyUIDs.includes(uid))
      .sort()
      .join('\n');
  }, [openedResult, readyResults, endedRuns, resultsByExam, openStudyUIDs, isOpenedOnPurpose]);

  useEffect(() => {
    if (!provisionalStudyKey || !canViewResults) {
      return;
    }
    const studies = provisionalStudyKey.split('\n');
    const since = Date.now();
    const interval = window.setInterval(() => {
      // An exam that never completes is not asked about for ever: as long as a run is waited for.
      if (Date.now() - since > maxPendingMs) {
        window.clearInterval(interval);
        return;
      }
      studies.forEach(uid => void loadExam(uid, 'poll'));
    }, pollIntervalMs);
    return () => window.clearInterval(interval);
  }, [provisionalStudyKey, canViewResults, loadExam, pollIntervalMs, maxPendingMs]);

  // The runs offered in the open drawer: the opened result's model's runs,
  // with the opened result itself when the backend does not list it.
  const shownRunsRef = useRef<string[]>([]);
  const openedRuns = useMemo(() => {
    const opened = openedResult?.result;
    if (!opened) {
      return [];
    }
    // A run that was read earlier (completed in this session, or listed by the result when it was
    // opened) may have been the chosen one then.
    const exam = resultsByExam.get(opened.studyInstanceUID);
    const current = (run: ViewerModelResult) =>
      currentRun(run, resultsByExam.get(run.studyInstanceUID));
    // The result of another procedure phase: the runs of that phase, never the diagnostic ones.
    const phase = findPhaseOwner(opened, latestResults);
    if (phase || !isDiagnosticResult(opened)) {
      // Without a diagnostic result, the listed result of the phase holds its runs: the run
      // opened from the list is one of them, and the others stay offered.
      const listed = phase?.phaseResult ?? findPhaseOnlyEntry(opened, exam?.phaseOnly ?? []);
      // The run reported for the phase first, then the newest (the sort keeps the order). A
      // provisional run is never first while the phase has a run on the whole exam.
      const rank = (run: ViewerModelResult) =>
        isChosenRun(run) ? 3 : isProvisional(run) ? 0 : run.bestRun ? 2 : 1;
      // While the exam is read again after a change, no run is the best one: each keeps its place.
      const place = (run: ViewerModelResult) => {
        const index = shownRunsRef.current.indexOf(viewerResultKey(run));
        return index < 0 ? shownRunsRef.current.length : index;
      };
      const runs = listResultRuns(listed ?? opened)
        .map(current)
        .sort((left, right) =>
          exam?.isReadAgain ? place(left) - place(right) : rank(right) - rank(left)
        );
      return runs.some(run => isSameResultRun(run, opened)) ? runs : [opened, ...runs];
    }
    const group = findResultGroup(opened, latestResults);
    // A label may have moved one of them to another phase since.
    const unlisted = unlistedRuns.map(current).filter(isDiagnosticResult);
    const history = historyRuns.map(current).filter(isDiagnosticResult);
    const known = [...listResultRuns(group), ...unlisted];
    const runs = mergeResultRuns(group, [...unlisted, ...withoutKnownRuns(history, known)]);
    return runs.some(run => isSameResultRun(run, opened)) ? runs : [opened, ...runs];
  }, [openedResult, latestResults, resultsByExam, unlistedRuns, historyRuns]);
  useEffect(() => {
    shownRunsRef.current = openedRuns.map(viewerResultKey);
  }, [openedRuns]);

  // Offered when the backend lists as many runs as it can: there may be more. Whether there are is
  // read only on request: the backend has no count of the runs of a model, only the whole history.
  const olderRuns = useMemo((): OlderRuns | null => {
    const opened = openedResult?.result;
    // The run history of api-pacs has the diagnostic runs only.
    const group =
      opened && isDiagnosticResult(opened) && !findPhaseOwner(opened, latestResults)
        ? findResultGroup(opened, latestResults)
        : null;
    if (!group || !repository.loadModelRuns || (group.runs?.length ?? 0) < LISTED_RUNS_LIMIT) {
      return null;
    }
    const key = JSON.stringify(listResultRuns(group).map(viewerResultKey));
    const status = historyLoads.get(key) ?? 'available';
    const setStatus = (next: OlderRuns['status']) =>
      setHistoryLoads(current => new Map(current).set(key, next));
    return {
      status,
      onLoad: () => {
        if (status === 'loading') {
          return;
        }
        const request = ++nextRequest.current;
        historyRequests.current.set(key, request);
        const isCurrent = () => historyRequests.current.get(key) === request;
        setStatus('loading');
        repository.loadModelRuns!(group).then(
          ({ runs: history, isComplete }) => {
            if (!isCurrent()) {
              return;
            }
            setHistoryRuns(current => [...withoutKnownRuns(current, history), ...history]);
            const hasOthers = withoutKnownRuns(history, listResultRuns(group)).length > 0;
            setStatus(!isComplete ? 'partial' : hasOthers ? 'loaded' : 'none');
          },
          () => {
            if (isCurrent()) {
              setStatus('error');
            }
          }
        );
      },
    };
  }, [openedResult, latestResults, historyLoads, repository]);

  // One tab per procedure phase of the opened result's model; none when it has one phase.
  const openedPhases = useMemo((): ResultPhaseTab[] => {
    const opened = openedResult?.result;
    if (!opened) {
      return [];
    }
    const owner =
      findPhaseOwner(opened, latestResults)?.owner ??
      (isDiagnosticResult(opened) ? findResultGroup(opened, latestResults) : null);
    return resultPhaseTabs(opened, owner);
  }, [openedResult, latestResults]);

  const setResultMinimized = useCallback(
    (minimized: boolean) =>
      setOpenedResult(current => (current ? { ...current, minimized } : current)),
    []
  );

  const getResultSeriesScope = useCallback(
    (result: ViewerModelResult): ResultSeriesScope | null =>
      resolveResultSeriesScope(
        result,
        getActiveDisplaySets(servicesManager.services.displaySetService)
      ),
    [servicesManager]
  );

  // The scope shown in the open drawer depends on the loaded display sets,
  // which can still be arriving when a result is opened.
  const [, setDisplaySetsVersion] = useState(0);
  const resultIsOpen = !!openedResult && !openedResult.minimized;
  useEffect(() => {
    const displaySetService = servicesManager.services.displaySetService;
    const event = displaySetService?.EVENTS?.DISPLAY_SETS_ADDED;
    if (!resultIsOpen || !event || typeof displaySetService.subscribe !== 'function') {
      return undefined;
    }
    const subscription = displaySetService.subscribe(event, () =>
      setDisplaySetsVersion(version => version + 1)
    );
    return () => subscription?.unsubscribe?.();
  }, [resultIsOpen, servicesManager]);

  const loadSelectedView = useCallback(
    (view: SelectedView): boolean => {
      const { displaySetService, viewportGridService, customizationService } =
        servicesManager.services;
      const [displaySet] = findDisplaySetsForSelectedView(
        view,
        getActiveDisplaySets(displaySetService)
      );
      if (!displaySet) {
        alert(t('ViewerSelectedViewNotLoaded'), 'info');
        return false;
      }

      // Reuse the study browser's double-click behaviour so the clip loads
      // exactly as if the thumbnail had been double-clicked.
      const { activeViewportId, isHangingProtocolLayout } = viewportGridService.getState();
      const customization = getSafeCustomization<{
        callbacks?: Array<(args: unknown) => (uid: string) => Promise<void> | void>;
      }>(customizationService, 'studyBrowser.thumbnailDoubleClickCallback');
      const setupArgs = {
        activeViewportId,
        commandsManager,
        servicesManager,
        isHangingProtocolLayout,
        appConfig,
      };
      const handlers = (customization?.callbacks ?? []).map(callback => callback(setupArgs));
      void handlers.reduce<Promise<void>>(
        (previous, handler) =>
          previous.then(() => handler(displaySet.displaySetInstanceUID) as Promise<void>),
        Promise.resolve()
      );
      return true;
    },
    [alert, appConfig, commandsManager, servicesManager, t]
  );

  // The indicator cancelled a pending run: stop tracking it, without the
  // "run failed" alert, and let its row end as cancelled.
  const handleRunCancelled = useCallback((run: PendingViewerModelRun) => {
    cancellingRunsRef.current.delete(run);
    if (cancelledRunsRef.current.has(run) || !pendingRunsRef.current.includes(run)) {
      // Already settled (a result arrived, or it was cancelled before).
      return;
    }
    cancelledRunsRef.current.add(run);
    setPendingRuns(current => current.filter(item => item !== run));
    setEndedRuns(current =>
      [
        ...current,
        {
          run,
          outcome: 'cancelled' as const,
          result: null,
          endedAt: Date.now(),
          foreground: false,
        },
      ].slice(-ENDED_RUNS_LIMIT)
    );
  }, []);

  const handleRunCancelStarted = useCallback((run: PendingViewerModelRun) => {
    cancellingRunsRef.current.add(run);
  }, []);
  const handleRunCancelAbandoned = useCallback((run: PendingViewerModelRun) => {
    cancellingRunsRef.current.delete(run);
  }, []);

  // The chat's citation chips ("[1]") open the cited result through this.
  const executionResultClientRef = useRef<ModelExecutionResultClient | null>(null);
  const citationHost = useMemo<ChatCitationHost>(() => {
    const results = [...latestResults, ...readyResults];
    return {
      resolveModelResult: citation =>
        resolveCitationResultActions(citation, {
          canViewResults,
          results,
          resultsLoading: latestResultsStatus === 'idle' || latestResultsStatus === 'loading',
          openResult,
          loadExecutionResult: async request => {
            executionResultClientRef.current ??= createModelExecutionResultClient();
            const loaded = await executionResultClientRef.current.loadExecutionResult(request);
            return { result: loaded.result, examCoverage: loaded.examCoverage };
          },
        }),
      // The cited result may be newer than the results loaded so far.
      onModelResultShown: () => void refreshLatestResults(),
    };
  }, [
    canViewResults,
    latestResults,
    readyResults,
    latestResultsStatus,
    openResult,
    refreshLatestResults,
  ]);

  const value = useMemo<ViewerModelResultsContextValue>(
    () => ({
      canViewResults,
      canRunManaged,
      accessResolved,
      latestResultsStatus,
      getLatestResultsStatus,
      refreshLatestResults,
      getLatestResult,
      getResultRuns,
      getResultSeriesScope,
      getPendingRun,
      getPendingRunStatus,
      getLastRunEnd,
      startManagedRun,
      startForegroundRun,
      dismissForegroundRun,
      openResult,
      closeResult,
      setResultMinimized,
      openedResult,
      loadSelectedView,
      getStudyServiceResults,
      getOpenStudyServiceResults,
      getPhaseOnlyResults,
      getNotShown,
    }),
    [
      canViewResults,
      canRunManaged,
      accessResolved,
      latestResultsStatus,
      getLatestResultsStatus,
      refreshLatestResults,
      getLatestResult,
      getResultRuns,
      getResultSeriesScope,
      getPendingRun,
      getPendingRunStatus,
      getLastRunEnd,
      startManagedRun,
      startForegroundRun,
      dismissForegroundRun,
      openResult,
      closeResult,
      setResultMinimized,
      openedResult,
      loadSelectedView,
      getStudyServiceResults,
      getOpenStudyServiceResults,
      getPhaseOnlyResults,
      getNotShown,
    ]
  );

  return (
    <ViewerModelResultsContext.Provider value={value}>
      <ChatCitationHostContext.Provider value={citationHost}>
        {children}
      </ChatCitationHostContext.Provider>
      {openedResult && !openedResult.minimized && (
        <ViewerModelResultDrawer
          result={openedResult.result}
          seriesScope={getResultSeriesScope(openedResult.result)}
          input={resolveResultInput(
            openedResult.result,
            getActiveDisplaySets(servicesManager.services.displaySetService)
          )}
          runs={openedRuns}
          isExamReadAgain={!!resultsByExam.get(openedResult.result.studyInstanceUID)?.isReadAgain}
          {...(openedPhases.length ? { phases: openedPhases, onSelectPhase: openResult } : {})}
          olderRuns={olderRuns}
          onSelectRun={openResult}
          canEditLabels={canEditLabels}
          onRunLabelsChanged={handleRunLabelsChanged}
          onRunChoiceChanged={reloadRun}
          repository={repository}
          onClose={closeResult}
          onMinimize={() => setResultMinimized(true)}
          onSelectView={loadSelectedView}
          patientSex={patientSexFromDisplaySets(
            getActiveDisplaySets(servicesManager.services.displaySetService),
            openedResult.result.studyInstanceUID
          )}
          measuredListStatus={listStatusOf(openedResult.result.studyInstanceUID)}
          measuredResult={
            latestResults.find(
              item =>
                item.modelName === ECHO_SR_MODEL_NAME &&
                item.studyInstanceUID === openedResult.result.studyInstanceUID
            ) ?? null
          }
        />
      )}
      {canViewResults && (
        <ViewerModelResultReadyNotice
          results={readyResults}
          onView={openResult}
          onDismiss={result =>
            setReadyResults(current =>
              current.filter(item => viewerResultKey(item) !== viewerResultKey(result))
            )
          }
        />
      )}
      <ViewerRunningJobsIndicator
        studyInstanceUID={studyInstanceUID}
        studyInstanceUIDs={openStudyUIDs}
        pendingRuns={pendingRuns}
        pendingRunStatuses={pendingRunStatuses}
        endedRuns={endedRuns}
        foregroundRun={foregroundRunActive ? (foregroundRunRef.current?.run ?? null) : null}
        onOpenResult={openResult}
        onRunCancelled={handleRunCancelled}
        onRunCancelStarted={handleRunCancelStarted}
        onRunCancelAbandoned={handleRunCancelAbandoned}
        besideReadyNotice={canViewResults && readyResults.length > 0}
      />
    </ViewerModelResultsContext.Provider>
  );
}

export default ViewerModelResultsProvider;
