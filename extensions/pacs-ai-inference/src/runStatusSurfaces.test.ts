import { studyProcessingSummaryFixtures } from '@pacs-ai/extension-core/src/studyProcessing/fixtures';
import type { ProcessingRunOutcome } from '@pacs-ai/extension-core/src/studyProcessing/types';
import { describeModelRow } from './AIModelButton/modelRow';
import { processingRunState, selectRunningJobs } from './runningJobs/runningJobsModel';
import { getServerRuns, publishServerRuns } from './runningJobs/serverRunStore';
import { pendingRun, processingRun, STUDY_UID } from './runningJobs/testSupport';
import { getStudyProcessingStatusPresentation } from './studyProcessing/statusPresentation';
import { findPendingRunEnd } from './viewerResults/viewerResultsModel';

// One run of one model, as the backend reports it, read by the AI menu, the
// result drawer, the running-jobs card and the work list.
const NOW = 1_060_000;

type Case = {
  outcome: ProcessingRunOutcome | null;
  execution: 'completed' | 'failed' | 'skipped' | 'cancelled';
  menu: string;
  drawer: string;
  card: string;
  workList: string;
};

const SKIPPED = { menu: 'runnable', drawer: 'skipped', card: 'skipped', workList: 'Skipped' };
const CANCELLED = {
  menu: 'runnable',
  drawer: 'cancelled',
  card: 'cancelled',
  workList: 'Cancelled',
};
const FAILED = { menu: 'failed', drawer: 'failed', card: 'failed', workList: 'Failed' };
const DONE = { menu: 'done', drawer: 'completed', card: 'done', workList: 'Completed' };

const CASES: Case[] = [
  { outcome: 'NO_RESULT', execution: 'skipped', ...SKIPPED },
  { outcome: 'CANCELLED', execution: 'cancelled', ...CANCELLED },
  { outcome: 'FAILED', execution: 'failed', ...FAILED },
  { outcome: 'SUCCESS', execution: 'completed', ...DONE },
  // A backend that sends no outcome.
  { outcome: null, execution: 'skipped', ...SKIPPED },
  { outcome: null, execution: 'cancelled', ...CANCELLED },
  { outcome: null, execution: 'failed', ...FAILED },
  { outcome: null, execution: 'completed', ...DONE },
];

function runOf({ outcome, execution }: Pick<Case, 'outcome' | 'execution'>) {
  const count = (status: string) => (execution === status ? 1 : 0);
  return processingRun({
    phase: 'TERMINAL',
    outcome,
    // Only a run cancelled by a user reads cancelled.
    ...(execution === 'cancelled' ? { cancelledAt: '2026-11-10T10:00:30Z' } : {}),
    expectedModels: 1,
    queuedModels: 0,
    runningModels: 0,
    activeModels: 0,
    completedModels: count('completed'),
    failedModels: count('failed'),
    skippedModels: count('skipped'),
    cancelledModels: count('cancelled'),
    modelExecutions: [
      {
        id: 'execution-1',
        modelName: 'DeepCORO',
        modelVersion: '1.0.0',
        modality: null,
        status: execution,
        skipReason: null,
        error: null,
        queuedAt: null,
        startedAt: null,
        completedAt: null,
        updatedAt: '2026-11-10T10:00:30Z',
      },
    ],
  });
}

afterEach(() => publishServerRuns([]));

describe.each(CASES)('$execution, outcome $outcome', testCase => {
  const run = runOf(testCase);

  test('AI menu', () => {
    publishServerRuns([run]);
    const model = {
      modelId: 'deepcoro',
      containerId: 'container-1',
      modelName: 'DeepCORO',
      version: '1.0.0',
    };
    const row = describeModelRow(model as never, STUDY_UID, {
      viewerResults: null,
      waking: [],
      serverRuns: getServerRuns(),
    });
    expect(row.state).toBe(testCase.menu);
  });

  test('result drawer: how the run the user waits on ended', () => {
    // The same whether the run's own execution can be found or not.
    ['execution-1', 'unknown'].forEach(executionId => {
      const end = findPendingRunEnd(
        {
          phase: run.phase,
          outcome: run.outcome,
          cancelledAt: run.cancelledAt ?? undefined,
          executions: [{ executionId, status: testCase.execution }] as never,
        },
        pendingRun({ executionId: 'execution-1' })
      );
      expect(end?.kind).toBe(testCase.drawer);
    });
  });

  test('running-jobs card', () => {
    const { rows } = selectRunningJobs({
      studyInstanceUID: STUDY_UID,
      pendingRuns: [],
      processingRun: run,
      processingRunEndedAt: NOW,
      now: NOW,
    });
    expect(rows.map(row => row.state)).toEqual([testCase.card]);
  });

  test('work list', () => {
    expect(
      getStudyProcessingStatusPresentation({
        ...studyProcessingSummaryFixtures.success,
        ...run,
        lifecycle: 'TERMINAL',
      } as never).label
    ).toBe(testCase.workList);
  });
});

test.each([
  ['PARTIAL_SUCCESS', 'partial', 'Partial'],
  ['SUCCESS_WITH_SKIPS', 'done_with_skips', 'Completed, models skipped'],
] as const)('several models, %s: card and work list agree', (outcome, state, label) => {
  // cancelledAt does not change how a run that has results is shown.
  [undefined, '2026-11-10T10:05:00Z'].forEach(cancelledAt => {
    const run = processingRun({ phase: 'TERMINAL', outcome, cancelledAt });
    expect(processingRunState(run)).toBe(state);
    expect(
      getStudyProcessingStatusPresentation({
        ...studyProcessingSummaryFixtures.success,
        outcome,
      }).label
    ).toBe(label);
  });
});
