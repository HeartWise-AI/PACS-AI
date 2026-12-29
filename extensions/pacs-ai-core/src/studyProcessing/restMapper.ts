import type {
  BulkStudyReprocessResponse,
  BulkStudyReprocessResult,
  CreatedStudyProcessingRun,
  ModelExecution,
  ProcessingAttentionReason,
  ProcessingRun,
  StudyProcessingLifecycle,
  StudyProcessingRunHistory,
  StudyProcessingSummary,
} from './types';
import { PROCESSING_RUN_WAITING_REASONS } from './types';
import type {
  BulkReprocessStudiesResponseDTO,
  BulkReprocessStudyResultDTO,
  CreateStudyProcessingRunResponseDTO,
  ProcessingAttentionReasonDTO,
  ProcessingRunDetailDTO,
  ProcessingRunExecutionDTO,
  StudyProcessingRunHistoryPageDTO,
  WorklistStudyStatusDTO,
  WorklistStudyStatusEventDTO,
  WorklistStudyStatusPageDTO,
} from './restDTO';

function mapBulkReprocessStudyResult(
  result: BulkReprocessStudyResultDTO
): BulkStudyReprocessResult {
  if (result.accepted && result.run) {
    return {
      studyInstanceUID: result.studyInstanceUID,
      accepted: true,
      run: mapCreatedStudyProcessingRun(result.run),
    };
  }

  return {
    studyInstanceUID: result.studyInstanceUID,
    accepted: false,
    errorCode: result.errorCode || 'SERVER_ERROR',
    retryAfterSeconds:
      typeof result.retryAfterSeconds === 'number' ? result.retryAfterSeconds : null,
  };
}

export function mapBulkReprocessStudiesResponse(
  response: BulkReprocessStudiesResponseDTO
): BulkStudyReprocessResponse {
  const results = response.results.map(mapBulkReprocessStudyResult);
  const acceptedCount = results.filter(result => result.accepted).length;

  return {
    results,
    acceptedCount,
    rejectedCount: results.length - acceptedCount,
  };
}

export function mapCreatedStudyProcessingRun(
  run: CreateStudyProcessingRunResponseDTO
): CreatedStudyProcessingRun {
  return {
    id: run.runId,
    runNumber: run.runNumber,
    trigger: run.trigger,
    phase: run.phase,
    expectedModels: run.expectedModels,
  };
}

function mapAttentionReason(reason: ProcessingAttentionReasonDTO): ProcessingAttentionReason {
  return {
    code: reason.code,
    message: reason.message ?? null,
  };
}

function mapOutcomeRank(run: { outcomeRank?: number | null }): { outcomeRank?: number } {
  return Number.isInteger(run.outcomeRank) ? { outcomeRank: run.outcomeRank as number } : {};
}

function mapLifecycle(status: WorklistStudyStatusDTO): StudyProcessingLifecycle {
  if (status.phase) {
    return status.phase;
  }

  const retrievalState = status.retrievalState?.trim().toUpperCase();
  if (
    status.ingestionStatus === 'RETRIEVAL_QUEUED' ||
    retrievalState === 'PENDING' ||
    retrievalState === 'QUEUED' ||
    retrievalState === 'RUNNING'
  ) {
    return 'RETRIEVING';
  }

  return 'WAITING';
}

export function mapWorklistStudyStatus(status: WorklistStudyStatusDTO): StudyProcessingSummary {
  return {
    studyInstanceUID: status.studyInstanceUID,
    ingestionStatus: status.ingestionStatus,
    retrievalState: status.retrievalState,
    retrievalError: status.retrievalError,
    runId: status.runId,
    runNumber: status.runNumber,
    trigger: status.trigger,
    lifecycle: mapLifecycle(status),
    phase: status.phase,
    outcome: status.outcome,
    ...mapOutcomeRank(status),
    attentionRequired: status.attentionRequired,
    attentionReasons: status.attentionReasons.map(mapAttentionReason),
    expectedModels: status.expectedModels,
    pendingModels: status.pendingModels,
    queuedModels: status.queuedModels,
    runningModels: status.runningModels,
    completedModels: status.completedModels,
    failedModels: status.failedModels,
    skippedModels: status.skippedModels,
    cancelledModels: status.cancelledModels,
    activeModels: status.activeModels,
    version: status.version,
    startedAt: status.startedAt,
    completedAt: status.completedAt,
    updatedAt: status.updatedAt,
  };
}

export function mapWorklistStudyStatusEvent(
  event: WorklistStudyStatusEventDTO
): StudyProcessingSummary {
  const eventStatus = {
    ...event,
    ingestionStatus: 'RETRIEVED' as const,
    retrievalState: null,
    retrievalError: null,
  };

  return {
    ...mapWorklistStudyStatus(eventStatus),
    // An older gateway sends no audience: keep notifying as before.
    notify: event.notify !== false,
    cancelledByYou: event.cancelledByYou === true,
  };
}

export function mapWorklistStudyStatusPage(page: WorklistStudyStatusPageDTO): {
  summaries: StudyProcessingSummary[];
  limit: number;
  offset: number;
  hasMore: boolean;
} {
  return {
    summaries: page.studies.map(mapWorklistStudyStatus),
    limit: page.limit,
    offset: page.offset,
    hasMore: page.hasMore,
  };
}

function mapProcessingRunExecution(execution: ProcessingRunExecutionDTO): ModelExecution {
  return {
    id: execution.executionId,
    modelName: execution.modelName,
    modelVersion: execution.modelVersion,
    modality: execution.modality,
    status: execution.status,
    skipReason: execution.skipReason
      ? {
          code: execution.skipReason.code,
          message: execution.skipReason.message ?? null,
        }
      : null,
    error: execution.errorMessage
      ? {
          code: null,
          message: execution.errorMessage,
        }
      : null,
    queuedAt: null,
    startedAt: execution.startedAt,
    completedAt: execution.completedAt,
    updatedAt: execution.updatedAt,
    ...(typeof execution.runPhase === 'string' && execution.runPhase.trim()
      ? { runPhase: execution.runPhase.trim() }
      : {}),
  };
}

export function mapProcessingRun(run: ProcessingRunDetailDTO): ProcessingRun {
  return {
    id: run.runId,
    studyInstanceUID: run.studyInstanceUID,
    runNumber: run.runNumber,
    trigger: run.trigger,
    phase: run.phase,
    outcome: run.outcome,
    ...mapOutcomeRank(run),
    attentionRequired: run.attentionRequired,
    attentionReasons: run.attentionReasons.map(mapAttentionReason),
    expectedModels: run.expectedModels,
    pendingModels: run.pendingModels,
    queuedModels: run.queuedModels,
    runningModels: run.runningModels,
    completedModels: run.completedModels,
    failedModels: run.failedModels,
    skippedModels: run.skippedModels,
    cancelledModels: run.cancelledModels,
    activeModels: run.activeModels,
    version: run.version,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    modelExecutions: run.executions.map(mapProcessingRunExecution),
    ...mapProcessingRunWaiting(run),
    ...mapProcessingRunPartialExam(run),
  };
}

// Only entries with a model and two whole counts that say "partial" (some series,
// not all of them stored), of a run that is not the one on the whole exam; none:
// the key is absent.
function mapProcessingRunPartialExam(
  run: ProcessingRunDetailDTO
): Pick<ProcessingRun, 'partialExam'> {
  const whole = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  const partialExam = (Array.isArray(run.partialExam) ? run.partialExam : [])
    .filter(
      entry =>
        typeof entry?.modelName === 'string' &&
        entry.modelName.trim() !== '' &&
        !(typeof entry.stage === 'string' && entry.stage.trim().toLowerCase() === 'final') &&
        whole(entry.completeSeries) &&
        whole(entry.announcedSeries) &&
        entry.announcedSeries > 0 &&
        entry.completeSeries < entry.announcedSeries
    )
    .map(entry => ({
      modelName: entry.modelName.trim(),
      storedSeries: entry.completeSeries,
      totalSeries: entry.announcedSeries,
    }));
  return partialExam.length > 0 ? { partialExam } : {};
}

// Only what the backend reports, so a run from an older backend is unchanged.
function mapProcessingRunWaiting(
  run: ProcessingRunDetailDTO
): Pick<ProcessingRun, 'cancellable' | 'cancelledAt' | 'waitingReason' | 'stableAfter'> {
  const waitingReason = PROCESSING_RUN_WAITING_REASONS.find(reason => reason === run.waitingReason);
  return {
    ...(typeof run.cancellable === 'boolean' ? { cancellable: run.cancellable } : {}),
    ...(typeof run.cancelledAt === 'string' && run.cancelledAt
      ? { cancelledAt: run.cancelledAt }
      : {}),
    ...(waitingReason ? { waitingReason } : {}),
    ...(waitingReason === 'study_growing' && typeof run.stableAfter === 'string' && run.stableAfter
      ? { stableAfter: run.stableAfter }
      : {}),
  };
}

export function mapStudyProcessingRunHistory(
  studyInstanceUID: string,
  page: StudyProcessingRunHistoryPageDTO
): {
  history: StudyProcessingRunHistory;
  limit: number;
  offset: number;
  hasMore: boolean;
} {
  return {
    history: {
      studyInstanceUID,
      runs: page.runs.map(mapProcessingRun),
    },
    limit: page.limit,
    offset: page.offset,
    hasMore: page.hasMore,
  };
}
