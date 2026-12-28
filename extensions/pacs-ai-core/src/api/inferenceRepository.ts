import type { AxiosResponse, AxiosError } from 'axios';
import { object } from 'prop-types';
import Api from '../pacsAPIAxios';
import { APIResponse, ErrorAPIResponse, PredictAPIResponse } from './dto';
import {
  AddInferenceModelRequest,
  AddOnboardingModelQuestionnaireAnswersRequest,
  CreateInferenceIngestionJobRequest,
  DeleteInferenceIngestionJobRequest,
  DeleteInferenceModelRequest,
  GetInferenceAvailableModelsResponse,
  GetInferenceIngestionCandidatesRequest,
  GetInferenceIngestionCandidatesResponse,
  GetInferenceIngestionJobsResponse,
  GetInferenceModelFactsRequest,
  GetInferenceModelFactsResponse,
  GetInferenceModelInfoRequest,
  GetInferenceModelInfoResponse,
  GetInferenceModelResponse,
  GetInferenceGPUsResponse,
  GetInferenceModelVersionResponse,
  DeployInferenceModelVersionResponse,
  GetInferenceModelDeploymentOperationResponse,
  GetModelFeedbackByModelIDRequest,
  GetModelFeedbackByModelIDResponse,
  ListFeedbackReportCountsRequest,
  ListFeedbackReportCountsResponse,
  ListModelFeedbackRequest,
  ListModelFeedbackResponse,
  GetOnboardingModelQuestionnaireAnswersRequest,
  GetOnboardingModelQuestionnaireAnswersResponse,
  ImportInferenceIngestionJobsRequest,
  PredictInferenceModelRequest,
  RemoveModelFeedbackRequest,
  StartInferenceIngestionJobRequest,
  StartInferenceModelContainerRequest,
  StopInferenceIngestionJobRequest,
  StopInferenceModelContainerRequest,
  UpdateInferenceIngestionJobRequest,
  UpgradeInferenceIngestionJobRequest,
  UpdateInferenceModelRequest,
  UpdateModelFeedbackRequest,
} from './inferenceDTO';

// The report a vote is read or removed for. A report without an execution is named by its
// study-service job as well: api-pacs then looks under that job's vote.
function feedbackReportParams(request: {
  executionId?: string | null;
  studyServiceJobId?: string | null;
}): { executionId?: string; studyServiceJobId?: string } | undefined {
  if (!request.executionId && !request.studyServiceJobId) {
    return undefined;
  }
  return {
    ...(request.executionId ? { executionId: request.executionId } : {}),
    ...(request.studyServiceJobId ? { studyServiceJobId: request.studyServiceJobId } : {}),
  };
}

const inferenceRepository = {
  /**
   * Add inference model
   *
   * @param   {AddInferenceModelRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async AddInferenceModel(request: AddInferenceModelRequest): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/inference/model/add`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Add onboarding model questionnaire answers request
   *
   * @param   {AddOnboardingModelQuestionnaireAnswersRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async AddOnboardingModelQuestionnaireAnswers(
    request: AddOnboardingModelQuestionnaireAnswersRequest
  ): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/inference/onboarding-model-questionnaire-answers/add`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Create inference ingestion job
   *
   * @param   {CreateInferenceIngestionJobRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async CreateInferenceIngestionJob(
    request: CreateInferenceIngestionJobRequest
  ): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/inference/ingestion/job/create`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Delete inference model
   *
   * @param   {DeleteInferenceModelRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async DeleteInferenceModel(request: DeleteInferenceModelRequest): Promise<APIResponse<void>> {
    return Api()
      .delete(`/v1/inference/model/${request.id}/remove`)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Delete inference ingestion job
   *
   * @param   {DeleteInferenceIngestionJobRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async DeleteInferenceIngestionJob(
    request: DeleteInferenceIngestionJobRequest
  ): Promise<APIResponse<void>> {
    return Api()
      .delete(`/v1/inference/ingestion/job/${request.id}/remove`)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Get inference models
   *
   * @return  {Promise<APIResponse><GetInferenceModelResponse>}
   */
  async GetInferenceModels(): Promise<APIResponse<GetInferenceModelResponse[]>> {
    return Api()
      .get(`/v1/inference/model/list`)
      .then((response: AxiosResponse<APIResponse<GetInferenceModelResponse[]>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  async GetInferenceModelVersions(
    modelId: string
  ): Promise<APIResponse<GetInferenceModelVersionResponse[]>> {
    return Api()
      .get(`/v1/inference/model/${modelId}/versions`)
      .then((response: AxiosResponse<APIResponse<GetInferenceModelVersionResponse[]>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  async GetInferenceGPUs(signal?: AbortSignal): Promise<APIResponse<GetInferenceGPUsResponse>> {
    return Api()
      .get('/v1/inference/gpus', { signal })
      .then((response: AxiosResponse<APIResponse<GetInferenceGPUsResponse>>) => response.data)
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        throw {
          ...(error.response?.data || { message: error.message }),
          status: error.response?.status,
        };
      });
  },
  async SetInferenceModelGPUPlacement(
    modelId: string,
    gpuUuid: string,
    expectedContainerId: string
  ): Promise<APIResponse<DeployInferenceModelVersionResponse>> {
    return Api()
      .post(`/v1/inference/model/${modelId}/gpu-placement`, { gpuUuid, expectedContainerId })
      .then(
        (response: AxiosResponse<APIResponse<DeployInferenceModelVersionResponse>>) => response.data
      )
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        throw error.response?.data || error;
      });
  },
  async DeployInferenceModelVersion(
    modelId: string,
    versionId: string
  ): Promise<APIResponse<DeployInferenceModelVersionResponse>> {
    return Api()
      .post(`/v1/inference/model/${modelId}/versions/${versionId}/deploy`)
      .then((response: AxiosResponse<APIResponse<DeployInferenceModelVersionResponse>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  async GetInferenceModelDeploymentOperation(
    modelId: string,
    deploymentId: string
  ): Promise<APIResponse<GetInferenceModelDeploymentOperationResponse>> {
    return Api()
      .get(`/v1/inference/model/${modelId}/deployments/${deploymentId}`)
      .then(
        (response: AxiosResponse<APIResponse<GetInferenceModelDeploymentOperationResponse>>) =>
          response.data
      )
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Get inference model info
   *
   * @param   {GetInferenceModelInfoRequest}  request
   *
   * @return  {Promise<APIResponse><GetInferenceModelInfoResponse>}
   */
  async GetInferenceModelInfo(
    request: GetInferenceModelInfoRequest
  ): Promise<APIResponse<GetInferenceModelInfoResponse>> {
    return Api()
      .get(`/v1/inference/model/proxy/container/${request.containerID}/info`)
      .then((response: AxiosResponse<APIResponse<GetInferenceModelInfoResponse>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Get inference model facts
   *
   * @param   {GetInferenceModelFactsRequest}  request
   *
   * @return  {Promise<APIResponse><GetInferenceModelFactsResponse>}
   */
  async GetInferenceModelFacts(
    request: GetInferenceModelFactsRequest
  ): Promise<APIResponse<GetInferenceModelFactsResponse>> {
    return Api()
      .get(`/v1/inference/model/proxy/container/${request.containerID}/facts`)
      .then((response: AxiosResponse<APIResponse<GetInferenceModelFactsResponse>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Get inference available models
   *
   * @return  {Promise<APIResponse><GetInferenceAvailableModelsResponse>}
   */
  async GetInferenceAvailableModels(options?: {
    includeSleeping?: boolean;
  }): Promise<APIResponse<GetInferenceAvailableModelsResponse[]>> {
    return Api()
      .get(`/v1/inference/model/proxy/available`, {
        params: options?.includeSleeping ? { includeSleeping: true } : undefined,
      })
      .then((response: AxiosResponse<APIResponse<GetInferenceAvailableModelsResponse[]>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Start a sleeping model (registered, container stopped). Idempotent: a model
   * already running or starting is reported as such. 409 when no GPU has room.
   */
  async WakeInferenceModel(
    registrationId: string
  ): Promise<APIResponse<{ state: string; containerId: string; requiredMiB?: number }>> {
    return Api()
      .post(`/v1/inference/model/proxy/${encodeURIComponent(registrationId)}/wake`)
      .then(response => response.data)
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /** Null means the user has not voted yet. Other lookup failures must block edits. */
  async GetModelFeedbackByModelID(
    request: GetModelFeedbackByModelIDRequest
  ): Promise<APIResponse<GetModelFeedbackByModelIDResponse | null>> {
    return Api()
      .get(`/v1/inference/model/${request.modelId}/feedback`, {
        params: feedbackReportParams(request),
      })
      .then(
        (response: AxiosResponse<APIResponse<GetModelFeedbackByModelIDResponse>>) => response.data
      )
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        if (response?.status === 404 && response.data?.errorCode === 'MISSING_RECORD') {
          return { success: true, message: '', data: null };
        }
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * List the tenant's model feedback (workspace owners and administrators).
   *
   * @param   {ListModelFeedbackRequest}  request
   *
   * @return  {Promise<APIResponse><ListModelFeedbackResponse>}
   */
  async ListModelFeedback(
    request: ListModelFeedbackRequest = {}
  ): Promise<APIResponse<ListModelFeedbackResponse>> {
    return Api()
      .get(`/v1/inference/model/feedback/list`, { params: request })
      .then((response: AxiosResponse<APIResponse<ListModelFeedbackResponse>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Completed reports per model in a window, the denominator for "reports
   * rated" (workspace owners and administrators).
   *
   * @param   {ListFeedbackReportCountsRequest}  request
   *
   * @return  {Promise<APIResponse><ListFeedbackReportCountsResponse>}
   */
  async ListFeedbackReportCounts(
    request: ListFeedbackReportCountsRequest
  ): Promise<APIResponse<ListFeedbackReportCountsResponse>> {
    return Api()
      .get(`/v1/inference/model/feedback/report-counts`, { params: request })
      .then((response: AxiosResponse<APIResponse<ListFeedbackReportCountsResponse>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Get onboarding model questionnaire answers
   *
   * @return  {Promise<APIResponse><GetOnboardingModelQuestionnaireAnswersResponse[]>}
   */
  async GetOnboardingModelQuestionnaireAnswers(
    request: GetOnboardingModelQuestionnaireAnswersRequest
  ): Promise<APIResponse<GetOnboardingModelQuestionnaireAnswersResponse[]>> {
    return Api()
      .get(`/v1/inference/onboarding-model-questionnaire-answers`, {
        params: { modelId: request.modelId },
      })
      .then(
        (
          response: AxiosResponse<APIResponse<GetOnboardingModelQuestionnaireAnswersResponse[]>>
        ) => {
          const { data } = response;
          return data;
        }
      )
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Get inference ingestion jobs
   *
   * @return  {Promise<APIResponse><GetInferenceIngestionJobsResponse[]>}
   */
  async GetInferenceIngestionJobs(): Promise<APIResponse<GetInferenceIngestionJobsResponse[]>> {
    return Api()
      .get(`/v1/inference/ingestion/jobs`)
      .then((response: AxiosResponse<APIResponse<GetInferenceIngestionJobsResponse[]>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Get inference ingestion candidates
   *
   * @param   {GetInferenceIngestionCandidatesRequest}  request
   *
   * @return  {Promise<APIResponse><GetInferenceIngestionCandidatesResponse[]>}
   */
  async GetInferenceIngestionCandidates(
    request: GetInferenceIngestionCandidatesRequest = {}
  ): Promise<APIResponse<GetInferenceIngestionCandidatesResponse[]>> {
    return Api()
      .get(`/v1/inference/ingestion/candidates`, { params: request })
      .then((response: AxiosResponse<APIResponse<GetInferenceIngestionCandidatesResponse[]>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Import inference ingestion jobs from a CSV file
   *
   * @param   {ImportInferenceIngestionJobsRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async ImportInferenceIngestionJobs(
    request: ImportInferenceIngestionJobsRequest
  ): Promise<APIResponse<void>> {
    const formData = new FormData();
    formData.append('file', request.file, request.file.name);

    return Api()
      .post(`/v1/inference/ingestion/jobs/import`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Predict inference model
   *
   * @param   {PredictInferenceModelRequest}  request
   *
   * @return  {Promise<PredictAPIResponse><T>}
   */
  async PredictInferenceModel<T>(
    containerId: string,
    request: PredictInferenceModelRequest
  ): Promise<PredictAPIResponse<T>> {
    return Api()
      .post(`/v1/inference/model/proxy/container/${containerId}/predict`, request)
      .then((response: AxiosResponse<PredictAPIResponse<T>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Remove model feedback
   *
   * @param   {RemoveModelFeedbackRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async RemoveModelFeedback(request: RemoveModelFeedbackRequest): Promise<APIResponse<void>> {
    return Api()
      .delete(`/v1/inference/model/${request.modelId}/feedback/remove`, {
        params: feedbackReportParams(request),
      })
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Start inference model container
   *
   * @param   {StartInferenceModelContainerRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async StartInferenceModelContainer(
    request: StartInferenceModelContainerRequest
  ): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/inference/model/container/${request.containerID}/start`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Stop inference model container
   *
   * @param   {StopInferenceModelContainerRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async StopInferenceModelContainer(
    request: StopInferenceModelContainerRequest
  ): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/inference/model/container/${request.containerID}/stop`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Start inference ingestion job
   *
   * @param   {StartInferenceIngestionJobRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async StartInferenceIngestionJob(
    request: StartInferenceIngestionJobRequest
  ): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/inference/ingestion/job/${request.id}/start`)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Stop inference ingestion job
   *
   * @param   {StopInferenceIngestionJobRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async StopInferenceIngestionJob(
    request: StopInferenceIngestionJobRequest
  ): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/inference/ingestion/job/${request.id}/stop`)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Update inference model
   *
   * @param   {UpdateInferenceModelRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async UpdateInferenceModel(
    containerID: string,
    request: UpdateInferenceModelRequest
  ): Promise<APIResponse<void>> {
    return Api()
      .put(`/v1/inference/model/${containerID}/update`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Update model feedback
   *
   * @param   {UpdateModelFeedbackRequest<APIResponse><void>}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async UpdateModelFeedback(request: UpdateModelFeedbackRequest): Promise<APIResponse<void>> {
    return Api()
      .put(`/v1/inference/model/feedback/update`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Update inference ingestion job
   *
   * @param   {UpdateInferenceIngestionJobRequest}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async UpdateInferenceIngestionJob(
    request: UpdateInferenceIngestionJobRequest
  ): Promise<APIResponse<void>> {
    return Api()
      .put(`/v1/inference/ingestion/job/${request.id}/update`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /** Retarget a stopped ingestion job to its model's current managed deployment. */
  async UpgradeInferenceIngestionJob(
    request: UpgradeInferenceIngestionJobRequest
  ): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/inference/ingestion/job/${request.id}/upgrade`, {
        expectedModelVersion: request.expectedModelVersion,
      })
      .then((response: AxiosResponse<APIResponse<void>>) => response.data)
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
};

export default inferenceRepository;
