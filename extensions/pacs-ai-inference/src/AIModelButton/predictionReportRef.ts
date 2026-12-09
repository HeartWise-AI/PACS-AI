import type { FeedbackReportRef } from '../AddModelFeedback';

/**
 * The report reference of a direct prediction: the MedLog run api-pacs logged
 * it under (medlogRunId) stands as its execution, as the result drawer passes
 * a job's execution id. A vote then names the report it rates. Undefined when
 * the prediction was not logged, which leaves the vote on the model.
 */
export function predictionReportRefOf(medlogRunId?: string | null): FeedbackReportRef | undefined {
  const runId = typeof medlogRunId === 'string' ? medlogRunId.trim() : '';
  return runId ? { executionId: runId } : undefined;
}
