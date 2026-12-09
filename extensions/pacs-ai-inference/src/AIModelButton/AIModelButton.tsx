import React, { useState, useRef, useEffect, useContext } from 'react';
import {
  aiModelMenuSectionKey,
  buildAIModelMenuSections,
  examDateValue,
  formatExamDate,
  mainModality,
  type AIModelMenuSection,
} from './aiModelMenuSections';
import { retrievePacsStudy, usePacsRetrievals } from '../studyBrowser/pacsStudies';
import ReactDOM from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Error } from '@pacs-ai/extension-core/src/api/dto';
import { logoutUser } from '@pacs-ai/extension-core/src/service/userService';
import { useTranslation } from 'react-i18next';
import aiModelsIcon from '../assets/icons/ai-models-white.png';
import playerPlayIcon from '../assets/icons/player-play-gradient.png';
import inferenceRepository from '@pacs-ai/extension-core/src/api/inferenceRepository';
import { consumeAiAutoRunGrant } from '@pacs-ai/extension-core/src/utils/aiAnalysisUrl';
import {
  GetInferenceAvailableModelsResponse,
  PredictInferenceModelHTMLResponse,
  PredictInferenceModelJSONResponse,
  PredictInferenceModelPDFResponse,
  PredictInferenceModelWebappResponse,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';
import JSONOutputModeModal from '../JSONOutputModeModal';
import UploadExamType from './UploadExamType';
import WebappOutputModeModal from '../WebappOutputModeModal';
import HTMLOutputModeModal from '../HTMLOutputModeModal';
import PDFOutputModeModal from '../PDFOutputModeModal';
import type { FeedbackReportRef } from '../AddModelFeedback';
import { predictionReportRefOf } from './predictionReportRef';
import SelectSeriesModal from '@pacs-ai/ui/src/components/SelectSeriesModal';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import useStudyContext from '@pacs-ai/extension-core/src/hooks/useStudyContext';
import useAvailableModels from '@pacs-ai/extension-core/src/hooks/useAvailableModels';
import { pacsAiModelsService } from '@pacs-ai/extension-core/src/services/PacsAiModelsService';
import { addSegmentationFromLabelmap } from '../utils/addSegmentation';
import { useViewerModelResults } from '../viewerResults/ViewerModelResultsProvider';
import { ECHO_SR_MODEL_NAME } from '../studyProcessing/modelResults/echoSrContract';
import type { ViewerModelResult } from '../viewerResults/types';
import { addWakingModel, endWakingModel } from '../runningJobs/wakingModelsStore';
import {
  formatRunDateTime,
  isSameResultRun,
  viewerModelKey,
} from '../viewerResults/viewerResultsModel';

const baseClasses = 'relative overflow-hidden rounded-lg p-1 ml-2';
const MENU_WIDTH = 488;
const MENU_MIN_HEIGHT = 240;
// More open exams than this: the last chip becomes "+n" and lists the others.
const MAX_EXAM_CHIPS = 6;
const MODALITY_BADGE: Record<string, string> = {
  XA: 'bg-[#1C2A40] text-[#9CC3FF]',
  US: 'bg-[#15312E] text-[#7FE3D5]',
  ECG: 'bg-[#3A2A17] text-[#FFC58A]',
};
const modalityBadgeClass = (modality: string) =>
  `shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${
    MODALITY_BADGE[modality] ?? 'bg-white/10 text-white/80'
  }`;
const Spinner = ({ size = 10 }: { size?: number }) => (
  <span
    aria-hidden="true"
    className="inline-block shrink-0 animate-spin rounded-full border-2 border-[#6EA8FF] border-t-transparent"
    style={{ width: size, height: size }}
  />
);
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
const MoonIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    aria-hidden="true"
  >
    <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
  </svg>
);
// A registered model whose container is stopped (or starting): the menu can wake it.
export const isSleepingModel = (model: { state?: string }) =>
  model.state === 'sleeping' || model.state === 'waking';
// Waking: how often the running list is asked again, and how long to wait at most.
const WAKE_POLL_MS = 5_000;
// How long "Analyse with AI" waits for the exam to show in the AI menu.
const AUTO_RUN_WAIT_MS = 60_000;
const WAKE_TIMEOUT_MS = 6 * 60_000;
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
  const [openJSONOutputModeModal, setOpenJSONOutputModeModal] = useState(false);
  const [openWebappOutputModeModal, setOpenWebappOutputModeModal] = useState(false);
  const [openHTMLOutputModeModal, setOpenHTMLOutputModeModal] = useState(false);
  const [openPDFOutputModeModal, setOpenPDFOutputModeModal] = useState(false);
  const [openSelectSeriesModal, setOpenSelectSeriesModal] = useState(false);
  const [outputModeTitle, setOutputModeTitle] = useState('');
  const [outputModeData, setOutputModeData] = useState<unknown>(null);
  // The MedLog run of the prediction shown, so a vote on it names it.
  const [predictionReportRef, setPredictionReportRef] = useState<FeedbackReportRef | undefined>(
    undefined
  );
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
  // Registered models whose container is stopped: listed so the user can wake them.
  const [sleepingModels, setSleepingModels] = useState<GetInferenceAvailableModelsResponse[]>([]);
  const [containerName, setContainerName] = useState<string>('');
  const { selectedModalities } = useStudyContext();
  // A background refresh runs each time the menu opens (see handleButtonClick).
  const { refreshingAvailableModels } = useAvailableModels();
  const [selectedInferenceModel, setSelectedInferenceModel] =
    useState<GetInferenceAvailableModelsResponse | null>(null);
  const [sortedSeriesInstanceUIDs, setSortedSeriesInstanceUIDs] = useState<string>('');
  // Previous results / managed runs (absent outside the viewer provider).
  const viewerResults = useViewerModelResults();
  const [confirmRunModelKey, setConfirmRunModelKey] = useState<string | null>(null);
  // Name of the model whose managed run the series pop-up is waiting on.
  const [foregroundRunModelName, setForegroundRunModelName] = useState<string | null>(null);

  const dropdownRef = useRef<HTMLDivElement | null>(null);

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
      void Promise.resolve()
        .then(() => inferenceRepository.GetInferenceAvailableModels({ includeSleeping: true }))
        .then(response => setSleepingModels((response?.data ?? []).filter(isSleepingModel)))
        .catch(() => setSleepingModels([]));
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
    additionalMetadata: { [key: string]: string | null },
    outputMode: string
  ) => {
    console.log('==outputMode==', outputMode);
    setIsLoading(true);
    setIsOpen(false);

    setPredictionReportRef(undefined);

    try {
      const predictionResultResponse = await inferenceRepository.PredictInferenceModel(
        containerId,
        {
          studyInstanceUID,
          seriesInstanceUIDs,
          additionalMetadata,
        }
      );

      console.log('==predictionResultResponse==', predictionResultResponse);
      const responseData = predictionResultResponse.data;
      setOutputModeData(responseData);
      setPredictionReportRef(predictionReportRefOf(predictionResultResponse.medlogRunId));

      // stringify series instance uids
      setSortedSeriesInstanceUIDs(JSON.stringify(seriesInstanceUIDs));

      switch (outputMode) {
        case 'JSON':
          setOpenJSONOutputModeModal(true);
          break;
        case 'WEB_APP':
          setOpenWebappOutputModeModal(true);
          break;
        case 'HTML':
          setOpenHTMLOutputModeModal(true);
          break;
        case 'PDF':
          setOpenPDFOutputModeModal(true);
          break;
        case 'OHIF_ANNOTATIONS':
          if (!responseData?.segmentation) {
            throw new Error('No segmentation data available in the response');
          }
          await addSegmentation(responseData);
          break;
        default:
          break;
      }

      setOpenSelectSeriesModal(false);
      setIsLoading(false);
    } catch (error) {
      if (error.errorCode === Error.UNAUTHORIZED_ACCESS) {
        showAlert(error.message, 'error');

        setTimeout(() => {
          logoutUser(navigate, tenantId);
        }, 3000);
      }
      console.error('Error fetching prediction data:', error);
      showAlert(error.message, 'error');
      setOpenJSONOutputModeModal(false);
      setOpenWebappOutputModeModal(false);
      setOpenHTMLOutputModeModal(false);
      setOpenPDFOutputModeModal(false);
      setIsLoading(false);
    }
  };

  const openRunFlow = (model: GetInferenceAvailableModelsResponse) => {
    setOutputModeTitle(`${model.modelName} (${model.version}-${model.outputMode})`);
    setIsOpen(false);
    setConfirmRunModelKey(null);
    setContainerName(model.containerName);
    setSelectedInferenceModel(model);
    setOpenSelectSeriesModal(true);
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

  const managedRunModality = (model: GetInferenceAvailableModelsResponse) =>
    (model.supportedDicomModalities?.length ?? 0) > 1
      ? (model.supportedDicomModalities.find(modality =>
          Object.keys(selectedModalities).some(selected => selected.includes(modality))
        ) ?? null)
      : null;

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

  // Wakes a sleeping model (its container starts on a GPU with room), waits
  // until api-pacs lists it as running, then runs it on the exam (managed run,
  // series chosen server-side). The bottom-right card shows "starting" meanwhile.
  const wakeModel = async (
    model: GetInferenceAvailableModelsResponse,
    studyUID: string | null,
    sectionModality: string,
    run: boolean,
    openWhenReady = false
  ) => {
    const rowId = addWakingModel(t(model.modelName));
    try {
      if (!model.registrationId) {
        throw new globalThis.Error(t('AIMenuWakeFailed'));
      }
      const wakeError: unknown = await inferenceRepository
        .WakeInferenceModel(model.registrationId)
        .then(
          () => null,
          error => error ?? {}
        );
      const wakeCode = (wakeError as { errorCode?: string } | null)?.errorCode;
      // Asked a moment ago (another tick of the same model): it is starting.
      if (wakeError && wakeCode !== 'MODEL_WAKE_RATE_LIMITED') {
        throw new globalThis.Error(
          wakeCode === 'MODEL_WAKE_NO_GPU_CAPACITY'
            ? t('AIMenuWakeNoGpu')
            : (wakeError as { message?: string })?.message || t('AIMenuWakeFailed')
        );
      }
      const deadline = Date.now() + WAKE_TIMEOUT_MS;
      let running: GetInferenceAvailableModelsResponse | null = null;
      while (!running && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, WAKE_POLL_MS));
        const list = await pacsAiModelsService.refreshAvailableModels();
        running =
          (list ?? []).find(
            candidate => candidate.modelName === model.modelName && !isSleepingModel(candidate)
          ) ?? null;
      }
      if (!running) {
        throw new globalThis.Error(t('AIMenuWakeTimeout'));
      }
      setSleepingModels(current => current.filter(item => item.modelName !== model.modelName));
      endWakingModel(rowId, 'started');
      if (run && viewerResults) {
        // Models a managed run cannot carry (metadata, JSON, segmentation)
        // keep the series pop-up and its direct predict, as without waking.
        if (!canQueueModel(running)) {
          openRunFlow(running);
          return;
        }
        const outcome = await viewerResults.startManagedRun({
          model: running,
          modality: sectionRunModality(running, sectionModality),
          studyInstanceUID: studyUID,
          ...(openWhenReady ? { openWhenReady: true } : {}),
          // Only the upload auto-run asks to open the result when ready.
          origin: openWhenReady ? 'upload-autorun' : 'wake-run',
        });
        if (outcome === 'fallback') {
          openRunFlow(running);
        }
      }
    } catch (error) {
      endWakingModel(rowId, 'failed');
      showAlert((error as { message?: string })?.message || t('AIMenuWakeFailed'), 'error');
    }
  };

  // Confirmed series selection: a managed run the pop-up waits on when the
  // model supports it, the direct predict call otherwise.
  const applySelectedSeries = async (
    containerId: string,
    seriesInstanceUIDs: string[],
    studyInstanceUID: string,
    additionalMetadata: { [key: string]: string | null },
    outputMode: string
  ) => {
    const model = selectedInferenceModel;
    const applyPredict = () =>
      applyPredictInferenceModel(
        containerId,
        seriesInstanceUIDs,
        studyInstanceUID,
        additionalMetadata,
        outputMode
      );
    if (!model || !canQueueModel(model)) {
      return applyPredict();
    }

    setIsOpen(false);
    setForegroundRunModelName(t(model.modelName));
    try {
      const outcome = await viewerResults.startForegroundRun({
        model,
        modality: managedRunModality(model),
        seriesInstanceUIDs,
        studyInstanceUID,
      });
      if (outcome.status === 'fallback') {
        // Older api-pacs without managed runs: direct predict.
        setForegroundRunModelName(null);
        return applyPredict();
      }
      if (outcome.status === 'completed') {
        // The provider has opened the result.
        setOpenSelectSeriesModal(false);
      }
      // Failed or timed out: the provider has reported it and the pop-up
      // stays usable. Dismissed: the pop-up is already closed.
    } catch (error) {
      showAlert(error.message, 'error');
    } finally {
      setForegroundRunModelName(null);
    }
  };

  const dismissForegroundRun = () => {
    // The run continues; its result is offered through the ready notice.
    viewerResults?.dismissForegroundRun();
    setOpenSelectSeriesModal(false);
  };

  const rerunManaged = async (
    model: GetInferenceAvailableModelsResponse,
    studyUID: string | null
  ) => {
    setConfirmRunModelKey(null);
    setIsOpen(false);
    try {
      const outcome = await viewerResults.startManagedRun({
        model,
        modality: sectionRunModality(model, selectedInfo?.section.modality ?? ''),
        studyInstanceUID: studyUID,
      });
      if (outcome === 'fallback') {
        openRunFlow(model);
      }
    } catch (error) {
      showAlert((error as { message?: string })?.message, 'error');
    }
  };

  const renderRerunConfirmation = (
    model: GetInferenceAvailableModelsResponse,
    studyUID: string | null = null
  ) => (
    <div className="flex flex-col gap-1 rounded bg-black/20 p-2 text-xs">
      <p>{t('ViewerRerunConfirm')}</p>
      {canQueueModel(model) && !!viewerResults && (
        <p
          className="text-[#B8C2B5]"
          data-testid="ai-model-rerun-auto-series"
        >
          {t('ViewerRerunAutoSeries')}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className="rounded px-2 py-1 hover:bg-white/10"
          onClick={() => setConfirmRunModelKey(null)}
        >
          {t('ViewerRerunCancel')}
        </button>
        {canQueueModel(model) && !!viewerResults && !isSleepingModel(model) && (
          <button
            type="button"
            className="rounded px-2 py-1 text-[#C8F03C] hover:bg-white/10"
            onClick={() => openRunFlow(model)}
            data-testid="ai-model-rerun-choose-series"
          >
            {t('ViewerRerunChooseSeries')}
          </button>
        )}
        <button
          type="button"
          className="rounded bg-[#C8F03C] px-2 py-1 font-bold text-[#0B0D0C] hover:bg-[#D6F76A]"
          data-testid="ai-model-rerun-confirm"
          onClick={() => {
            if (isSleepingModel(model)) {
              setConfirmRunModelKey(null);
              setIsOpen(false);
              void wakeModel(model, studyUID, selectedInfo?.section.modality ?? '', true);
              return;
            }
            // Rerun like the first run: study-service picks the series, so the
            // model's series limits never have to be met by hand. "Choose
            // series…" keeps the pop-up for a rerun on chosen series.
            if (canQueueModel(model) && viewerResults) {
              void rerunManaged(model, studyUID);
              return;
            }
            openRunFlow(model);
          }}
        >
          {t('ViewerRerunConfirmAction')}
        </button>
      </div>
    </div>
  );

  // Date and time: a study often has several runs of a model on the same day.
  const formatResultDate = (completedAt: string | null) => formatRunDateTime(completedAt);

  // One entry per open exam, each offering only the models of its modality.
  // The sleeping list is fetched on every open and is authoritative: the
  // cached running list keeps models it saw earlier, even if they stopped since.
  const runningModels = (inferenceAvailableModels as GetInferenceAvailableModelsResponse[]).filter(
    model =>
      !isSleepingModel(model) &&
      !sleepingModels.some(sleeping => sleeping.modelName === model.modelName)
  );
  const offeredSleeping = sleepingModels;
  const menuSections = buildAIModelMenuSections(
    selectedModalities as Parameters<typeof buildAIModelMenuSections>[0],
    [...runningModels, ...offeredSleeping]
  );

  // What each exam has: runs in progress, stored results, models still to run.
  const describeSection = (section: AIModelMenuSection<GetInferenceAvailableModelsResponse>) => {
    const studyUID = section.studyInstanceUID;
    const running: GetInferenceAvailableModelsResponse[] = [];
    const withResult: GetInferenceAvailableModelsResponse[] = [];
    const runnable: GetInferenceAvailableModelsResponse[] = [];
    for (const model of section.models) {
      const latest = viewerResults?.getLatestResult(model, studyUID) ?? null;
      const pending = viewerResults?.getPendingRun(model, studyUID) ?? null;
      if (pending) {
        running.push(model);
      }
      if (latest) {
        withResult.push(model);
      } else if (!pending) {
        runnable.push(model);
      }
    }
    const studyService = viewerResults?.getStudyServiceResults?.(studyUID) ?? [];
    return { running, withResult, runnable, studyService };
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
  const runningTotal = sectionInfo.reduce((sum, info) => sum + info.running.length, 0);
  const resultsTotal = sectionInfo.reduce(
    (sum, info) => sum + info.withResult.length + info.studyService.length,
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

  const modelTitle = (model: GetInferenceAvailableModelsResponse) => (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="truncate text-[13px] font-semibold">{t(model.modelName)}</span>
      <span className="shrink-0 text-[11px] text-[#A9B0A8]">{model.version}</span>
    </span>
  );

  // A model with a stored result: View (default run), the newest run when it
  // is another one, and Rerun (with confirmation) unless a run is in progress.
  const renderResultRow = (model: GetInferenceAvailableModelsResponse, studyUID: string | null) => {
    const latestResult = viewerResults?.getLatestResult(model, studyUID) ?? null;
    const pendingRun = viewerResults?.getPendingRun(model, studyUID) ?? null;
    const latestScope = latestResult
      ? (viewerResults?.getResultSeriesScope?.(latestResult) ?? null)
      : null;
    // "View result" opens the default (best) run. When a newer run exists,
    // typically the user's own rerun on fewer series, it gets its own button.
    const newestRun = viewerResults?.getResultRuns?.(model, studyUID)?.[0] ?? null;
    const newerRun =
      latestResult && newestRun && !isSameResultRun(newestRun, latestResult) ? newestRun : null;
    const modelKey = `${studyUID ?? ''}|${viewerModelKey(model)}`;

    return (
      <li
        key={`result-${modelKey}`}
        className="flex flex-col gap-1.5 rounded-lg bg-[#262C2E] px-3 py-2.5"
        data-testid="ai-model-previous-result"
      >
        <div className="flex items-center gap-2">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#7FD48B"
            strokeWidth="2.2"
            aria-hidden="true"
            className="shrink-0"
          >
            <circle
              cx="12"
              cy="12"
              r="9"
            />
            <path d="M8 12l3 3 5-6" />
          </svg>
          {modelTitle(model)}
        </div>
        {confirmRunModelKey === modelKey ? (
          renderRerunConfirmation(model, studyUID)
        ) : (
          <div className="flex flex-wrap items-center gap-2 pl-6">
            {latestResult && (
              <button
                type="button"
                className="whitespace-nowrap rounded-md bg-[#C8F03C] px-2.5 py-1 text-xs font-bold text-[#0B0D0C] hover:bg-[#D9FF66]"
                onClick={() => {
                  setIsOpen(false);
                  viewerResults?.openResult(latestResult);
                }}
              >
                {t('ViewerViewResult', {
                  date: formatResultDate(latestResult.completedAt),
                })}
                {latestScope?.kind === 'subset' && (
                  <span
                    className="font-semibold"
                    data-testid="ai-model-result-subset"
                  >
                    {` · ${t('ViewerResultSeriesCount', { used: latestScope.used })}`}
                  </span>
                )}
              </button>
            )}
            {newerRun && (
              <button
                type="button"
                className="whitespace-nowrap rounded-md bg-white/10 px-2.5 py-1 text-xs hover:bg-white/20"
                onClick={() => {
                  setIsOpen(false);
                  viewerResults?.openResult(newerRun);
                }}
                data-testid="ai-model-latest-run"
              >
                {t('ViewerViewLatestRun', {
                  date: formatResultDate(newerRun.completedAt),
                })}
              </button>
            )}
            {pendingRun ? (
              <span
                className="flex items-center gap-1.5 whitespace-nowrap px-1 py-1 text-xs text-[#B8CCEA]"
                role="status"
              >
                <Spinner />
                {t('ViewerRunInProgress')}
              </span>
            ) : (
              <button
                type="button"
                className="flex items-center gap-1 whitespace-nowrap rounded-md border border-[#454D4C] px-2.5 py-1 text-xs hover:bg-white/10"
                onClick={() => setConfirmRunModelKey(modelKey)}
              >
                {t('ViewerRerun')}
              </button>
            )}
          </div>
        )}
      </li>
    );
  };

  // A model whose run is in progress and has no stored result yet.
  const renderRunningRow = (
    model: GetInferenceAvailableModelsResponse,
    studyUID: string | null
  ) => (
    <li
      key={`running-${studyUID ?? ''}|${viewerModelKey(model)}`}
      className="flex items-center gap-2 rounded-lg bg-[#1F2A3A] px-3 py-2.5"
      data-testid="ai-menu-running-row"
    >
      <Spinner size={14} />
      {modelTitle(model)}
      <span
        className="ml-auto whitespace-nowrap text-xs text-[#B8CCEA]"
        role="status"
      >
        {t('ViewerRunInProgress')}
      </span>
    </li>
  );

  // A compatible model without a result: tick it to run with the others, or
  // choose its series first (the series pop-up, as before).
  // The series pop-up lists the exam's loaded series: an exam only on the PACS
  // is retrieved first (its series then load like the others).
  const chooseSeries = async (
    model: GetInferenceAvailableModelsResponse,
    studyUID: string | null
  ) => {
    if (selectedInfo?.section.onPacs && studyUID) {
      const stored = await retrievePacsStudy(studyUID);
      if (!stored) {
        showAlert(t('AIMenuPacsFailed'), 'error');
        return;
      }
    }
    openRunFlow(model);
  };

  const renderRunnableRow = (
    model: GetInferenceAvailableModelsResponse,
    studyUID: string | null
  ) => {
    const key = `${studyUID ?? ''}|${viewerModelKey(model)}`;
    const sleeping = isSleepingModel(model);
    const queueable = canQueueModel(model);
    const checked = queueable && !!checkedModels[key];
    return (
      <li
        key={`run-${key}`}
        className={`flex min-h-[40px] items-center gap-2.5 rounded-lg px-3 ${
          checked ? 'bg-[#2A3226]' : 'hover:bg-white/5'
        }`}
        data-testid="ai-menu-runnable"
      >
        <input
          type="checkbox"
          aria-label={t(model.modelName)}
          className="h-4 w-4 shrink-0 accent-[#C8F03C] disabled:opacity-30"
          checked={checked}
          disabled={!queueable}
          onChange={() => setCheckedModels(current => ({ ...current, [key]: !current[key] }))}
        />
        <span className="min-w-0 flex-1">
          {modelTitle(model)}
          {sleeping ? (
            <span
              className="flex items-center gap-1 text-[11px] text-[#B8C4E8]"
              data-testid="ai-menu-sleeping"
            >
              <MoonIcon />
              {model.state === 'waking' ? t('AIMenuWaking') : t('AIMenuSleeping')}
              <span className="text-[#8E968D]">· {t('AIMenuSleepingHint')}</span>
            </span>
          ) : (
            !queueable && (
              <span className="block text-[11px] text-[#A9B0A8]">{t('AIMenuNeedsSeries')}</span>
            )
          )}
        </span>
        <span className="shrink-0 text-[10px] text-[#8E968D]">{model.outputMode}</span>
        {sleeping ? (
          <button
            type="button"
            className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-[#3D5275] px-2 text-xs text-[#C9D8F2] hover:bg-white/10"
            onClick={() => {
              setIsOpen(false);
              void wakeModel(model, studyUID, selectedInfo?.section.modality ?? '', false);
            }}
            aria-label={`${t('AIMenuWake')} · ${t(model.modelName)}`}
            data-testid="ai-menu-wake"
          >
            <MoonIcon />
            {t('AIMenuWake')}
          </button>
        ) : (
          <button
            type="button"
            className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-[#454D4C] px-2 text-xs hover:bg-white/10"
            onClick={() => void chooseSeries(model, studyUID)}
            title={t('AIMenuChooseSeries')}
            aria-label={`${t('AIMenuChooseSeries')} · ${t(model.modelName)}`}
            data-testid="ai-menu-choose-series"
          >
            <img
              src={playerPlayIcon}
              alt=""
              className="w-4"
            />
            {t('AIMenuSeries')}
          </button>
        )}
      </li>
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
    const models = selectedInfo.runnable.filter(
      model => canQueueModel(model) && checkedModels[`${studyUID ?? ''}|${viewerModelKey(model)}`]
    );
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
          showAlert(t('AIMenuPacsFailed'), 'error');
          return;
        }
      }
      for (const model of models.filter(isSleepingModel)) {
        void wakeModel(model, studyUID, selectedInfo.section.modality, true);
      }
      for (const model of models.filter(item => !isSleepingModel(item))) {
        const outcome = await viewerResults.startManagedRun({
          model,
          modality: sectionRunModality(model, selectedInfo.section.modality),
          studyInstanceUID: studyUID,
        });
        if (outcome === 'fallback') {
          openRunFlow(model);
          return;
        }
      }
      setCheckedModels({});
      setIsOpen(false);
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
    void Promise.resolve()
      .then(() => inferenceRepository.GetInferenceAvailableModels({ includeSleeping: true }))
      .then(response => setSleepingModels((response?.data ?? []).filter(isSleepingModel)))
      .catch(() => setSleepingModels([]))
      .finally(() => setAutoRunReady(true));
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
    if (!studyUID || !autoRunReady || !viewerResults) {
      return;
    }
    // Wait for the user's access: before it loads, canRunManaged is false for
    // everyone and the upload would wrongly say models cannot be run here.
    if (viewerResults.accessResolved === false) {
      return;
    }
    // Wait for the exam's stored results: a model that already has one is not re-run.
    if (viewerResults.latestResultsStatus === 'loading') {
      return;
    }
    const sections = sectionInfo.filter(info => info.section.studyInstanceUID === studyUID);
    if (!sections.length) {
      return;
    }
    autoRunStudyRef.current = null;
    if (!viewerResults.canRunManaged) {
      showAlert(
        t('AutoRunUnavailable', { defaultValue: 'AI models cannot be run here.' }),
        'error'
      );
      return;
    }
    const seen = new Set<string>();
    const runs = sections.flatMap(info =>
      info.runnable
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
    if (!runs.length) {
      showAlert(
        t('AutoRunNoModel', { defaultValue: 'No AI model is available for this exam.' }),
        'info'
      );
      return;
    }
    showAlert(
      t('AutoRunStarted', {
        count: runs.length,
        defaultValue: 'Analysing the exam with {{count}} AI model(s)…',
      }),
      'info'
    );
    void (async () => {
      for (const { model, modality } of runs) {
        if (isSleepingModel(model)) {
          void wakeModel(model, studyUID, modality, true, true);
          continue;
        }
        try {
          await viewerResults.startManagedRun({
            model,
            modality: sectionRunModality(model, modality),
            studyInstanceUID: studyUID,
            openWhenReady: true,
            origin: 'upload-autorun',
          });
        } catch (error) {
          showAlert((error as { message?: string })?.message || String(error), 'error');
        }
      }
    })();
  });

  // Results study-service computes itself (echo SR measurements): not a
  // model of the menu, so they get their own "view" row in the exam's results.
  const studyServiceRows = (results: ViewerModelResult[]) =>
    results.map(result => (
      <li
        key={`study-service-${result.studyInstanceUID}-${result.modelName}`}
        className="flex items-center gap-2 rounded-lg bg-[#262C2E] px-3 py-2.5"
        data-testid="ai-model-study-service-result"
      >
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
          {result.modelName === ECHO_SR_MODEL_NAME
            ? t('StudyList:EchoSrTitle', { defaultValue: 'Echo measurements (SR)' })
            : result.modelName}
        </span>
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
      </li>
    ));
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
    const columns = visible.length + (hidden.length ? 1 : 0);
    return (
      <div className="relative">
        <div
          role="tablist"
          aria-label={t('AIMenuExamsLabel')}
          className="grid gap-1.5"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {visible.map(info => {
            const selected = info === selectedInfo;
            const modality = mainModality(info.section.modality);
            const done = info.withResult.length + info.studyService.length;
            return (
              <button
                key={info.key}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid="ai-menu-exam-chip"
                title={examShortName(info.section)}
                onClick={() => {
                  setSelectedExamKey(info.key);
                  setModelFilter('');
                  setShowMoreExams(false);
                }}
                className={`flex min-w-0 flex-col gap-1 rounded-lg border p-2 text-left ${
                  selected
                    ? 'border-[#C8F03C] bg-[#2E3530] shadow-[0_0_0_3px_rgba(200,240,60,0.12)]'
                    : 'border-[#343B3A] bg-[#181C1D] hover:border-[#4A5251]'
                }`}
              >
                <span className="flex items-center justify-between gap-1">
                  <span className={modalityBadgeClass(modality)}>{modality}</span>
                  {info.section.onPacs ? (
                    <span
                      className="flex items-center text-[#B8CCEA]"
                      title={t('AIMenuOnPacs')}
                      data-testid="ai-menu-exam-chip-pacs"
                    >
                      {pacsRetrievals.get(info.section.studyInstanceUID ?? '')?.phase ===
                      'retrieving' ? (
                        <Spinner size={9} />
                      ) : (
                        <CloudIcon />
                      )}
                    </span>
                  ) : info.running.length ? (
                    <span
                      className="flex items-center"
                      title={t('ViewerRunInProgress')}
                      data-testid="ai-menu-exam-chip-running"
                    >
                      <Spinner size={9} />
                    </span>
                  ) : done ? (
                    <span
                      className="text-[10px] font-bold text-[#7FD48B]"
                      data-testid="ai-menu-exam-chip-results"
                    >
                      {`✓${done}`}
                    </span>
                  ) : null}
                </span>
                <span className="whitespace-nowrap text-xs font-semibold">
                  {formatExamDate(info.section.date, language, false) || modality}
                </span>
                <span className="truncate text-[10px] text-[#A9B0A8]">
                  {info.section.description || '—'}
                </span>
              </button>
            );
          })}
          {hidden.length > 0 && (
            <button
              type="button"
              aria-expanded={showMoreExams}
              data-testid="ai-menu-exam-more"
              onClick={() => setShowMoreExams(open => !open)}
              className="flex min-w-0 flex-col items-center justify-center rounded-lg border border-[#343B3A] bg-[#181C1D] p-2 text-sm font-bold hover:border-[#4A5251]"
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
    return (
      <div
        className="mt-1.5 flex items-center gap-2"
        data-testid="ai-menu-exam-pacs"
      >
        <span className="text-[11px] text-[#B8CCEA]">
          {retrieving
            ? state && state.total
              ? t('PacsOnlyRetrievingCount', { done: state.completed, total: state.total })
              : t('PacsOnlyRetrieving')
            : failed
              ? t('AIMenuPacsFailed')
              : t('AIMenuOnPacs')}
        </span>
        {!retrieving && studyUID && (
          <button
            type="button"
            className="rounded bg-[#2B3B12] px-2 py-0.5 text-[11px] font-semibold text-[#C8F03C] hover:bg-[#35481A]"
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
    const studyUID = selectedInfo.section.studyInstanceUID;
    const runningOnly = selectedInfo.running.filter(
      model => !selectedInfo.withResult.includes(model)
    );
    const filter = modelFilter.trim().toLowerCase();
    const runnable = selectedInfo.runnable.filter(
      model =>
        !filter ||
        t(model.modelName).toLowerCase().includes(filter) ||
        model.modelName.toLowerCase().includes(filter)
    );
    const queueable = selectedInfo.runnable.filter(canQueueModel);
    const hasResults = selectedInfo.withResult.length + selectedInfo.studyService.length > 0;
    return (
      <>
        {runningOnly.length > 0 && (
          <>
            {sectionLabel(t('AIMenuSectionRunning'), 'ai-menu-section-running')}
            <ul className="flex flex-col gap-1">
              {runningOnly.map(model => renderRunningRow(model, studyUID))}
            </ul>
          </>
        )}
        {sectionLabel(t('AIMenuSectionResults'), 'ai-menu-section-results')}
        {hasResults ? (
          <ul className="flex flex-col gap-1">
            {studyServiceRows(selectedInfo.studyService)}
            {selectedInfo.withResult.map(model => renderResultRow(model, studyUID))}
          </ul>
        ) : (
          <p className="rounded-lg border border-dashed border-[#3A4140] px-3 py-2.5 text-xs text-[#A9B0A8]">
            {t('AIMenuNoResults')}
          </p>
        )}
        {sectionLabel(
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
                      queueable.forEach(model => {
                        next[`${studyUID ?? ''}|${viewerModelKey(model)}`] = true;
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
        {selectedInfo.runnable.length ? (
          <ul className="flex flex-col gap-0.5">
            {runnable.map(model => renderRunnableRow(model, studyUID))}
          </ul>
        ) : (
          <p className="px-3 py-2 text-xs text-[#A9B0A8]">{t('AIMenuAllRun')}</p>
        )}
      </>
    );
  };

  const checkedCount = selectedInfo
    ? selectedInfo.runnable.filter(
        model =>
          canQueueModel(model) &&
          checkedModels[`${selectedInfo.section.studyInstanceUID ?? ''}|${viewerModelKey(model)}`]
      ).length
    : 0;

  // add segmentation
  const addSegmentation = async data => {
    try {
      if (!data?.segmentation) {
        throw new Error('No segmentation data available');
      }
      console.log('==data==', data);

      // Decompress start time
      const decompressStartTime = performance.now();
      // Convert base64 directly to binary array
      const binaryString = atob(data.segmentation.labelmap);
      // Decompress end time
      const decodedData = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        decodedData[i] = binaryString.charCodeAt(i);
      }
      // Create a 3D array from the binary data
      const [depth, height, width] = data.segmentation.dimensions;
      const totalSize = depth * height * width;
      // Pre-allocate arrays for better performance
      const labelmap = new Array(depth);
      for (let z = 0; z < depth; z++) {
        labelmap[z] = new Array(height);
        for (let y = 0; y < height; y++) {
          labelmap[z][y] = new Array(width);
        }
      }
      // Fill the arrays in a single pass
      for (let i = 0; i < totalSize; i++) {
        const z = Math.floor(i / (width * height));
        const remainder = i % (width * height);
        const y = Math.floor(remainder / width);
        const x = remainder % width;
        labelmap[z][y][x] = decodedData[i];
      }

      // Decoding end time
      const decompressEndTime = performance.now();
      console.log(`Decoding time: ${(decompressEndTime - decompressStartTime).toFixed(2)}ms`);

      // Segmentation start time
      const segmentationStartTime = performance.now();
      const segmentationId = await addSegmentationFromLabelmap({
        servicesManager,
        labelmap,
        segmentationLabel: data.segmentation.label,
        segmentations: data.segmentation.segments,
      });

      console.log('segmentation id:', segmentationId);

      const segmentationEndTime = performance.now();
      console.log(
        `Segmentation processing time: ${(segmentationEndTime - segmentationStartTime).toFixed(2)}ms`
      );

      // Handle measurements if they exist
      if (data.measurements && data.measurements.length > 0) {
        // TODO: Process measurements when implemented
        console.log('Measurements received:', data.measurements);
      }

      showAlert('Successfully applied prediction annotations.', 'success');
    } catch (error) {
      console.error('Error occurred while adding segmentation', error);
      showAlert('Error occurred while adding segmentation', 'error');
    }
  };

  return (
    <div className="relative flex w-full">
      <button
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
            className="absolute z-50 flex flex-col rounded-2xl border border-[#383F3E] bg-[#1E2224] text-sm text-[#F2F4F1] shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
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
                        t('AIMenuResultsCount', { count: resultsTotal }),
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
              {selectedInfo && !selectedInfo.section.onPacs && (
                <UploadExamType
                  studyInstanceUID={selectedInfo.section.studyInstanceUID}
                  modality={mainModality(selectedInfo.section.modality)}
                />
              )}
            </div>
            <div
              className="min-h-0 flex-1 overflow-y-auto border-t border-[#2E3434] px-2.5 pb-2"
              data-testid="ai-menu-scroll"
            >
              {selectedInfo ? renderSelectedExam() : null}
              {renderUnlistedStudyServiceResults()}
              {menuSections.length ? null : (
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
      {openJSONOutputModeModal && (
        <JSONOutputModeModal
          isOpen={openJSONOutputModeModal}
          onClose={() => {
            setOpenJSONOutputModeModal(false);
          }}
          data={outputModeData as PredictInferenceModelJSONResponse}
          reportRef={predictionReportRef}
          title={outputModeTitle}
          loading={isLoading}
          selectedInferenceModel={selectedInferenceModel}
        />
      )}
      {openWebappOutputModeModal && (
        <WebappOutputModeModal
          isOpen={openWebappOutputModeModal}
          onClose={() => {
            setOpenWebappOutputModeModal(false);
          }}
          data={outputModeData as PredictInferenceModelWebappResponse}
          reportRef={predictionReportRef}
          containerName={containerName}
          title={outputModeTitle}
          loading={isLoading}
          selectedInferenceModel={selectedInferenceModel}
        />
      )}
      {openHTMLOutputModeModal && (
        <HTMLOutputModeModal
          isOpen={openHTMLOutputModeModal}
          onClose={() => {
            setOpenHTMLOutputModeModal(false);
          }}
          data={outputModeData as PredictInferenceModelHTMLResponse}
          reportRef={predictionReportRef}
          modelName={selectedInferenceModel?.modelName}
          modelVersion={selectedInferenceModel?.version}
          outputMode={selectedInferenceModel?.outputMode}
          seriesInstanceUIDs={sortedSeriesInstanceUIDs}
          title={outputModeTitle}
          loading={isLoading}
          selectedInferenceModel={selectedInferenceModel}
        />
      )}
      {openPDFOutputModeModal && (
        <PDFOutputModeModal
          isOpen={openPDFOutputModeModal}
          onClose={() => {
            setOpenPDFOutputModeModal(false);
          }}
          data={outputModeData as PredictInferenceModelPDFResponse}
          reportRef={predictionReportRef}
          modelName={selectedInferenceModel?.modelName}
          modelVersion={selectedInferenceModel?.version}
          seriesInstanceUIDs={sortedSeriesInstanceUIDs}
          title={outputModeTitle}
          loading={isLoading}
          selectedInferenceModel={selectedInferenceModel}
        />
      )}
      {openSelectSeriesModal && (
        <SelectSeriesModal
          isOpen={openSelectSeriesModal}
          onClose={() => {
            setOpenSelectSeriesModal(false);
          }}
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
        />
      )}
    </div>
  );
};

export default AIModelButton;
