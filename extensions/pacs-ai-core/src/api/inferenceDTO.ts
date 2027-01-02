import type { ModelPower } from '../runStatus/modelPower';
import type { ProcessingRunOutcome } from '../studyProcessing/types';
import type { FeedbackQuestionnaire } from '../feedback/defaultRejectQuestionnaire';

export interface AddInferenceModelRequest {
  name: string;
  dockerImage: string;
  envs: string[];
  outputMode: string;
}

export interface AddOnboardingModelQuestionnaireAnswersRequest {
  modelId: string;
  onboardingModelQuestionnaireAnswers:
    | [
        {
          questionnaireId: string;
          questionnaireQuestion: string;
          questionnaireAnswerIds?: string[];
          questionnaireAnswers?: string[];
        },
      ]
    | null;
}

export interface CreateInferenceIngestionJobRequest {
  dicomModality: string;
  containerId: string;
  modelId: string;
  modelName: string;
  modelVersion: string;
  modalities: string[];
  intervalInMinutes: number;
  scheduleStartTimestamp: number;
  scheduleEndTimestamp: number;
}

export interface DeleteInferenceModelRequest {
  id: string;
}

export interface DeleteInferenceIngestionJobRequest {
  id: string;
}

export enum InferenceModelLifecycle {
  STARTING = 'starting',
  RUNNING = 'running',
  PAUSED = 'paused',
  STOPPING = 'stopping',
  STOPPED = 'stopped',
  DEGRADED = 'degraded',
  UNKNOWN = 'unknown',
}

export interface GetInferenceModelResponse {
  id: string;
  tenantId: string;
  container: {
    id: string;
    name: string;
    lifecycle: InferenceModelLifecycle;
    startedAt: number;
    finishedAt: number;
  };
  name: string;
  dockerImage: string;
  envs: { key: string; value: string }[] | string[];
  disallowedDICOMTags: string[];
  outputMode: string;
  createdAt: number;
  updatedAt: number;
}

export interface InferenceModelProvenance {
  sourceRepository: string;
  sourceRevision: string;
  modelRepository: string;
  modelRevision: string;
  weightsPath: string;
  weightsSha256: string;
}

export type InferenceModelVersionStatus = 'AVAILABLE' | 'REVOKED';

export interface GetInferenceModelVersionResponse {
  id: string;
  modelId: string;
  version: string;
  imageReference: string;
  imageDigest: string;
  provenance: InferenceModelProvenance;
  status: InferenceModelVersionStatus;
  publishedAt: number;
  active: boolean;
}

export interface DeployInferenceModelVersionResponse {
  deploymentId: string;
  status: InferenceModelDeploymentStatus;
  stage: InferenceModelDeploymentStage;
}

export type InferenceModelDeploymentStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'ROLLED_BACK'
  | 'INTERRUPTED';

export type InferenceModelDeploymentStage =
  | 'resolve_active'
  | 'resolve_version'
  | 'pull'
  | 'create_candidate'
  | 'validate_candidate'
  | 'drain_active'
  | 'prepare_candidate'
  | 'activate_candidate';

export interface InferenceModelDeploymentOperation {
  id: string;
  modelId: string;
  catalogVersionId: string;
  requestedVersion: string;
  status: InferenceModelDeploymentStatus;
  stage: InferenceModelDeploymentStage;
  sequence: number;
  errorCode?: string;
  errorMessage?: string;
  rollbackError?: string;
  createdAt: number;
  startedAt?: number;
  updatedAt: number;
  finishedAt?: number;
}

export interface GetInferenceModelDeploymentOperationResponse {
  deployment: InferenceModelDeploymentOperation;
}

export interface InferenceModelDeploymentEvent {
  deploymentId: string;
  status: InferenceModelDeploymentStatus;
  stage: InferenceModelDeploymentStage;
  sequence: number;
  timestamp: number;
  elapsedMilliseconds: number;
  terminal: boolean;
  errorCode?: string;
  errorMessage?: string;
  rollbackError?: string;
}

export interface GetInferenceModelInfoRequest {
  containerID: string;
}

export interface GetInferenceModelInfoResponse {
  modelName: string;
  version: string;
  dicomTargetLevel: string;
  dicomUploadMin: number;
  dicomUploadMax: number;
  supportedDicomModalities: string[];
  supportedDicomTags: string[];
  supportedAdditionalMetadata: InferenceAvailableAdditionalMetadata[];
  supportedOutputModes: string[];
}

export interface GetInferenceModelFactsRequest {
  containerID: string;
}

export interface GetInferenceModelFactsResponse {
  en: ModelDetails;
}

export interface GetInferenceAvailableModelsResponse {
  modelId: string;
  approveFeedbackQuestionnaires: FeedbackQuestionnaire[];
  rejectFeedbackQuestionnaires: FeedbackQuestionnaire[];
  onboardingModelQuestionnaires: [
    {
      answerOptionsEn: [{ answer: string; id: string }] | null;
      answerOptionsFr: [{ answer: string; id: string }] | null;
      correctAnswerIds?: string[];
      id: string;
      questionEn: string;
      questionFr: string;
      type: string;
    },
  ];
  containerId: string;
  containerName: string;
  registrationId?: string;
  // Only with includeSleeping: 'sleeping' = registered, container stopped
  // (the AI menu can wake it); 'waking' = its container is starting.
  state?: 'running' | 'sleeping' | 'waking';
  // Only with includeSleeping, from the api-pacs that has model power states:
  // the full state, which `state` rounds to three values. See modelPowerOf().
  power?: ModelPower;
  // Only with includeRetired: the site retired the model (RETIRED_MODELS in
  // api-pacs). It is never run; its stored results stay readable.
  retired?: boolean;
  replacedBy?: string;
  modelName: string;
  version: string;
  dicomTargetLevel: string;
  dicomUploadMin: number;
  dicomUploadMax: number;
  supportedDicomModalities: string[];
  supportedAdditionalMetadata: InferenceAvailableAdditionalMetadata[];
  supportedDicomTags: string[];
  outputMode: string;
  // Present when the model reads other models' stored results of the study.
  upstreamInputs?: UpstreamInputsDeclaration;
  modelFacts: {
    en: ModelDetails;
  };
}

export interface GetModelFeedbackByModelIDRequest {
  modelId: string;
  // Scopes the vote to one report; omitted for the model-wide (legacy) vote.
  executionId?: string | null;
}

export interface GetModelFeedbackByModelIDResponse {
  feedbackType: string;
  id: string;
  inferenceModelId: string;
  modelFeedbackAnswers: ModelFeedbackListAnswer[] | null;
  modelId: string;
  tenantId: string;
  userId: string;
}

export interface GetOnboardingModelQuestionnaireAnswersRequest {
  modelId: string;
}

export interface GetOnboardingModelQuestionnaireAnswersResponse {
  id: string;
  tenantId: string;
  userId: string;
  modelId: string;
  questionnaireId: string;
  questionnaireQuestion: string;
  questionnaireAnswerIds?: string[];
  questionnaireAnswers?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface GetInferenceIngestionJobsResponse {
  id: string;
  tenantId: string;
  containerId: string;
  dicomModality: string;
  stabilityMinutes?: number;
  intervalInMinutes?: number;
  modelId: string;
  modelName: string;
  modelVersion: string;
  modalities: string[];
  status: string;
  scheduleEndTimestamp: number;
  scheduleStartTimestamp: number;
  recentWindowMinutes?: number;
  missingPollsThreshold?: number;
  studyTimeStart?: string;
  studyTimeEnd?: string;
  createdAt: number;
  updatedAt: number;
  /** Null for jobs created before the creator was recorded; absent on older gateways. */
  createdByUserId?: string | null;
  /** Whether runs started by this job notify its creator and admins; absent on older gateways. */
  notificationsEnabled?: boolean;
}

export interface ModelDetails {
  Changelogs: { [key: string]: string } | string;
  Summary: { [key: string]: string };
  Mechanism: { [key: string]: string } | string;
  Validation_and_performance: { [key: string]: { [key: string]: string | number } } | string;
  Other_information: { [key: string]: string } | string;
  Other_results: { [key: string]: string } | string;
  Uses_and_directions: { [key: string]: string } | string;
  Warnings_and_limitations: { [key: string]: string };
}

export interface InferenceAdditionalMetadataOption {
  value: number | string;
  label: string;
}

export interface InferenceAvailableAdditionalMetadata {
  id: string;
  // Long text kept for older viewers; `label` (+ `unit`) is shown when present.
  name: string;
  type: string;
  required: boolean;
  label?: string;
  unit?: string;
  // Fields of one group are shown together under `groupLabel`.
  group?: string;
  groupLabel?: string;
  // Choices, e.g. Yes = 1 / No = 0; the option value is submitted.
  options?: InferenceAdditionalMetadataOption[];
}

export interface ImportInferenceIngestionJobsRequest {
  file: File;
}

// One model whose stored results another model reads: `modelIds` is the
// whitelist (model-info modelId), `fields` the form fields it fills.
export interface UpstreamInputRole {
  role: string;
  modelIds: string[];
  label?: string;
  fields: string[];
}

export interface UpstreamInputsDeclaration {
  modality?: string;
  roles: UpstreamInputRole[];
}

export interface UpstreamInputRun {
  jobId: string;
  modelName: string;
  modelVersion: string | null;
  completedAt: string;
}

export interface DerivedUpstreamInputs {
  fields: {
    [fieldId: string]: {
      value: number | string | boolean | null;
      // The role the value comes from.
      source: string | null;
      // False when the model computes a different value per outcome model;
      // `columns` then holds each of them.
      sameForAllModels: boolean;
      columns: { [name: string]: unknown };
      // Readable text of the value, per language.
      display?: { en?: string; fr?: string };
    };
  };
  warnings: string[];
}

export interface UpstreamInputsSource {
  declaration: UpstreamInputsDeclaration;
  // Completed runs the user may choose per role, newest first.
  loadRuns: (studyInstanceUID: string) => Promise<{ [role: string]: UpstreamInputRun[] }>;
  // The values the model computes from the chosen runs (role -> job id).
  derive: (
    studyInstanceUID: string,
    upstreamRuns: { [role: string]: string }
  ) => Promise<DerivedUpstreamInputs>;
}

// One procedure phase a run can be declared with ("post_pci"), named by the server.
export interface RunPhaseChoice {
  phase: string;
  label: { fr: string | null; en: string | null };
  // The server's warning code for a run of this phase, when it has one.
  warning?: string;
}

export interface RunPhaseAdvice {
  // The phases of the model, in its own order; fewer than two: nothing to declare.
  phases: RunPhaseChoice[];
  // The phase the server suggests for the picked series, and its reason code
  // ("after_pci_on_treated_side", "before_and_after_pci", "before_pci", "no_pci_seen").
  suggestedPhase: string | null;
  reason: string | null;
}

// For a model whose run on hand-picked series is of a procedure phase the user declares.
export interface RunPhaseSource {
  advise: (studyInstanceUID: string, seriesInstanceUIDs: string[]) => Promise<RunPhaseAdvice>;
}

// Form values are strings; `upstreamRuns` (role -> study-service job id)
// names the stored results the model reads.
export type InferenceAdditionalMetadata = {
  [key: string]: string | null | { [role: string]: string };
};

export interface PredictInferenceModelRequest {
  studyInstanceUID: string;
  seriesInstanceUIDs: string[];
  additionalMetadata: InferenceAdditionalMetadata;
}

export interface PredictInferenceModelJSONResponse {
  diagnosis: string;
  predictions: {
    [key: string]: {
      probability: number;
      confidence: string;
      presentable: boolean;
      displayResult: string;
    };
  };
  modelRecommendations: {
    en: string;
    fr: string;
    presentable: boolean;
  };
}

export interface PredictInferenceModelOHIFResponse {
  segmentation: {
    labelmap: string;
    dimensions: number[];
    label: string;
    segments: {
      [key: string]: number;
    };
  };
  measurements: number[];
}

export interface PredictInferenceModelHTMLResponse {
  htmlBase64: string;
}

export interface PredictInferenceModelPDFResponse {
  pdfBase64: string;
}

export interface PredictInferenceModelWebappResponse {
  webappPath: string;
  webappDataBase64: string;
}

export interface RemoveModelFeedbackRequest {
  modelId: string;
  // Scopes the removal to the vote on one report.
  executionId?: string | null;
}

export interface StartInferenceModelContainerRequest {
  containerID: string;
}

export interface StopInferenceModelContainerRequest {
  containerID: string;
}

export interface StartInferenceIngestionJobRequest {
  id: string;
}

export interface StopInferenceIngestionJobRequest {
  id: string;
}

export interface UpdateInferenceModelRequest {
  disallowedDICOMTags: string[];
  outputMode: string;
}

export interface UpdateModelFeedbackRequest {
  id: string | null;
  inferenceModelId: string;
  modelId: string;
  feedbackType: string;
  modelFeedbackAnswers: ModelFeedbackListAnswer[] | null;
  // The report the user was viewing when they set the vote (optional).
  runId?: string | null;
  executionId?: string | null;
  studyServiceJobId?: string | null;
}

export interface ListModelFeedbackRequest {
  // Matches either the versioned model id or the inference model id.
  model?: string;
  // RFC3339 bounds on the vote's last update.
  from?: string;
  to?: string;
  feedbackType?: 'APPROVE' | 'REJECT';
}

export interface ModelFeedbackSummaryEntry {
  modelId: string;
  inferenceModelId: string;
  version: string;
  approveCount: number;
  rejectCount: number;
  // Unix seconds.
  lastUpdatedAt: number;
}

export interface ModelFeedbackListAnswer {
  questionnaireId: string;
  questionnaireQuestion: string;
  questionnaireAnswerIds: string[];
  questionnaireAnswers: string[];
}

export interface ModelFeedbackListItem {
  id: string;
  userId: string;
  userName: string | null;
  userEmail: string | null;
  inferenceModelId: string;
  modelId: string;
  modelVersion: string;
  feedbackType: string;
  // Unix seconds.
  createdAt: number;
  updatedAt: number;
  runId: string;
  executionId: string;
  studyServiceJobId: string;
  answers: ModelFeedbackListAnswer[];
}

export interface ListModelFeedbackResponse {
  summary: ModelFeedbackSummaryEntry[];
  items: ModelFeedbackListItem[];
  truncated: boolean;
}

export interface ListFeedbackReportCountsRequest {
  // RFC3339 bounds, both required, from < to.
  from: string;
  to: string;
}

export interface FeedbackReportCount {
  modelName: string;
  modelVersion: string;
  modality: string;
  // Completed executions in the window.
  completedCount: number;
}

export interface ListFeedbackReportCountsResponse {
  from: string;
  to: string;
  models: FeedbackReportCount[];
}

export interface UpdateInferenceIngestionJobRequest {
  id: string;
  modalities: string[];
  intervalInMinutes: number;
  scheduleStartTimestamp: number;
  scheduleEndTimestamp: number;
  recentWindowMinutes?: number;
  missingPollsThreshold?: number;
  studyTimeStart?: string;
  studyTimeEnd?: string;
  /** Omit to keep the stored value. */
  notificationsEnabled?: boolean;
}

export interface UpgradeInferenceIngestionJobRequest {
  id: string;
  expectedModelVersion: string;
}

export type CandidateProcessingStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'partial'
  | 'failed'
  | '';

export interface GetInferenceIngestionCandidatesRequest {
  status?: string;
  jobId?: string;
  studyInstanceUID?: string;
}

export interface GetInferenceIngestionCandidatesResponse {
  id: string;
  studyInstanceUID: string;
  patientId: string;
  modalitiesInStudy: string;
  processingStatus: CandidateProcessingStatus;
  processingStatusAt: number;
  // Of the candidate's latest run; absent from a backend that does not send it.
  outcome?: ProcessingRunOutcome | null;
  ingestionJobId: string;
  updatedAt: number;
}

export interface InferenceGPUDevice {
  uuid: string;
  index: number | null;
  name: string | null;
  totalMemoryMiB: number | null;
  usedMemoryMiB: number | null;
  freeMemoryMiB: number | null;
  utilizationPercent: number | null;
  telemetryStatus: 'available' | 'unavailable';
  telemetrySampledAt: string | null;
  managerCapacityMiB: number;
  managerReservedMiB: number;
  managerAvailableMiB: number;
}

export interface InferenceGPUModel {
  modelId: string;
  containerId: string;
  gpuUuid: string | null;
  desiredGpuUuid: string | null;
  placementSupported: boolean;
  reason?: string;
}

export interface GetInferenceGPUsResponse {
  sampledAt: string;
  managerEnabled: boolean;
  managerReady: boolean;
  devices: InferenceGPUDevice[];
  models: InferenceGPUModel[];
}
