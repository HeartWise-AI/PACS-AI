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
  const [answer, setAnswer] = useState<{
    source: RunPhaseSource;
    study: string;
    advice: RunPhaseAdvice;
  } | null>(null);
  // What the last request ended on, and for which question: a status of another model, exam
  // or selection says nothing of this one.
  const [ended, setEnded] = useState<{ key: string; status: 'ready' | 'error' } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);
  // The answer of this model for this exam: another model's phases are not this one's.
  const known =
    answer && answer.source === source && answer.study === studyInstanceUID ? answer.advice : null;
  const without = !!known && known.phases.length < 2;
  const seriesKey = seriesInstanceUIDs.join('\n');
  const asks = !!source && active && !!studyInstanceUID && !!seriesKey && !without;
  const question = `${studyInstanceUID}\n\n${seriesKey}\n\n${attempt}`;
  // Decided while rendering, not in an effect: from the first render with ticked series the
  // request counts as running, so nothing can be run in between without its phase.
  const status: RunPhasesStatus = !asks
    ? 'idle'
    : ended && ended.key === question && answer?.source === source
      ? ended.status
      : ended && ended.key === question && ended.status === 'error'
        ? 'error'
        : 'loading';

  useEffect(() => {
    if (!source || !asks) {
      return undefined;
    }
    const current = ++request.current;
    const timer = setTimeout(() => {
      source.advise(studyInstanceUID, seriesKey.split('\n')).then(
        advice => {
          if (current !== request.current) return;
          setAnswer({ source, study: studyInstanceUID, advice });
          setEnded({ key: question, status: 'ready' });
        },
        () => {
          if (current !== request.current) return;
          setEnded({ key: question, status: 'error' });
        }
      );
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      request.current++;
    };
    // `question` is the exam, the series and the attempt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, asks, question]);

  return {
    status,
    phases: asks || without ? (known?.phases ?? NONE) : NONE,
    // A suggestion is about the series it was asked for: none while another is awaited.
    suggestedPhase: asks && status === 'ready' ? (known?.suggestedPhase ?? null) : null,
    reason: asks && status === 'ready' ? (known?.reason ?? null) : null,
    retry: () => setAttempt(value => value + 1),
  };
}
