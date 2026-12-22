import Api from '../pacsAPIAxios';
import {
  mapBulkReprocessStudiesResponse,
  mapCreatedStudyProcessingRun,
  mapProcessingRun,
  mapStudyProcessingRunHistory,
  mapWorklistStudyStatusPage,
} from './restMapper';
import type {
  BulkReprocessStudiesResponseDTO,
  CreateStudyProcessingRunResponseDTO,
  ProcessingRunDetailDTO,
  StudyProcessingRunHistoryPageDTO,
  WorklistAPIResponse,
  WorklistStudyStatusPageDTO,
} from './restDTO';
import type {
  BulkStudyReprocessResponse,
  CreatedStudyProcessingRun,
  ProcessingRun,
  StudyProcessingRunHistory,
  StudyProcessingSummary,
} from './types';

export const DEFAULT_STUDY_PROCESSING_PAGE_SIZE = 25;
export const MAX_STUDY_PROCESSING_PAGE_SIZE = 100;
export const MAX_BULK_REPROCESS_STUDIES = 10;

interface HTTPResponse<T> {
  data: T;
}

export interface StudyProcessingHTTPClient {
  get<T>(
    url: string,
    config?: { params?: URLSearchParams; signal?: AbortSignal }
  ): Promise<HTTPResponse<T>>;
  post<T>(url: string, data?: unknown): Promise<HTTPResponse<T>>;
}

export interface StudyProcessingPageRequest {
  limit?: number;
  offset?: number;
}

export interface WorklistStudyStatusRequest extends StudyProcessingPageRequest {
  studyInstanceUIDs: string[];
}

export interface StudyProcessingRunHistoryRequest extends StudyProcessingPageRequest {
  studyInstanceUID: string;
}

export interface WorklistStudyStatusResult {
  summaries: StudyProcessingSummary[];
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface StudyProcessingRunHistoryResult {
  history: StudyProcessingRunHistory;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface StudyProcessingRESTRepository {
  loadWorklistStudyStatuses(
    request: WorklistStudyStatusRequest,
    signal?: AbortSignal
  ): Promise<WorklistStudyStatusResult>;
  loadStudyProcessingRunHistory(
    request: StudyProcessingRunHistoryRequest
  ): Promise<StudyProcessingRunHistoryResult>;
  loadProcessingRunDetail(runId: string): Promise<ProcessingRun>;
  reprocessStudy(studyInstanceUID: string): Promise<CreatedStudyProcessingRun>;
  reprocessStudies(studyInstanceUIDs: string[]): Promise<BulkStudyReprocessResponse>;
  // Cancels the models of the run that have not started computing and
  // returns the run as it then is. Rejects with status 409 when every
  // remaining model is already computing.
  cancelProcessingRun(runId: string): Promise<ProcessingRun>;
}

export class StudyProcessingRESTError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null) {
    super(message);
    this.name = 'StudyProcessingRESTError';
    this.status = status;
  }
}

export class StudyReprocessRESTError extends StudyProcessingRESTError {
  constructor(message: string, status: number | null) {
    super(message, status);
    this.name = 'StudyReprocessRESTError';
  }
}

function normalizePageRequest(request: StudyProcessingPageRequest): {
  limit: number;
  offset: number;
} {
  const limit = request.limit ?? DEFAULT_STUDY_PROCESSING_PAGE_SIZE;
  const offset = request.offset ?? 0;

  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_STUDY_PROCESSING_PAGE_SIZE) {
    throw new StudyProcessingRESTError(
      `Processing status page size must be between 1 and ${MAX_STUDY_PROCESSING_PAGE_SIZE}.`,
      400
    );
  }

  if (!Number.isInteger(offset) || offset < 0) {
    throw new StudyProcessingRESTError('Processing status page offset cannot be negative.', 400);
  }

  return { limit, offset };
}

function createPaginationParams(request: StudyProcessingPageRequest): URLSearchParams {
  const { limit, offset } = normalizePageRequest(request);
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  params.set('offset', String(offset));
  return params;
}

function normalizeVisibleStudyInstanceUIDs(studyInstanceUIDs: string[]): string[] {
  const normalized = [...new Set(studyInstanceUIDs.map(uid => uid.trim()).filter(Boolean))];

  if (normalized.length === 0) {
    throw new StudyProcessingRESTError(
      'At least one visible Study Instance UID is required for a worklist status request.',
      400
    );
  }

  return normalized;
}

function requiredPathIdentifier(value: string, label: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new StudyProcessingRESTError(`${label} is required.`, 400);
  }

  return encodeURIComponent(normalized);
}

function normalizeBulkStudyInstanceUIDs(studyInstanceUIDs: string[]): string[] {
  const normalized = [...new Set(studyInstanceUIDs.map(uid => uid.trim()).filter(Boolean))];

  if (normalized.length === 0 || normalized.length > MAX_BULK_REPROCESS_STUDIES) {
    throw new StudyReprocessRESTError(
      `Select between 1 and ${MAX_BULK_REPROCESS_STUDIES} studies.`,
      400
    );
  }

  return normalized;
}

function responseStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object' || !('response' in error)) {
    return null;
  }

  const response = (error as { response?: { status?: unknown } }).response;
  return typeof response?.status === 'number' ? response.status : null;
}

function safeRESTError(error: unknown): StudyProcessingRESTError {
  if (error instanceof StudyProcessingRESTError) {
    return error;
  }

  const status = responseStatus(error);
  const messageByStatus: Record<number, string> = {
    400: 'The processing status request was invalid.',
    401: 'Authentication is required to load processing status.',
    403: 'You do not have permission to view processing status.',
    404: 'The requested processing information was not found.',
    500: 'The processing status service encountered an error.',
    503: 'The processing status service is temporarily unavailable.',
  };

  return new StudyProcessingRESTError(
    (status && messageByStatus[status]) || 'Unable to load processing status.',
    status
  );
}

function safeReprocessRESTError(error: unknown): StudyReprocessRESTError {
  if (error instanceof StudyReprocessRESTError) {
    return error;
  }

  const status = responseStatus(error);
  const messageByStatus: Record<number, string> = {
    400: 'The Study Instance UID is invalid.',
    401: 'Authentication is required to reprocess this study.',
    403: 'You do not have permission to reprocess this study.',
    404: 'No processing candidates were found for this study.',
    409: 'This study already has an active processing run.',
    500: 'The processing service could not create a new run.',
    503: 'The processing service is temporarily unavailable.',
  };

  return new StudyReprocessRESTError(
    (status && messageByStatus[status]) || 'Unable to reprocess this study.',
    status
  );
}

function safeCancelRESTError(error: unknown): StudyProcessingRESTError {
  if (error instanceof StudyProcessingRESTError) {
    return error;
  }

  const status = responseStatus(error);
  const messageByStatus: Record<number, string> = {
    401: 'Authentication is required to cancel this analysis.',
    403: 'You do not have permission to cancel this analysis.',
    404: 'The analysis was not found.',
    409: 'The analysis is already computing and can no longer be cancelled.',
    500: 'The processing service could not cancel the analysis.',
    503: 'The processing service is temporarily unavailable.',
  };

  return new StudyProcessingRESTError(
    (status && messageByStatus[status]) || 'Unable to cancel this analysis.',
    status
  );
}

async function getResponseData<T>(
  client: StudyProcessingHTTPClient,
  path: string,
  params?: URLSearchParams,
  signal?: AbortSignal
): Promise<T> {
  try {
    const response = await client.get<WorklistAPIResponse<T>>(
      path,
      params ? { params, ...(signal ? { signal } : {}) } : undefined
    );

    if (!response.data.success) {
      throw new StudyProcessingRESTError('Unable to load processing status.', null);
    }

    return response.data.data;
  } catch (error: unknown) {
    throw safeRESTError(error);
  }
}

async function postResponseData<T>(client: StudyProcessingHTTPClient, path: string): Promise<T> {
  try {
    const response = await client.post<WorklistAPIResponse<T>>(path);

    if (!response.data.success) {
      throw new StudyReprocessRESTError('Unable to reprocess this study.', null);
    }

    return response.data.data;
  } catch (error: unknown) {
    throw safeReprocessRESTError(error);
  }
}

async function postBulkResponseData<T>(
  client: StudyProcessingHTTPClient,
  path: string,
  data: unknown
): Promise<T> {
  try {
    const response = await client.post<WorklistAPIResponse<T>>(path, data);

    if (!response.data.success) {
      throw new StudyReprocessRESTError('Unable to reprocess the selected studies.', null);
    }

    return response.data.data;
  } catch (error: unknown) {
    throw safeReprocessRESTError(error);
  }
}

export function createStudyProcessingRESTRepository(
  client: StudyProcessingHTTPClient = Api() as StudyProcessingHTTPClient
): StudyProcessingRESTRepository {
  return {
    async loadWorklistStudyStatuses(
      request: WorklistStudyStatusRequest,
      signal?: AbortSignal
    ): Promise<WorklistStudyStatusResult> {
      const params = createPaginationParams(request);
      normalizeVisibleStudyInstanceUIDs(request.studyInstanceUIDs).forEach(studyInstanceUID => {
        params.append('studyInstanceUID', studyInstanceUID);
      });

      const page = await getResponseData<WorklistStudyStatusPageDTO>(
        client,
        '/v1/inference/worklist/status',
        params,
        signal
      );
      return mapWorklistStudyStatusPage(page);
    },

    async loadStudyProcessingRunHistory(
      request: StudyProcessingRunHistoryRequest
    ): Promise<StudyProcessingRunHistoryResult> {
      const studyInstanceUID = requiredPathIdentifier(
        request.studyInstanceUID,
        'Study Instance UID'
      );
      const page = await getResponseData<StudyProcessingRunHistoryPageDTO>(
        client,
        `/v1/inference/worklist/studies/${studyInstanceUID}/runs`,
        createPaginationParams(request)
      );
      return mapStudyProcessingRunHistory(request.studyInstanceUID.trim(), page);
    },

    async loadProcessingRunDetail(runId: string): Promise<ProcessingRun> {
      const encodedRunId = requiredPathIdentifier(runId, 'Processing run ID');
      const run = await getResponseData<ProcessingRunDetailDTO>(
        client,
        `/v1/inference/processing/runs/${encodedRunId}`
      );
      return mapProcessingRun(run);
    },

    async cancelProcessingRun(runId: string): Promise<ProcessingRun> {
      const encodedRunId = requiredPathIdentifier(runId, 'Processing run ID');
      try {
        const response = await client.post<WorklistAPIResponse<ProcessingRunDetailDTO>>(
          `/v1/inference/processing/runs/${encodedRunId}/cancel`
        );
        if (!response.data.success) {
          throw new StudyProcessingRESTError('Unable to cancel this analysis.', null);
        }
        return mapProcessingRun(response.data.data);
      } catch (error: unknown) {
        throw safeCancelRESTError(error);
      }
    },

    async reprocessStudy(studyInstanceUID: string): Promise<CreatedStudyProcessingRun> {
      const encodedStudyInstanceUID = requiredPathIdentifier(
        studyInstanceUID,
        'Study Instance UID'
      );
      const run = await postResponseData<CreateStudyProcessingRunResponseDTO>(
        client,
        `/v1/inference/worklist/studies/${encodedStudyInstanceUID}/reprocess`
      );
      return mapCreatedStudyProcessingRun(run);
    },

    async reprocessStudies(studyInstanceUIDs: string[]): Promise<BulkStudyReprocessResponse> {
      const normalizedStudyInstanceUIDs = normalizeBulkStudyInstanceUIDs(studyInstanceUIDs);
      const response = await postBulkResponseData<BulkReprocessStudiesResponseDTO>(
        client,
        '/v1/inference/worklist/studies/reprocess-batch',
        { studyInstanceUIDs: normalizedStudyInstanceUIDs }
      );
      return mapBulkReprocessStudiesResponse(response);
    },
  };
}
