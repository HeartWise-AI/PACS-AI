import { isProvisional } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import type {
  ModelExecution,
  ProcessingRun,
} from '@pacs-ai/extension-core/src/studyProcessing/types';

/**
 * True for an execution whose result was made while the exam was still arriving. Only an
 * execution that has a result (completed) can be provisional: one that waits, runs, failed,
 * was skipped or cancelled has nothing to qualify. Read on the execution itself, never by
 * the name of its model.
 */
export function isProvisionalExecution(execution: ModelExecution): boolean {
  return execution.status === 'completed' && isProvisional(execution);
}

/** The runs of the history say it on their executions, one known by its status on itself. */
export function hasProvisionalResult(run: ProcessingRun): boolean {
  return run.modelExecutions.some(isProvisionalExecution) || isProvisional(run);
}
