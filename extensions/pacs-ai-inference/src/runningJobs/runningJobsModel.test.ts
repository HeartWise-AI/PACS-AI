import type { ModelExecution } from '@pacs-ai/extension-core/src/studyProcessing/types';
import {
  formatElapsed,
  pendingRunState,
  processingRunProgress,
  processingRunState,
  RUNNING_JOBS_LINGER_MS,
  rowElapsedMs,
  selectRunningJobs,
} from './runningJobsModel';
import { pendingRun, processingRun, STUDY_UID, viewerResult } from './testSupport';

const NOW = 1_060_000;

function execution(overrides: Partial<ModelExecution> = {}): ModelExecution {
  return {
    id: 'execution-a',
    modelName: 'Model A',
    modelVersion: null,
    modality: null,
    status: 'running',
    skipReason: null,
    error: null,
    queuedAt: null,
    startedAt: null,
    completedAt: null,
    updatedAt: '2026-11-10T10:00:00Z',
    ...overrides,
  };
}

describe('formatElapsed', () => {
  test.each([
    [0, '00:00'],
    [999, '00:00'],
    [1000, '00:01'],
    [65_000, '01:05'],
    [59 * 60_000 + 59_000, '59:59'],
    [3_600_000, '1:00:00'],
    [3_725_000, '1:02:05'],
    [-5000, '00:00'],
    [Number.NaN, '00:00'],
  ])('%p ms reads %s', (elapsed, expected) => {
    expect(formatElapsed(elapsed)).toBe(expected);
  });

  test('a finished row stops counting at its end time', () => {
    expect(rowElapsedMs({ startedAt: 1000, endedAt: null }, 5000)).toBe(4000);
    expect(rowElapsedMs({ startedAt: 1000, endedAt: 3000 }, 5000)).toBe(2000);
    // Server clock ahead of the browser.
    expect(rowElapsedMs({ startedAt: 9000, endedAt: null }, 5000)).toBe(0);
  });
});

describe('pendingRunState', () => {
  const run = pendingRun();

  test('is queued until the first status, running when the ids are unknown', () => {
    expect(pendingRunState(run, undefined)).toBe('queued');
    expect(pendingRunState(pendingRun({ runId: null, executionId: null }), undefined)).toBe(
      'running'
    );
  });

  test.each([
    ['pending', 'queued'],
    ['queued', 'queued'],
    ['RUNNING', 'running'],
    ['completed', 'finishing'],
  ])('maps the execution status %s to %s', (status, expected) => {
    expect(
      pendingRunState(run, {
        phase: 'PROCESSING',
        outcome: null,
        executions: [
          { executionId: 'other', status: 'failed' },
          { executionId: 'execution-1', status },
        ],
      })
    ).toBe(expected);
  });

  test.each([
    ['QUEUED', 'queued'],
    ['PROCESSING', 'running'],
    ['TERMINAL', 'finishing'],
    [null, 'running'],
  ])('falls back to the run phase %s', (phase, expected) => {
    expect(pendingRunState(run, { phase, outcome: null, executions: [] })).toBe(expected);
  });

  test('uses the only execution when the execution id is unknown', () => {
    expect(
      pendingRunState(pendingRun({ executionId: null }), {
        phase: 'PROCESSING',
        outcome: null,
        executions: [{ executionId: 'x', status: 'queued' }],
      })
    ).toBe('queued');
  });
});

describe('processing run state and progress', () => {
  test('maps phases and outcomes', () => {
    expect(processingRunState(processingRun({ phase: 'QUEUED' }))).toBe('queued');
    expect(processingRunState(processingRun())).toBe('running');
    expect(
      processingRunState(
        processingRun({ queuedModels: 0, runningModels: 0, completedModels: 6, skippedModels: 1 })
      )
    ).toBe('finishing');
    expect(processingRunState(processingRun({ phase: 'TERMINAL', outcome: 'SUCCESS' }))).toBe(
      'done'
    );
    expect(
      processingRunState(processingRun({ phase: 'TERMINAL', outcome: 'PARTIAL_SUCCESS' }))
    ).toBe('partial');
    expect(processingRunState(processingRun({ phase: 'TERMINAL', outcome: 'FAILED' }))).toBe(
      'failed'
    );
    expect(processingRunState(processingRun({ phase: 'TERMINAL', outcome: 'CANCELLED' }))).toBe(
      'cancelled'
    );
    expect(processingRunState(processingRun({ phase: 'TERMINAL', outcome: 'NO_RESULT' }))).toBe(
      'skipped'
    );
  });

  test('counts ended models of the expected ones and never invents a total', () => {
    expect(processingRunProgress(processingRun())).toEqual({ done: 2, total: 7 });
    expect(
      processingRunProgress(
        processingRun({ completedModels: 9, failedModels: 1, cancelledModels: 1 })
      )
    ).toEqual({ done: 7, total: 7 });
    expect(processingRunProgress(processingRun({ expectedModels: 0 }))).toBeNull();
  });
});

describe('selectRunningJobs', () => {
  test('shows nothing when idle or without a study', () => {
    expect(selectRunningJobs({ studyInstanceUID: STUDY_UID, pendingRuns: [], now: NOW })).toEqual({
      rows: [],
      activeCount: 0,
    });
    // Viewer-requested runs are shown even without an open study.
    expect(
      selectRunningJobs({ studyInstanceUID: null, pendingRuns: [pendingRun()], now: NOW }).rows
    ).toHaveLength(1);
  });

  test('shows the viewer runs of every exam (not only the open one), with their polled state', () => {
    const mine = pendingRun();
    const other = pendingRun({ key: 'container-2', studyInstanceUID: '9.9.9', runId: 'run-9' });
    const { rows, activeCount } = selectRunningJobs({
      studyInstanceUID: STUDY_UID,
      pendingRuns: [mine, other],
      pendingRunStatuses: new Map([
        [
          mine,
          {
            phase: 'PROCESSING',
            outcome: null,
            executions: [{ executionId: 'execution-1', status: 'running' }],
          },
        ],
      ]),
      now: NOW,
    });

    // The AI menu runs models on other exams of the patient: those runs are listed too.
    expect(activeCount).toBe(2);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      kind: 'model',
      modelName: 'DeepCORO',
      state: 'running',
      active: true,
      startedAt: 1_000_000,
      endedAt: null,
      progress: null,
    });
    expect(rows[0].id).not.toContain(STUDY_UID);
  });

  test('a run of another procedure phase carries its phase, pending and ended', () => {
    const postPci = pendingRun({ runId: 'run-2', runPhase: 'post_pci' });
    const { rows } = selectRunningJobs({
      studyInstanceUID: STUDY_UID,
      pendingRuns: [pendingRun(), postPci, pendingRun({ runId: 'run-3', runPhase: 'diagnostic' })],
      endedRuns: [
        {
          // Its request did not say it (a run that was adopted): its result does.
          run: pendingRun({ key: 'container-9', runId: 'run-4' }),
          outcome: 'completed',
          result: viewerResult({ runPhase: 'post_pci' }),
          endedAt: NOW,
          foreground: false,
        },
      ],
      now: NOW,
    });

    expect(rows.map(row => row.runPhase)).toEqual(['post_pci', undefined, 'post_pci', undefined]);
    // Two runs of one model on one exam are two rows.
    expect(new Set(rows.map(row => row.id)).size).toBe(4);
  });

  test('a finished row whose result is provisional carries its coverage', () => {
    const partial = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
    const ended = (key: string, result: ReturnType<typeof viewerResult>) => ({
      run: pendingRun({ key, runId: `run-${key}` }),
      outcome: 'completed' as const,
      result,
      endedAt: NOW,
      foreground: false,
    });
    const { rows } = selectRunningJobs({
      studyInstanceUID: STUDY_UID,
      pendingRuns: [pendingRun({ key: 'pending' })],
      endedRuns: [
        ended('early', viewerResult({ examCoverage: partial })),
        ended(
          'whole',
          viewerResult({
            examCoverage: {
              kind: 'whole',
              seriesRead: 6,
              seriesAnnounced: 6,
              reason: 'complete_exam',
            },
          })
        ),
        ended('before', viewerResult()),
      ],
      now: NOW,
    });
    expect(rows.map(row => row.examCoverage)).toEqual([partial, undefined, undefined, undefined]);
    expect(rows[1]).not.toHaveProperty('examCoverage');
  });

  test('a finished processing run says provisional for its completed provisional results only', () => {
    const partial = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
    const execution = (id: string, status: string, examCoverage?: object) => ({
      id,
      modelName: `Model-${id}`,
      modelVersion: '1.0.0',
      modality: 'XA',
      status,
      skipReason: null,
      error: null,
      queuedAt: null,
      startedAt: null,
      completedAt: null,
      updatedAt: '2026-11-10T10:00:30Z',
      ...(examCoverage ? { examCoverage } : {}),
    });
    const row = (executions: object[], active = false) =>
      selectRunningJobs({
        studyInstanceUID: STUDY_UID,
        pendingRuns: [],
        processingRun: processingRun({
          id: 'partial-exam-1',
          ...(active ? {} : { phase: 'TERMINAL', outcome: 'SUCCESS' }),
          expectedModels: executions.length,
          modelExecutions: executions as never,
        }),
        processingRunEndedAt: active ? null : NOW,
        now: NOW,
      }).rows[0];

    expect(row([execution('a', 'completed', partial)]).examCoverage).toEqual(partial);
    // Several provisional results: said without the numbers of one of them.
    expect(
      row([execution('a', 'completed', partial), execution('b', 'completed', partial)]).examCoverage
    ).toEqual({ kind: 'partial', seriesRead: null, seriesAnnounced: null, reason: null });
    // An execution without a result is not provisional, nor is a run that is still active.
    expect(
      row([execution('a', 'failed', partial), execution('b', 'completed')])
    ).not.toHaveProperty('examCoverage');
    expect(row([execution('a', 'completed', partial)], true)).not.toHaveProperty('examCoverage');
    expect(
      row([
        execution('a', 'completed', {
          kind: 'whole',
          seriesRead: 6,
          seriesAnnounced: 6,
          reason: 'complete_exam',
        }),
      ])
    ).not.toHaveProperty('examCoverage');
  });

  test('a finished run known by its status only is provisional by what the work list said', () => {
    const partial = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
    // The detail could not be read when the run ended: its models are as last read, running.
    const stale = [
      {
        id: 'a',
        modelName: 'Model-a',
        modelVersion: '1.0.0',
        modality: 'XA',
        status: 'running',
        skipReason: null,
        error: null,
        queuedAt: null,
        startedAt: null,
        completedAt: null,
        updatedAt: '2026-11-10T10:00:30Z',
      },
    ];
    const row = (examCoverage?: object) =>
      selectRunningJobs({
        studyInstanceUID: STUDY_UID,
        pendingRuns: [],
        processingRun: processingRun({
          phase: 'TERMINAL',
          outcome: 'SUCCESS',
          expectedModels: 1,
          modelExecutions: stale as never,
          ...(examCoverage ? { examCoverage: examCoverage as never } : {}),
        }),
        processingRunEndedAt: NOW,
        now: NOW,
      }).rows[0];

    expect(row(partial).examCoverage).toEqual(partial);
    expect(
      row({ kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: 'complete_exam' })
    ).not.toHaveProperty('examCoverage');
    expect(row()).not.toHaveProperty('examCoverage');
  });

  test('hides the run the foreground pop-up is showing', () => {
    const foreground = pendingRun();
    const background = pendingRun({ key: 'container-2', modelName: 'EchoPrime', runId: 'run-2' });
    const { rows } = selectRunningJobs({
      studyInstanceUID: STUDY_UID,
      pendingRuns: [foreground, background],
      foregroundRun: foreground,
      // The same run reported as the study's processing run is not shown either.
      processingRun: processingRun({ id: 'run-1', trigger: 'VIEWER_REQUEST', expectedModels: 1 }),
      now: NOW,
    });

    expect(rows.map(row => row.modelName)).toEqual(['EchoPrime']);
  });

  test('keeps an ended run for a few seconds, then drops it', () => {
    const run = pendingRun();
    const result = viewerResult();
    const input = {
      studyInstanceUID: STUDY_UID,
      pendingRuns: [],
      endedRuns: [
        { run, outcome: 'completed' as const, result, endedAt: NOW, foreground: false },
        {
          run: pendingRun({ key: 'container-2', modelName: 'EchoPrime', runId: 'run-2' }),
          outcome: 'skipped' as const,
          result: null,
          endedAt: NOW,
          foreground: false,
        },
        {
          run: pendingRun({ key: 'container-3', modelName: 'CathEF', runId: 'run-3' }),
          outcome: 'failed' as const,
          result: null,
          endedAt: NOW,
          foreground: false,
        },
        {
          run: pendingRun({ key: 'container-4', modelName: 'Waited', runId: 'run-4' }),
          outcome: 'completed' as const,
          result,
          endedAt: NOW,
          foreground: true,
        },
      ],
    };

    const shown = selectRunningJobs({ ...input, now: NOW + RUNNING_JOBS_LINGER_MS - 1 });
    expect(shown.activeCount).toBe(0);
    expect(shown.rows.map(row => [row.modelName, row.state])).toEqual([
      ['DeepCORO', 'done'],
      ['EchoPrime', 'skipped'],
      ['CathEF', 'failed'],
    ]);
    expect(shown.rows[0].result).toBe(result);
    expect(shown.rows[0].endedAt).toBe(NOW);
    expect(shown.rows[1].result).toBeNull();

    expect(selectRunningJobs({ ...input, now: NOW + RUNNING_JOBS_LINGER_MS }).rows).toEqual([]);
  });

  test('a new run of the same model replaces its finished row', () => {
    const ended = pendingRun();
    const rerun = pendingRun({ runId: 'run-2', requestedAt: NOW });
    const { rows } = selectRunningJobs({
      studyInstanceUID: STUDY_UID,
      pendingRuns: [rerun],
      endedRuns: [
        {
          run: ended,
          outcome: 'completed',
          result: viewerResult(),
          endedAt: NOW,
          foreground: false,
        },
      ],
      now: NOW + 1000,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'queued', active: true });
  });

  test('a new run of another phase, or on another exam, leaves the finished row', () => {
    const ended = {
      run: pendingRun({ runPhase: 'post_pci' }),
      outcome: 'completed' as const,
      result: viewerResult({ runPhase: 'post_pci' }),
      endedAt: NOW,
      foreground: false,
    };
    const rowsWith = (run: ReturnType<typeof pendingRun>) =>
      selectRunningJobs({
        studyInstanceUID: STUDY_UID,
        pendingRuns: [run],
        endedRuns: [ended],
        now: NOW + 1000,
      }).rows;

    expect(rowsWith(pendingRun({ runId: 'run-2', requestedAt: NOW }))).toHaveLength(2);
    expect(
      rowsWith(pendingRun({ runId: 'run-2', runPhase: 'post_pci', studyInstanceUID: '9.9.9' }))
    ).toHaveLength(2);
    expect(rowsWith(pendingRun({ runId: 'run-2', runPhase: 'post_pci' }))).toHaveLength(1);
  });

  test('shows a server processing run with its counts and running models', () => {
    const { rows, activeCount } = selectRunningJobs({
      studyInstanceUID: STUDY_UID,
      pendingRuns: [],
      processingRun: processingRun({
        startedAt: '2026-11-10T10:00:10Z',
        modelExecutions: [
          execution(),
          execution({ id: 'execution-b', modelName: 'Model B', status: 'queued' }),
          execution({ id: 'execution-c', modelName: 'Model C', status: 'running' }),
        ],
      }),
      processingRunSeenAt: NOW - 5000,
      now: NOW,
    });

    expect(activeCount).toBe(1);
    expect(rows).toEqual([
      {
        id: 'processing:auto-run-1',
        kind: 'processing',
        modelName: null,
        trigger: 'AUTO',
        state: 'running',
        active: true,
        startedAt: Date.parse('2026-11-10T10:00:10Z'),
        endedAt: null,
        progress: { done: 2, total: 7 },
        runningModelNames: ['Model A', 'Model C'],
        result: null,
      },
    ]);
  });

  test('names a single-model processing run after its model', () => {
    const { rows } = selectRunningJobs({
      studyInstanceUID: STUDY_UID,
      pendingRuns: [],
      processingRun: processingRun({
        trigger: 'VIEWER_REQUEST',
        expectedModels: 1,
        queuedModels: 0,
        runningModels: 1,
        completedModels: 0,
        skippedModels: 0,
        modelExecutions: [execution()],
      }),
      now: NOW,
    });

    expect(rows[0]).toMatchObject({ modelName: 'Model A', progress: null, runningModelNames: [] });
  });

  test('keeps a processing run seen ending for a few seconds only', () => {
    const input = {
      studyInstanceUID: STUDY_UID,
      pendingRuns: [],
      processingRun: processingRun({ phase: 'TERMINAL', outcome: 'SUCCESS_WITH_SKIPS' }),
      processingRunEndedAt: NOW,
    } as const;

    const shown = selectRunningJobs({ ...input, pendingRuns: [], now: NOW + 1000 });
    expect(shown.rows[0]).toMatchObject({
      state: 'done_with_skips',
      active: false,
      endedAt: NOW,
    });
    expect(shown.activeCount).toBe(0);
    expect(
      selectRunningJobs({ ...input, pendingRuns: [], now: NOW + RUNNING_JOBS_LINGER_MS }).rows
    ).toEqual([]);
    // A run that was already finished when the study was opened is not shown.
    expect(
      selectRunningJobs({ ...input, pendingRuns: [], processingRunEndedAt: null, now: NOW }).rows
    ).toEqual([]);
  });

  test('ignores a processing run of another study', () => {
    expect(
      selectRunningJobs({
        studyInstanceUID: STUDY_UID,
        pendingRuns: [],
        processingRun: processingRun({ studyInstanceUID: '9.9.9' }),
        now: NOW,
      }).rows
    ).toEqual([]);
  });

  test('shows a viewer run and an unrelated automatic run side by side', () => {
    const { rows, activeCount } = selectRunningJobs({
      studyInstanceUID: STUDY_UID,
      pendingRuns: [pendingRun()],
      processingRun: processingRun(),
      now: NOW,
    });

    expect(rows.map(row => row.kind)).toEqual(['model', 'processing']);
    expect(activeCount).toBe(2);
  });

  test('does not repeat an already-active viewer run as a processing row', () => {
    const { rows } = selectRunningJobs({
      studyInstanceUID: STUDY_UID,
      pendingRuns: [pendingRun({ runId: null, executionId: null })],
      processingRun: processingRun({ trigger: 'VIEWER_REQUEST', expectedModels: 1 }),
      now: NOW,
    });

    expect(rows.map(row => row.kind)).toEqual(['model']);
  });
});

describe('waking model rows', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const store = require('./wakingModelsStore');
  const deferred = () => {
    let resolve: (value?: unknown) => void = () => {};
    let reject: (error: unknown) => void = () => {};
    const promise = new Promise((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    return { promise, resolve, reject };
  };
  beforeEach(() => store.resetWakingModels());

  const medGemma = { modelName: 'MedGemma', version: '1.5.3', registrationId: 'reg-1' };
  const wakeOnce = (start: unknown, extra = {}) =>
    store.wakeModelOnce({ model: medGemma, label: 'MedGemma', start, ...extra });
  const flush = async () => {
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
    }
  };

  test('a starting model is an active row; a failed one lingers, then goes', async () => {
    const start = deferred();
    const wake = wakeOnce(() => start.promise);
    const { id, startedAt } = store.getWakingModels()[0];
    expect(store.wakingModelRows(store.getWakingModels(), startedAt + 1_000, 6_000)).toEqual([
      expect.objectContaining({ id, state: 'starting', active: true, modelName: 'MedGemma' }),
    ]);
    start.reject(new Error('no GPU'));
    await expect(wake).rejects.toThrow('no GPU');
    const { endedAt } = store.getWakingModels()[0];
    expect(store.wakingModelRows(store.getWakingModels(), endedAt + 1_000, 6_000)).toEqual([
      expect.objectContaining({ state: 'failed', active: false }),
    ]);
    expect(store.wakingModelRows(store.getWakingModels(), endedAt + 7_000, 6_000)).toEqual([]);
  });

  test('a started model leaves the card (its run row takes over)', async () => {
    await wakeOnce(async () => 'up');
    expect(store.getWakingModels()).toEqual([]);
  });

  test('a second wake of a model that is starting is a no-op; a new run joins it', async () => {
    const up = deferred();
    const start = jest.fn(() => up.promise);
    const onUp = jest.fn();
    const first = wakeOnce(start);
    expect(wakeOnce(start)).toBeNull();
    // The running copy of a model does not always carry its registration id.
    const run = {
      model: { modelName: 'MedGemma', version: '1.5.3' },
      run: { key: 'exam-1', onUp },
    };
    expect(wakeOnce(start, run)).toBeNull();
    expect(wakeOnce(start, run)).toBeNull();
    expect(start).toHaveBeenCalledTimes(1);
    expect(store.getWakingModels()).toHaveLength(1);

    // Another model has its own wake.
    const other = wakeOnce(start, { model: { modelName: 'Other', version: '1.0.0' } });
    expect(start).toHaveBeenCalledTimes(2);
    up.resolve('up');
    await Promise.all([first, other]);
    expect(onUp.mock.calls).toEqual([['up']]);
  });

  test('the model stays waking until the runs that wait for it are sent', async () => {
    const sending = deferred();
    const wake = wakeOnce(async () => 'up', {
      run: { key: 'exam-1', onUp: () => sending.promise },
    });
    await flush();
    expect(store.isModelWaking(store.getWakingModels(), medGemma)).toBe(true);
    sending.resolve();
    await wake;
    expect(store.getWakingModels()).toEqual([]);
  });

  test('a start or a run that throws at once does not leave the model waking', async () => {
    const throws = () => {
      throw new Error('x');
    };
    await expect(wakeOnce(throws)).rejects.toThrow('x');
    expect(store.getWakingModels()[0].state).toBe('failed');
    await wakeOnce(async () => 'up', { run: { key: 'exam-1', onUp: throws } });
    expect(store.getWakingModels()).toEqual([]);
  });

  test('a failed wake can be tried again and replaces the failed row', async () => {
    await wakeOnce(() => Promise.reject(new Error('x'))).catch(() => null);
    expect(wakeOnce(() => deferred().promise)).not.toBeNull();
    expect(store.getWakingModels()).toEqual([expect.objectContaining({ state: 'starting' })]);
  });

  test('the end of the session ends the wake without running anything', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const session = require('@pacs-ai/extension-core/src/utils/authenticatedSession');
    const up = deferred();
    const onUp = jest.fn();
    const wake = wakeOnce(() => up.promise, { run: { key: 'exam-1', onUp } });
    session.clearAuthenticatedSession();
    expect(store.getWakingModels()).toEqual([]);
    up.resolve('up');
    await wake;
    expect(onUp).not.toHaveBeenCalled();
  });
});
