import { isProvisional } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import Api from '@pacs-ai/extension-core/src/pacsAPIAxios';
import type {
  DerivedUpstreamInputs,
  GetInferenceAvailableModelsResponse,
  UpstreamInputRun,
  UpstreamInputsDeclaration,
  UpstreamInputsSource,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';
import { withoutModelFlag } from '@pacs-ai/extension-core/src/utils/modelFlag';
import type { ViewerModelResult } from '../viewerResults/types';
import { resultDicomModalities } from '../viewerResults/viewerResultsModel';
import { createViewerResultsRepository } from '../viewerResults/viewerResultsRepository';
import { isDiagnosticResult } from '../viewerResults/procedurePhases';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The model's declaration, or null when it is absent or unusable. */
export function upstreamInputsOf(
  model: Pick<GetInferenceAvailableModelsResponse, 'upstreamInputs'> | null | undefined
): UpstreamInputsDeclaration | null {
  const declared = model?.upstreamInputs;
  if (!isRecord(declared) || !Array.isArray(declared.roles)) return null;
  const roles = declared.roles.filter(
    role =>
      isRecord(role) &&
      typeof role.role === 'string' &&
      role.role !== '' &&
      Array.isArray(role.modelIds) &&
      Array.isArray(role.fields)
  );
  return roles.length ? { ...declared, roles } : null;
}

/**
 * Completed runs of the study that a role accepts, newest first: runs of a
 * whitelisted model (model-info modelId), of the declared modality, that the
 * backend can resolve (they carry a study-service job id).
 */
export function upstreamRunsByRole(
  declaration: UpstreamInputsDeclaration,
  results: ViewerModelResult[]
): Record<string, UpstreamInputRun[]> {
  const modality = declaration.modality?.trim().toUpperCase();
  const listed = results.flatMap(result => (result.runs?.length ? result.runs : [result]));
  const byRole: Record<string, UpstreamInputRun[]> = {};
  for (const role of declaration.roles) {
    const seen = new Set<string>();
    byRole[role.role] = listed
      .filter(run => {
        const jobId = run.studyServiceJobId;
        if (!jobId || seen.has(jobId) || !run.completedAt) return false;
        // Only the diagnostic run of an exam is an upstream input: a run of another procedure
        // phase (post-PCI) is never offered, nor chosen by default. api-pacs refuses it too.
        if (!isDiagnosticResult(run)) return false;
        // Nor a provisional run: what is derived from it would be derived from part of the exam.
        if (isProvisional(run)) return false;
        if (!run.artifactModelId || !role.modelIds.includes(run.artifactModelId)) return false;
        // A run names its modality as the result does ("angiogram"), the
        // declaration as DICOM does ("XA"); an unknown name is not excluded.
        const runModalities = resultDicomModalities(run.modality);
        if (modality && runModalities && !runModalities.includes(modality)) return false;
        seen.add(jobId);
        return true;
      })
      .map(run => ({
        jobId: run.studyServiceJobId as string,
        modelName: run.modelName,
        modelVersion: run.modelVersion,
        completedAt: run.completedAt as string,
      }))
      .sort((left, right) => Date.parse(right.completedAt) - Date.parse(left.completedAt));
  }
  return byRole;
}

/** The preview answer, reduced to what the form reads. */
export function mapDerivedUpstreamInputs(body: unknown): DerivedUpstreamInputs {
  const data = isRecord(body) && isRecord(body.data) && 'success' in body ? body.data : body;
  const fields: DerivedUpstreamInputs['fields'] = {};
  if (isRecord(data) && isRecord(data.fields)) {
    for (const [id, field] of Object.entries(data.fields)) {
      if (!isRecord(field)) continue;
      const value = field.value;
      fields[id] = {
        value:
          typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean'
            ? value
            : null,
        source: typeof field.source === 'string' ? field.source : null,
        sameForAllModels: field.sameForAllModels !== false,
        columns: isRecord(field.columns) ? field.columns : {},
      };
      // Readable text of the value ("Yes (probability 0.63)"), per language.
      const texts = isRecord(field.display) ? field.display : {};
      const display: { en?: string; fr?: string } = {};
      for (const language of ['en', 'fr'] as const) {
        const text = texts[language];
        const shown = typeof text === 'string' ? withoutModelFlag(text) : '';
        if (shown.trim()) {
          display[language] = shown;
        }
      }
      if (Object.keys(display).length) {
        fields[id].display = display;
      }
    }
  }
  const warnings =
    isRecord(data) && Array.isArray(data.warnings)
      ? data.warnings.filter((warning): warning is string => typeof warning === 'string')
      : [];
  return { fields, warnings };
}

interface UpstreamHTTPClient {
  post<T>(url: string, body?: unknown): Promise<{ data: T }>;
}

/**
 * What the pre-inference form needs for a model that reads other models'
 * stored results; null for every other model.
 */
export function createUpstreamInputsSource(
  model: GetInferenceAvailableModelsResponse | null | undefined,
  dependencies: {
    loadLatestResults?: (studyInstanceUID: string) => Promise<ViewerModelResult[]>;
    client?: UpstreamHTTPClient;
  } = {}
): UpstreamInputsSource | null {
  const declaration = upstreamInputsOf(model);
  const modelId = model?.modelId?.trim();
  if (!declaration || !modelId) return null;
  const loadLatestResults =
    dependencies.loadLatestResults ??
    ((studyInstanceUID: string) =>
      createViewerResultsRepository().loadLatestResults(studyInstanceUID));

  return {
    declaration,
    async loadRuns(studyInstanceUID) {
      return upstreamRunsByRole(declaration, await loadLatestResults(studyInstanceUID));
    },
    async derive(studyInstanceUID, upstreamRuns) {
      const client = dependencies.client ?? (Api() as UpstreamHTTPClient);
      const response = await client.post<unknown>(
        `/v1/inference/worklist/studies/${encodeURIComponent(studyInstanceUID)}/models/${encodeURIComponent(modelId)}/derive-inputs`,
        { upstreamRuns }
      );
      return mapDerivedUpstreamInputs(response.data);
    },
  };
}
