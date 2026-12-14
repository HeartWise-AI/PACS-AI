import { useEffect, useRef, useState } from 'react';
import type {
  DerivedUpstreamInputs,
  UpstreamInputRun,
  UpstreamInputsSource,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';

export type UpstreamInputsStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface UpstreamInputsState {
  status: UpstreamInputsStatus;
  runs: { [role: string]: UpstreamInputRun[] };
  // role -> chosen job id; a role without a run is absent.
  chosen: { [role: string]: string };
  derived: DerivedUpstreamInputs | null;
  choose: (role: string, jobId: string) => void;
}

const empty = {};

/**
 * Stored results a model reads from the study: lists the runs the user may
 * choose per role (newest chosen first) and asks the model, on open and on
 * every change, which values it computes from them.
 */
export function useUpstreamInputs(
  source: UpstreamInputsSource | null | undefined,
  studyInstanceUID: string,
  active: boolean
): UpstreamInputsState {
  const [runs, setRuns] = useState<UpstreamInputsState['runs']>(empty);
  const [chosen, setChosen] = useState<UpstreamInputsState['chosen']>(empty);
  const [derived, setDerived] = useState<DerivedUpstreamInputs | null>(null);
  const [status, setStatus] = useState<UpstreamInputsStatus>('idle');
  const request = useRef(0);

  useEffect(() => {
    if (!source || !active || !studyInstanceUID) return;
    const current = ++request.current;
    const stale = () => current !== request.current;
    setStatus('loading');
    setDerived(null);
    source
      .loadRuns(studyInstanceUID)
      .then(loaded => {
        if (stale()) return;
        setRuns(loaded);
        setChosen(
          Object.fromEntries(
            Object.entries(loaded)
              .filter(([, list]) => list.length > 0)
              .map(([role, list]) => [role, list[0].jobId])
          )
        );
      })
      .catch(() => {
        if (stale()) return;
        setRuns(empty);
        setChosen(empty);
        setStatus('error');
      });
    return () => {
      request.current++;
    };
  }, [source, studyInstanceUID, active]);

  useEffect(() => {
    if (!source || !active || !studyInstanceUID || runs === empty) return;
    if (!Object.keys(chosen).length) {
      setDerived(null);
      setStatus('ready');
      return;
    }
    const current = ++request.current;
    setStatus('loading');
    source
      .derive(studyInstanceUID, chosen)
      .then(result => {
        if (current !== request.current) return;
        setDerived(result);
        setStatus('ready');
      })
      .catch(() => {
        if (current !== request.current) return;
        setDerived(null);
        setStatus('error');
      });
    // `runs` changes with `chosen`; the chosen runs are what is derived.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, studyInstanceUID, active, chosen]);

  return {
    status: source && active ? status : 'idle',
    runs,
    chosen,
    derived,
    choose: (role, jobId) => setChosen(previous => ({ ...previous, [role]: jobId })),
  };
}
