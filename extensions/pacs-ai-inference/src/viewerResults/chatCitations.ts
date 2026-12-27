// Chat answers cite stored model results ("[1]"); this resolves a citation to
// the result the viewer holds, for the chat's "Open result" and "Raw result".
import type { ViewerModelResult } from './types';
import { isSameResultRun } from './viewerResultsModel';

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

export interface CitationResultActions {
  open: (() => void) | null;
  loadRawResult?: (() => Promise<unknown>) | null;
  loading?: boolean;
}

const text = (value: string | null | undefined): string => value?.trim() ?? '';

const TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/** A completion time as a text that is the same for the same time of the same kind, else null. */
function comparableTime(value: string): string | null {
  const match = TIMESTAMP.exec(value);
  if (!match) {
    return null;
  }
  const [, date, time, fraction, zone] = match;
  const wallClock = `${date}T${time}`;
  const instant = zone ? Date.parse(`${wallClock}${zone.toUpperCase()}`) : null;
  if (Number.isNaN(instant)) {
    return null;
  }
  const decimals = Number(`0.${fraction ?? 0}`);
  return instant === null ? `naive ${wallClock} ${decimals}` : `instant ${instant} ${decimals}`;
}

/**
 * True when two completion times are equal. A time with a zone is an instant. One without is only
 * compared with another one without, as written: its zone is not known and is never guessed.
 */
export function isSameCompletionTime(
  left: string | null | undefined,
  right: string | null | undefined
): boolean {
  const time = comparableTime(text(left));
  return time !== null && time === comparableTime(text(right));
}

// "v2.1.0" and "2.1.0" are one version.
const version = (value: string | null | undefined): string =>
  text(value).toLowerCase().replace(/^v/, '');

/** Two known values that differ; a missing one says nothing. */
const contradicts = (left: string, right: string): boolean => !!left && !!right && left !== right;

/** The same run listed twice (a result and the list of its runs), by an id and not by its time. */
const isListedTwice = (left: ViewerModelResult, right: ViewerModelResult): boolean =>
  !!(left.executionId || left.studyServiceJobId || left.runId) && isSameResultRun(left, right);

/**
 * The stored result a citation refers to, among the results the viewer holds and their other
 * runs, or null. Never a near match. It is either
 * - the one of the same study-service job, whose model, exam and version do not say otherwise, or
 * - when neither has a job, the one of the same model, version, exam and completion time.
 * More than one is none.
 */
export function findResultForCitation(
  citation: ModelResultCitation,
  results: readonly ViewerModelResult[]
): ViewerModelResult | null {
  const modelName = text(citation.modelName);
  const studyInstanceUID = text(citation.studyInstanceUID);
  const modelVersion = version(citation.modelVersion);
  const jobId = text(citation.studyServiceJobId);
  if (!modelName) {
    return null;
  }
  // The results before their runs: a reported result carries the list of its other runs.
  const [found, ...others] = [...results, ...results.flatMap(result => result.runs ?? [])].filter(
    result => {
      if (text(result.modelName) !== modelName || text(result.studyServiceJobId) !== jobId) {
        return false;
      }
      const study = text(result.studyInstanceUID);
      const resultVersion = version(result.modelVersion);
      return jobId
        ? !contradicts(study, studyInstanceUID) && !contradicts(resultVersion, modelVersion)
        : !!studyInstanceUID &&
            study === studyInstanceUID &&
            !!modelVersion &&
            resultVersion === modelVersion &&
            isSameCompletionTime(result.completedAt, citation.completedAt);
    }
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
  loadExecutionResult?: (request: { runId: string; executionId: string }) => Promise<unknown>;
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
  };
}
