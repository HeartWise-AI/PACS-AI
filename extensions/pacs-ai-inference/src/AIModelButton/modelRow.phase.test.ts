import { describeModelRow } from './modelRow';
import { getServerRuns, publishServerRuns } from '../runningJobs/serverRunStore';
import type { EndedViewerModelRun, ViewerModelResult } from '../viewerResults/types';

const STUDY = '1.2.3';
const model = {
  modelId: 'jepa',
  containerId: 'container-1',
  modelName: 'DeepCORO-JEPA',
  version: '2.2.6',
};
const result = (overrides: Partial<ViewerModelResult> = {}) =>
  ({
    studyInstanceUID: STUDY,
    modelName: 'DeepCORO-JEPA',
    runId: 'run-9',
    executionId: 'execution-9',
    completedAt: '2026-01-02T10:00:00Z',
    ...overrides,
  }) as ViewerModelResult;
const ended = (
  run: Partial<EndedViewerModelRun['run']>,
  runResult: ViewerModelResult | null
): EndedViewerModelRun =>
  ({
    run: { key: 'k', studyInstanceUID: STUDY, runId: 'run-9', baselineCompletedAt: null, ...run },
    outcome: 'completed',
    result: runResult,
    endedAt: Date.now(),
    foreground: false,
  }) as EndedViewerModelRun;
const rowOf = (lastEnd: EndedViewerModelRun | null) =>
  describeModelRow(model as never, STUDY, {
    viewerResults: {
      getLatestResult: () => null,
      getPendingRun: () => null,
      getLastRunEnd: () => lastEnd,
    } as never,
    waking: [],
    serverRuns: getServerRuns(),
  });

// An exam without a diagnostic result: a run declared post-PCI that has just completed must
// not stand on the model's row as its result (no phase tag, no warning there).
describe('the model row and a run declared of another procedure phase', () => {
  beforeEach(() => publishServerRuns([]));

  test.each([
    ['its result says its phase', {}, result({ runPhase: 'post_pci' })],
    ['its plan says its phase', {}, result({ phasePlan: { phase: 'post_pci' } as never })],
    ['only the request says its phase', { runPhase: 'post_pci' }, result()],
    ['its result is not known yet', { runPhase: 'post_pci' }, null],
  ])('a completed post-PCI run is not the result of the row: %s', (_, run, runResult) => {
    const row = rowOf(ended(run, runResult));

    expect(row.latest).toBeNull();
    expect(row.state).not.toBe('done');
  });

  test.each([
    ['declared diagnostic', { runPhase: 'diagnostic' }],
    ['without a declared phase', {}],
  ])('a completed diagnostic run still is: %s', (_, run) => {
    const row = rowOf(ended(run, result()));

    expect(row.latest?.executionId).toBe('execution-9');
    expect(row.state).toBe('done');
  });

  test('a pending run of another phase leaves the row its result and its state', () => {
    const rowWith = (runPhase?: string) =>
      describeModelRow(model as never, STUDY, {
        viewerResults: {
          getLatestResult: () => result(),
          getPendingRun: () => ({ key: 'k', studyInstanceUID: STUDY, runId: 'run-p', runPhase }),
          getPendingRunStatus: () => 'running',
          getLastRunEnd: () => null,
        } as never,
        waiting: [],
        waking: [],
        serverRuns: getServerRuns(),
      } as never);

    expect(rowWith('post_pci').state).toBe('done');
    expect(rowWith('diagnostic').state).toBe('running');
    expect(rowWith().state).toBe('running');
  });

  test('an execution of another phase in the exam’s server run is not the row’s run', () => {
    const serverRun = (runPhase?: string) => ({
      id: 'run-5',
      studyInstanceUID: STUDY,
      phase: 'TERMINAL',
      outcome: 'SUCCEEDED',
      modelExecutions: [
        {
          id: 'execution-5',
          modelName: 'DeepCORO-JEPA',
          status: 'completed',
          completedAt: '2026-01-02T10:00:00Z',
          ...(runPhase ? { runPhase } : {}),
        },
      ],
    });
    publishServerRuns([serverRun('post_pci') as never]);
    expect(rowOf(null).state).not.toBe('done');

    publishServerRuns([serverRun() as never]);
    expect(rowOf(null).state).toBe('done');
  });
});
