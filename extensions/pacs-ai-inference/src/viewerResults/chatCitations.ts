// Chat answers cite stored model results ("[1]"); this resolves a citation to
// the result the viewer holds, for the chat's "Open result" and "Raw result".
import {
  mapExamCoverage,
  type ExamCoverage,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import type { ViewerModelResult } from './types';

// The fields of a chat `model_result` citation used here (chat backend
// contract, "Citations"); structural, so this module does not depend on the
// chat component.
export interface ModelResultCitation {
  modelName: string;
  modelVersion?: string | null;
  studyInstanceUID?: string | null;
  studyServiceJobId?: string | null;
  completedAt?: string | null;
}

interface RawResult {
  result: unknown;
  examCoverage?: ExamCoverage;
}

export interface CitationResultActions {
  open: (() => void) | null;
  loadRawResult?: (() => Promise<RawResult>) | null;
  loading?: boolean;
  examCoverage?: ExamCoverage;
}

const text = (value: string | null | undefined): string => value?.trim() ?? '';

// "v2.1.0" and "2.1.0" are one version.
const version = (value: string | null | undefined): string =>
  text(value).toLowerCase().replace(/^v/, '');

/** Two known values that differ; a missing one says nothing. */
const contradicts = (left: string, right: string): boolean => !!left && !!right && left !== right;

const RUN_FIELDS = [
  'executionId',
  'runId',
  'studyServiceJobId',
  'modelVersion',
  'modality',
  'completedAt',
] as const;

/** One result listed twice (a result and the list of its runs): every field of its run agrees. */
const isListedTwice = (left: ViewerModelResult, right: ViewerModelResult): boolean =>
  left === right || RUN_FIELDS.every(field => text(left[field]) === text(right[field]));

/**
 * The stored result a citation refers to, among the results the viewer holds and their other
 * runs, or null. Never a near match: it is the only one of the same model, exam and study-service
 * job, all three known on both sides, and its version is not another one. A completion time
 * decides nothing.
 */
export function findResultForCitation(
  citation: ModelResultCitation,
  results: readonly ViewerModelResult[]
): ViewerModelResult | null {
  const modelName = text(citation.modelName);
  const studyInstanceUID = text(citation.studyInstanceUID);
  const jobId = text(citation.studyServiceJobId);
  if (!modelName || !studyInstanceUID || !jobId) {
    return null;
  }
  // The results before their runs: a reported result carries the list of its other runs.
  const [found, ...others] = [...results, ...results.flatMap(result => result.runs ?? [])].filter(
    result =>
      text(result.modelName) === modelName &&
      text(result.studyInstanceUID) === studyInstanceUID &&
      text(result.studyServiceJobId) === jobId &&
      !contradicts(version(result.modelVersion), version(citation.modelVersion))
  );
  return found && others.every(other => isListedTwice(found, other)) ? found : null;
}

export interface CitationResultHostOptions {
  // False when the user may not view stored results.
  canViewResults: boolean;
  results: readonly ViewerModelResult[];
  // True while the results are not loaded yet.
  resultsLoading?: boolean;
  openResult: (result: ViewerModelResult) => void;
  // Loads the stored result data of a run's model execution.
  loadExecutionResult?: (request: { runId: string; executionId: string }) => Promise<RawResult>;
}

/**
 * What the chat can do with a cited model result: open it in the result
 * drawer when the viewer holds it, and load its raw data when the result has
 * a model execution (the only stored data the viewer can read).
 */
export function resolveCitationResultActions(
  citation: ModelResultCitation,
  {
    canViewResults,
    results,
    resultsLoading,
    openResult,
    loadExecutionResult,
  }: CitationResultHostOptions
): CitationResultActions {
  if (!canViewResults) {
    return { open: null, loadRawResult: null };
  }
  const result = findResultForCitation(citation, results);
  if (!result) {
    return { open: null, loadRawResult: null, loading: !!resultsLoading };
  }
  const { runId, executionId } = result;
  return {
    open: () => openResult(result),
    loadRawResult:
      loadExecutionResult && runId && executionId
        ? () => loadExecutionResult({ runId, executionId })
        : null,
    ...mapExamCoverage(result.examCoverage),
  };
}
