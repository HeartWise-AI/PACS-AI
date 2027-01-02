import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { chatLanguageFor } from '@pacs-ai/extension-core/src/service/appLanguage';
import { formatViewerDate, formatViewerDay } from '@pacs-ai/extension-core/src/utils/viewerDate';
import { StoreFileButton } from '@pacs-ai/ui';
import { runChoiceEnabled } from '@pacs-ai/extension-core/src/runChoice/flag';
import { useWriteToStudy } from '../writeToStudy/useWriteToStudy';
import {
  decodeReportBytes,
  decodeReportHTML,
  pdfBlob,
  HTML_REPORT_IFRAME_SANDBOX,
} from '../htmlReport';
import { ModelResultRenderer } from '../studyProcessing/modelResults/ModelResultRenderer';
import {
  initialModelExecutionResultQueryState,
  type ModelExecutionResultQueryState,
} from '../studyProcessing/executionResultQuery';
import { useModelExecutionResultViewer } from '../studyProcessing/useModelExecutionResultViewer';
import {
  getModelExecutionResultFailurePresentation,
  isEmptyModelExecutionResult,
} from '../studyProcessing/modelExecutionResultPresentation';
import type { ViewerResultsRepository } from './viewerResultsRepository';
import { loadReportWithRetry } from './reportRetry';
import { otherRunPhaseOfExecutionResult } from '@pacs-ai/extension-core/src/procedurePhases/resultRunPhase';
import ViewerModelResultFeedback from './ViewerModelResultFeedback';
import {
  isProvisional,
  provisionalSeriesCounts,
  provisionalText,
  provisionalWord,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import ViewerRunLabels from './ViewerRunLabels';
import ViewerRunChoice from './ViewerRunChoice';
import { useStoredJobResult } from './useStoredJobResult';
import { MEASURED_FIRST_MODELS, STRUCTURED_REPORT_MODELS } from './useStudyMeasuredValues';
import { EchoSrCompactSummary } from '../studyProcessing/modelResults/EchoSrResult';
import { ECHO_PRIME_MODEL_NAME } from '../studyProcessing/modelResults/echoPrimeContract';
import { isMeasuredUnread } from '../studyProcessing/modelResults/EchoPrimeResult';
import { ECHO_ALIGN_MODEL_NAMES } from '../studyProcessing/modelResults/echoAlignContract';
import {
  ECHO_SR_MODEL_NAME,
  ECHO_SR_NOT_READ,
  parseEchoSrResultPayload,
} from '../studyProcessing/modelResults/echoSrContract';
import {
  DEEP_CORO_SYNTAX_MODEL_NAME,
  readDeepCoroSyntaxCall,
} from '../studyProcessing/modelResults/deepCoroSyntaxContract';
import {
  bestRunWithLabel,
  isChosenRun,
  collectRunLabels,
  describeResultRun,
  formatRunDateTime,
  isPhasePlannedRun,
  isSameResultRun,
  runHasLabel,
  sameRunLabel,
  viewerResultKey,
  type ResultRunTrigger,
} from './viewerResultsModel';
import {
  describeInputSelection,
  parseInputSelection,
  type InputCheck,
  type InputSelection,
} from './inputSelection';
import {
  DIAGNOSTIC_PHASE,
  isDiagnosticResult,
  resultPhase,
  type ResultPhaseTab,
} from './procedurePhases';
import {
  MissingPhaseLine,
  PhasePanel,
  PhaseReportNotice,
  phaseTabId,
  ResultPhaseTabs,
  usePhaseLabel,
} from './ViewerResultPhases';
import type {
  OlderRuns,
  ResultInput,
  ResultSeriesScope,
  SelectedView,
  ViewerModelResult,
} from './types';

export interface ViewerModelResultDrawerProps {
  result: ViewerModelResult;
  // Which series the run used; absent or null when it is not known.
  seriesScope?: ResultSeriesScope | null;
  // The series, study date and acquisition time the result was computed
  // from, shown first; null when the viewer cannot describe it.
  input?: ResultInput | null;
  // The model's completed runs for the study, newest first, `result` among
  // them. With more than one the drawer offers to switch between them.
  runs?: ViewerModelResult[];
  // Set when `runs` may leave out runs of the model; null when they are all there.
  olderRuns?: OlderRuns | null;
  onSelectRun?: (run: ViewerModelResult) => void;
  // One tab per procedure phase of the model (diagnostic, post-PCI), `result` being the one of
  // its own phase. Absent or empty when the model has one phase: the drawer is then as before.
  phases?: ResultPhaseTab[];
  // The user changed a label or a choice, and the exam is being read again.
  isExamReadAgain?: boolean;
  onSelectPhase?: (result: ViewerModelResult) => void;
  // Whether the user may add and remove run labels (models.use); the backend
  // also checks access to the run's model.
  canEditLabels?: boolean;
  // Called with a run's labels after the user changed them.
  onRunLabelsChanged?: (run: ViewerModelResult, labels: string[]) => void;
  // Called once the user chose a run as the best result, or undid it.
  onRunChoiceChanged?: (run: ViewerModelResult) => Promise<void> | void;
  repository: ViewerResultsRepository;
  onClose: () => void;
  onMinimize: () => void;
  onSelectView: (view: SelectedView) => boolean;
  // The study's echo-sr-measurements result, when it has one: its measured
  // values are shown first in the PanEcho and EchoPrime drawers.
  measuredResult?: ViewerModelResult | null;
  // Whether the results of the study were read: without it, a missing SR result is not "no SR".
  measuredListStatus?: 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';
  // DICOM PatientSex of the open study ('M' / 'F'), for sex-specific cut-offs in the
  // structured echo report; null when unknown (the sex stored in the result is used).
  patientSex?: string | null;
}

// Shown with their structured template, even when the model can render an HTML report: the
// template interleaves the measured SR values, which the model's HTML report cannot load.
const STRUCTURED_FIRST_MODELS = new Set(['PanEcho', ...ECHO_ALIGN_MODEL_NAMES]);

// The drawer title: study-service results get a readable name.
export function viewerResultTitle(
  modelName: string,
  t: (key: string, options: { defaultValue: string }) => string
): string {
  return modelName === ECHO_SR_MODEL_NAME
    ? t('StudyList:EchoSrTitle', { defaultValue: 'Echo measurements (SR)' })
    : modelName;
}

type ReportState =
  | { status: 'loading' }
  | { status: 'ready'; html: string }
  | { status: 'pdf'; url: string; key: string }
  | { status: 'error' }
  | { status: 'none' };

const TRIGGER_LABELS: Record<string, { key: string; defaultValue: string }> = {
  AUTO: { key: 'ViewerResultTriggerAuto', defaultValue: 'Automatic' },
  MANUAL_REPROCESS: { key: 'ViewerResultTriggerManual', defaultValue: 'Manual reprocess' },
  VIEWER_REQUEST: { key: 'ViewerResultTriggerViewer', defaultValue: 'Run from viewer' },
  LEGACY_IMPORT: { key: 'ViewerResultTriggerLegacy', defaultValue: 'Imported' },
};

const LEGACY_TRIGGER_LABEL = {
  key: 'ViewerResultTriggerAutoLegacy',
  defaultValue: 'Automatic (legacy)',
};

const RUN_TRIGGER_LABELS: Record<ResultRunTrigger, { key: string; defaultValue: string }> = {
  auto: { key: 'ViewerRunTriggerAuto', defaultValue: 'Auto' },
  viewer: { key: 'ViewerRunTriggerViewer', defaultValue: 'Viewer rerun' },
  manual: { key: 'ViewerRunTriggerManual', defaultValue: 'Reprocess' },
  imported: { key: 'ViewerRunTriggerImported', defaultValue: 'Imported' },
  legacy: { key: 'ViewerRunTriggerLegacy', defaultValue: 'Auto (legacy)' },
  planned: { key: 'ViewerRunTriggerPlanned', defaultValue: 'Auto · planned phase' },
};

const PLANNED_TRIGGER_LABEL = {
  key: 'ViewerResultTriggerPlanned',
  defaultValue: 'Automatic · planned phase',
};

// Why the input check left series out, in the order the drawer lists them.
const LEFT_OUT_REASONS: Array<[InputCheck, { key: string; defaultValue: string }]> = [
  ['modalities', { key: 'ViewerInputReasonModality', defaultValue: 'wrong modality' }],
  ['minFrames', { key: 'ViewerInputReasonFrames', defaultValue: 'too few images' }],
  ['requiredViews', { key: 'ViewerInputReasonView', defaultValue: 'view not used by the model' }],
  ['viewUnknown', { key: 'ViewerInputReasonViewUnknown', defaultValue: 'view not determined' }],
  ['minViewConfidence', { key: 'ViewerInputReasonConfidence', defaultValue: 'uncertain view' }],
  ['excludeStatuses', { key: 'ViewerInputReasonStatus', defaultValue: 'PCI or post-PCI run' }],
  ['other', { key: 'ViewerInputReasonOther', defaultValue: 'input check not passed' }],
];

// What the drawer knows of the series a run sent to its model.
type InputRecord =
  // Its views are recorded instead, or its input is not image series.
  | { status: 'not_needed' }
  | { status: 'loading' }
  | { status: 'known'; selection: InputSelection }
  // The stored result has no such record, or could not be read.
  | { status: 'missing' }
  | { status: 'unavailable' };

// Whether the list a run was dispatched with is all the viewer has on it: more
// than one series (a completed run used the only one it was given), and no
// recorded views. A count of video clips does not tell which series they are of.
function onlyDispatchIsKnown(run: ViewerModelResult): boolean {
  return (
    run.modelName !== ECHO_SR_MODEL_NAME &&
    !run.selectedViews?.length &&
    run.dispatchSeriesInstanceUIDs?.length !== 1
  );
}

function canLoadReport(result: ViewerModelResult): boolean {
  return (
    result.reportAvailable &&
    !STRUCTURED_FIRST_MODELS.has(result.modelName) &&
    // An execution is a diagnostic run's: another phase has the report of its job, or none.
    ((isDiagnosticResult(result) && !!(result.runId && result.executionId)) ||
      !!result.studyServiceJobId)
  );
}

function RegisteredPdfWrite({
  result,
  provisional = false,
}: {
  result: ViewerModelResult;
  // A provisional report is never archived in the PACS: the button says why.
  provisional?: boolean;
}) {
  const { studyInstanceUID, runId, executionId } = result;
  const write = useWriteToStudy(studyInstanceUID);
  if (!runId?.trim() || !executionId?.trim() || !studyInstanceUID.trim()) return null;
  return (
    <StoreFileButton
      target={{ studyInstanceUID, runId, executionId }}
      {...write}
      {...(provisional ? { blockedBy: 'provisional' as const } : {})}
    />
  );
}

// One quiet line under the tabs, or the title: why the exam has no post-PCI report.
function PhaseMissingNote({
  style,
  ...props
}: React.ComponentProps<typeof MissingPhaseLine> & { style?: React.CSSProperties }) {
  const line = MissingPhaseLine(props);
  return (
    line && (
      <div
        className="border-b border-white/10 px-5 py-2"
        style={style}
      >
        {line}
      </div>
    )
  );
}

interface KeptPlace {
  shownRef: (element: HTMLDivElement | null) => void;
  size: { width: number; height: number } | null;
}

/**
 * The place of a control that is taken away while `isAwaited`: the size it had when it was last
 * shown for `key`, and null when it was not shown just before, or is shown.
 */
function useKeptPlace(key: string, isAwaited: boolean): KeptPlace {
  const placeRef = useRef<{ key: string; width: number; height: number } | null>(null);
  const elementRef = useRef<HTMLDivElement | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const shownRef = useCallback(
    (element: HTMLDivElement | null) => {
      observerRef.current?.disconnect();
      elementRef.current = element;
      if (!element) {
        return;
      }
      const measure = () => {
        const { width, height } = element.getBoundingClientRect();
        placeRef.current = { key, width, height };
      };
      measure();
      if (typeof ResizeObserver !== 'undefined') {
        observerRef.current = new ResizeObserver(measure);
        observerRef.current.observe(element);
      }
    },
    [key]
  );
  useEffect(() => {
    if (!isAwaited && !elementRef.current) {
      placeRef.current = null;
    }
  });
  const place = isAwaited && placeRef.current?.key === key ? placeRef.current : null;
  return { shownRef, size: place && { width: place.width, height: place.height } };
}

// What the drawer last showed of the phase of a run, and the number of the check it rests on.
interface PhaseStanding {
  key: string;
  check: number | undefined;
  shown: 'loading' | 'marked' | 'confirmed';
}

export function ViewerModelResultDrawer({
  result,
  seriesScope = null,
  input = null,
  runs = [],
  olderRuns = null,
  onSelectRun,
  phases: listedPhases = [],
  isExamReadAgain = false,
  onSelectPhase,
  canEditLabels = false,
  onRunLabelsChanged,
  onRunChoiceChanged,
  repository,
  onClose,
  onMinimize,
  onSelectView,
  measuredResult = null,
  measuredListStatus = 'ready',
  patientSex = null,
}: ViewerModelResultDrawerProps) {
  const { t, i18n } = useTranslation('AIModelButton');
  // The report is drawn by the model, in the language of the interface.
  const reportLanguage = chatLanguageFor(i18n.language);
  // The run and execution identify what is shown: a result first opened from
  // its run ids and then replaced by the listed one is not loaded twice.
  // A result of another procedure phase is its own: never keyed by an execution, which a
  // diagnostic result could share.
  const resultKey =
    result.runId && result.executionId && isDiagnosticResult(result)
      ? JSON.stringify([result.studyInstanceUID, result.runId, result.executionId])
      : viewerResultKey(result);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const [keyedReport, setKeyedReport] = useState<{ key: string; report: ReportState } | null>(null);
  // Right after a switch of run the state is still the previous run's report: never shown.
  const loadedReport: ReportState =
    keyedReport?.key === resultKey
      ? keyedReport.report
      : { status: canLoadReport(result) ? 'loading' : 'none' };
  // Incremented by the Retry button to request the report again.
  const [reportAttempt, setReportAttempt] = useState(0);
  const structured = useModelExecutionResultViewer(resultKey);
  // The report of another procedure phase is read from its job, not from an execution.
  const hasExecution = isDiagnosticResult(result) && !!(result.runId && result.executionId);
  // Right after a switch of run the state is still the previous run's: as for the report and the
  // job result, it then reads as loading.
  const { selection: storedSelection } = structured.state;
  // How the run was shown before the exam is read again: kept until that has ended, so that no
  // line of the drawer comes or goes meanwhile. Null for a run opened since.
  const standingRef = useRef<PhaseStanding | null>(null);
  const standing =
    isExamReadAgain && standingRef.current?.key === resultKey ? standingRef.current : null;
  // The stored result says the phase of a run that the exam does not list. It is read for that once
  // the exam has been read, and again after each change: one of before does not say the phase now.
  const phaseCheck = !hasExecution
    ? undefined
    : isExamReadAgain
      ? standing?.check
      : result.phaseUnconfirmed;
  const structuredKey = JSON.stringify([resultKey, phaseCheck ?? null]);
  const [requestedStructuredKey, setRequestedStructuredKey] = useState<string | null>(null);
  const structuredState: ModelExecutionResultQueryState =
    storedSelection &&
    (storedSelection.executionId !== result.executionId ||
      (phaseCheck !== undefined && requestedStructuredKey !== structuredKey))
      ? { ...initialModelExecutionResultQueryState, status: hasExecution ? 'loading' : 'idle' }
      : structured.state;
  // A run listed as diagnostic whose stored result says another phase (reclassified after it
  // ran): shown with that phase's warning, and without what is the diagnostic report's alone
  // (vote, write to the study).
  // One asked for before the exam listed the run says no more than that list does.
  const revealedPhase =
    hasExecution && structuredState.status === 'ready' && requestedStructuredKey === structuredKey
      ? otherRunPhaseOfExecutionResult(structuredState.result)
      : null;
  // The exam does not say of which phase the run is, and the stored result has not said it (yet):
  // the run is not shown as a diagnostic one.
  const isPhaseUnconfirmed =
    result.phaseUnconfirmed !== undefined &&
    (isExamReadAgain ||
      // "unknown": what is stored of the run contradicts itself.
      !(hasExecution && structuredState.status === 'ready' && revealedPhase !== 'unknown'));
  // Nothing is said of it while an answer may still come: after a change the drawer stays as it is
  // until the exam has been read again, and a run just opened reads as loading.
  const isPhaseLoading =
    isPhaseUnconfirmed &&
    (isExamReadAgain
      ? !standing || standing.shown === 'loading'
      : hasExecution &&
        (structuredState.status === 'idle' || structuredState.status === 'loading'));
  const isPhaseMarked =
    isPhaseUnconfirmed && (isExamReadAgain ? standing?.shown === 'marked' : !isPhaseLoading);
  // The controls that rest on the phase are taken away meanwhile, with the dialogs they opened. An
  // empty place of the same size is left, so that nothing around it moves.
  const isPhaseAwaited = isPhaseUnconfirmed && !isPhaseMarked;
  const ratingPlace = useKeptPlace(resultKey, isPhaseAwaited);
  const writePlace = useKeptPlace(resultKey, isPhaseAwaited);
  const tabsPlace = useKeptPlace(result.modelName, isPhaseAwaited);
  useEffect(() => {
    if (!isExamReadAgain) {
      standingRef.current = {
        key: resultKey,
        check: phaseCheck,
        shown: isPhaseLoading ? 'loading' : isPhaseMarked ? 'marked' : 'confirmed',
      };
    }
  }, [isExamReadAgain, resultKey, phaseCheck, isPhaseLoading, isPhaseMarked]);
  const phases = isPhaseMarked ? [] : listedPhases;
  // The text that names a phase keeps its place too, out of sight.
  const phaseStyle = isPhaseAwaited ? { visibility: 'hidden' as const } : undefined;
  const phaseResult = useMemo(
    () => (revealedPhase ? { ...result, runPhase: revealedPhase } : result),
    [result, revealedPhase]
  );
  // The series sent to the model are only recorded in the stored result, so it
  // is also loaded beside a report, unless the run recorded its views, be it none.
  const needsInputRecord = result.modelName !== ECHO_SR_MODEL_NAME && !result.selectedViews;
  // The model's page of a DeepCORO-SYNTAX result from before 6.2.0 can call a flagged score low
  // ("22.9 (Low)"), and that of 6.2.x prints the model's own sum and cut-offs beside the score.
  // The stored result tells: such a page gives way to the result card, and no page is shown before
  // that is known. Nor is the page of a version this viewer does not know.
  const isSyntax = result.modelName === DEEP_CORO_SYNTAX_MODEL_NAME;
  const checksSyntaxCall = isSyntax && canLoadReport(result);
  const usesMeasured = MEASURED_FIRST_MODELS.has(result.modelName);
  const showsMeasured =
    usesMeasured && !!measuredResult && measuredResult.studyInstanceUID === result.studyInstanceUID;
  // Without an SR result of the study: it has none only when the list of its results was read.
  const awaitsList =
    usesMeasured &&
    !measuredResult &&
    (measuredListStatus === 'loading' || measuredListStatus === 'idle');
  const isListUnread = usesMeasured && !measuredResult && measuredListStatus !== 'ready';
  const measuredJob = useStoredJobResult(repository, measuredResult, showsMeasured);
  const measuredPayload =
    measuredJob.status === 'ready' ? parseEchoSrResultPayload(measuredJob.result.result) : null;
  // An echo report rests on the SR values of the study: it waits for them, and says when they
  // could not be loaded or read.
  const awaitsMeasured =
    awaitsList ||
    (showsMeasured &&
      (measuredJob.status === 'loading' ||
        (measuredJob.status === 'idle' && !!measuredResult?.studyServiceJobId)));
  const reportMeasured =
    measuredPayload ?? (showsMeasured || isListUnread ? ECHO_SR_NOT_READ : null);

  // The model's own page of an EchoPrime result calls findings normal, whatever the measured values:
  // it waits for them, and gives way to the result card when they were not read.
  const checksMeasured = result.modelName === ECHO_PRIME_MODEL_NAME && canLoadReport(result);
  const isPageWithheld = checksMeasured && !awaitsMeasured && isMeasuredUnread(reportMeasured);

  const reportFailed = loadedReport.status === 'none' || loadedReport.status === 'error';
  // A study-service job without an api-pacs run: its stored JSON comes from
  // the job-result endpoint, shown once the report is known to be unavailable.
  const isJobOnly = !hasExecution && !!result.studyServiceJobId;
  // The stored result is what is shown when the report fails: one that could
  // not be loaded is asked for again then, and by Retry.
  const storedResultReload = `${reportAttempt}:${loadedReport.status === 'error'}`;
  const jobResult = useStoredJobResult(
    repository,
    result,
    isJobOnly && (reportFailed || needsInputRecord || checksSyntaxCall || isPageWithheld),
    storedResultReload
  );
  const stored = hasExecution ? structuredState : jobResult;
  // The result was made while its exam was still arriving: said by the list it was opened from,
  // or by its stored result (the one of its execution, or of its job). Either is enough, and the numbers are those of the one that says it.
  const provisionalOf =
    (isProvisional(result) && result) ||
    (stored.status === 'ready' && isProvisional(stored.result) && stored.result) ||
    null;
  const provisionalLine = provisionalText(t, provisionalOf);
  // "2 of 6 series" for a provisional run whose numbers can be shown; null otherwise.
  const provisionalSeriesText = (run: Parameters<typeof provisionalSeriesCounts>[0]) => {
    const counts = provisionalSeriesCounts(run);
    return counts
      ? t('ViewerResultSeriesSubset', {
          used: counts.seriesRead,
          total: counts.seriesAnnounced,
          defaultValue: `${counts.seriesRead} of ${counts.seriesAnnounced} series`,
        })
      : null;
  };
  const syntaxReading =
    checksSyntaxCall && stored.status === 'ready'
      ? readDeepCoroSyntaxCall(stored.result?.result, result.modelVersion)
      : undefined;
  const syntaxPage = (): ReportState => {
    if (stored.status === 'ready') {
      // Null: read, and nothing in it contradicts the page.
      return syntaxReading === null ? loadedReport : { status: 'none' };
    }
    if (stored.status === 'error' || stored.status === 'unavailable') {
      // Whether the page is right is not known: the error is shown, never the page.
      return { status: hasExecution ? 'none' : 'error' };
    }
    return reportFailed ? loadedReport : { status: 'loading' };
  };
  const echoPage = (): ReportState => {
    if (reportFailed) {
      return loadedReport;
    }
    return { status: awaitsMeasured ? 'loading' : 'none' };
  };
  const report = checksSyntaxCall
    ? syntaxPage()
    : checksMeasured && (awaitsMeasured || isPageWithheld)
      ? echoPage()
      : loadedReport;
  // The page of a 6.2.x result that was read stays one click away, under the card.
  const showsModelPage = syntaxReading?.kind === 'scaled';
  const showStructured = report.status === 'none' || (report.status === 'error' && hasExecution);
  const loadsStructured =
    showStructured || needsInputRecord || checksSyntaxCall || phaseCheck !== undefined;
  const showsJobResult = isJobOnly && (report.status === 'none' || report.status === 'error');
  // A stored result that is empty ({} or []) has no details to show. The card of DeepCORO-SYNTAX
  // says that it could not be read, and an echo report that it is not assessed.
  const hasDetails = (stored: unknown) =>
    isSyntax || usesMeasured || !isEmptyModelExecutionResult(stored);
  // Without a report the stored result is all there is: when it could not be read, that is said, and
  // not that the run has no details.
  const jobResultFailed = isJobOnly && report.status === 'none' && jobResult.status === 'error';
  const jobResultShown = jobResult.status === 'ready' && hasDetails(jobResult.result.result);

  // Procedure phases: tabs when the model has several, and the phase in the title.
  const phase = resultPhase(result);
  const phaseName = usePhaseLabel();
  const phaseUnconfirmedText = t('ViewerPhaseUnconfirmed', {
    defaultValue: 'Phase not confirmed',
  });
  // One tab alone: the phase of an exam without a diagnostic report.
  const hasPhaseTabs = phases.length > 1 || (phases.length === 1 && phase !== DIAGNOSTIC_PHASE);
  // Set when a tab opens another phase: the focus then stays on the tabs.
  const phaseSwitchRef = useRef(false);
  const selectPhase = (tab: ResultPhaseTab) => {
    phaseSwitchRef.current = true;
    onSelectPhase?.(tab.result);
  };

  useEffect(() => {
    if (phaseSwitchRef.current) {
      phaseSwitchRef.current = false;
      document.getElementById(phaseTabId(phase))?.focus();
      return;
    }
    closeButtonRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultKey]);

  useEffect(() => {
    const setReport = (report: ReportState) => setKeyedReport({ key: resultKey, report });
    if (!canLoadReport(result)) {
      setReport({ status: 'none' });
      return;
    }

    let cancelled = false;
    let pdfUrl: string | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    setReport({ status: 'loading' });
    // Network errors and 5xx are retried (1 s, 2 s, 4 s) before the drawer
    // falls back to the stored result.
    loadReportWithRetry(() => repository.loadReport(result, reportLanguage), {
      wait: ms =>
        new Promise<void>(resolve => {
          retryTimer = setTimeout(resolve, ms);
        }),
      isCancelled: () => cancelled,
    })
      .then(loaded => {
        if (cancelled) return;
        // The report API labels both formats as HTML. Only a registered PDF
        // can be sent by the gateway to the study's PACS.
        const bytes = decodeReportBytes(loaded.htmlBase64);
        if (new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-') {
          pdfUrl = URL.createObjectURL(pdfBlob(bytes));
          setReport({ status: 'pdf', url: pdfUrl, key: resultKey });
        } else {
          setReport({ status: 'ready', html: decodeReportHTML(bytes) });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setReport({ status: 'error' });
        }
      });
    return () => {
      cancelled = true;
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer);
      }
    };
    // The key captures every field the request depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repository, resultKey, reportAttempt, reportLanguage]);

  const retryReport = () => {
    // The button that was used leaves with the failure.
    closeButtonRef.current?.focus();
    setReportAttempt(attempt => attempt + 1);
  };

  const { open: openStructured } = structured;
  const openedStructuredRef = useRef<string | null>(null);
  const openedResultKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!loadsStructured) {
      openedStructuredRef.current = null;
      openedResultKeyRef.current = null;
      setRequestedStructuredKey(null);
      return;
    }
    if (structuredState.status === 'loading' || structuredState.status === 'ready') {
      if (openedStructuredRef.current === structuredKey) {
        return;
      }
      if (phaseCheck === undefined && openedResultKeyRef.current === resultKey) {
        // The exam lists the run now: what is stored of it is the same, but the phase it said is
        // forgotten. Should the run drop out again, it is read again.
        openedStructuredRef.current = structuredKey;
        setRequestedStructuredKey(null);
        return;
      }
    }
    openedStructuredRef.current = structuredKey;
    openedResultKeyRef.current = resultKey;
    setRequestedStructuredKey(structuredKey);
    if (hasExecution && result.runId && result.executionId) {
      openStructured({
        studyInstanceUID: result.studyInstanceUID,
        runId: result.runId,
        executionId: result.executionId,
        modelName: result.modelName,
        modelVersion: result.modelVersion,
        status: 'completed',
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadsStructured, structuredKey, openStructured, storedResultReload]);

  // A null trigger means study-service ran the model without an api-pacs run.
  // The job of another procedure phase has none either: it ran automatically, and is not old.
  const trigger = result.trigger
    ? TRIGGER_LABELS[result.trigger]
    : !isDiagnosticResult(result)
      ? TRIGGER_LABELS.AUTO
      : isPhasePlannedRun(result)
        ? PLANNED_TRIGGER_LABEL
        : LEGACY_TRIGGER_LABEL;
  // The phase of a run the user declared, said with the run: it was not read from the images.
  const declaredPlan = result.phasePlan?.declared ? result.phasePlan : null;
  const selectedViews = useMemo(() => result.selectedViews, [result.selectedViews]);
  // Series number of each input series the viewer can describe, so a selected-view chip reads
  // "Series 12 · Right Coronary" like the model report, not only its position in the list.
  const seriesNumbers = useMemo(() => {
    const numbers = new Map<string, string>();
    [...(seriesScope?.series ?? []), ...(input?.series ?? [])].forEach(series => {
      if (series.seriesInstanceUID && series.seriesNumber) {
        numbers.set(series.seriesInstanceUID, series.seriesNumber);
      }
    });
    return numbers;
  }, [seriesScope, input]);

  const readRecord = useMemo((): InputRecord => {
    if (!needsInputRecord) {
      return { status: 'not_needed' };
    }
    const read = (stored: unknown): InputRecord => {
      const selection = parseInputSelection(stored, result.dispatchSeriesInstanceUIDs);
      return selection ? { status: 'known', selection } : { status: 'missing' };
    };
    if (hasExecution) {
      return structuredState.status === 'ready'
        ? read(structuredState.result?.result)
        : { status: structuredState.status === 'error' ? 'unavailable' : 'loading' };
    }
    if (!isJobOnly) {
      return { status: 'missing' };
    }
    switch (jobResult.status) {
      case 'ready':
        return read(jobResult.result.result);
      case 'unavailable':
      case 'error':
        return { status: 'unavailable' };
      default:
        return { status: 'loading' };
    }
  }, [needsInputRecord, hasExecution, isJobOnly, result, structuredState, jobResult]);
  // The input of a run does not change: while its stored result is read again, be it as a run of
  // another phase, what was read of it before stays.
  const recordKey = result.studyServiceJobId ?? resultKey;
  const lastRecordRef = useRef<{ key: string; record: InputRecord } | null>(null);
  const inputRecord =
    readRecord.status === 'loading' && lastRecordRef.current?.key === recordKey
      ? lastRecordRef.current.record
      : readRecord;
  useEffect(() => {
    lastRecordRef.current = { key: recordKey, record: inputRecord };
  }, [recordKey, inputRecord]);
  const inputSelection = inputRecord.status === 'known' ? inputRecord.selection : null;
  const usedInput = useMemo(
    () =>
      inputSelection &&
      describeInputSelection(
        inputSelection,
        result.dispatchSeriesInstanceUIDs,
        input?.series ?? []
      ),
    [inputSelection, result, input]
  );

  // Only a list of dispatched series: never shown as the series used.
  const submitted = (series: string) =>
    t('ViewerResultSeriesSubmitted', { series, defaultValue: `Submitted: ${series}` });
  // The scope of what was used, once the record tells it.
  const shownScope: ResultSeriesScope | null =
    seriesScope && inputSelection && usedInput
      ? (() => {
          const series = usedInput.series.map(item => ({
            ...item,
            seriesInstanceUID: item.seriesInstanceUID ?? '',
          }));
          const { used } = inputSelection;
          // Of the series submitted, as in the input line; of the study when all
          // of those were used. An automatic run lists none, and the study may
          // have more series now than when it ran.
          const inStudy =
            seriesScope.kind === 'subset'
              ? seriesScope.total
              : input?.source === 'all'
                ? input.seriesCount
                : 0;
          const total =
            used === usedInput.total ? Math.max(usedInput.total, inStudy) : usedInput.total;
          if (used < total) {
            return { kind: 'subset', used, total, series };
          }
          return seriesScope.kind === 'count'
            ? { kind: 'count', used, series }
            : { ...seriesScope, series };
        })()
      : seriesScope;
  // An automatic run of an exam with one eligible series: nothing to doubt.
  const singleEligible =
    result.dispatchSeriesInstanceUIDs === null &&
    input?.source === 'all' &&
    input.seriesCount === 1;
  const isSubmittedOnly = (run: ViewerModelResult) =>
    onlyDispatchIsKnown(run) && !(singleEligible && run.dispatchSeriesInstanceUIDs === null);
  const scopeIsSubmitted = !inputSelection && isSubmittedOnly(result);
  const seriesScopeText =
    shownScope?.kind === 'subset'
      ? t('ViewerResultSeriesSubset', {
          used: shownScope.used,
          total: shownScope.total,
          defaultValue: `${shownScope.used} of ${shownScope.total} series`,
        })
      : shownScope?.kind === 'count'
        ? t('ViewerResultSeriesCount', {
            used: shownScope.used,
            defaultValue: `${shownScope.used} series`,
          })
        : provisionalOf
          ? // Never "All series" of an exam that was still arriving.
            (provisionalSeriesText(provisionalOf) ?? provisionalWord(t))
          : t('ViewerResultSeriesAll', { defaultValue: 'All series' });
  // The word "Provisional" alone is no count of series: it is not "submitted".
  const scopeIsTheProvisionalWord =
    !!provisionalOf &&
    shownScope?.kind !== 'subset' &&
    shownScope?.kind !== 'count' &&
    !provisionalSeriesText(provisionalOf);
  const seriesScopeLabel =
    scopeIsSubmitted && !scopeIsTheProvisionalWord ? submitted(seriesScopeText) : seriesScopeText;
  // Only series the viewer can describe are worth listing.
  const describedSeries = (shownScope?.series ?? []).filter(
    series => series.seriesNumber || series.description
  );
  const modelPage = showsModelPage && (
    <details
      key={resultKey}
      className="mt-4"
      data-testid="viewer-model-result-model-page"
    >
      <summary className="cursor-pointer select-none text-sm font-bold text-[#78b7f5] focus:outline-none focus:ring-2 focus:ring-[#78b7f5]">
        {t('ViewerResultModelPage', { defaultValue: "Model's page" })}
      </summary>
      {loadedReport.status === 'loading' && (
        <p
          role="status"
          className="mt-3 text-sm text-[#c5cbc5]"
        >
          {t('ViewerReportLoading', { defaultValue: 'Loading report…' })}
        </p>
      )}
      {loadedReport.status === 'error' && (
        <p
          role="alert"
          className="mt-3 text-sm text-[#ffb0b0]"
        >
          {t('ViewerReportUnavailable', { defaultValue: 'The report could not be loaded.' })}
          <button
            type="button"
            className="ml-3 rounded-md border border-current px-3 py-1 text-xs font-bold hover:bg-white/10"
            onClick={retryReport}
          >
            {t('ViewerReportRetry', { defaultValue: 'Retry' })}
          </button>
        </p>
      )}
      {(loadedReport.status === 'ready' || loadedReport.status === 'pdf') && (
        <iframe
          {...(loadedReport.status === 'pdf'
            ? { src: `${loadedReport.url}#navpanes=0&view=Fit` }
            : { srcDoc: loadedReport.html, sandbox: HTML_REPORT_IFRAME_SANDBOX })}
          className="mt-3 h-[75vh] w-full bg-white"
          title={result.modelName}
          data-testid="viewer-model-result-report"
        />
      )}
    </details>
  );
  const failurePresentation = getModelExecutionResultFailurePresentation(structuredState.failure);

  // Run labels: filtering the run list by a label also shows that label's
  // default run (best-run rule among the labelled runs).
  const runLabels = useMemo(() => collectRunLabels(runs), [runs]);
  // The filter comes, changes or goes with the answer; what is held is of this list of runs.
  const runListKey = JSON.stringify([
    result.studyInstanceUID,
    result.modelName,
    result.modality ?? '',
    resultPhase(result),
  ]);
  const heldLabelsRef = useRef<{ key: string; labels: string[] } | null>(null);
  const filterLabels =
    isExamReadAgain && heldLabelsRef.current?.key === runListKey
      ? heldLabelsRef.current.labels
      : runLabels;
  useEffect(() => {
    heldLabelsRef.current = { key: runListKey, labels: filterLabels };
  }, [runListKey, filterLabels]);
  const [labelFilter, setLabelFilter] = useState<string | null>(null);
  const activeLabelFilter =
    labelFilter && runLabels.some(label => sameRunLabel(label, labelFilter)) ? labelFilter : null;
  // A row is as high without its badge as with it: nothing moves when the badges go.
  const rowHeight = runChoiceEnabled() ? 'min-h-8' : '';
  // A run alone in its list is shown there when it was chosen: the list stays while that is read.
  const hadRunsRef = useRef<string | null>(null);
  const showsRuns =
    runs.length > 1 ||
    runs.some(isChosenRun) ||
    (isExamReadAgain && hadRunsRef.current === runListKey);
  useEffect(() => {
    hadRunsRef.current = showsRuns ? runListKey : null;
  }, [runListKey, showsRuns]);
  const visibleRuns = activeLabelFilter
    ? runs.filter(run => runHasLabel(run, activeLabelFilter))
    : runs;
  const selectLabel = (label: string | null) => {
    setLabelFilter(label);
    // The label's default run, whichever run is shown now.
    const best = label ? bestRunWithLabel(runs, label) : null;
    if (best && !isSameResultRun(best, result)) {
      onSelectRun?.(best);
    }
  };

  const seriesCountText = (used: number) =>
    t('ViewerResultSeriesCount', { used, defaultValue: `${used} series` });
  const runLabel = (run: ViewerModelResult) => {
    const description = describeResultRun(run, runs);
    const trigger = RUN_TRIGGER_LABELS[description.trigger];
    const runIsProvisional =
      isProvisional(run) || (!!provisionalOf && isSameResultRun(run, result));
    const seriesText =
      description.series === 'all'
        ? runIsProvisional
          ? provisionalSeriesText(isProvisional(run) ? run : provisionalOf)
          : t('ViewerResultSeriesAll', { defaultValue: 'All series' })
        : description.series !== null
          ? seriesCountText(description.series)
          : null;
    // The record is only loaded for the run shown.
    const series =
      inputSelection && isSameResultRun(run, result)
        ? seriesCountText(inputSelection.used)
        : seriesText && isSubmittedOnly(run)
          ? submitted(seriesText)
          : seriesText;
    const videos =
      description.eligibleVideoCount === null
        ? null
        : description.inputVideoCount !== null &&
            description.inputVideoCount !== description.eligibleVideoCount
          ? t('ViewerRunVideosOf', {
              used: description.eligibleVideoCount,
              total: description.inputVideoCount,
              defaultValue: `Videos used: ${description.eligibleVideoCount} of ${description.inputVideoCount}`,
            })
          : t('ViewerRunVideos', {
              used: description.eligibleVideoCount,
              defaultValue: `Videos used: ${description.eligibleVideoCount}`,
            });
    return {
      // Never the "best run" while provisional, whatever the list says.
      // A person may have chosen it all the same.
      best: isChosenRun(run) || (description.best && !runIsProvisional),
      chosen: isChosenRun(run),
      provisional: runIsProvisional,
      text: [
        formatRunDateTime(description.completedTime),
        t(trigger.key, { defaultValue: trigger.defaultValue }),
        series,
        videos,
        description.version ? `v${description.version}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    };
  };

  // "4 of 9 series (model limit: 4; the earliest are kept) · Series 1, 2, 4, 6"
  const selectionText = (
    selection: InputSelection,
    total: number,
    beforeCheck: number,
    numbers: string[]
  ): string => {
    const { used, maxSeries, overLimit, leftOut } = selection;
    const leftOutText = (count: number, reason: string) =>
      t('ViewerInputLeftOut', { count, reason, defaultValue: `${count} left out: ${reason}` });
    const reasons = [
      overLimit && maxSeries
        ? t('ViewerInputLimit', { max: maxSeries, defaultValue: `model limit: ${maxSeries}` })
        : null,
      overLimit && maxSeries && selection.earliestKept
        ? selection.keptPerArtery
          ? t('ViewerInputEarliestPerArteryKept', {
              defaultValue: 'the earliest of each artery are kept',
            })
          : t('ViewerInputEarliestKept', {
              count: maxSeries,
              defaultValue: 'the earliest are kept',
            })
        : null,
      ...LEFT_OUT_REASONS.map(([check, reason]) =>
        leftOut[check]
          ? leftOutText(leftOut[check], t(reason.key, { defaultValue: reason.defaultValue }))
          : null
      ),
      beforeCheck
        ? leftOutText(
            beforeCheck,
            t('ViewerInputReasonBeforeCheck', { defaultValue: 'before the input check' })
          )
        : null,
    ]
      .filter(Boolean)
      .join(t('ViewerInputReasonSeparator', { defaultValue: '; ' }));
    const count = t('ViewerInputUsedOf', {
      count: used,
      total,
      defaultValue: `${used} of ${total} series`,
    });
    const list = numbers.length > 8 ? `${numbers.slice(0, 8).join(', ')}, …` : numbers.join(', ');
    return [
      reasons ? `${count} (${reasons})` : count,
      used && numbers.length === used
        ? t('ViewerInputSeriesNumbers', {
            count: used,
            numbers: list,
            defaultValue: `Series ${list}`,
          })
        : null,
    ]
      .filter(Boolean)
      .join(' · ');
  };

  // Said instead of letting the submitted series pass for the ones used.
  const usedNotKnown =
    singleEligible ||
    input?.source === 'views' ||
    (input?.source === 'dispatched' && input.seriesCount === 1)
      ? null
      : inputRecord.status === 'missing'
        ? t('ViewerInputUsedNotRecorded', { defaultValue: 'Series used not recorded' })
        : inputRecord.status === 'unavailable'
          ? t('ViewerInputUsedUnavailable', { defaultValue: 'Series used could not be loaded' })
          : null;

  // "Input: Series 5 – FL - CTO · Study Jan 23, 2023 · Acquired Jan 23, 2023, 10:20 AM"
  const inputText = (() => {
    // With a record, the series it says were sent; else what the viewer knows.
    const shown: ResultInput | null = usedInput
      ? {
          source: 'dispatched',
          series: usedInput.series.map(series => ({
            ...series,
            seriesInstanceUID: series.seriesInstanceUID ?? '',
          })),
          seriesCount: usedInput.series.length,
          modality: input?.modality ?? null,
          studyDate: input?.studyDate ?? null,
          acquiredFrom: usedInput.acquiredFrom,
          acquiredTo: usedInput.acquiredTo,
        }
      : input;
    if (!shown) {
      return null;
    }
    const numbers = shown.series.map(series => series.seriesNumber).filter(Boolean) as string[];
    let seriesText: string;
    if (inputSelection && usedInput && usedInput.total > inputSelection.used) {
      seriesText = selectionText(inputSelection, usedInput.total, usedInput.beforeCheck, numbers);
    } else if (shown.source === 'all' && provisionalOf) {
      // Never "All XA series" of an exam that was still arriving.
      seriesText = provisionalSeriesText(provisionalOf) ?? seriesCountText(shown.seriesCount);
    } else if (shown.source === 'all') {
      seriesText = t('ViewerResultInputAllSeries', {
        count: shown.seriesCount,
        modality: shown.modality ?? '',
        defaultValue: `All ${shown.modality ?? ''} series (${shown.seriesCount})`,
      }).replace(/\s+/g, ' ');
    } else if (
      shown.seriesCount === 1 &&
      (shown.series[0]?.seriesNumber || shown.series[0]?.description)
    ) {
      const [only] = shown.series;
      seriesText = [
        only.seriesNumber
          ? t('ViewerResultInputSeriesOne', {
              number: only.seriesNumber,
              defaultValue: `Series ${only.seriesNumber}`,
            })
          : null,
        only.description,
      ]
        .filter(Boolean)
        .join(' – ');
    } else if (numbers.length && numbers.length === shown.seriesCount) {
      const list = numbers.length > 8 ? `${numbers.slice(0, 8).join(', ')}, …` : numbers.join(', ');
      seriesText = t('ViewerResultInputSeriesMany', {
        count: shown.seriesCount,
        numbers: list,
        defaultValue: `${shown.seriesCount} series: ${list}`,
      });
    } else {
      seriesText = t('ViewerResultInputSeriesCount', {
        count: shown.seriesCount,
        defaultValue: `${shown.seriesCount} series`,
      });
    }
    const { acquiredFrom: from, acquiredTo: to, studyDate } = shown;
    // "2023-01-23 10:20", as viewerResultsModel writes an acquisition time.
    const moment = (at: string) => formatViewerDate(at.replace(' ', 'T')) || at;
    const clock = (at: string) =>
      formatViewerDate(at.replace(' ', 'T'), { timeStyle: 'short' }) || at.slice(11);
    const acquired = !from
      ? null
      : from === to || !to
        ? moment(from)
        : from.slice(0, 10) === to.slice(0, 10)
          ? `${from.slice(0, 10) === studyDate ? '' : `${formatViewerDay(from.slice(0, 10))} `}${clock(from)}–${clock(to)}`
          : `${moment(from)} – ${moment(to)}`;
    const studyDay = formatViewerDay(studyDate);
    return [
      seriesText || null,
      studyDay
        ? t('ViewerResultInputStudyDate', { date: studyDay, defaultValue: `Study ${studyDay}` })
        : null,
      acquired
        ? t('ViewerResultInputAcquired', { time: acquired, defaultValue: `Acquired ${acquired}` })
        : null,
      usedNotKnown,
    ]
      .filter(Boolean)
      .join(' · ');
  })();
  const inputLabel = inputSelection
    ? t('Sent to model')
    : input?.source === 'views'
      ? t('ViewerResultInputLabel', { defaultValue: 'Selected by model' })
      : input?.source !== 'dispatched'
        ? t('Eligible in viewer')
        : input.seriesCount === 1
          ? t('Sent to model')
          : t('ViewerInputSubmitted', { defaultValue: 'Submitted for the run' });

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-labelledby="viewer-model-result-title"
      // A click on its text keeps the focus inside: Escape closes it.
      tabIndex={-1}
      className="border-white/15 fixed top-0 right-0 z-[9999] flex h-full w-full max-w-3xl flex-col border-l bg-[#151815] text-white shadow-2xl outline-none"
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
      data-testid="viewer-model-result-drawer"
    >
      {/* On a narrow screen the rating, and the buttons if they have to, go below the title. */}
      <header className="border-b border-white/10 px-5 py-4">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3 sm:flex-nowrap">
          <div className="min-w-0 grow basis-48">
            <h2
              id="viewer-model-result-title"
              className="text-lg font-bold"
            >
              {viewerResultTitle(result.modelName, t)}
              {(isPhaseMarked || hasPhaseTabs || (revealedPhase ?? phase) !== DIAGNOSTIC_PHASE) && (
                <span
                  style={phaseStyle}
                  data-testid="viewer-model-result-title-phase"
                >
                  {/* The phase the stored result says, not the one the run was listed with. */}
                  {` · ${isPhaseMarked ? phaseUnconfirmedText : revealedPhase ? phaseName(revealedPhase, null) : phaseName(phase, result.phasePlan)}`}
                </span>
              )}
              {result.modelVersion && (
                <span className="ml-2 text-sm font-normal text-[#c5cbc5]">
                  v{result.modelVersion}
                </span>
              )}
            </h2>
            {inputText && (
              <p
                className="mt-1 text-sm text-white"
                data-testid="viewer-model-result-input"
              >
                <span className="font-semibold text-[#3ef1d1]">
                  {t('ViewerLabelColon', { label: inputLabel, defaultValue: `${inputLabel}:` })}
                </span>{' '}
                {inputText}
              </p>
            )}
            {declaredPlan && (
              <p
                className="mt-1 text-sm text-[#c5cbc5]"
                data-testid="viewer-model-result-declared-phase"
              >
                {(phase =>
                  t('ViewerPhaseDeclared', {
                    phase,
                    defaultValue: `Phase declared by the user: ${phase}`,
                  }))(phaseName(resultPhase(result), declaredPlan))}
                {declaredPlan.declaredDisagreesWithEvidence && (
                  <span
                    className="text-[#F5C451]"
                    data-testid="viewer-model-result-declared-differs"
                  >
                    {` · ${t('ViewerPhaseDeclaredDiffers', {
                      defaultValue: 'the series suggested another phase',
                    })}`}
                  </span>
                )}
              </p>
            )}
            <p className="mt-1 text-sm text-[#c5cbc5]">
              {formatRunDateTime(result.completedAt)}
              {` · ${trigger ? t(trigger.key, { defaultValue: trigger.defaultValue }) : result.trigger}`}
              {shownScope && (
                <>
                  {' · '}
                  <span
                    className="group relative inline-block focus:outline-none"
                    tabIndex={describedSeries.length ? 0 : undefined}
                    aria-describedby={
                      describedSeries.length ? 'viewer-model-result-series-list' : undefined
                    }
                    data-testid="viewer-model-result-series-scope"
                    data-series-scope={shownScope.kind}
                  >
                    <span
                      className={
                        shownScope.kind === 'subset'
                          ? 'rounded border border-[#3ef1d1]/60 px-1.5 py-0.5 text-xs font-semibold text-[#3ef1d1] group-focus:border-[#3ef1d1]'
                          : 'group-focus:underline'
                      }
                    >
                      {seriesScopeLabel}
                    </span>
                    {describedSeries.length > 0 && (
                      <span
                        id="viewer-model-result-series-list"
                        role="tooltip"
                        className="ohif-scrollbar border-white/15 absolute left-0 top-full z-10 mt-1 hidden max-h-64 w-max max-w-xs overflow-y-auto rounded-md border bg-[#232823] px-3 py-2 text-xs text-white shadow-lg group-hover:block group-focus:block"
                        data-testid="viewer-model-result-series-list"
                      >
                        <span className="mb-1 block font-semibold">
                          {scopeIsSubmitted
                            ? t('ViewerResultSeriesSubmittedTitle', {
                                defaultValue: 'Series submitted for this run',
                              })
                            : t('ViewerResultSeriesListTitle', {
                                defaultValue: 'Series sent to this run',
                              })}
                        </span>
                        {describedSeries.map((series, index) => (
                          <span
                            key={series.seriesInstanceUID || `position-${index}`}
                            className="block truncate"
                          >
                            {[series.seriesNumber, series.description].filter(Boolean).join(' · ')}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                </>
              )}
            </p>
          </div>
          {ratingPlace.size && (
            <div
              aria-hidden="true"
              className="order-last shrink-0 sm:order-none"
              style={ratingPlace.size}
              data-testid="viewer-model-result-feedback-place"
            />
          )}
          {!provisionalOf && !isPhaseUnconfirmed && (
            <ViewerModelResultFeedback
              result={phaseResult}
              shownRef={ratingPlace.shownRef}
            />
          )}
          <div className="ml-auto flex shrink-0 gap-2">
            <button
              type="button"
              className="rounded-md border border-white/20 px-3 py-2 text-sm font-semibold text-white/80 hover:bg-white/10"
              onClick={onMinimize}
              data-testid="viewer-model-result-minimize"
            >
              {t('ViewerResultHide', { defaultValue: 'Hide' })}
            </button>
            <button
              ref={closeButtonRef}
              type="button"
              className="rounded-md border border-white/20 px-3 py-2 text-sm font-semibold text-white/80 hover:bg-white/10"
              onClick={onClose}
              data-testid="viewer-model-result-close"
            >
              {t('ViewerResultClose', { defaultValue: 'Close' })}
            </button>
          </div>
        </div>
        {/* As wide as the header: a label added next to the field does not send it to another line. */}
        {result.labels !== undefined && (
          <ViewerRunLabels
            run={result}
            repository={repository}
            canEdit={canEditLabels}
            onLabelsChanged={onRunLabelsChanged}
          />
        )}
      </header>

      {tabsPlace.size && (
        <div
          aria-hidden="true"
          className="shrink-0 border-b border-white/10"
          style={{ height: tabsPlace.size.height }}
          data-testid="viewer-model-result-phases-place"
        />
      )}
      {hasPhaseTabs && !isPhaseAwaited && (
        <div
          ref={tabsPlace.shownRef}
          className="border-b border-white/10 px-5 pt-2"
        >
          <ResultPhaseTabs
            tabs={phases}
            selected={phase}
            onSelect={selectPhase}
          />
        </div>
      )}
      {!isPhaseMarked && (
        <PhaseMissingNote
          plan={(phases[0]?.result ?? result).phasePlan}
          shownPhases={phases.length ? phases.map(tab => tab.phase) : [phase]}
          style={phaseStyle}
        />
      )}
      <PhasePanel phase={hasPhaseTabs ? phase : null}>
        <PhaseReportNotice result={phaseResult} />
        {provisionalLine && (
          // Above the report, whatever draws it (the model's page, a PDF, the result card).
          <section
            className="border-b border-white/10 px-5 py-3"
            data-testid="viewer-model-result-provisional-notice"
          >
            <p
              role="status"
              className="rounded-md border border-[#f5b942]/60 bg-[#f5b942]/10 px-3 py-2 text-sm font-semibold text-[#ffd98a]"
              data-testid="viewer-model-result-provisional"
            >
              {provisionalLine}
            </p>
          </section>
        )}

        {showsRuns && (
          <section
            className="border-b border-white/10 px-5 py-3"
            data-testid="viewer-model-result-runs"
          >
            {/* The filter is on the line of the title: the rows stay when the first label comes. */}
            <div className="min-h-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
              <h3
                id="viewer-model-result-runs-title"
                className="text-sm font-semibold"
              >
                {t('ViewerRunsTitle', {
                  count: runs.length,
                  defaultValue: `Runs of this model (${runs.length})`,
                })}
              </h3>
              {filterLabels.length > 0 && (
                <div
                  role="group"
                  aria-label={t('ViewerRunLabelFilter', { defaultValue: 'Show runs with label' })}
                  title={t('ViewerRunLabelFilter', { defaultValue: 'Show runs with label' })}
                  className="flex flex-wrap items-center gap-1.5 text-xs"
                  data-testid="viewer-run-label-filter"
                >
                  <span className="text-[#c5cbc5]">
                    {t('ViewerRunLabels', { defaultValue: 'Labels' })}
                  </span>
                  {[null, ...filterLabels].map(label => {
                    const active =
                      label === null
                        ? activeLabelFilter === null
                        : !!activeLabelFilter && sameRunLabel(label, activeLabelFilter);
                    return (
                      <button
                        key={label ?? ''}
                        type="button"
                        aria-pressed={active}
                        className={`rounded-full border px-2 py-0.5 font-semibold ${
                          active
                            ? 'border-[#3ef1d1] bg-[#3ef1d1]/20 text-white'
                            : 'border-white/20 text-[#c5cbc5] hover:bg-white/10'
                        }`}
                        onClick={() => selectLabel(label)}
                        data-testid="viewer-run-label-filter-option"
                        data-label={label ?? ''}
                      >
                        {label ?? t('ViewerRunLabelFilterAll', { defaultValue: 'All' })}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {activeLabelFilter && runs.some(run => run.labels === undefined) && (
              <p
                className="mt-2 text-xs text-[#c5cbc5]"
                role="status"
                data-testid="viewer-run-label-filter-unknown"
              >
                {t('ViewerRunLabelFilterUnknown', {
                  defaultValue: 'Some runs are hidden: their labels are not known here.',
                })}
              </p>
            )}
            <ul
              role="radiogroup"
              aria-labelledby="viewer-model-result-runs-title"
              className="ohif-scrollbar mt-2 flex max-h-40 flex-col gap-1 overflow-y-auto"
            >
              {visibleRuns.map(run => {
                const label = runLabel(run);
                const selected = isSameResultRun(run, result);
                return (
                  <li key={viewerResultKey(run)}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`flex ${rowHeight} w-full items-center gap-2 rounded-md border px-2 py-1 text-left text-xs ${
                        selected
                          ? 'border-[#3ef1d1] bg-[#3ef1d1]/10 text-white'
                          : 'border-white/15 text-[#c5cbc5] hover:bg-white/10'
                      }`}
                      onClick={() => {
                        if (!selected) {
                          onSelectRun?.(run);
                        }
                      }}
                      data-testid="viewer-model-result-run"
                      data-run-selected={selected}
                      data-run-best={label.best}
                      data-run-trigger={run.trigger ?? ''}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          selected ? 'bg-[#3ef1d1]' : 'border border-white/40'
                        }`}
                      />
                      <span className="min-w-0 grow truncate">{label.text}</span>
                      {(run.labels ?? []).map(runLabelText => (
                        <span
                          key={runLabelText}
                          className="shrink-0 rounded-full border border-white/25 px-1.5 py-0.5 text-[11px] text-white/80"
                          data-testid="viewer-model-result-run-label"
                        >
                          {runLabelText}
                        </span>
                      ))}
                      {label.provisional && (
                        <span
                          className="shrink-0 rounded border border-[#f5b942]/60 px-1.5 py-0.5 font-semibold text-[#ffd98a]"
                          title={provisionalText(t, isProvisional(run) ? run : provisionalOf) ?? ''}
                          data-testid="viewer-model-result-run-provisional"
                        >
                          {provisionalWord(t)}
                        </span>
                      )}
                      {label.best && (
                        <span
                          className="shrink-0 rounded border border-[#3ef1d1]/60 px-1.5 py-0.5 font-semibold text-[#3ef1d1]"
                          title={
                            label.chosen
                              ? t('ViewerRunChosenHint', {
                                  defaultValue:
                                    'Shown by default: a person chose this run as the best result.',
                                })
                              : t('ViewerRunBestHint', {
                                  defaultValue:
                                    'Shown by default: the run that used the most eligible videos (the newest on a tie).',
                                })
                          }
                          data-testid="viewer-model-result-run-best"
                          data-run-chosen={label.chosen}
                        >
                          {label.chosen
                            ? t('ViewerRunChosen', { defaultValue: 'Chosen as best' })
                            : t('ViewerRunBest', { defaultValue: 'Best run' })}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
            <ViewerRunChoice
              run={result}
              runs={runs}
              repository={repository}
              canChoose={canEditLabels}
              onChanged={onRunChoiceChanged}
            />
            {olderRuns && olderRuns.status !== 'loaded' && olderRuns.status !== 'none' && (
              <div
                className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#c5cbc5]"
                data-testid="viewer-model-result-older-runs"
              >
                {olderRuns.status !== 'available' && (
                  <span role={olderRuns.status === 'error' ? 'alert' : 'status'}>
                    {olderRuns.status === 'loading'
                      ? t('ViewerRunsOlderLoading', { defaultValue: 'Loading older runs…' })
                      : olderRuns.status === 'partial'
                        ? t('ViewerRunsOlderPartial', {
                            defaultValue: 'More runs exist: not all of them are shown.',
                          })
                        : t('ViewerRunsOlderError', {
                            defaultValue: 'The older runs could not be loaded.',
                          })}
                  </span>
                )}
                {(olderRuns.status === 'available' || olderRuns.status === 'error') && (
                  <button
                    type="button"
                    className="border-white/15 rounded-md border px-2 py-1 font-semibold hover:bg-white/10"
                    onClick={() => {
                      // The button leaves while the runs are loaded.
                      closeButtonRef.current?.focus();
                      // The older runs come without labels: a filter would hide them all.
                      setLabelFilter(null);
                      olderRuns.onLoad();
                    }}
                    data-testid="viewer-model-result-older-runs-load"
                  >
                    {t('ViewerRunsOlder', { defaultValue: 'Show older runs' })}
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        <section
          className="border-b border-white/10 px-5 py-3"
          data-testid="viewer-model-result-selected-views"
        >
          {usedInput ? (
            <>
              <h3 className="text-sm font-semibold">
                {t('ViewerInputUsedSeries', {
                  count: usedInput.series.length,
                  defaultValue: `Series used (${usedInput.series.length})`,
                })}
              </h3>
              <ol className="mt-2 flex flex-wrap gap-2">
                {usedInput.series.map((series, index) => {
                  const label =
                    [
                      series.seriesNumber
                        ? t('ViewerResultInputSeriesOne', {
                            number: series.seriesNumber,
                            defaultValue: `Series ${series.seriesNumber}`,
                          })
                        : null,
                      series.viewLabel,
                    ]
                      .filter(Boolean)
                      .join(' · ') || t('ViewerUnknownView', { defaultValue: 'Unknown view' });
                  const { seriesInstanceUID } = series;
                  return (
                    <li key={seriesInstanceUID ?? `position-${index}`}>
                      {seriesInstanceUID &&
                      input?.series.some(item => item.seriesInstanceUID === seriesInstanceUID) ? (
                        <button
                          type="button"
                          className="rounded-md bg-white/10 px-2 py-1 text-xs hover:bg-white/20"
                          onClick={() =>
                            onSelectView({
                              sopInstanceUID: null,
                              seriesInstanceUID,
                              viewLabel: series.viewLabel,
                              order: index,
                              role: null,
                              extra: null,
                            })
                          }
                          title={t('ViewerSelectedViewLoad', {
                            defaultValue: 'Load this clip in the active viewport',
                          })}
                          data-testid="viewer-model-result-used-series"
                        >
                          {label}
                        </button>
                      ) : (
                        <span
                          className="inline-block rounded-md bg-white/10 px-2 py-1 text-xs"
                          data-testid="viewer-model-result-used-series"
                        >
                          {label}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </>
          ) : selectedViews === null ? (
            <p className="text-sm text-[#c5cbc5]">
              {t('ViewerViewsNotRecorded', { defaultValue: 'Views not recorded for this run' })}
            </p>
          ) : (
            <>
              <h3 className="text-sm font-semibold">
                {t('ViewerSelectedViews', {
                  count: selectedViews.length,
                  defaultValue: `Selected views (${selectedViews.length})`,
                })}
              </h3>
              <ol className="mt-2 flex flex-wrap gap-2">
                {selectedViews.map((view, index) => (
                  <li key={`${view.sopInstanceUID ?? view.seriesInstanceUID}-${index}`}>
                    <button
                      type="button"
                      className="flex items-center gap-2 rounded-md bg-white/10 px-2 py-1 text-xs hover:bg-white/20"
                      onClick={() => onSelectView(view)}
                      title={t('ViewerSelectedViewLoad', {
                        defaultValue: 'Load this clip in the active viewport',
                      })}
                      data-testid="viewer-model-result-selected-view"
                    >
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#3ef1d1] font-bold text-black">
                        {index + 1}
                      </span>
                      <span data-testid="viewer-model-result-selected-view-label">
                        {[
                          view.seriesInstanceUID && seriesNumbers.get(view.seriesInstanceUID)
                            ? t('ViewerResultInputSeriesOne', {
                                number: seriesNumbers.get(view.seriesInstanceUID),
                                defaultValue: `Series ${seriesNumbers.get(view.seriesInstanceUID)}`,
                              })
                            : null,
                          view.viewLabel ??
                            t('ViewerUnknownView', { defaultValue: 'Unknown view' }),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>

        {isPhaseLoading && (
          // Of which phase the run is comes first: a report of another phase has its warning.
          <p
            role="status"
            className="px-5 py-5 text-sm text-[#c5cbc5]"
            data-testid="viewer-model-result-loading"
          >
            {t('ViewerResultLoading', { defaultValue: 'Loading result…' })}
          </p>
        )}
        {!isPhaseLoading && (
          <div className="ohif-scrollbar min-h-0 grow overflow-y-auto">
            {measuredPayload && !STRUCTURED_REPORT_MODELS.has(result.modelName) && (
              <div className="px-5 pt-4">
                <EchoSrCompactSummary payload={measuredPayload} />
              </div>
            )}
            {(report.status === 'loading' ||
              (showStructured &&
                (structuredState.status === 'loading' ||
                  (structuredState.status === 'ready' && awaitsMeasured)))) && (
              <p
                role="status"
                className="px-5 py-5 text-sm text-[#c5cbc5]"
                data-testid="viewer-model-result-loading"
              >
                {report.status === 'loading'
                  ? t('ViewerReportLoading', { defaultValue: 'Loading report…' })
                  : t('ViewerResultLoading', { defaultValue: 'Loading result…' })}
              </p>
            )}
            {report.status === 'pdf' && report.key === resultKey && (
              <div className="flex h-full flex-col">
                {writePlace.size && (
                  <div
                    aria-hidden="true"
                    className="shrink-0"
                    style={{ height: writePlace.size.height }}
                    data-testid="viewer-model-result-write-place"
                  />
                )}
                {hasExecution && !revealedPhase && !isPhaseUnconfirmed && (
                  <div
                    ref={writePlace.shownRef}
                    className="flex justify-end px-4 py-2"
                  >
                    <RegisteredPdfWrite
                      key={resultKey}
                      result={result}
                      provisional={!!provisionalOf}
                    />
                  </div>
                )}
                <iframe
                  src={`${report.url}#navpanes=0&view=Fit`}
                  className="min-h-0 w-full grow bg-white"
                  title={result.modelName}
                  data-testid="viewer-model-result-report"
                />
              </div>
            )}
            {report.status === 'ready' && (
              <iframe
                srcDoc={report.html}
                className="h-full w-full bg-white"
                title={result.modelName}
                sandbox={HTML_REPORT_IFRAME_SANDBOX}
                data-testid="viewer-model-result-report"
              />
            )}
            {!hasExecution && !jobResultShown && (report.status === 'error' || jobResultFailed) && (
              <p
                role="alert"
                className="px-5 py-5 text-sm text-[#ffb0b0]"
              >
                {t('ViewerReportUnavailable', { defaultValue: 'The report could not be loaded.' })}
                <button
                  type="button"
                  className="ml-3 rounded-md border border-current px-3 py-1 text-xs font-bold hover:bg-white/10"
                  onClick={retryReport}
                  data-testid="viewer-model-result-report-retry"
                >
                  {t('ViewerReportRetry', { defaultValue: 'Retry' })}
                </button>
              </p>
            )}
            {showsJobResult &&
              (jobResult.status === 'loading' || (jobResultShown && awaitsMeasured)) && (
                <p
                  role="status"
                  className="px-5 py-5 text-sm text-[#c5cbc5]"
                  data-testid="viewer-model-result-loading"
                >
                  {t('ViewerResultLoading', { defaultValue: 'Loading result…' })}
                </p>
              )}
            {showsJobResult &&
              jobResultShown &&
              !awaitsMeasured &&
              jobResult.status === 'ready' && (
                <div
                  className="px-5 py-5"
                  data-testid="viewer-model-result-job-result"
                >
                  <ModelResultRenderer
                    result={jobResult.result}
                    measured={reportMeasured}
                    patientSex={patientSex}
                  />
                  {modelPage}
                </div>
              )}
            {showStructured &&
              !hasExecution &&
              report.status === 'none' &&
              jobResult.status !== 'loading' &&
              !jobResultFailed &&
              !jobResultShown && (
                <p
                  className="px-5 py-5 text-sm text-[#c5cbc5]"
                  data-testid="viewer-model-result-no-details"
                >
                  {t('ViewerResultDetailsUnavailable', {
                    defaultValue: 'Result details are not available for this run.',
                  })}
                </p>
              )}
            {showStructured && hasExecution && (
              <div className="px-5 py-5">
                {report.status === 'error' && (
                  <p
                    className="mb-4 flex flex-wrap items-center gap-3 text-xs text-[#c5cbc5]"
                    data-testid="viewer-model-result-report-fallback"
                  >
                    <span>
                      {t('ViewerReportFallbackNote', {
                        defaultValue:
                          'The report could not be rendered; showing the stored result.',
                      })}
                    </span>
                    <button
                      type="button"
                      className="rounded-md border border-current px-3 py-1 font-bold hover:bg-white/10"
                      onClick={retryReport}
                      data-testid="viewer-model-result-report-retry"
                    >
                      {t('ViewerReportRetry', { defaultValue: 'Retry' })}
                    </button>
                  </p>
                )}
                {structuredState.status === 'ready' &&
                  !awaitsMeasured &&
                  structuredState.result &&
                  hasDetails(structuredState.result.result) && (
                    <ModelResultRenderer
                      result={structuredState.result}
                      measured={reportMeasured}
                      patientSex={patientSex}
                    />
                  )}
                {modelPage}
                {structuredState.status === 'error' && (
                  <div
                    role="alert"
                    className="text-sm text-[#ffb0b0]"
                  >
                    <p>
                      {t(`StudyList:${failurePresentation.key}`, {
                        defaultValue: failurePresentation.defaultValue,
                      })}
                    </p>
                    {structuredState.failure?.retryable && (
                      <button
                        type="button"
                        className="mt-3 rounded-md border border-current px-3 py-1 text-xs font-bold hover:bg-white/10"
                        onClick={() => {
                          closeButtonRef.current?.focus();
                          structured.retry();
                        }}
                      >
                        {t('ViewerResultRetry', { defaultValue: 'Try again' })}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </PhasePanel>
    </aside>
  );
}

export default ViewerModelResultDrawer;
