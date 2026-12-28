// The state of "retrieve a study from the hospital PACS, then open it" on the
// work list. The modal is drawn from this value only.
//
//   idle    -- start -->    working
//   working -- progress --> working
//   working -- opened -->   idle      (the viewer opens)
//   working -- cancel -->   idle
//   working -- fail -->     failed
//   failed  -- close -->    idle

import type { OpenStudyFailure } from '@pacs-ai/extension-inference/src/studyRefresh/openStudyRetrieve';
import type { PacsRetrieveFailure } from '@pacs-ai/extension-inference/src/studyRefresh/pacsRetrieveFailure';

export type RetrievePhase =
  | { status: 'idle' }
  // percent: share of the retrieve jobs completed, null while unknown.
  | { status: 'working'; percent: number | null }
  // failure: what the retrieval jobs answered, when they failed.
  | { status: 'failed'; reason: OpenStudyFailure; failure?: PacsRetrieveFailure };

export type RetrieveEvent =
  | { type: 'start' }
  | { type: 'progress'; percent: number | null }
  | { type: 'opened' }
  | { type: 'cancel' }
  | { type: 'fail'; reason: OpenStudyFailure; failure?: PacsRetrieveFailure }
  | { type: 'close' };

export const IDLE: RetrievePhase = { status: 'idle' };

type Transitions = {
  [S in RetrievePhase['status']]: {
    [E in RetrieveEvent['type']]?: (
      event: Extract<RetrieveEvent, { type: E }>,
      phase: Extract<RetrievePhase, { status: S }>
    ) => RetrievePhase;
  };
};

const TRANSITIONS: Transitions = {
  idle: {
    start: () => ({ status: 'working', percent: null }),
  },
  working: {
    // The same object when nothing changed, so the work list is not drawn again.
    progress: ({ percent }, phase) =>
      phase.percent === percent ? phase : { status: 'working', percent },
    opened: () => IDLE,
    cancel: () => IDLE,
    fail: ({ reason, failure }) =>
      failure ? { status: 'failed', reason, failure } : { status: 'failed', reason },
  },
  failed: {
    close: () => IDLE,
  },
};

/** The next phase, or null when the event is not allowed in this phase. */
export function nextRetrievePhase(
  phase: RetrievePhase,
  event: RetrieveEvent
): RetrievePhase | null {
  const transition = TRANSITIONS[phase.status][event.type] as
    | ((event: RetrieveEvent, phase: RetrievePhase) => RetrievePhase)
    | undefined;
  return transition ? transition(event, phase) : null;
}
