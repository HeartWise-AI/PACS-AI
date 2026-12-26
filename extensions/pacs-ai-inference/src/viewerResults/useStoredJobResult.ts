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
// failed to load, and leaves one that is loaded or on its way alone. Right after
// a switch of job the state is "loading", never that of the job before.
export function useStoredJobResult(
  repository: ViewerResultsRepository,
  result: ViewerModelResult | null,
  enabled: boolean,
  reloadKey = ''
): StoredJobResultState {
  const [stored, setStored] = useState<{ key: string | null; state: StoredJobResultState }>({
    key: null,
    state: { status: 'idle' },
  });
  const jobId = result?.studyServiceJobId ?? null;
  const studyInstanceUID = result?.studyInstanceUID ?? null;
  const jobKey = jobId ? JSON.stringify([studyInstanceUID, jobId]) : null;
  // The last request; an answer to any other one is ignored.
  const requestRef = useRef<{
    repository: ViewerResultsRepository;
    key: string;
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    const key = jobKey;
    const setState = (state: StoredJobResultState) => setStored({ key, state });
    if (!enabled || !result || !jobId || !repository.loadJobResult) {
      requestRef.current = null;
      setState(
        enabled && result && !repository.loadJobResult
          ? { status: 'unavailable' }
          : { status: 'idle' }
      );
      return;
    }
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
  }, [repository, enabled, jobKey, reloadKey]);

  useEffect(
    () => () => {
      requestRef.current = null;
    },
    []
  );

  if (stored.key === jobKey) {
    return stored.state;
  }
  return enabled && jobKey ? { status: 'loading' } : { status: 'idle' };
}
