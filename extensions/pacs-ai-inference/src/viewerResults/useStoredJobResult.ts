import { useEffect, useRef, useState } from 'react';
import type { ModelExecutionResult } from '@pacs-ai/extension-core/src/studyProcessing/types';
import type { ViewerResultsRepository } from './viewerResultsRepository';
import type { ViewerModelResult } from './types';

export type StoredJobResultState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; result: ModelExecutionResult }
  // No such endpoint (older api-pacs), no access, or no stored result.
  | { status: 'unavailable' }
  | { status: 'error' };

// Loads the stored JSON of a study-service job (no api-pacs run) when
// `enabled`; idle otherwise. A change of `reloadKey` asks again for a result that
// failed to load, and leaves one that is loaded or on its way alone.
export function useStoredJobResult(
  repository: ViewerResultsRepository,
  result: ViewerModelResult | null,
  enabled: boolean,
  reloadKey = ''
): StoredJobResultState {
  const [state, setState] = useState<StoredJobResultState>({ status: 'idle' });
  const jobId = result?.studyServiceJobId ?? null;
  const studyInstanceUID = result?.studyInstanceUID ?? null;
  // The last request; an answer to any other one is ignored.
  const requestRef = useRef<{
    repository: ViewerResultsRepository;
    key: string;
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!enabled || !result || !jobId || !repository.loadJobResult) {
      requestRef.current = null;
      setState(
        enabled && result && !repository.loadJobResult
          ? { status: 'unavailable' }
          : { status: 'idle' }
      );
      return;
    }
    const key = JSON.stringify([studyInstanceUID, jobId]);
    const last = requestRef.current;
    if (last && !last.failed && last.key === key && last.repository === repository) {
      return;
    }
    const request = { repository, key, failed: false };
    requestRef.current = request;
    setState({ status: 'loading' });
    repository.loadJobResult(result).then(
      loaded => {
        if (requestRef.current === request) {
          setState({ status: 'ready', result: loaded });
        }
      },
      (error: unknown) => {
        if (requestRef.current !== request) {
          return;
        }
        request.failed = true;
        const status =
          typeof error === 'object' && error !== null && 'status' in error
            ? (error as { status: unknown }).status
            : null;
        setState(
          status === 403 || status === 404 || status === 405 || status === 501
            ? { status: 'unavailable' }
            : { status: 'error' }
        );
      }
    );
    // The job identifies what is loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repository, enabled, jobId, studyInstanceUID, reloadKey]);

  useEffect(
    () => () => {
      requestRef.current = null;
    },
    []
  );

  return state;
}
