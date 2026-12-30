import React from 'react';
import { act, render as rtlRender, type RenderResult } from '@testing-library/react';
import type { StudyProcessingSummary } from '@pacs-ai/extension-core/src/studyProcessing/types';
import { processingRun, STUDY_UID } from './testSupport';
import {
  useStudyProcessingRunPoll,
  useStudyProcessingRuns,
  type StudyProcessingRunPollRepository,
  type StudyProcessingRunPollState,
  type UseStudyProcessingRunPollOptions,
} from './useStudyProcessingRunPoll';

function summary(overrides: Partial<StudyProcessingSummary> = {}): StudyProcessingSummary {
  const { id, modelExecutions, createdAt, ...run } = processingRun();
  void modelExecutions;
  void createdAt;
  return {
    ...run,
    runId: id,
    ingestionStatus: 'RETRIEVED',
    retrievalState: null,
    retrievalError: null,
    lifecycle: 'PROCESSING',
    ...overrides,
  };
}

function repository(
  summaries: StudyProcessingSummary[],
  overrides: Partial<StudyProcessingRunPollRepository> = {}
) {
  return {
    loadWorklistStudyStatuses: jest
      .fn()
      .mockResolvedValue({ summaries, limit: 25, offset: 0, hasMore: false }),
    loadProcessingRunDetail: jest.fn().mockResolvedValue(processingRun()),
    ...overrides,
  } as jest.Mocked<StudyProcessingRunPollRepository>;
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

const advance = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

describe('useStudyProcessingRunPoll', () => {
  let renderer: RenderResult | null = null;
  let state: StudyProcessingRunPollState | null = null;

  function Probe(props: UseStudyProcessingRunPollOptions) {
    state = useStudyProcessingRunPoll(props);
    return null;
  }

  async function render(props: Partial<UseStudyProcessingRunPollOptions>) {
    const element = (
      <Probe
        studyInstanceUID={STUDY_UID}
        enabled
        pollIntervalMs={5000}
        {...props}
      />
    );
    await act(async () => {
      if (renderer) {
        renderer.rerender(element);
      } else {
        renderer = rtlRender(element);
      }
    });
    await flush();
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-11-10T10:01:00Z'));
    setVisibility('visible');
  });

  afterEach(() => {
    renderer?.unmount();
    renderer = null;
    state = null;
    setVisibility('visible');
    jest.useRealTimers();
  });

  test('checks the study once and does not poll while nothing is active', async () => {
    const repo = repository([summary({ phase: 'TERMINAL', outcome: 'SUCCESS' })]);
    await render({ repository: repo });

    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(1);
    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledWith({ studyInstanceUIDs: [STUDY_UID] });
    expect(repo.loadProcessingRunDetail).not.toHaveBeenCalled();
    expect(state).toEqual({ run: null, seenAt: null, endedAt: null });

    await advance(60_000);
    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('polls the run detail while the run is active and stops when it ends', async () => {
    const repo = repository([summary()]);
    await render({ repository: repo });

    expect(repo.loadProcessingRunDetail).toHaveBeenCalledWith('auto-run-1');
    expect(state!.run).toMatchObject({ id: 'auto-run-1', phase: 'PROCESSING' });
    expect(state!.seenAt).toBe(Date.parse('2026-11-10T10:01:00Z'));
    expect(state!.endedAt).toBeNull();

    repo.loadProcessingRunDetail.mockResolvedValue(processingRun({ completedModels: 4 }));
    await advance(4999);
    expect(repo.loadProcessingRunDetail).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(repo.loadProcessingRunDetail).toHaveBeenCalledTimes(2);
    expect(state!.run!.completedModels).toBe(4);
    expect(state!.seenAt).toBe(Date.parse('2026-11-10T10:01:00Z'));

    repo.loadProcessingRunDetail.mockResolvedValue(
      processingRun({ phase: 'TERMINAL', outcome: 'SUCCESS' })
    );
    await advance(5000);
    expect(state!.run!.phase).toBe('TERMINAL');
    expect(state!.endedAt).toBe(Date.parse('2026-11-10T10:01:10Z'));

    await advance(60_000);
    expect(repo.loadProcessingRunDetail).toHaveBeenCalledTimes(3);
    // The status was only read for the first check.
    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('shows the counts of the status when the run detail cannot be loaded', async () => {
    const repo = repository([summary()], {
      loadProcessingRunDetail: jest.fn().mockRejectedValue(new Error('forbidden')),
    });
    await render({ repository: repo });

    expect(state!.run).toMatchObject({
      id: 'auto-run-1',
      expectedModels: 7,
      completedModels: 1,
      modelExecutions: [],
    });

    await advance(5000);
    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(2);
  });

  test('does not poll while the tab is hidden and checks again when it is shown', async () => {
    const repo = repository([summary()]);
    await render({ repository: repo });
    expect(repo.loadProcessingRunDetail).toHaveBeenCalledTimes(1);

    await act(async () => setVisibility('hidden'));
    await advance(30_000);
    expect(repo.loadProcessingRunDetail).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);

    await act(async () => setVisibility('visible'));
    await flush();
    expect(repo.loadProcessingRunDetail).toHaveBeenCalledTimes(2);
    await advance(5000);
    expect(repo.loadProcessingRunDetail).toHaveBeenCalledTimes(3);
  });

  test('does nothing when disabled or without a study', async () => {
    const repo = repository([summary()]);
    await render({ repository: repo, enabled: false });
    await advance(30_000);
    expect(repo.loadWorklistStudyStatuses).not.toHaveBeenCalled();
    expect(state).toEqual({ run: null, seenAt: null, endedAt: null });

    await render({ repository: repo, studyInstanceUID: null });
    expect(repo.loadWorklistStudyStatuses).not.toHaveBeenCalled();
  });

  test('checks again when the refresh key changes and forgets the run of another study', async () => {
    const repo = repository([]);
    await render({ repository: repo, refreshKey: 0 });
    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(1);
    expect(state!.run).toBeNull();

    repo.loadWorklistStudyStatuses.mockResolvedValue({
      summaries: [summary()],
      limit: 25,
      offset: 0,
      hasMore: false,
    });
    await render({ repository: repo, refreshKey: 1 });
    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(2);
    expect(state!.run).not.toBeNull();

    repo.loadWorklistStudyStatuses.mockResolvedValue({
      summaries: [],
      limit: 25,
      offset: 0,
      hasMore: false,
    });
    await render({ repository: repo, refreshKey: 1, studyInstanceUID: '9.9.9' });
    expect(state!.run).toBeNull();
    expect(repo.loadWorklistStudyStatuses).toHaveBeenLastCalledWith({
      studyInstanceUIDs: ['9.9.9'],
    });
  });

  test('keeps the last known run through a transient failure', async () => {
    const repo = repository([summary()]);
    await render({ repository: repo });

    repo.loadProcessingRunDetail.mockRejectedValue(new Error('network'));
    repo.loadWorklistStudyStatuses.mockRejectedValue(new Error('network'));
    await advance(5000);
    expect(state!.run).toMatchObject({ id: 'auto-run-1', phase: 'PROCESSING' });

    repo.loadProcessingRunDetail.mockResolvedValue(processingRun({ completedModels: 5 }));
    await advance(5000);
    expect(state!.run!.completedModels).toBe(5);
  });

  test('a detail that cannot be read this time keeps the models last read', async () => {
    const modelExecutions = [{ id: 'execution-1', modelName: 'DeepCORO', status: 'running' }];
    const repo = repository([summary({ completedModels: 2 })], {
      loadProcessingRunDetail: jest
        .fn()
        .mockResolvedValue(processingRun({ modelExecutions: modelExecutions as never })),
    });
    await render({ repository: repo });
    repo.loadProcessingRunDetail.mockRejectedValue(new Error('timeout'));
    await advance(5000);
    expect(state!.run).toMatchObject({ completedModels: 2, modelExecutions });
  });

  test('a run that ends while its detail cannot be read keeps what the work list says of it', async () => {
    const examCoverage = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
    const modelExecutions = [{ id: 'execution-1', modelName: 'DeepCORO', status: 'running' }];
    const repo = repository([summary()], {
      loadProcessingRunDetail: jest
        .fn()
        .mockResolvedValue(processingRun({ modelExecutions: modelExecutions as never })),
    });
    await render({ repository: repo });
    expect(state!.run).not.toHaveProperty('examCoverage');

    repo.loadProcessingRunDetail.mockRejectedValue(new Error('timeout'));
    repo.loadWorklistStudyStatuses.mockResolvedValue({
      summaries: [summary({ phase: 'TERMINAL', outcome: 'SUCCESS', examCoverage })],
      limit: 25,
      offset: 0,
      hasMore: false,
    });
    await advance(5000);

    expect(state!.run).toMatchObject({ phase: 'TERMINAL', examCoverage, modelExecutions });
  });

  test('forgets an ended run once the study reports another one', async () => {
    const repo = repository([summary()]);
    await render({ repository: repo, refreshKey: 0 });
    repo.loadProcessingRunDetail.mockResolvedValue(
      processingRun({ phase: 'TERMINAL', outcome: 'FAILED' })
    );
    await advance(5000);
    expect(state!.run!.phase).toBe('TERMINAL');

    repo.loadWorklistStudyStatuses.mockResolvedValue({
      summaries: [summary({ runId: 'auto-run-2', phase: 'TERMINAL', outcome: 'SUCCESS' })],
      limit: 25,
      offset: 0,
      hasMore: false,
    });
    await render({ repository: repo, refreshKey: 1 });
    expect(state).toEqual({ run: null, seenAt: null, endedAt: null });
  });

  test('several studies share one status request and one timer', async () => {
    const repo = repository([
      summary({ studyInstanceUID: '1', runId: 'run-1' }),
      summary({ studyInstanceUID: '2', runId: 'run-2', phase: 'TERMINAL', outcome: 'SUCCESS' }),
      summary({ studyInstanceUID: '3', runId: 'run-3' }),
    ]);
    repo.loadProcessingRunDetail.mockImplementation(async id =>
      processingRun({ id, studyInstanceUID: id.replace('run-', '') })
    );
    let runs: ReadonlyMap<string, StudyProcessingRunPollState> = new Map();
    const studyInstanceUIDs = ['1', '2', '3', '1'];
    function Studies() {
      runs = useStudyProcessingRuns({
        studyInstanceUIDs,
        enabled: true,
        repository: repo,
        pollIntervalMs: 5000,
      });
      return null;
    }
    await act(async () => {
      renderer = rtlRender(<Studies />);
    });
    await flush();
    expect(repo.loadWorklistStudyStatuses.mock.calls).toEqual([
      [{ studyInstanceUIDs: ['1', '2', '3'] }],
    ]);
    // Details are only read for the runs that are active.
    expect(repo.loadProcessingRunDetail.mock.calls).toEqual([['run-1'], ['run-3']]);
    expect([...runs].flatMap(([uid, { run }]) => (run ? [`${uid} ${run.id}`] : []))).toEqual([
      '1 run-1',
      '3 run-3',
    ]);
    expect(jest.getTimerCount()).toBe(1);
  });

  test('a study whose status failed is retried while another one has an active run', async () => {
    const repo = repository([summary({ studyInstanceUID: '1', runId: 'run-1' })]);
    repo.loadProcessingRunDetail.mockImplementation(async id =>
      processingRun({ id, studyInstanceUID: id.replace('run-', '') })
    );
    let runs: ReadonlyMap<string, StudyProcessingRunPollState> = new Map();
    function Studies({ uids }: { uids: string[] }) {
      runs = useStudyProcessingRuns({
        studyInstanceUIDs: uids,
        enabled: true,
        repository: repo,
        pollIntervalMs: 5000,
      });
      return null;
    }
    await act(async () => {
      renderer = rtlRender(<Studies uids={['1']} />);
    });
    await flush();
    expect(runs.get('1')?.run?.id).toBe('run-1');

    // Another exam opens and its first status read fails.
    repo.loadWorklistStudyStatuses.mockRejectedValueOnce(new Error('offline'));
    repo.loadWorklistStudyStatuses.mockResolvedValue({
      summaries: [summary({ studyInstanceUID: '2', runId: 'run-2' })],
      limit: 25,
      offset: 0,
      hasMore: false,
    });
    await act(async () => {
      renderer!.rerender(<Studies uids={['1', '2']} />);
    });
    await flush();
    expect(runs.get('2')?.run ?? null).toBeNull();
    await advance(5000);
    await advance(5000);
    expect(runs.get('2')?.run?.id).toBe('run-2');
    expect(runs.get('1')?.run?.id).toBe('run-1');
    // Read again only until it succeeded.
    const reads = repo.loadWorklistStudyStatuses.mock.calls.length;
    await advance(5000);
    await advance(5000);
    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(reads);
  });

  test('retries a failed initial status check with backoff until it succeeds', async () => {
    const repo = repository([summary()]);
    repo.loadWorklistStudyStatuses
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'));
    await render({ repository: repo });

    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(1);
    expect(state!.run).toBeNull();

    await advance(5000);
    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(2);
    // Second failure: the next retry waits twice as long.
    await advance(9999);
    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(3);
    expect(state!.run).toMatchObject({ id: 'auto-run-1', phase: 'PROCESSING' });
  });

  test('does not retry once a check succeeded without an active run', async () => {
    const repo = repository([summary({ phase: 'TERMINAL', outcome: 'SUCCESS' })]);
    repo.loadWorklistStudyStatuses.mockRejectedValueOnce(new Error('offline'));
    await render({ repository: repo });
    await advance(5000);
    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(2);

    await advance(120_000);
    expect(repo.loadWorklistStudyStatuses).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(0);
  });
});
