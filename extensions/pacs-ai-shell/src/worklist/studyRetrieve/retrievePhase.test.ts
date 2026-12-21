import { nextRetrievePhase, type RetrieveEvent, type RetrievePhase } from './retrievePhase';

const PHASES: Record<RetrievePhase['status'], RetrievePhase> = {
  idle: { status: 'idle' },
  working: { status: 'working', percent: 10 },
  failed: { status: 'failed', reason: 'timedOut' },
};

const EVENTS: Record<RetrieveEvent['type'], RetrieveEvent> = {
  start: { type: 'start' },
  progress: { type: 'progress', percent: 40 },
  opened: { type: 'opened' },
  cancel: { type: 'cancel' },
  fail: { type: 'fail', reason: 'noSource' },
  close: { type: 'close' },
};

// Every pair not listed here must be refused.
const ALLOWED: Record<string, RetrievePhase> = {
  'idle/start': { status: 'working', percent: null },
  'working/progress': { status: 'working', percent: 40 },
  'working/opened': { status: 'idle' },
  'working/cancel': { status: 'idle' },
  'working/fail': { status: 'failed', reason: 'noSource' },
  'failed/close': { status: 'idle' },
};

const pairs = Object.keys(PHASES).flatMap(status =>
  Object.keys(EVENTS).map(event => [status, event] as const)
);

describe('nextRetrievePhase', () => {
  test.each(pairs)('%s + %s', (status, event) => {
    expect(nextRetrievePhase(PHASES[status], EVENTS[event])).toEqual(
      ALLOWED[`${status}/${event}`] ?? null
    );
  });

  test('an unchanged percentage keeps the same phase object', () => {
    expect(nextRetrievePhase(PHASES.working, { type: 'progress', percent: 10 })).toBe(
      PHASES.working
    );
  });
});
