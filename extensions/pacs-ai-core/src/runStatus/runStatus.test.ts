import {
  deriveRunOutcome,
  isActiveRun,
  RUN_STATUS_LABELS,
  RUN_STATUS_RANK,
  RUN_STATUSES,
  runOutcome,
  runStatus,
  studyRunRank,
  studyRunStatus,
  type RunFacts,
  type RunStatus,
} from './runStatus';
import { PROCESSING_RUN_OUTCOMES, type ProcessingRunOutcome } from '../studyProcessing/types';
import english from '../locales/en-US/RunStatus.json';
import french from '../locales/fr/RunStatus.json';
import testLanguage from '../locales/test-LNG/RunStatus.json';

// The contract with the backend: state-machine plan item 6.
const OUTCOMES: Array<[ProcessingRunOutcome, RunStatus, number]> = [
  ['FAILED', 'failed', 40],
  ['CANCELLED', 'cancelled', 50],
  ['NO_RESULT', 'skipped', 60],
  ['PARTIAL_SUCCESS', 'partial', 70],
  ['SUCCESS_WITH_SKIPS', 'done_with_skips', 80],
  ['SUCCESS', 'done', 90],
];

const counts = (completed: number, failed: number, skipped: number, cancelled: number) => ({
  expectedModels: completed + failed + skipped + cancelled,
  completedModels: completed,
  failedModels: failed,
  skippedModels: skipped,
  cancelledModels: cancelled,
});

describe('runStatus with the outcome of the backend', () => {
  test('covers every outcome', () => {
    expect(OUTCOMES.map(([outcome]) => outcome).sort()).toEqual(
      [...PROCESSING_RUN_OUTCOMES].sort()
    );
  });

  test.each(OUTCOMES)('%s reads %s, rank %i', (outcome, status, rank) => {
    // The outcome wins over counts and cancelledAt that would say otherwise.
    const run = { phase: 'TERMINAL', outcome, cancelledAt: 'x', ...counts(1, 1, 1, 1) };
    expect(runStatus(run)).toBe(status);
    expect(isActiveRun(run)).toBe(false);
    expect(studyRunRank({ ...run, lifecycle: 'TERMINAL' })).toBe(rank);
  });

  test('an active run has no outcome', () => {
    expect(runStatus({ phase: 'QUEUED', outcome: null, ...counts(2, 0, 0, 0) })).toBe('queued');
    expect(runStatus({ phase: 'processing' })).toBe('running');
    expect(runOutcome({ phase: 'PROCESSING', ...counts(1, 0, 0, 0) })).toBeNull();
    expect(isActiveRun({ phase: 'QUEUED' })).toBe(true);
    expect(isActiveRun({ phase: 'PROCESSING' })).toBe(true);
  });

  test('without a run there is no status', () => {
    expect(runStatus({ phase: null, outcome: null })).toBeNull();
    expect(isActiveRun(null)).toBe(false);
    expect(isActiveRun(undefined)).toBe(false);
  });
});

describe('without an outcome: the rules of the Go aggregate', () => {
  test.each<[string, RunFacts, RunStatus]>([
    ['all completed', counts(3, 0, 0, 0), 'done'],
    ['all skipped', counts(0, 0, 3, 0), 'skipped'],
    ['completed + skipped', counts(2, 0, 1, 0), 'done_with_skips'],
    ['completed + failed', counts(2, 1, 0, 0), 'partial'],
    ['completed + cancelled', counts(2, 0, 0, 1), 'partial'],
    ['completed + cancelled by a user', { ...counts(2, 0, 0, 1), cancelledAt: 'x' }, 'partial'],
    ['completed + skipped + failed', counts(1, 1, 1, 0), 'partial'],
    ['all failed', counts(0, 3, 0, 0), 'failed'],
    ['failed + skipped', counts(0, 1, 2, 0), 'failed'],
    ['all cancelled, without cancelledAt', counts(0, 0, 0, 3), 'failed'],
    ['all cancelled, with cancelledAt', { ...counts(0, 0, 0, 3), cancelledAt: 'x' }, 'cancelled'],
    ['cancelled + skipped, without cancelledAt', counts(0, 0, 1, 2), 'failed'],
    [
      'cancelled + skipped, with cancelledAt',
      { ...counts(0, 0, 1, 2), cancelledAt: 'x' },
      'cancelled',
    ],
    [
      'cancelled + failed, with cancelledAt',
      { ...counts(0, 1, 0, 2), cancelledAt: 'x' },
      'cancelled',
    ],
    // A cancellation that came too late to stop any model.
    ['all completed, with cancelledAt', { ...counts(3, 0, 0, 0), cancelledAt: 'x' }, 'done'],
    ['all skipped, with cancelledAt', { ...counts(0, 0, 3, 0), cancelledAt: 'x' }, 'skipped'],
    ['nothing known', {}, 'failed'],
  ])('%s', (_name, run, status) => {
    expect(runStatus({ phase: 'TERMINAL', ...run })).toBe(status);
    expect(runStatus({ phase: 'TERMINAL', outcome: null, ...run })).toBe(status);
    // A value this viewer does not know is derived too.
    expect(runStatus({ phase: 'TERMINAL', outcome: 'NEW_OUTCOME', ...run })).toBe(status);
  });

  test('counts the executions when the payload has no counts', () => {
    const run = (...statuses: string[]) => ({ executions: statuses.map(status => ({ status })) });
    expect(deriveRunOutcome(run('completed', 'skipped'))).toBe('SUCCESS_WITH_SKIPS');
    expect(deriveRunOutcome(run('skipped'))).toBe('NO_RESULT');
    expect(deriveRunOutcome(run('completed', 'failed'))).toBe('PARTIAL_SUCCESS');
    expect(deriveRunOutcome(run('cancelled'))).toBe('FAILED');
    expect(deriveRunOutcome({ ...run('cancelled'), cancelledAt: 'x' })).toBe('CANCELLED');
    // The run history and the jobs card carry them under another name.
    expect(
      runStatus({
        phase: 'TERMINAL',
        expectedModels: 0,
        modelExecutions: run('completed', 'completed').executions,
      })
    ).toBe('done');
  });
});

describe('a study on the work list', () => {
  test('before a run it is waiting or retrieving', () => {
    expect(studyRunStatus({ phase: null, lifecycle: 'WAITING' })).toBe('waiting');
    expect(studyRunStatus({ phase: null, lifecycle: 'RETRIEVING' })).toBe('retrieving');
  });

  test('a study whose result is provisional never sorts with the completed ones', () => {
    const study = { phase: 'TERMINAL', outcome: 'SUCCESS', lifecycle: 'TERMINAL' };
    const partial = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
    const whole = { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: null };
    expect(studyRunRank({ ...study, examCoverage: partial })).toBe(75);
    expect(studyRunRank({ ...study, outcomeRank: 90, examCoverage: partial })).toBe(75);
    // A lower rank of the backend is kept; a result of the whole exam sorts as before.
    expect(studyRunRank({ ...study, outcomeRank: 40, examCoverage: partial })).toBe(40);
    expect(studyRunRank({ ...study, examCoverage: whole })).toBe(90);
    expect(studyRunRank({ ...study, examCoverage: null })).toBe(90);
  });

  test('sorts by the rank of the backend when it sends one', () => {
    const study = { phase: 'TERMINAL', outcome: 'SUCCESS', lifecycle: 'TERMINAL' };
    expect(studyRunRank({ ...study, outcomeRank: 5 })).toBe(5);
    expect(studyRunRank({ ...study, outcomeRank: null })).toBe(90);
    expect(studyRunRank({ phase: 'QUEUED', lifecycle: 'QUEUED' })).toBe(20);
    expect(studyRunRank({ phase: 'PROCESSING', lifecycle: 'PROCESSING' })).toBe(30);
    expect(studyRunRank({ phase: null, lifecycle: 'WAITING' })).toBe(0);
  });

  test('an ended run without an outcome sorts by the status derived for it', () => {
    const study = {
      phase: 'TERMINAL',
      outcomeRank: 40,
      lifecycle: 'TERMINAL',
      ...counts(2, 0, 0, 0),
    };
    ['NEW_OUTCOME', null].forEach(outcome => {
      expect(studyRunStatus({ ...study, outcome })).toBe('done');
      expect(studyRunRank({ ...study, outcome })).toBe(90);
    });
  });

  test('every status has its own rank', () => {
    expect(new Set(Object.values(RUN_STATUS_RANK)).size).toBe(RUN_STATUSES.length + 2);
  });
});

test('every status has one label, in English and in French', () => {
  Object.entries(RUN_STATUS_LABELS).forEach(([status, { key, defaultValue }]) => {
    expect(key).toBe(`RunStatus:${status}`);
    expect((english as Record<string, string>)[status]).toBe(defaultValue);
    expect((french as Record<string, string>)[status]).toBeTruthy();
    expect((testLanguage as Record<string, string>)[status]).toBeTruthy();
  });
  [english, french].forEach(strings => {
    expect(Object.keys(strings).sort()).toEqual(Object.keys(RUN_STATUS_LABELS).sort());
    expect(new Set(Object.values(strings)).size).toBe(Object.keys(strings).length);
  });
});
