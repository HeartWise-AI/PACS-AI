import { useEffect, useRef, useState } from 'react';
import type {
  RunPhaseAdvice,
  RunPhaseChoice,
  RunPhaseSource,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';

export type RunPhasesStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface RunPhasesState {
  // 'idle': nothing to ask (no source, automatic selection, or a model without phases).
  status: RunPhasesStatus;
  // The phases a run of the model can be declared with; fewer than two: nothing to declare.
  phases: RunPhaseChoice[];
  // What the server suggests for the ticked series, with its reason code; null: no suggestion.
  suggestedPhase: string | null;
  reason: string | null;
  retry: () => void;
}

const NONE: RunPhaseChoice[] = [];
// Ticking a range changes the selection several times in a row: one request for the last.
const SETTLE_MS = 250;

/**
 * The procedure phases a run on hand-picked series can be declared with, asked again when the
 * ticked series change (the suggestion depends on them). The phases last read stay shown while
 * a new answer is awaited. A model found to have no phase for an exam is not asked again.
 */
export function useRunPhases(
  source: RunPhaseSource | null | undefined,
  studyInstanceUID: string,
  seriesInstanceUIDs: string[],
  active: boolean
): RunPhasesState {
  const [answer, setAnswer] = useState<{ study: string; advice: RunPhaseAdvice } | null>(null);
  const [status, setStatus] = useState<RunPhasesStatus>('idle');
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);
  const known = answer && answer.study === studyInstanceUID ? answer.advice : null;
  const without = !!known && known.phases.length < 2;
  const seriesKey = seriesInstanceUIDs.join('\n');
  const asks = !!source && active && !!studyInstanceUID && !!seriesKey && !without;

  useEffect(() => {
    if (!source || !asks) {
      return undefined;
    }
    const current = ++request.current;
    setStatus('loading');
    const timer = setTimeout(() => {
      source.advise(studyInstanceUID, seriesKey.split('\n')).then(
        advice => {
          if (current !== request.current) return;
          setAnswer({ study: studyInstanceUID, advice });
          setStatus('ready');
        },
        () => {
          if (current !== request.current) return;
          setStatus('error');
        }
      );
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      request.current++;
    };
  }, [source, asks, studyInstanceUID, seriesKey, attempt]);

  return {
    status: asks ? status : 'idle',
    phases: asks || without ? (known?.phases ?? NONE) : NONE,
    // A suggestion is about the series it was asked for: none while another is awaited.
    suggestedPhase: asks && status === 'ready' ? (known?.suggestedPhase ?? null) : null,
    reason: asks && status === 'ready' ? (known?.reason ?? null) : null,
    retry: () => setAttempt(value => value + 1),
  };
}
