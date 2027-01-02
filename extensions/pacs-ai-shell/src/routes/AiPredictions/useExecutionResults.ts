import { useCallback, useRef, useState } from 'react';
import {
  createModelExecutionResultClient,
  type ModelExecutionResultClient,
} from '@pacs-ai/extension-inference/src/studyProcessing/executionResultClient';
import {
  compareKeyResults,
  keyResultModel,
  type KeyResultDifference,
  summarizeKeyResult,
  type Translate,
} from './keyResults';
import type { PredictionExecution } from './types';
import type { ExamCoverage } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import type { ModelExecutionResult } from '@pacs-ai/extension-core/src/studyProcessing/types';

export type KeyResultState =
  | { status: 'none' }
  | { status: 'loading' }
  // examCoverage: what api-pacs says beside the stored result, when it says it is provisional.
  | { status: 'ready'; text: string | null; examCoverage?: ExamCoverage }
  | { status: 'error' };

// What was loaded, without its text: the text is made when shown, so it follows a change of language.
type LoadedResult =
  | { status: 'ready'; result: unknown; examCoverage?: ExamCoverage }
  | { status: 'error' };

export interface ExecutionResults {
  /** The result payload of a completed execution, loaded once per page. */
  loadResult(execution: Pick<PredictionExecution, 'runId' | 'executionId'>): Promise<unknown>;
  /** The same, with what api-pacs says of the result (its exam coverage). */
  loadExecution(
    execution: Pick<PredictionExecution, 'runId' | 'executionId'>
  ): Promise<ModelExecutionResult>;
  keyResult(execution: PredictionExecution): KeyResultState;
  /** What differs from a previous run of the model; null while either result is not loaded. */
  keyResultDifference(
    latest: PredictionExecution,
    previous: PredictionExecution
  ): KeyResultDifference | null;
  /** Starts loading the key result of a completed main-model execution. */
  requestKeyResult(execution: PredictionExecution): void;
}

export function useExecutionResults(
  t: Translate,
  client?: ModelExecutionResultClient
): ExecutionResults {
  const clientRef = useRef<ModelExecutionResultClient | null>(null);
  if (!clientRef.current) {
    clientRef.current = client ?? createModelExecutionResultClient();
  }
  const resultsRef = useRef(new Map<string, Promise<ModelExecutionResult>>());
  const [keyResults, setKeyResults] = useState<Record<string, LoadedResult>>({});
  const requestedRef = useRef(new Set<string>());

  const loadExecution = useCallback(
    (execution: Pick<PredictionExecution, 'runId' | 'executionId'>) => {
      const key = `${execution.runId}/${execution.executionId}`;
      let pending = resultsRef.current.get(key);
      if (!pending) {
        pending = (clientRef.current as ModelExecutionResultClient).loadExecutionResult({
          runId: execution.runId,
          executionId: execution.executionId,
        });
        // A failure may be retried later.
        pending.catch(() => resultsRef.current.delete(key));
        resultsRef.current.set(key, pending);
      }
      return pending;
    },
    []
  );

  const loadResult = useCallback(
    (execution: Pick<PredictionExecution, 'runId' | 'executionId'>) =>
      loadExecution(execution).then(result => result.result),
    [loadExecution]
  );

  const keyResult = useCallback(
    (execution: PredictionExecution): KeyResultState => {
      if (execution.state !== 'completed' || !keyResultModel(execution.modelName)) {
        return { status: 'none' };
      }
      const loaded = keyResults[execution.executionId];
      if (loaded?.status === 'ready') {
        const text = summarizeKeyResult(
          execution.modelName,
          loaded.result,
          t,
          execution.modelVersion
        );
        return {
          status: 'ready',
          text,
          ...(loaded.examCoverage ? { examCoverage: loaded.examCoverage } : {}),
        };
      }
      return loaded ?? { status: 'loading' };
    },
    [keyResults, t]
  );

  const keyResultDifference = useCallback(
    (latest: PredictionExecution, previous: PredictionExecution) => {
      const loaded = keyResults[latest.executionId];
      const loadedPrevious = keyResults[previous.executionId];
      return loaded?.status === 'ready' && loadedPrevious?.status === 'ready'
        ? compareKeyResults(
            latest.modelName,
            { result: loaded.result, modelVersion: latest.modelVersion },
            { result: loadedPrevious.result, modelVersion: previous.modelVersion },
            t
          )
        : null;
    },
    [keyResults, t]
  );

  const requestKeyResult = useCallback(
    (execution: PredictionExecution) => {
      if (
        execution.state !== 'completed' ||
        !keyResultModel(execution.modelName) ||
        requestedRef.current.has(execution.executionId)
      ) {
        return;
      }
      requestedRef.current.add(execution.executionId);
      loadExecution(execution).then(
        stored =>
          setKeyResults(current => ({
            ...current,
            [execution.executionId]: {
              status: 'ready',
              result: stored.result,
              ...(stored.examCoverage ? { examCoverage: stored.examCoverage } : {}),
            },
          })),
        () => {
          requestedRef.current.delete(execution.executionId);
          setKeyResults(current => ({ ...current, [execution.executionId]: { status: 'error' } }));
        }
      );
    },
    [loadExecution]
  );

  return { loadResult, loadExecution, keyResult, keyResultDifference, requestKeyResult };
}
