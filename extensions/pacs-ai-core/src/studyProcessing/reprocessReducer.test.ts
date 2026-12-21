import { studyProcessingSummaryFixtures } from './fixtures';
import {
  createIdleStudyReprocessRequestEntry,
  initialStudyReprocessRequestState,
  awaitsRequestedRun,
  isReprocessBlocked,
  studyReprocessRequestReducer,
} from './reprocessReducer';

const createdRun = {
  id: 'run-2',
  runNumber: 2,
  trigger: 'MANUAL_REPROCESS' as const,
  phase: 'QUEUED' as const,
  expectedModels: 3,
};

describe('studyReprocessRequestReducer', () => {
  it('tracks submission and success independently by Study Instance UID', () => {
    const submitting = studyReprocessRequestReducer(initialStudyReprocessRequestState, {
      type: 'reprocess.started',
      studyInstanceUID: 'study-a',
    });
    const succeeded = studyReprocessRequestReducer(submitting, {
      type: 'reprocess.succeeded',
      studyInstanceUID: 'study-a',
      createdRun,
    });

    expect(succeeded.entriesByStudyInstanceUID['study-a']).toEqual({
      status: 'success',
      createdRun,
      error: null,
    });
    expect(succeeded.entriesByStudyInstanceUID['study-b']).toBeUndefined();
  });

  it('keeps existing data visible when a later request fails', () => {
    const previous = {
      entriesByStudyInstanceUID: {
        'study-a': { status: 'success' as const, createdRun, error: null },
      },
    };
    const error = new Error('conflict');

    const failed = studyReprocessRequestReducer(previous, {
      type: 'reprocess.failed',
      studyInstanceUID: 'study-a',
      error,
    });

    expect(failed.entriesByStudyInstanceUID['study-a']).toEqual({
      status: 'error',
      createdRun,
      error,
    });
  });

  it('dismisses one result and clears every request on an auth lifecycle change', () => {
    const populated = studyReprocessRequestReducer(initialStudyReprocessRequestState, {
      type: 'reprocess.started',
      studyInstanceUID: 'study-a',
    });
    const dismissed = studyReprocessRequestReducer(populated, {
      type: 'reprocess.dismissed',
      studyInstanceUID: 'study-a',
    });

    expect(dismissed.entriesByStudyInstanceUID['study-a']).toBeUndefined();
    expect(studyReprocessRequestReducer(populated, { type: 'reprocess.stateCleared' })).toEqual(
      initialStudyReprocessRequestState
    );
    expect(createIdleStudyReprocessRequestEntry().status).toBe('idle');
  });
});

describe('awaitsRequestedRun', () => {
  const entry = { status: 'success' as const, createdRun, error: null };

  it('holds until the study status describes the created run or a later one', () => {
    const at = (runNumber: number | null) => awaitsRequestedRun(entry, { runNumber });
    expect(awaitsRequestedRun(entry, undefined)).toBe(true);
    expect(at(null)).toBe(true);
    expect(at(createdRun.runNumber - 1)).toBe(true);
    expect(at(createdRun.runNumber)).toBe(false);
    expect(at(createdRun.runNumber + 1)).toBe(false);
  });

  it('blocks another request from the click until the run has ended', () => {
    const terminal = { ...studyProcessingSummaryFixtures.success };
    const before = { ...terminal, runNumber: createdRun.runNumber - 1 };
    const created = { ...terminal, runNumber: createdRun.runNumber };
    expect(isReprocessBlocked(undefined, before)).toBe(false);
    expect(isReprocessBlocked({ ...entry, status: 'submitting' }, before)).toBe(true);
    expect(isReprocessBlocked(entry, before)).toBe(true);
    expect(isReprocessBlocked(entry, { ...created, phase: 'QUEUED', outcome: null })).toBe(true);
    expect(isReprocessBlocked(entry, created)).toBe(false);
    expect(isReprocessBlocked({ ...entry, status: 'error' }, before)).toBe(false);
  });

  it('does not hold without an accepted request', () => {
    expect(awaitsRequestedRun(undefined, undefined)).toBe(false);
    expect(awaitsRequestedRun({ ...entry, status: 'submitting' }, undefined)).toBe(false);
    expect(awaitsRequestedRun({ ...entry, status: 'error' }, undefined)).toBe(false);
  });
});
