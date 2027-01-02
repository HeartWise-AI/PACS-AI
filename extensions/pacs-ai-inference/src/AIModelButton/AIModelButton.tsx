import React, { useState, useRef, useEffect, useContext, useMemo } from 'react';
import {
  aiModelMenuSectionKey,
  buildAIModelMenuSections,
  examDateValue,
  formatExamDate,
  mainModality,
  type AIModelMenuSection,
} from './aiModelMenuSections';
import {
  getPacsRetrievalState,
  retrievePacsStudy,
  usePacsRetrievals,
} from '../studyBrowser/pacsStudies';
import {
  pacsRetrieveFailureOf,
  pacsRetrieveFailureText,
  type PacsRetrieveTranslate,
} from '../studyRefresh/pacsRetrieveFailure';
import ReactDOM from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Error } from '@pacs-ai/extension-core/src/api/dto';
import { logoutUser } from '@pacs-ai/extension-core/src/service/userService';
import { useTranslation } from 'react-i18next';
import {
  isProvisional,
  provisionalText,
  provisionalWord,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import aiModelsIcon from '../assets/icons/ai-models-white.png';
import inferenceRepository from '@pacs-ai/extension-core/src/api/inferenceRepository';
import { consumeAiAutoRunGrant } from '@pacs-ai/extension-core/src/utils/aiAnalysisUrl';
import {
  GetInferenceAvailableModelsResponse,
  InferenceAdditionalMetadata,
  PredictInferenceModelOHIFResponse,
  PredictInferenceModelHTMLResponse,
  PredictInferenceModelJSONResponse,
  PredictInferenceModelPDFResponse,
  PredictInferenceModelWebappResponse,
  type RunPhaseChoice,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';
import JSONOutputModeModal from '../JSONOutputModeModal';
import UploadExamType, { useUploadedStudyUIDs } from './UploadExamType';
import WebappOutputModeModal from '../WebappOutputModeModal';
import HTMLOutputModeModal from '../HTMLOutputModeModal';
import PDFOutputModeModal from '../PDFOutputModeModal';
import type { FeedbackReportRef } from '../AddModelFeedback';
import { predictionReportRefOf } from './predictionReportRef';
import { predictErrorMessage } from './predictErrorMessage';
import SelectSeriesModal from '@pacs-ai/ui/src/components/SelectSeriesModal';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import useStudyContext from '@pacs-ai/extension-core/src/hooks/useStudyContext';
import useAvailableModels from '@pacs-ai/extension-core/src/hooks/useAvailableModels';
import { pacsAiModelsService } from '@pacs-ai/extension-core/src/services/PacsAiModelsService';
import { addSegmentationFromLabelmap } from '../utils/addSegmentation';
import { useViewerModelResults } from '../viewerResults/ViewerModelResultsProvider';
import { createUpstreamInputsSource } from '../upstreamInputs/upstreamInputs';
import { createRunPhaseSource, phasesOfRefusal } from '../runPhases/runPhaseSource';
import { procedurePhasesEnabled } from '@pacs-ai/extension-core/src/procedurePhases/flag';
import { declaredRunOf } from '../runPhases/declaredRun';
import { ECHO_SR_MODEL_NAME } from '../studyProcessing/modelResults/echoSrContract';
import type { ViewerModelResult } from '../viewerResults/types';
import { isSameModel, useWakingModels, wakeModelOnce } from '../runningJobs/wakingModelsStore';
import { usePowerFollowing, WAKE_POLL_MS, WAKE_TIMEOUT_MS } from './usePowerFollowing';
import { requestServerRunCheck, useServerRuns } from '../runningJobs/serverRunStore';
import {
  formatRunDateTime,
  viewerModelKey,
  viewerResultKey,
} from '../viewerResults/viewerResultsModel';
import { VIEWER_RESULTS_ERROR_CODES } from '../viewerResults/viewerResultsRepository';
import {
  isActiveRunStatus,
  modelPowerOf,
  modelRowAllows,
} from '@pacs-ai/extension-core/src/runStatus';
import AIModelMenuRow, { Spinner, type ModelRowActions } from './AIModelMenuRow';
import { describeModelRow, type ModelRow } from './modelRow';
import { menuPhaseLines, phaseName, resultPhase } from '../viewerResults/procedurePhases';

const baseClasses = 'relative overflow-hidden rounded-lg p-1 ml-2';
const MENU_WIDTH = 488;
const MENU_MIN_HEIGHT = 240;
// More open exams than this: the last chip becomes "+n" and lists the others.
const MAX_EXAM_CHIPS = 6;
// Every exam chip, "+n" included.
const EXAM_CHIP =
  'flex h-[72px] w-full min-w-0 flex-col overflow-hidden rounded-lg border px-2 py-1.5';
const MODALITY_BADGE: Record<string, string> = {
  XA: 'bg-[#1C2A40] text-[#9CC3FF]',
  US: 'bg-[#15312E] text-[#7FE3D5]',
  ECG: 'bg-[#3A2A17] text-[#FFC58A]',
};
const modalityBadgeClass = (modality: string) =>
  `shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${
    MODALITY_BADGE[modality] ?? 'bg-white/10 text-white/80'
  }`;
const CloudIcon = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    aria-hidden="true"
  >
    <path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6 9a4.5 4.5 0 0 0 1 9z" />
  </svg>
);
// The model's container does not run (yet): a run has to wake it first.
const needsWake = (model: { power?: string; state?: string }) =>
  ['sleeping', 'waking'].includes(modelPowerOf(model));
// The model's container is starting or being stopped: its power changes soon.
const powerIsChanging = (model: { power?: string; state?: string }) =>
  ['waking', 'idle_stopping'].includes(modelPowerOf(model));
// Why api-pacs refused to wake a model, in the user's words.
const WAKE_REFUSALS: Record<string, string> = {
  MODEL_WAKE_NO_GPU_CAPACITY: 'AIMenuWakeNoGpu',
  MODEL_GOING_TO_SLEEP: 'AIMenuWakeGoingToSleep',
  INFERENCE_MODEL_UNAVAILABLE: 'AIMenuWakeUnavailable',
  MODEL_WAKE_RATE_LIMITED: 'AIMenuWakeRateLimited',
};
// How long "Analyse with AI" waits for the exam to show in the AI menu.
const AUTO_RUN_WAIT_MS = 60_000;
// A model has finished but its result is not listed yet: when to ask again.
const MISSING_RESULT_RETRY_MS = [1_000, 5_000, 15_000];
const backgroundClass = 'bg-gradient-to-r from-[rgba(108,105,244,1)] to-[rgba(62,241,209,1)]';
const textColor = 'text-white';

type AIModelButtonProps = {
  // OHIF's services manager; typed loosely as before (the propTypes said object).
  servicesManager: any;
  className?: string;
  isShowBG?: boolean;
  isShowText?: boolean;
  inferenceAvailableModels: any[];
  loading?: boolean;
};

// How a request to queue one model ended. 'active': the backend refused it
// (409) because the model is already queued or running on the exam; the
// provider then tracks that run, so the row shows it.
type QueueOutcome =
  | { kind: 'queued' | 'fallback' | 'active' }
  | { kind: 'refused'; message: string };

type MenuModelRow = ModelRow<GetInferenceAvailableModelsResponse>;

const AIModelButton = ({
  servicesManager,
  className = '',
  isShowBG = false,
  isShowText = false,
  inferenceAvailableModels,
  loading,
}: AIModelButtonProps) => {
  const { t, i18n } = useTranslation('AIModelButton');
  const language = i18n?.language || 'fr';
  const tenantId = localStorage.getItem('tenantId') || '';
  const navigate = useNavigate();
  const showAlert = useContext(AlertContext);
  // PACS-AI: retrieval state of the exams that are only on the PACS.
  const pacsRetrievals = usePacsRetrievals();
  const [isOpen, setIsOpen] = useState(false);
  const [seriesPicker, setSeriesPicker] = useState<{
    studyInstanceUID: string;
    model: GetInferenceAvailableModelsResponse;
  } | null>(null);
  const selectedInferenceModel = seriesPicker?.model;
  // An api-pacs without managed runs cannot select the series itself.
  const [manualSeriesOnly, setManualSeriesOnly] = useState(false);
  // api-pacs refused the run of this pop-up for want of its procedure phase (PHASE_REQUIRED):
  // the phases it listed, which the pop-up then asks.
  const [phaseRequired, setPhaseRequired] = useState<{
    picker: typeof seriesPicker;
    phases: RunPhaseChoice[];
  } | null>(null);
  const [prediction, setPrediction] = useState<{
    mode: string;
    model: GetInferenceAvailableModelsResponse;
    data: unknown;
    reportRef?: FeedbackReportRef;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [dropdownPosition, setDropdownPosition] = useState({
    top: 0,
    left: 0,
    width: MENU_WIDTH,
    maxHeight: 640,
  });
  // The exam whose models the menu shows; null = the exam of the active viewport.
  const [selectedExamKey, setSelectedExamKey] = useState<string | null>(null);
  const [activeStudyUID, setActiveStudyUID] = useState<string | null>(null);
  const [checkedModels, setCheckedModels] = useState<Record<string, boolean>>({});
  const [modelFilter, setModelFilter] = useState('');
  const [showMoreExams, setShowMoreExams] = useState(false);
  const [launching, setLaunching] = useState(false);
  const { selectedModalities } = useStudyContext();
  // A background refresh runs each time the menu opens (see handleButtonClick).
  // listedModels also has the registered models that are not running, with
  // their power, so the user can wake them.
  const { refreshingAvailableModels, listedModels, retiredModels } = useAvailableModels();
  // Previous results / managed runs (absent outside the viewer provider).
  const viewerResults = useViewerModelResults();
  // The other two stores a row is read from: models this tab is waking, and
  // the models the exams' server runs are computing.
  const waking = useWakingModels();
  const serverRuns = useServerRuns();
  // Stable per model: the pop-up reloads the runs when it changes.
  const upstreamInputsSource = useMemo(
    () => createUpstreamInputsSource(selectedInferenceModel),
    [selectedInferenceModel]
  );
  const [confirmRunModelKey, setConfirmRunModelKey] = useState<string | null>(null);
  const [waitingFor, setWaitingFor] = useState<typeof seriesPicker>(null);
  const foregroundRunModelName =
    waitingFor && waitingFor === seriesPicker ? t(waitingFor.model.modelName) : null;

  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const toolbarButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  // handle dropdown close when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  // The exam shown in the active viewport, which the menu opens on.
  const activeViewportStudyUID = (): string | null => {
    try {
      const { viewportGridService, displaySetService } = servicesManager?.services ?? {};
      const state = viewportGridService?.getState?.();
      const viewport = state?.viewports?.get?.(state.activeViewportId);
      const displaySetUID = viewport?.displaySetInstanceUIDs?.[0];
      const displaySet = displaySetUID
        ? displaySetService?.getDisplaySetByUID?.(displaySetUID)
        : null;
      return displaySet?.StudyInstanceUID ?? null;
    } catch {
      return null;
    }
  };

  // handle button click
  const handleButtonClick = e => {
    if (!isOpen) {
      setConfirmRunModelKey(null);
      setSelectedExamKey(null);
      setActiveStudyUID(activeViewportStudyUID());
      setCheckedModels({});
      setModelFilter('');
      setShowMoreExams(false);
      void viewerResults?.refreshLatestResults();
      // api-pacs leaves out a model whose container is busy at that moment, so
      // the list loaded with the viewer can miss one; ask again on every open.
      void pacsAiModelsService.refreshAvailableModels();
      // Sleeping models are fetched apart: only the AI menu offers them.
      void pacsAiModelsService.refreshListedModels();
      requestServerRunCheck();
    }
    setIsOpen(!isOpen);
    const buttonRect = e.currentTarget.getBoundingClientRect();
    const viewportWidth = window.innerWidth || 1280;
    const viewportHeight = window.innerHeight || 800;
    const width = Math.min(MENU_WIDTH, viewportWidth - 16);
    const left = Math.max(8, Math.min(buttonRect.left - 10, viewportWidth - width - 8));
    setDropdownPosition({
      top: buttonRect.bottom + 6 + window.scrollY,
      left: left + window.scrollX,
      width,
      // The panel never runs off the screen; its model list scrolls instead.
      maxHeight: Math.max(MENU_MIN_HEIGHT, viewportHeight - buttonRect.bottom - 6 - 16),
    });
  };

  // apply inference model
  const applyPredictInferenceModel = async (
    containerId: string,
    seriesInstanceUIDs: string[],
    studyInstanceUID: string,
    additionalMetadata: InferenceAdditionalMetadata,
    outputMode: string
  ) => {
    if (!selectedInferenceModel) return;
    setIsLoading(true);
    setIsOpen(false);
    setPrediction(null);

    try {
      const predictionResultResponse = await inferenceRepository.PredictInferenceModel(
        containerId,
        {
          studyInstanceUID,
          seriesInstanceUIDs,
          additionalMetadata,
        }
      );

      const data = predictionResultResponse.data;
      if (outputMode === 'OHIF_ANNOTATIONS') {
        await addSegmentationFromLabelmap({
          servicesManager,
          studyInstanceUID,
          seriesInstanceUIDs,
          segmentation: (data as PredictInferenceModelOHIFResponse | null)?.segmentation,
        });
        showAlert('Successfully applied prediction annotations.', 'success');
      } else {
        setPrediction({
          mode: outputMode,
          model: selectedInferenceModel,
          data,
          reportRef: predictionReportRefOf(predictionResultResponse.medlogRunId),
        });
      }
      setSeriesPicker(current => (current === seriesPicker ? null : current));
    } catch (error) {
      // What is thrown may be anything: the body of the answer, or null.
      if (error?.errorCode === Error.UNAUTHORIZED_ACCESS) {
        setTimeout(() => logoutUser(navigate, tenantId), 3000);
      }
      showAlert(predictErrorMessage(error, t), 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const modelLabel = (model: GetInferenceAvailableModelsResponse) =>
    `${model.modelName} (${model.version}-${model.outputMode})`;

  const outputModeTitle = selectedInferenceModel ? modelLabel(selectedInferenceModel) : '';

  const openRunFlow = (model: GetInferenceAvailableModelsResponse, studyUID: string | null) => {
    setIsOpen(false);
    setConfirmRunModelKey(null);
    setSeriesPicker(current => current ?? { model, studyInstanceUID: studyUID ?? '' });
  };

  // Managed runs are recorded in run history and stored as the study's
  // result. Models that need additional metadata keep the direct predict
  // path because a managed run cannot carry it. Segmentation models
  // (OHIF_ANNOTATIONS, e.g. TotalSegmentator on CT) also keep it: their
  // result is a labelmap the viewer loads itself, and the managed pipeline
  // has no CT/MR support.
  const canQueueModel = (model: GetInferenceAvailableModelsResponse) =>
    !!viewerResults?.canRunManaged &&
    !!(model.containerId?.trim() || model.modelId?.trim()) &&
    !model.supportedAdditionalMetadata?.length &&
    model.outputMode !== 'OHIF_ANNOTATIONS' &&
    // JSON models (the angiogram view classifier) are study-service
    // preprocessing steps, not models it runs on request (422 "not
    // configured"): they keep the series pop-up and its direct predict.
    model.outputMode !== 'JSON';

  // The modality a batch run on one exam is for: that exam's, among the
  // model's supported ones (only sent for models that support several).
  const sectionRunModality = (
    model: GetInferenceAvailableModelsResponse,
    sectionModality: string
  ) =>
    (model.supportedDicomModalities?.length ?? 0) > 1
      ? (model.supportedDicomModalities.find(modality => sectionModality.includes(modality)) ??
        null)
      : null;

  const queueOrChoose = async (
    model: GetInferenceAvailableModelsResponse,
    studyInstanceUID: string | null,
    sectionModality: string,
    origin?: 'upload-autorun' | 'wake-run',
    // A declared run started again: its series and its phase.
    declared?: { seriesInstanceUIDs: string[]; runPhase: string }
  ) => {
    const outcome = await viewerResults.startManagedRun({
      model,
      studyInstanceUID,
      modality: sectionRunModality(model, sectionModality),
      ...(declared ?? {}),
      ...(origin ? { origin } : {}),
      ...(origin === 'upload-autorun' ? { openWhenReady: true } : {}),
    });
    if (outcome === 'fallback') {
      setManualSeriesOnly(true);
      openRunFlow(model, studyInstanceUID);
    }
    return outcome;
  };

  // queueOrChoose for a model that is one of several, or that no one is waiting
  // on: a refusal is an outcome, never an exception that stops the others.
  const tryToQueue = async (...args: Parameters<typeof queueOrChoose>): Promise<QueueOutcome> => {
    try {
      return { kind: (await queueOrChoose(...args)) === 'fallback' ? 'fallback' : 'queued' };
    } catch (error) {
      const { errorCode, message } = (error ?? {}) as { errorCode?: string; message?: string };
      return errorCode === VIEWER_RESULTS_ERROR_CODES.runAlreadyActive
        ? { kind: 'active' }
        : { kind: 'refused', message: message || t('ViewerRunFailed') };
    }
  };

  // Wakes a sleeping model (its container starts on a GPU with room), waits
  // until api-pacs lists it as running, then runs it on the exam (managed run,
  // series chosen server-side). The bottom-right card shows "starting" meanwhile.
  // Every refusal ends as a message and a row that shows the model's power.
  const wakeModel = async (
    model: GetInferenceAvailableModelsResponse,
    studyUID: string | null,
    sectionModality: string,
    run: boolean,
    openWhenReady = false,
    // A declared run started again: its series and its phase go with the run once awake.
    declared?: { seriesInstanceUIDs: string[]; runPhase: string }
  ) => {
    const readModel = async () =>
      (await pacsAiModelsService.refreshListedModels()).find(item => isSameModel(item, model));

    const start = async (signal: AbortSignal): Promise<GetInferenceAvailableModelsResponse> => {
      if (!model.registrationId) {
        throw new globalThis.Error(t('AIMenuWakeFailed'));
      }
      const refusal: { errorCode?: string; message?: string } | null = await inferenceRepository
        .WakeInferenceModel(model.registrationId)
        .then(
          () => null,
          error => error ?? {}
        );
      // Rate limited: someone asked a moment ago. An api-pacs without model
      // power answers this for a model that is starting, which is no refusal.
      let starting = false;
      if (refusal?.errorCode === 'MODEL_WAKE_RATE_LIMITED' && !signal.aborted) {
        const listed = await readModel();
        starting = !listed || ['waking', 'running'].includes(modelPowerOf(listed));
      }
      if (refusal && !starting) {
        const text = WAKE_REFUSALS[refusal.errorCode ?? ''];
        throw new globalThis.Error(text ? t(text) : refusal.message || t('AIMenuWakeFailed'));
      }
      const deadline = Date.now() + WAKE_TIMEOUT_MS;
      while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, WAKE_POLL_MS));
        if (signal.aborted) {
          break;
        }
        // Not the list of running models: that one keeps models it saw earlier,
        // so a model that went to sleep since would look up at once.
        const listed = await readModel();
        if (listed && modelPowerOf(listed) === 'running') {
          // The rest of the viewer reads that list, though.
          void pacsAiModelsService.refreshAvailableModels();
          return listed;
        }
        if (listed && modelPowerOf(listed) === 'unavailable') {
          throw new globalThis.Error(t('AIMenuWakeFailed'));
        }
      }
      throw new globalThis.Error(t('AIMenuWakeTimeout'));
    };

    const runWhenUp = async (running: GetInferenceAvailableModelsResponse) => {
      // Models a managed run cannot carry (metadata, JSON, segmentation)
      // keep the series pop-up and its direct predict, as without waking.
      if (!canQueueModel(running)) {
        openRunFlow(running, studyUID);
        return;
      }
      const outcome = await tryToQueue(
        running,
        studyUID,
        sectionModality,
        openWhenReady ? 'upload-autorun' : 'wake-run',
        declared
      );
      if (outcome.kind === 'refused') {
        showAlert(outcome.message, 'error');
      }
      // The viewer may have been left and opened again during the wake: the
      // one now open finds the run through the exam's server run.
      requestServerRunCheck();
    };

    try {
      await wakeModelOnce({
        model,
        label: t(model.modelName),
        start,
        ...(run && viewerResults ? { run: { key: studyUID ?? '', onUp: runWhenUp } } : {}),
      });
    } catch (error) {
      showAlert((error as { message?: string })?.message || t('AIMenuWakeFailed'), 'error');
      // The list may still say "waking" from an open during the attempt.
      void pacsAiModelsService.refreshListedModels();
    }
  };

  // Confirmed series selection: a managed run the pop-up waits on when the
  // model supports it, the direct predict call otherwise. No series: the
  // server selects them, which only a managed run can do.
  const applySelectedSeries = async (
    containerId: string,
    seriesInstanceUIDs: string[],
    studyInstanceUID: string,
    additionalMetadata: InferenceAdditionalMetadata,
    outputMode: string,
    // The procedure phase the user declared in the pop-up for the ticked series.
    runPhase?: string
  ) => {
    const model = selectedInferenceModel;
    const automatic = !seriesInstanceUIDs.length;
    const applyPredict = () => {
      if (automatic) {
        showAlert(t('SeriesModalAutomaticUnavailable'), 'error');
        return;
      }
      return applyPredictInferenceModel(
        containerId,
        seriesInstanceUIDs,
        studyInstanceUID,
        additionalMetadata,
        outputMode
      );
    };
    if (!model || !canQueueModel(model)) {
      return applyPredict();
    }

    setIsOpen(false);
    setWaitingFor(seriesPicker);
    try {
      const outcome = await viewerResults.startForegroundRun({
        model,
        modality: sectionRunModality(
          model,
          menuSections.find(section => section.studyInstanceUID === studyInstanceUID)?.modality ??
            ''
        ),
        ...(automatic ? {} : { seriesInstanceUIDs, ...(runPhase ? { runPhase } : {}) }),
        studyInstanceUID,
      });
      if (outcome.status === 'fallback') {
        // Older api-pacs without managed runs: direct predict.
        setManualSeriesOnly(true);
        return applyPredict();
      }
      if (outcome.status === 'completed') {
        // The provider has opened the result.
        setSeriesPicker(current => (current === seriesPicker ? null : current));
      }
      // Failed or timed out: the provider has reported it and the pop-up
      // stays usable. Dismissed: the pop-up is already closed.
    } catch (error) {
      const phases =
        error?.errorCode === VIEWER_RESULTS_ERROR_CODES.phaseRequired
          ? phasesOfRefusal(error.details)
          : [];
      if (phases.length > 1 && procedurePhasesEnabled()) {
        // The pop-up stays open with its series and asks the phase: Run sends it again.
        setPhaseRequired({ picker: seriesPicker, phases });
      }
      showAlert(error.message, 'error');
    } finally {
      setWaitingFor(current => (current === seriesPicker ? null : current));
    }
  };

  const dismissForegroundRun = () => {
    // The run continues; its result is offered through the ready notice.
    viewerResults?.dismissForegroundRun();
    setWaitingFor(null);
    setSeriesPicker(null);
  };

  const rerunManaged = async (
    model: GetInferenceAvailableModelsResponse,
    studyUID: string | null,
    declared?: { seriesInstanceUIDs: string[]; runPhase: string }
  ) => {
    setConfirmRunModelKey(null);
    setIsOpen(false);
    try {
      await queueOrChoose(
        model,
        studyUID,
        selectedInfo?.section.modality ?? '',
        undefined,
        declared
      );
    } catch (error) {
      showAlert((error as { message?: string })?.message, 'error');
    }
  };

  // Date and time: a study often has several runs of a model on the same day.
  const formatResultDate = (completedAt: string | null) => formatRunDateTime(completedAt);

  // One entry per open exam, each offering only the models of its modality.
  // The list with the models' power is read on every open and is authoritative:
  // the cached running list keeps models it saw earlier, even if they stopped
  // since. A model only the cache knows is busy, and stays offered.
  const knownModels = [
    ...new Set<GetInferenceAvailableModelsResponse>([
      ...(inferenceAvailableModels as GetInferenceAvailableModelsResponse[])
        .filter(model => !retiredModels.some(retired => isSameModel(retired, model)))
        .map(model => listedModels.find(listed => isSameModel(listed, model)) ?? model),
      ...listedModels,
    ]),
  ];
  const isUp = (model: GetInferenceAvailableModelsResponse) => modelPowerOf(model) === 'running';
  const uploads = useUploadedStudyUIDs(isOpen);
  // The stored results of the models that the site retired, each once. A section without a known
  // exam has none: the provider would answer with those of the primary exam.
  const retiredResultsOf = (studyUID: string | null) => {
    const found = new Map<
      string,
      { model: GetInferenceAvailableModelsResponse; result: ViewerModelResult; phaseOnly: boolean }
    >();
    if (studyUID) {
      retiredModels.forEach(model => {
        const latest = viewerResults?.getLatestResult(model, studyUID);
        const results = latest
          ? [latest]
          : (viewerResults?.getPhaseOnlyResults?.(model, studyUID) ?? []);
        results.forEach(result => {
          const key = viewerResultKey(result);
          if (!found.has(key)) {
            found.set(key, { model, result, phaseOnly: !latest });
          }
        });
      });
    }
    return [...found.values()];
  };
  const menuSections = buildAIModelMenuSections(
    selectedModalities as Parameters<typeof buildAIModelMenuSections>[0],
    [...knownModels.filter(isUp), ...knownModels.filter(model => !isUp(model))],
    uploads,
    retiredModels.length ? studyUID => retiredResultsOf(studyUID).length > 0 : undefined
  );

  // Only a managed run is stored as the exam's result, and so has a procedure phase to declare.
  // The modality of the exam the pop-up asks about: it can change exam.
  const menuSectionsRef = useRef(menuSections);
  menuSectionsRef.current = menuSections;
  const asksRunPhase =
    !!selectedInferenceModel && !manualSeriesOnly && canQueueModel(selectedInferenceModel);
  const requiredPhases =
    phaseRequired && phaseRequired.picker === seriesPicker ? phaseRequired.phases : null;
  const runPhaseSource = useMemo(
    () =>
      asksRunPhase
        ? createRunPhaseSource(
            selectedInferenceModel,
            study =>
              sectionRunModality(
                selectedInferenceModel,
                menuSectionsRef.current.find(section => section.studyInstanceUID === study)
                  ?.modality ?? ''
              ),
            { required: requiredPhases }
          )
        : null,
    [asksRunPhase, selectedInferenceModel, requiredPhases]
  );

  // What each exam has, one row per model; each row's state decides its section
  // and its controls (modelRowState).
  const describeSection = (section: AIModelMenuSection<GetInferenceAvailableModelsResponse>) => {
    const studyUID = section.studyInstanceUID;
    const rows = section.models.map(model =>
      describeModelRow(model, studyUID, { viewerResults, waking, serverRuns })
    );
    // A model the site retired has no row (nothing to run): its stored result is listed with
    // those that belong to no model of the menu.
    const inRows = new Set(rows.flatMap(row => (row.latest ? [viewerResultKey(row.latest)] : [])));
    const retired = retiredResultsOf(studyUID).filter(
      item => !inRows.has(viewerResultKey(item.result))
    );
    const studyService = [
      ...(viewerResults?.getStudyServiceResults?.(studyUID) ?? []),
      ...retired.filter(item => !item.phaseOnly).map(item => item.result),
    ];
    const retiredResults = new Set(retired.map(item => item.result));
    // Results of another procedure phase of a model that has no diagnostic result here: listed
    // as such under the results. Its row stays a model without a result, and is not counted.
    const phaseOnly = rows
      .filter(row => !row.latest)
      .flatMap(row =>
        (viewerResults?.getPhaseOnlyResults?.(row.model, studyUID) ?? []).map(result => ({
          model: row.model,
          result,
        }))
      )
      .concat(
        retired.filter(item => item.phaseOnly).map(({ model, result }) => ({ model, result }))
      );
    return {
      rows,
      phaseOnly,
      retiredResults,
      active: rows.filter(row => isActiveRunStatus(row.state)),
      running: rows.filter(row => row.section === 'running'),
      withResult: rows.filter(row => row.section === 'results'),
      runnable: rows.filter(row => row.section === 'run'),
      studyService,
    };
  };
  // Newest exam first (unknown dates keep their order, last).
  const sectionInfo = menuSections
    .map((section, order) => ({
      section,
      order,
      key: aiModelMenuSectionKey(section),
      ...describeSection(section),
    }))
    .sort(
      (a, b) => examDateValue(b.section.date) - examDateValue(a.section.date) || a.order - b.order
    );
  const runningTotal = sectionInfo.reduce((sum, info) => sum + info.active.length, 0);
  const resultsTotal = sectionInfo.reduce(
    (sum, info) =>
      sum + info.withResult.filter(row => row.latest).length + info.studyService.length,
    0
  );
  // Counted apart, as on the exam chips: a provisional result is not one of the "N results".
  const provisionalTotal = sectionInfo.reduce(
    (sum, info) =>
      sum +
      info.withResult.filter(row => row.latest && isProvisional(row.latest)).length +
      info.studyService.filter(result => isProvisional(result)).length,
    0
  );
  const selectedInfo =
    sectionInfo.find(info => info.key === selectedExamKey) ??
    (activeStudyUID
      ? sectionInfo.find(info => info.section.studyInstanceUID === activeStudyUID)
      : undefined) ??
    sectionInfo[0] ??
    null;

  const examShortName = (section: AIModelMenuSection<unknown>) =>
    [formatExamDate(section.date, language, false), section.description]
      .map(part => (part || '').trim())
      .filter(Boolean)
      .join(' · ');

  // A tick counts only while the row can be run: a model that started waking or
  // running in the meantime drops out by itself.
  const isTickable = (row: MenuModelRow) =>
    row.section === 'run' && canQueueModel(row.model) && modelRowAllows(row.state, 'run');
  const isTicked = (row: MenuModelRow) => isTickable(row) && !!checkedModels[row.key];

  // A model of a server run has finished and its result is not listed yet (the
  // two are stored one after the other): ask again a few times, so the row can
  // offer it. Runs of this viewer are followed by the provider.
  const finishedWithoutResult = sectionInfo
    .flatMap(info => info.rows)
    .filter(row => row.state === 'done' && !row.latest)
    .map(row => row.key)
    .join('\n');
  const refreshLatestResultsRef = useRef(viewerResults?.refreshLatestResults);
  refreshLatestResultsRef.current = viewerResults?.refreshLatestResults;
  useEffect(() => {
    if (!isOpen || !finishedWithoutResult) {
      return undefined;
    }
    const timers = MISSING_RESULT_RETRY_MS.map(delay =>
      window.setTimeout(() => void refreshLatestResultsRef.current?.(), delay)
    );
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [isOpen, finishedWithoutResult]);

  // While the menu shows a model that is starting or going to sleep, its power is
  // asked again: another tab or user, or its idle time, made it change. While
  // this tab wakes a model, wakeModel already reads the same list.
  const wakesModel = waking.some(item => item.state === 'starting');
  const changingPower =
    isOpen && !wakesModel
      ? menuSections
          .flatMap(section => section.models)
          .filter(powerIsChanging)
          .map(model => `${viewerModelKey(model)} ${modelPowerOf(model)}`)
          .sort()
          .join('\n')
      : '';
  usePowerFollowing(changingPower);

  // Why the retrieval just awaited failed: the same sentences as the exam card.
  const pacsFailureMessage = (studyUID: string) =>
    pacsRetrieveFailureText(
      pacsRetrieveFailureOf(getPacsRetrievalState(studyUID)?.failure),
      t as PacsRetrieveTranslate
    ).message;

  // The series pop-up lists the exam's loaded series: an exam only on the PACS
  // is retrieved first (its series then load like the others).
  const chooseSeries = async (
    model: GetInferenceAvailableModelsResponse,
    studyUID: string | null
  ) => {
    if (selectedInfo?.section.onPacs && studyUID) {
      const stored = await retrievePacsStudy(studyUID);
      if (!stored) {
        showAlert(pacsFailureMessage(studyUID), 'error');
        return;
      }
    }
    openRunFlow(model, studyUID);
  };

  // The rows are memoized: their handlers keep one identity and look up the
  // current row when they are used.
  const rowHandlersRef = useRef<ModelRowActions | null>(null);
  const onRow = (use: (row: MenuModelRow) => void) => (rowKey: string) => {
    const row = selectedInfo?.rows.find(item => item.key === rowKey);
    if (row) {
      use(row);
    }
  };
  const openRowResult = (result: ViewerModelResult | null) => {
    if (result) {
      setIsOpen(false);
      viewerResults?.openResult(result);
    }
  };
  rowHandlersRef.current = {
    viewResult: onRow(row => openRowResult(row.latest)),
    viewNewestRun: onRow(row => openRowResult(row.newer)),
    viewPhase: (rowKey, phase) =>
      onRow(row =>
        openRowResult(
          row.latest?.phaseResults?.find(result => resultPhase(result) === phase) ?? null
        )
      )(rowKey),
    askRerun: rowKey => setConfirmRunModelKey(rowKey),
    confirmRerun: onRow(({ model, studyUID, latest }) => {
      // A run on series the user chose, of the phase they declared, is started again as it
      // was: a run on the whole exam would drop both (study-service refuses it, 409).
      const again = declaredRunOf(latest);
      if (needsWake(model)) {
        setConfirmRunModelKey(null);
        setIsOpen(false);
        void wakeModel(
          model,
          studyUID,
          selectedInfo?.section.modality ?? '',
          true,
          false,
          again ?? undefined
        );
        return;
      }
      if (again && canQueueModel(model)) {
        void rerunManaged(model, studyUID, again);
        return;
      }
      // Rerun like the first run: study-service picks the series, so the
      // model's series limits never have to be met by hand. "Choose
      // series…" keeps the pop-up for a rerun on chosen series.
      if (canQueueModel(model)) {
        void rerunManaged(model, studyUID);
        return;
      }
      openRunFlow(model, studyUID);
    }),
    openSeriesPicker: onRow(row => openRunFlow(row.model, row.studyUID)),
    chooseSeries: onRow(row => void chooseSeries(row.model, row.studyUID)),
    toggle: rowKey => setCheckedModels(current => ({ ...current, [rowKey]: !current[rowKey] })),
    wake: onRow(row => {
      setIsOpen(false);
      void wakeModel(row.model, row.studyUID, selectedInfo?.section.modality ?? '', false);
    }),
  };
  const rowActions = useMemo<ModelRowActions>(
    () => ({
      viewResult: rowKey => rowHandlersRef.current?.viewResult(rowKey),
      viewNewestRun: rowKey => rowHandlersRef.current?.viewNewestRun(rowKey),
      viewPhase: (rowKey, phase) => rowHandlersRef.current?.viewPhase?.(rowKey, phase),
      askRerun: rowKey => rowHandlersRef.current?.askRerun(rowKey),
      confirmRerun: rowKey => rowHandlersRef.current?.confirmRerun(rowKey),
      openSeriesPicker: rowKey => rowHandlersRef.current?.openSeriesPicker(rowKey),
      chooseSeries: rowKey => rowHandlersRef.current?.chooseSeries(rowKey),
      toggle: rowKey => rowHandlersRef.current?.toggle(rowKey),
      wake: rowKey => rowHandlersRef.current?.wake(rowKey),
    }),
    []
  );

  const renderRow = (row: MenuModelRow) => {
    const { model, latest, newer, notShown } = row;
    const scope = latest ? (viewerResults?.getResultSeriesScope?.(latest) ?? null) : null;
    return (
      <AIModelMenuRow
        key={row.key}
        rowKey={row.key}
        state={row.state}
        section={row.section}
        modelName={model.modelName}
        version={model.version}
        outputMode={model.outputMode}
        queueable={canQueueModel(model)}
        asleep={needsWake(model)}
        checked={isTicked(row)}
        confirming={confirmRunModelKey === row.key}
        hasLatest={!!latest}
        latestCompletedAt={latest?.completedAt ?? null}
        latestSubset={scope?.kind === 'subset' ? scope.used : null}
        hasNewer={!!newer}
        newerCompletedAt={newer?.completedAt ?? null}
        newerProvisional={!!newer && isProvisional(newer)}
        phaseLines={menuPhaseLines(latest)}
        provisional={provisionalText(t, latest)}
        notShown={notShown.length ? JSON.stringify(notShown) : null}
        rerunsDeclared={!!declaredRunOf(latest)}
        actions={rowActions}
      />
    );
  };

  // Ticked models of the selected exam: managed runs (study-service picks the
  // series, as automatic runs do). A backend without managed runs falls back
  // to the series pop-up for the first one.
  const runCheckedModels = async () => {
    if (!selectedInfo) {
      return;
    }
    const studyUID = selectedInfo.section.studyInstanceUID;
    const ticked = selectedInfo.runnable.filter(isTicked);
    const models = ticked.map(row => row.model);
    if (!models.length || !viewerResults) {
      return;
    }
    setLaunching(true);
    try {
      // An exam only on the PACS is retrieved first: study-service reads the
      // local store.
      if (selectedInfo.section.onPacs && studyUID) {
        const stored = await retrievePacsStudy(studyUID);
        if (!stored) {
          showAlert(pacsFailureMessage(studyUID), 'error');
          return;
        }
      }
      for (const model of models.filter(needsWake)) {
        void wakeModel(model, studyUID, selectedInfo.section.modality, true);
      }
      // Each model is tried: one that is refused never stops the others.
      const handled = new Set(ticked.filter(row => needsWake(row.model)).map(row => row.key));
      const messages = new Set<string>();
      let stayOpen = false;
      for (const { model, key } of ticked.filter(row => !needsWake(row.model))) {
        const outcome = await tryToQueue(model, studyUID, selectedInfo.section.modality);
        if (outcome.kind === 'refused') {
          messages.add(outcome.message);
          stayOpen = true;
          continue;
        }
        handled.add(key);
        if (outcome.kind === 'fallback') {
          // The series pop-up has opened for this model; the others wait.
          stayOpen = false;
          break;
        }
        stayOpen = stayOpen || outcome.kind === 'active';
      }
      messages.forEach(message => showAlert(message, 'error'));
      // A model that could not be started stays ticked, and so do the ticks on
      // other exams. One that was already running shows it on its row, so the
      // menu stays open for both.
      setCheckedModels(current =>
        Object.fromEntries(Object.entries(current).filter(([key]) => !handled.has(key)))
      );
      if (!stayOpen) {
        setIsOpen(false);
      }
    } catch (error) {
      showAlert(error.message, 'error');
    } finally {
      setLaunching(false);
    }
  };

  // "Analyse with AI" after an upload (viewer opened with the aiAutoRun nonce
  // this tab armed): every model that fits the uploaded exam runs once,
  // sleeping ones are woken, and the first result opens by itself (openWhenReady).
  const autoRunStudyRef = useRef<string | null>(null);
  const [autoRunReady, setAutoRunReady] = useState(false);
  useEffect(() => {
    const grantedStudyUID = consumeAiAutoRunGrant();
    if (!grantedStudyUID) {
      return;
    }
    autoRunStudyRef.current = grantedStudyUID;
    void pacsAiModelsService.refreshListedModels().finally(() => setAutoRunReady(true));
    // No model fits the exam (or the viewer never lists it): say so once.
    const timer = window.setTimeout(() => {
      if (autoRunStudyRef.current) {
        autoRunStudyRef.current = null;
        showAlert(
          t('AutoRunNoModel', { defaultValue: 'No AI model is available for this exam.' }),
          'info'
        );
      }
    }, AUTO_RUN_WAIT_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const studyUID = autoRunStudyRef.current;
    if (!studyUID || !autoRunReady || loading || !viewerResults) {
      return;
    }
    // Wait for the user's access: before it loads, canRunManaged is false for
    // everyone and the upload would wrongly say models cannot be run here.
    if (viewerResults.accessResolved === false) {
      return;
    }
    // Another exam may have loaded while the uploaded exam failed or is still loading.
    const status = viewerResults.getLatestResultsStatus(studyUID);
    if (viewerResults.canRunManaged && (status === 'loading' || status === 'idle')) return;
    const sections = sectionInfo.filter(
      info => info.section.studyInstanceUID === studyUID && info.section.models.length
    );
    if (!sections.length) {
      return;
    }
    autoRunStudyRef.current = null;
    if (!viewerResults.canRunManaged || status === 'error') {
      showAlert(
        t('AutoRunUnavailable', { defaultValue: 'AI models cannot be run here.' }),
        'error'
      );
      return;
    }
    const seen = new Set<string>();
    const runs = sections.flatMap(info =>
      info.runnable
        // A model someone else is waking joins that wake.
        .filter(row => modelRowAllows(row.state, 'run') || row.state === 'waking')
        .map(row => row.model)
        .filter(model => canQueueModel(model))
        .filter(model => {
          const key = viewerModelKey(model);
          if (seen.has(key)) {
            return false;
          }
          seen.add(key);
          return true;
        })
        .map(model => ({ model, modality: info.section.modality }))
    );
    // Models the server is already computing count as part of the analysis.
    const active = new Set(
      sections.flatMap(info => info.active.map(row => viewerModelKey(row.model)))
    ).size;
    if (!runs.length && !active) {
      showAlert(
        t('AutoRunNoModel', { defaultValue: 'No AI model is available for this exam.' }),
        'info'
      );
      return;
    }
    showAlert(
      t('AutoRunStarted', {
        count: runs.length + active,
        defaultValue: 'Analysing the exam with {{count}} AI model(s)…',
      }),
      'info'
    );
    void (async () => {
      for (const { model, modality } of runs) {
        if (needsWake(model)) {
          void wakeModel(model, studyUID, modality, true, true);
          continue;
        }
        const outcome = await tryToQueue(model, studyUID, modality, 'upload-autorun');
        if (outcome.kind === 'fallback') {
          return;
        }
        if (outcome.kind === 'refused') {
          showAlert(outcome.message, 'error');
        }
      }
    })();
  });

  // Results study-service computes itself (echo SR measurements): not a
  // model of the menu, so they get their own "view" row in the exam's results.
  const retiredTag = () => (
    <span
      className="shrink-0 rounded border border-white/25 px-1.5 py-0.5 text-[11px] font-semibold text-[#D5DAD4]"
      data-testid="ai-model-retired-tag"
    >
      {t('ViewerModelRetired', { defaultValue: 'Retired model' })}
    </span>
  );
  const studyServiceRows = (results: ViewerModelResult[], retired?: Set<ViewerModelResult>) =>
    results.map(result => (
      <li
        key={`study-service-${viewerResultKey(result)}`}
        className={`flex ${
          isProvisional(result) ? 'flex-wrap' : ''
        } items-center gap-2 rounded-lg bg-[#262C2E] px-3 py-2.5`}
        data-testid="ai-model-study-service-result"
      >
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
          {result.modelName === ECHO_SR_MODEL_NAME
            ? t('StudyList:EchoSrTitle', { defaultValue: 'Echo measurements (SR)' })
            : t(result.modelName)}
        </span>
        {retired?.has(result) && retiredTag()}
        <button
          type="button"
          className="whitespace-nowrap rounded-md bg-[#C8F03C] px-2.5 py-1 text-xs font-bold text-[#0B0D0C] hover:bg-[#D9FF66]"
          onClick={() => {
            setIsOpen(false);
            viewerResults?.openResult(result);
          }}
        >
          {t('ViewerViewResult', { date: formatResultDate(result.completedAt) })}
        </button>
        {isProvisional(result) && (
          <span
            className="basis-full text-[11px] font-semibold text-[#F5B942]"
            data-testid="ai-model-provisional"
          >
            {provisionalText(t, result)}
          </span>
        )}
      </li>
    ));
  // A post-PCI result of a model without a diagnostic result for the exam: its own line, with
  // its phase. The drawer says that there is no diagnostic report.
  const phaseOnlyRows = (
    items: Array<{ model: GetInferenceAvailableModelsResponse; result: ViewerModelResult }>
  ) =>
    items.map(({ model, result }) => {
      const phase = resultPhase(result);
      const name = phaseName(phase, result.phasePlan, i18n?.language, t);
      return (
        <li
          key={`phase-only-${viewerModelKey(model)}-${phase}`}
          className="flex flex-col gap-1.5 rounded-lg bg-[#262C2E] px-3 py-2.5"
          data-testid="ai-model-phase-only-result"
          data-model={model.modelName}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold">{t(model.modelName)}</span>
            <span className="shrink-0 text-[11px] text-[#A9B0A8]">{result.modelVersion}</span>
            {model.retired && retiredTag()}
          </span>
          <div
            className="flex flex-wrap items-center gap-2"
            data-testid="ai-model-phase-line"
            data-phase={phase}
          >
            <span
              className="shrink-0 rounded border border-white/25 px-1.5 py-0.5 text-[11px] font-semibold text-[#D5DAD4]"
              data-testid="ai-model-phase-tag"
            >
              {name}
            </span>
            <button
              type="button"
              className="whitespace-nowrap rounded-md bg-[#C8F03C] px-2.5 py-1 text-xs font-bold text-[#0B0D0C] hover:bg-[#D9FF66]"
              onClick={() => {
                setIsOpen(false);
                viewerResults?.openResult(result);
              }}
              aria-label={[
                t('ViewerViewResult', { date: formatResultDate(result.completedAt) }),
                t(model.modelName),
                name,
                t('ViewerPhaseLessReliable'),
                ...(isProvisional(result) ? [provisionalWord(t)] : []),
              ].join(' · ')}
              data-testid="ai-model-phase-view"
            >
              {t('ViewerViewResult', { date: formatResultDate(result.completedAt) })}
            </button>
            <span
              className="text-[11px] font-semibold text-[#F5B942]"
              // Said in the name of the button beside it.
              aria-hidden="true"
              data-testid="ai-model-phase-less-reliable"
            >
              {t('ViewerPhaseLessReliable')}
            </span>
          </div>
          {isProvisional(result) && (
            <span
              className="basis-full text-[11px] font-semibold text-[#F5B942]"
              data-testid="ai-model-provisional"
            >
              {provisionalText(t, result)}
            </span>
          )}
        </li>
      );
    });
  // Stored results of open exams that no section shows: no model of their
  // modality is available (none registered, or all busy).
  const renderUnlistedStudyServiceResults = () => {
    const shown = new Set(
      sectionInfo.flatMap(info =>
        info.studyService.map(result => `${result.studyInstanceUID}|${result.modelName}`)
      )
    );
    const seen = new Set<string>();
    const unlisted = (viewerResults?.getOpenStudyServiceResults?.() ?? []).filter(result => {
      const key = `${result.studyInstanceUID}|${result.modelName}`;
      if (shown.has(key) || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
    return unlisted.length ? (
      <ul
        className="flex flex-col gap-1 p-2"
        data-testid="ai-model-study-service-results"
      >
        {studyServiceRows(unlisted)}
      </ul>
    ) : null;
  };

  const sectionLabel = (text: string, testId: string, extra?: React.ReactNode) => (
    <div
      className="flex items-center gap-2 px-1.5 pb-1 pt-3"
      data-testid={testId}
    >
      <span className="flex-1 text-[11px] font-semibold uppercase tracking-wider text-[#A9B0A8]">
        {text}
      </span>
      {extra}
    </div>
  );

  // Exam chips: one per open exam; past MAX_EXAM_CHIPS the last one is "+n".
  const renderExamChips = () => {
    if (sectionInfo.length < 2 || !selectedInfo) {
      return null;
    }
    const overflow = sectionInfo.length > MAX_EXAM_CHIPS;
    let visible = overflow ? sectionInfo.slice(0, MAX_EXAM_CHIPS - 1) : sectionInfo;
    if (overflow && !visible.includes(selectedInfo)) {
      visible = [...visible.slice(0, -1), selectedInfo];
    }
    const hidden = sectionInfo.filter(info => !visible.includes(info));
    return (
      <div className="relative">
        <div
          // Six in a row, fewer in a narrow window: a chip has one size, however many there are.
          className="grid grid-cols-[repeat(auto-fill,minmax(68px,1fr))] gap-1.5"
        >
          {/* "+n" is not a tab: it stays out of the list of tabs, in the same grid. */}
          <div
            role="tablist"
            aria-label={t('AIMenuExamsLabel')}
            className="contents"
          >
            {visible.map(info => {
              const selected = info === selectedInfo;
              const modality = mainModality(info.section.modality);
              const shownResults = [
                ...info.withResult.flatMap(row => (row.latest ? [row.latest] : [])),
                ...info.studyService,
              ];
              const done = shownResults.length;
              // Counted apart: a provisional result is not one of the exam's results yet.
              const provisionalCount = shownResults.filter(result => isProvisional(result)).length;
              // In full for assistive technology: the chip itself cuts its text.
              const retrieving =
                pacsRetrievals.get(info.section.studyInstanceUID ?? '')?.phase === 'retrieving';
              const onPacs = t(retrieving ? 'PacsOnlyRetrieving' : 'AIMenuOnPacs');
              const state = info.section.onPacs
                ? onPacs
                : info.active.length
                  ? t('ViewerRunInProgress')
                  : done
                    ? [
                        ...(done > provisionalCount
                          ? [t('AIMenuResultsCount', { count: done - provisionalCount })]
                          : []),
                        ...(provisionalCount
                          ? [`${provisionalWord(t)} (${provisionalCount})`]
                          : []),
                      ].join(' · ')
                    : '';
              const name = [
                modality,
                formatExamDate(info.section.date, language, true),
                info.section.description,
                state,
              ];
              return (
                <button
                  key={info.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-label={name.filter(Boolean).join(' · ')}
                  data-testid="ai-menu-exam-chip"
                  title={examShortName(info.section)}
                  onClick={() => {
                    setSelectedExamKey(info.key);
                    setModelFilter('');
                    setShowMoreExams(false);
                  }}
                  className={`${EXAM_CHIP} justify-between text-left ${
                    selected
                      ? 'border-[#C8F03C] bg-[#2E3530] shadow-[0_0_0_3px_rgba(200,240,60,0.12)]'
                      : 'border-[#343B3A] bg-[#181C1D] hover:border-[#4A5251]'
                  }`}
                >
                  <span className="flex h-[18px] items-center justify-between gap-1">
                    <span className={modalityBadgeClass(modality)}>{modality}</span>
                    {info.section.onPacs ? (
                      <span
                        className="flex items-center text-[#B8CCEA]"
                        title={onPacs}
                        data-testid="ai-menu-exam-chip-pacs"
                      >
                        {retrieving ? <Spinner size={9} /> : <CloudIcon />}
                      </span>
                    ) : info.active.length ? (
                      <span
                        className="flex items-center"
                        title={t('ViewerRunInProgress')}
                        data-testid="ai-menu-exam-chip-running"
                      >
                        <Spinner size={9} />
                      </span>
                    ) : done ? (
                      <>
                        {done > provisionalCount && (
                          <span
                            className="text-[10px] font-bold text-[#7FD48B]"
                            data-testid="ai-menu-exam-chip-results"
                          >
                            {`✓${done - provisionalCount}`}
                          </span>
                        )}
                        {provisionalCount > 0 && (
                          <span
                            className="text-[10px] font-bold text-[#F5B942]"
                            title={provisionalWord(t)}
                            data-testid="ai-menu-exam-chip-provisional"
                          >
                            {`~${provisionalCount}`}
                          </span>
                        )}
                      </>
                    ) : null}
                  </span>
                  <span className="truncate text-xs font-semibold leading-4">
                    {formatExamDate(info.section.date, language, false) || modality}
                  </span>
                  <span className="truncate text-[10px] leading-[14px] text-[#A9B0A8]">
                    {info.section.description || '—'}
                  </span>
                </button>
              );
            })}
          </div>
          {hidden.length > 0 && (
            <button
              type="button"
              aria-expanded={showMoreExams}
              aria-label={`${t('AIMenuExamsLabel')} · ${t('AIMenuMoreExams', { count: hidden.length })}`}
              data-testid="ai-menu-exam-more"
              onClick={() => setShowMoreExams(open => !open)}
              className={`${EXAM_CHIP} items-center justify-center border-[#343B3A] bg-[#181C1D] text-sm font-bold hover:border-[#4A5251]`}
            >
              {t('AIMenuMoreExams', { count: hidden.length })}
            </button>
          )}
        </div>
        {showMoreExams && hidden.length > 0 && (
          <ul
            className="absolute right-0 top-full z-10 mt-1 flex w-64 flex-col gap-1 rounded-lg border border-[#383F3E] bg-[#1A1E1F] p-1 shadow-xl"
            data-testid="ai-menu-exam-more-list"
          >
            {hidden.map(info => (
              <li key={info.key}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-white/10"
                  onClick={() => {
                    setSelectedExamKey(info.key);
                    setModelFilter('');
                    setShowMoreExams(false);
                  }}
                >
                  <span className={modalityBadgeClass(mainModality(info.section.modality))}>
                    {mainModality(info.section.modality)}
                  </span>
                  <span className="truncate">{examShortName(info.section)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  // An exam only on the PACS: retrieve it (also done before running models on it).
  const renderPacsRetrieve = (studyUID: string | null) => {
    const state = studyUID ? pacsRetrievals.get(studyUID) : undefined;
    const retrieving = state?.phase === 'retrieving';
    const failed = state?.phase === 'failed';
    // Stays until the retry starts.
    const failure = failed
      ? pacsRetrieveFailureText(pacsRetrieveFailureOf(state?.failure), t as PacsRetrieveTranslate)
      : null;
    return (
      <div
        className={`mt-1.5 flex gap-2 ${failure ? 'items-start' : 'items-center'}`}
        data-testid="ai-menu-exam-pacs"
      >
        {failure ? (
          <span
            role="alert"
            className="min-w-0 whitespace-normal text-[11px] leading-snug text-[#FFB4AB]"
            title={failure.title}
            data-testid="ai-menu-exam-pacs-failure"
          >
            {failure.message}
          </span>
        ) : (
          <span className="text-[11px] text-[#B8CCEA]">
            {retrieving
              ? state && state.total
                ? t('PacsOnlyRetrievingCount', { done: state.completed, total: state.total })
                : t('PacsOnlyRetrieving')
              : t('AIMenuOnPacs')}
          </span>
        )}
        {!retrieving && studyUID && (
          <button
            type="button"
            className="shrink-0 rounded bg-[#2B3B12] px-2 py-0.5 text-[11px] font-semibold text-[#C8F03C] hover:bg-[#35481A]"
            onClick={() => void retrievePacsStudy(studyUID)}
            data-testid="ai-menu-exam-pacs-retrieve"
          >
            {failed ? t('PacsOnlyRetry') : t('PacsOnlyRetrieve')}
          </button>
        )}
      </div>
    );
  };

  const renderExamCard = () => {
    if (!selectedInfo) {
      return null;
    }
    const { section } = selectedInfo;
    const modality = mainModality(section.modality);
    const isActive =
      !!activeStudyUID && section.studyInstanceUID === activeStudyUID && sectionInfo.length > 1;
    const details = [
      formatExamDate(section.date, language, true),
      section.modality.replace(/\\/g, '/'),
      section.seriesCount ? t('AIMenuSeriesCount', { count: section.seriesCount }) : '',
    ].filter(Boolean);
    return (
      <div
        className="flex items-center gap-2.5 rounded-xl bg-[#262B2D] px-3 py-2.5"
        data-testid="ai-menu-exam-card"
      >
        <span className={modalityBadgeClass(modality)}>{modality}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold">
            {section.description || section.modality.replace(/\\/g, '/')}
          </div>
          <div className="truncate text-[11px] text-[#A9B0A8]">{details.join(' · ')}</div>
          {section.onPacs && renderPacsRetrieve(section.studyInstanceUID)}
        </div>
        {isActive && (
          <span
            className="inline-flex shrink-0 items-center gap-[0.3em] whitespace-nowrap rounded border border-[#5B6E1E] px-1.5 py-0.5 text-[10px] font-bold text-[#C8F03C]"
            data-testid="ai-menu-active-exam"
          >
            {/* One span per word: the inherited word spacing collapsed the space ("Vueactive"). */}
            {t('AIMenuActiveView')
              .split(/\s+/)
              .map((word, index) => (
                <span key={`${word}-${index}`}>{word}</span>
              ))}
          </span>
        )}
      </div>
    );
  };

  const renderSelectedExam = () => {
    if (!selectedInfo) {
      return null;
    }
    const filter = modelFilter.trim().toLowerCase();
    const runnable = selectedInfo.runnable.filter(
      ({ model }) =>
        !filter ||
        t(model.modelName).toLowerCase().includes(filter) ||
        model.modelName.toLowerCase().includes(filter)
    );
    const queueable = selectedInfo.runnable.filter(isTickable);
    const hasResults =
      selectedInfo.withResult.length +
        selectedInfo.studyService.length +
        selectedInfo.phaseOnly.length >
      0;
    // No model in service for this exam: nothing to run, and not "every model has a result".
    const onlyRetired = !selectedInfo.section.models.length && selectedInfo.retiredResults.size > 0;
    return (
      <>
        {selectedInfo.running.length > 0 && (
          <>
            {sectionLabel(t('AIMenuSectionRunning'), 'ai-menu-section-running')}
            <ul className="flex flex-col gap-1">{selectedInfo.running.map(renderRow)}</ul>
          </>
        )}
        {sectionLabel(t('AIMenuSectionResults'), 'ai-menu-section-results')}
        {hasResults ? (
          <ul className="flex flex-col gap-1">
            {studyServiceRows(selectedInfo.studyService, selectedInfo.retiredResults)}
            {selectedInfo.withResult.map(renderRow)}
            {phaseOnlyRows(selectedInfo.phaseOnly)}
          </ul>
        ) : (
          <p className="rounded-lg border border-dashed border-[#3A4140] px-3 py-2.5 text-xs text-[#A9B0A8]">
            {t('AIMenuNoResults')}
          </p>
        )}
        {onlyRetired
          ? null
          : sectionLabel(
              t('AIMenuSectionRun', { count: selectedInfo.runnable.length }),
              'ai-menu-section-run',
              selectedInfo.runnable.length > 0 ? (
                <>
                  <input
                    type="text"
                    value={modelFilter}
                    onChange={event => setModelFilter(event.target.value)}
                    placeholder={t('AIMenuFilter')}
                    aria-label={t('AIMenuFilter')}
                    data-testid="ai-menu-filter"
                    className="w-24 rounded-md border border-[#383F3E] bg-[#161A1B] px-2 py-1 text-xs text-white placeholder:text-[#8E968D] focus:outline-none"
                  />
                  {queueable.length > 0 && (
                    <button
                      type="button"
                      className="px-1 text-xs font-semibold text-[#C8F03C] hover:underline"
                      data-testid="ai-menu-select-all"
                      onClick={() =>
                        setCheckedModels(current => {
                          const next = { ...current };
                          queueable.forEach(row => {
                            next[row.key] = true;
                          });
                          return next;
                        })
                      }
                    >
                      {t('AIMenuSelectAll')}
                    </button>
                  )}
                </>
              ) : null
            )}
        {onlyRetired ? null : selectedInfo.runnable.length ? (
          <ul className="flex flex-col gap-0.5">{runnable.map(renderRow)}</ul>
        ) : (
          <p className="px-3 py-2 text-xs text-[#A9B0A8]">{t('AIMenuAllRun')}</p>
        )}
      </>
    );
  };

  const checkedCount = selectedInfo ? selectedInfo.runnable.filter(isTicked).length : 0;

  const reportProps = prediction && {
    isOpen: true,
    onClose: () => setPrediction(null),
    title: modelLabel(prediction.model),
    selectedInferenceModel: prediction.model,
    reportRef: prediction.reportRef,
    loading: false,
  };
  return (
    <div className="relative flex w-full">
      <button
        ref={toolbarButtonRef}
        data-tour-id="ai-model-button"
        className={`flex items-center gap-1 ${baseClasses} ${className} ${textColor} ${
          isShowBG ? backgroundClass : 'bg-transparent'
        } ${loading ? 'opacity-50' : ''}`}
        type="button"
        onClick={handleButtonClick}
        disabled={loading}
      >
        <img
          src={aiModelsIcon}
          className="min-w-6 h-6"
          alt="AI Models icon"
        />
        {isShowText && (
          <span className="text-sm !text-white text-transparent">{t('AI Models')}</span>
        )}
        {runningTotal > 0 && (
          <span
            className="flex items-center gap-1 text-[11px] font-semibold text-white"
            title={t('AIMenuRunningCount', { count: runningTotal })}
            data-testid="ai-menu-running-count"
          >
            <Spinner size={9} />
            {runningTotal}
          </span>
        )}
      </button>
      {isOpen &&
        mounted &&
        ReactDOM.createPortal(
          <div
            ref={dropdownRef}
            role="dialog"
            aria-label={t('AIMenuTitle')}
            data-testid="ai-menu-panel"
            className="absolute z-[1000] flex flex-col rounded-2xl border border-[#383F3E] bg-[#1E2224] text-sm text-[#F2F4F1] shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
            style={{
              top: dropdownPosition.top,
              left: dropdownPosition.left,
              width: dropdownPosition.width,
              maxHeight: dropdownPosition.maxHeight,
            }}
          >
            <div className="flex shrink-0 flex-col gap-3 px-4 pb-3 pt-3.5">
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-bold">{t('AIMenuTitle')}</div>
                  {sectionInfo.length > 0 && (
                    <div
                      className="truncate text-[11px] text-[#A9B0A8]"
                      data-testid="ai-menu-summary"
                    >
                      {[
                        sectionInfo.length > 1
                          ? t('AIMenuExamsOpen', { count: sectionInfo.length })
                          : '',
                        resultsTotal > provisionalTotal || !provisionalTotal
                          ? t('AIMenuResultsCount', { count: resultsTotal - provisionalTotal })
                          : '',
                        provisionalTotal ? `${provisionalWord(t)} (${provisionalTotal})` : '',
                        runningTotal ? t('AIMenuRunningCount', { count: runningTotal }) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  aria-label={t('AIMenuClose')}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-[#A9B0A8] hover:bg-white/10"
                  onClick={() => setIsOpen(false)}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
              {renderExamChips()}
              {renderExamCard()}
              {selectedInfo &&
                !selectedInfo.section.onPacs &&
                uploads?.has(selectedInfo.section.studyInstanceUID) && (
                  <UploadExamType
                    key={selectedInfo.key}
                    studyInstanceUID={selectedInfo.section.studyInstanceUID}
                    modality={mainModality(selectedInfo.section.modality)}
                  />
                )}
            </div>
            <div
              className="min-h-0 flex-1 overflow-y-auto border-t border-[#2E3434] px-2.5 pb-2"
              data-testid="ai-menu-scroll"
            >
              {selectedInfo &&
              (selectedInfo.section.models.length > 0 ||
                selectedInfo.studyService.length > 0 ||
                selectedInfo.phaseOnly.length > 0)
                ? renderSelectedExam()
                : null}
              {renderUnlistedStudyServiceResults()}
              {selectedInfo?.section.models.length || selectedInfo?.retiredResults.size ? null : (
                <div
                  className="flex flex-col gap-1 p-3 text-center text-sm"
                  data-testid="ai-model-menu-empty"
                >
                  {refreshingAvailableModels ? (
                    <p className="opacity-50">{t('LookingForModels')}</p>
                  ) : (
                    <>
                      <p className="opacity-50">{t('No inference models found')}</p>
                      <p className="mx-auto max-w-[16rem] text-xs opacity-50">
                        {t('ModelsMayBeBusy')}
                      </p>
                      <button
                        type="button"
                        className="mx-auto mt-1 rounded px-2 py-0.5 text-xs underline hover:opacity-80"
                        onClick={() => void pacsAiModelsService.refreshAvailableModels()}
                      >
                        {t('TryAgain')}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
            {selectedInfo && selectedInfo.runnable.length > 0 && (
              <div className="flex shrink-0 items-center gap-2.5 rounded-b-2xl border-t border-[#2E3434] bg-[#1A1E1F] px-3 py-2.5">
                <span className="min-w-0 flex-1 truncate text-xs text-[#A9B0A8]">
                  {checkedCount
                    ? t('AIMenuRunOn', { exam: examShortName(selectedInfo.section) })
                    : t('AIMenuTickToRun')}
                </span>
                <button
                  type="button"
                  data-testid="ai-menu-run-selected"
                  disabled={!checkedCount || launching}
                  onClick={() => void runCheckedModels()}
                  className={`h-9 whitespace-nowrap rounded-lg px-4 text-[13px] font-bold ${
                    checkedCount && !launching
                      ? 'bg-[#C8F03C] text-[#0B0D0C] hover:bg-[#D9FF66]'
                      : 'bg-[#2E3434] text-[#7D857C]'
                  }`}
                >
                  {checkedCount === 1
                    ? t('AIMenuRunOne')
                    : checkedCount
                      ? t('AIMenuRunMany', { count: checkedCount })
                      : t('AIMenuRun')}
                </button>
              </div>
            )}
          </div>,
          document.body
        )}
      {prediction?.mode === 'JSON' && (
        <JSONOutputModeModal
          {...reportProps}
          data={prediction.data as PredictInferenceModelJSONResponse}
        />
      )}
      {prediction?.mode === 'WEB_APP' && (
        <WebappOutputModeModal
          {...reportProps}
          containerName={prediction.model.containerName}
          data={prediction.data as PredictInferenceModelWebappResponse}
        />
      )}
      {prediction?.mode === 'HTML' && (
        <HTMLOutputModeModal
          {...reportProps}
          data={prediction.data as PredictInferenceModelHTMLResponse}
        />
      )}
      {prediction?.mode === 'PDF' && (
        <PDFOutputModeModal
          {...reportProps}
          data={prediction.data as PredictInferenceModelPDFResponse}
        />
      )}
      {seriesPicker && selectedInferenceModel && (
        <SelectSeriesModal
          isOpen
          initialSeriesSelection={seriesPicker}
          returnFocusTo={toolbarButtonRef}
          onClose={() => {
            setSeriesPicker(null);
          }}
          automaticSelection={!manualSeriesOnly && canQueueModel(selectedInferenceModel)}
          applyPredictInferenceModel={applySelectedSeries}
          title={outputModeTitle}
          loading={isLoading || !!foregroundRunModelName}
          loadingMessage={
            foregroundRunModelName
              ? t('ViewerRunForeground', { modelName: foregroundRunModelName })
              : undefined
          }
          onDismissLoading={foregroundRunModelName ? dismissForegroundRun : undefined}
          dismissLoadingLabel={t('ViewerRunForegroundDismiss')}
          selectedInferenceModel={selectedInferenceModel}
          upstreamInputs={upstreamInputsSource}
          runPhases={runPhaseSource}
        />
      )}
    </div>
  );
};

export default AIModelButton;
