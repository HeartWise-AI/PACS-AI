import React from 'react';
import { act, render as rtlRender, type RenderResult } from '@testing-library/react';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import { pacsAiStudyContextService } from '@pacs-ai/extension-core/src/services/PacsAiStudyContextService';
import {
  useViewerModelResults,
  ViewerModelResultsProvider,
  type ViewerModelResultsContextValue,
} from './ViewerModelResultsProvider';
import type { ViewerResultsRepository } from './viewerResultsRepository';
import type { ViewerModelResult } from './types';

// A provisional result is shown while its exam is still arriving. The server then runs the
// model on the whole exam on its own: no run of this viewer is pending to notice it.

jest.mock('@pacs-ai/extension-core/src/inferenceProcessing/InferenceProcessingProvider', () => ({
  useOptionalInferenceProcessing: () => ({
    canViewStudyProcessingRunHistory: true,
    canUseStudyProcessingREST: true,
  }),
}));

jest.mock('./ViewerModelResultDrawer', () => ({
  __esModule: true,
  default: (props: { result: ViewerModelResult }) => (
    <div data-testid="drawer">{props.result.executionId}</div>
  ),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) =>
      [key, options.modelName, options.reason].filter(Boolean).join(':'),
  }),
}));

// Invented identifiers.
const STUDY = '1.2.826.0.1.3680043.8.498.999900010001';
const PARTIAL = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
const WHOLE = { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: 'complete_exam' };

const model = {
  modelId: 'DeepCORO_JEPA',
  containerId: 'container-1',
  modelName: 'DeepCORO-JEPA',
  version: '2.3.0',
};

function result(overrides: Partial<ViewerModelResult> = {}): ViewerModelResult {
  return {
    studyInstanceUID: STUDY,
    modelName: 'DeepCORO-JEPA',
    modelVersion: '2.3.0',
    modality: 'angiogram',
    modelId: 'registration-1',
    artifactModelId: 'DeepCORO_JEPA',
    containerId: 'container-1',
    runId: 'partial-exam-1',
    executionId: 'execution-early',
    studyServiceJobId: 'job-early',
    completedAt: '2026-12-25T10:00:00Z',
    trigger: 'AUTO',
    selectedViews: null,
    reportAvailable: true,
    dispatchSeriesInstanceUIDs: null,
    ...overrides,
  };
}

const early = result({ examCoverage: PARTIAL });
const whole = result({
  runId: 'run-whole',
  executionId: 'execution-whole',
  studyServiceJobId: 'job-whole',
  completedAt: '2026-12-25T10:06:00Z',
  examCoverage: WHOLE,
});
const provisionalOnly = [{ ...early, runs: [early] }];
const wholeReported = [{ ...whole, runs: [whole, early] }];

function repository(latest: ViewerModelResult[]) {
  return {
    loadLatestResults: jest.fn().mockResolvedValue(latest),
    loadReport: jest.fn(),
    runModel: jest.fn(),
    loadRunStatus: jest.fn(),
  } as unknown as jest.Mocked<ViewerResultsRepository>;
}

const servicesManager = {
  services: {
    displaySetService: { getActiveDisplaySets: () => [] },
    viewportGridService: { getState: () => ({}) },
    customizationService: { getCustomization: () => null },
  },
} as unknown as AppTypes.ServicesManager;

describe('a provisional result shown in the viewer', () => {
  let renderer: RenderResult | null = null;
  let context: ViewerModelResultsContextValue | null = null;

  function Probe() {
    context = useViewerModelResults();
    return null;
  }

  const flush = () =>
    act(async () => {
      await Promise.resolve();
    });
  const tick = async (milliseconds = 1000) => {
    await act(async () => {
      jest.advanceTimersByTime(milliseconds);
    });
    await flush();
    await flush();
    await flush();
  };

  async function mount(repo: ViewerResultsRepository, maxPendingMs?: number) {
    jest.useFakeTimers();
    await act(async () => {
      renderer = rtlRender(
        <AlertContext.Provider value={jest.fn()}>
          <ViewerModelResultsProvider
            studyInstanceUID={STUDY}
            servicesManager={servicesManager}
            repository={repo}
            pollIntervalMs={1000}
            {...(maxPendingMs ? { maxPendingMs } : {})}
          >
            <Probe />
          </ViewerModelResultsProvider>
        </AlertContext.Provider>
      );
    });
    await act(async () => {
      await context!.refreshLatestResults();
    });
  }

  const drawers = () =>
    Array.from(renderer!.container.querySelectorAll<HTMLElement>('[data-testid="drawer"]')).map(
      drawer => drawer.textContent
    );

  beforeEach(() => {
    pacsAiStudyContextService.reset();
  });

  afterEach(() => {
    renderer?.unmount();
    renderer = null;
    context = null;
    jest.useRealTimers();
  });

  test('the open drawer is replaced by the result of the whole exam as soon as it exists', async () => {
    const repo = repository(provisionalOnly);
    await mount(repo);
    act(() => context!.openResult(context!.getLatestResult(model) as ViewerModelResult));
    expect(drawers()).toEqual(['execution-early']);

    // Nothing is pending, and the results of the exam are read again all the same.
    repo.loadLatestResults.mockClear();
    await tick();
    expect(repo.loadLatestResults).toHaveBeenCalledTimes(1);
    expect(drawers()).toEqual(['execution-early']);

    repo.loadLatestResults.mockResolvedValue(wholeReported);
    await tick();
    expect(drawers()).toEqual(['execution-whole']);
    expect(context!.openedResult).toMatchObject({
      minimized: false,
      result: { executionId: 'execution-whole', examCoverage: WHOLE },
    });

    // The exam has its final result: it is not asked about any more.
    repo.loadLatestResults.mockClear();
    await tick(5000);
    expect(repo.loadLatestResults).not.toHaveBeenCalled();
  });

  test('the minimised result is replaced too, and stays minimised', async () => {
    const repo = repository(provisionalOnly);
    await mount(repo);
    act(() => context!.openResult(context!.getLatestResult(model) as ViewerModelResult));
    act(() => context!.setResultMinimized(true));
    expect(drawers()).toEqual([]);

    repo.loadLatestResults.mockResolvedValue(wholeReported);
    await tick();

    expect(context!.openedResult).toMatchObject({
      minimized: true,
      result: { executionId: 'execution-whole' },
    });
  });

  test('a provisional run opened again from the list of runs, once replaced, stays open', async () => {
    const repo = repository(provisionalOnly);
    await mount(repo);
    act(() => context!.openResult(context!.getLatestResult(model) as ViewerModelResult));
    repo.loadLatestResults.mockResolvedValue(wholeReported);
    await tick();
    expect(drawers()).toEqual(['execution-whole']);

    act(() => context!.openResult(early));
    expect(drawers()).toEqual(['execution-early']);
    await act(async () => {
      await context!.refreshLatestResults();
    });
    expect(drawers()).toEqual(['execution-early']);
  });

  test('an earlier provisional run chosen in the list of runs of a final result stays open', async () => {
    const repo = repository(wholeReported);
    await mount(repo);
    act(() => context!.openResult(context!.getLatestResult(model) as ViewerModelResult));
    expect(drawers()).toEqual(['execution-whole']);

    // The user picks the provisional run, which the drawer marks as such.
    act(() => context!.openResult(early));
    await act(async () => {
      await context!.refreshLatestResults();
    });
    await tick(3000);

    expect(drawers()).toEqual(['execution-early']);
  });

  test('a provisional result listed for the open exam is waited on without being opened', async () => {
    const repo = repository(provisionalOnly);
    await mount(repo);
    repo.loadLatestResults.mockClear();

    await tick(3000);
    expect(repo.loadLatestResults.mock.calls.length).toBeGreaterThanOrEqual(3);

    repo.loadLatestResults.mockResolvedValue(wholeReported);
    await tick();
    expect(context!.getLatestResult(model)?.executionId).toBe('execution-whole');
    repo.loadLatestResults.mockClear();
    await tick(5000);
    expect(repo.loadLatestResults).not.toHaveBeenCalled();
  });

  test('the notice of a provisional result becomes the notice of the result of the whole exam', async () => {
    // A run asked from the viewer while the exam was still arriving.
    const asked = result({
      runId: 'run-viewer',
      executionId: 'execution-viewer',
      studyServiceJobId: 'job-viewer',
      trigger: 'VIEWER_REQUEST',
      examCoverage: PARTIAL,
    });
    const repo = repository([]);
    repo.runModel.mockResolvedValue({
      runId: 'run-viewer',
      runNumber: 1,
      trigger: 'VIEWER_REQUEST',
      executionId: 'execution-viewer',
      modelName: 'DeepCORO-JEPA',
      modelVersion: '2.3.0',
    });
    repo.loadRunStatus.mockResolvedValue({
      phase: 'TERMINAL',
      outcome: 'SUCCESS',
      executions: [
        { executionId: 'execution-viewer', status: 'completed', completedAt: asked.completedAt },
      ],
    });
    await mount(repo);
    await act(async () => {
      await context!.startManagedRun({ model, studyInstanceUID: STUDY });
    });
    repo.loadLatestResults.mockResolvedValue([{ ...asked, runs: [asked] }]);
    await tick();

    const notices = () =>
      Array.from(
        renderer!.container.querySelectorAll<HTMLElement>(
          '[data-testid="viewer-model-result-ready"]'
        )
      );
    const marks = () =>
      renderer!.container.querySelectorAll('[data-testid="viewer-model-result-ready-provisional"]');
    expect(notices()).toHaveLength(1);
    expect(marks()).toHaveLength(1);

    repo.loadLatestResults.mockResolvedValue([{ ...whole, runs: [whole, asked] }]);
    await tick();

    // One notice still, and it is the final result's: "View" opens the whole exam's result.
    expect(notices()).toHaveLength(1);
    expect(marks()).toHaveLength(0);
    act(() => {
      renderer!.container
        .querySelector<HTMLElement>('[data-testid="viewer-model-result-ready-view"]')!
        .click();
    });
    expect(drawers()).toEqual(['execution-whole']);
  });

  // A run asked from this viewer while the exam was still arriving, whose end is read from its
  // own detail: apart from the results of the exam.
  const askedRun = {
    runId: 'run-viewer',
    runNumber: 1,
    trigger: 'VIEWER_REQUEST',
    executionId: 'execution-viewer',
    modelName: 'DeepCORO-JEPA',
    modelVersion: '2.3.0',
  };
  const askedEnded = {
    phase: 'TERMINAL',
    outcome: 'SUCCESS',
    executions: [
      {
        executionId: 'execution-viewer',
        status: 'completed',
        completedAt: '2026-12-25T10:00:00Z',
        examCoverage: PARTIAL,
      },
    ],
  };
  const noticeMarks = () =>
    ['viewer-model-result-ready', 'viewer-model-result-ready-provisional'].map(
      id => renderer!.container.querySelectorAll(`[data-testid="${id}"]`).length
    );

  test('a run opened before the results list it is replaced when they bring the final one with it', async () => {
    const asked = result({
      runId: 'run-viewer',
      executionId: 'execution-viewer',
      studyServiceJobId: 'job-viewer',
      trigger: 'VIEWER_REQUEST',
      examCoverage: PARTIAL,
    });
    const repo = repository([]);
    repo.runModel.mockResolvedValue(askedRun);
    repo.loadRunStatus.mockResolvedValue(askedEnded);
    await mount(repo);
    await act(async () => {
      await context!.startManagedRun({ model, studyInstanceUID: STUDY });
    });
    await tick();
    act(() => {
      renderer!.container
        .querySelector<HTMLElement>('[data-testid="viewer-model-result-ready-view"]')!
        .click();
    });
    expect(drawers()).toEqual(['execution-viewer']);

    // The first list that names the run also names the result of the whole exam.
    repo.loadLatestResults.mockResolvedValue([{ ...whole, runs: [whole, asked] }]);
    await tick();
    expect(drawers()).toEqual(['execution-whole']);
  });

  test('a provisional run announced after the final result is there becomes the final one', async () => {
    const repo = repository([]);
    repo.runModel.mockResolvedValue(askedRun);
    repo.loadRunStatus.mockResolvedValue(askedEnded);
    await mount(repo);
    await act(async () => {
      await context!.startManagedRun({ model, studyInstanceUID: STUDY });
    });
    // The poll that sees the end of the early run reads the results again, slowly; a later read
    // of them, from the menu, answers first and has the final result.
    let answer: (results: ViewerModelResult[]) => void = () => undefined;
    repo.loadLatestResults
      .mockResolvedValueOnce([])
      .mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
    await tick();
    repo.loadLatestResults.mockResolvedValue(wholeReported);
    await act(async () => {
      await context!.refreshLatestResults();
    });
    expect(noticeMarks()).toEqual([0, 0]);
    // Before any other poll.
    await act(async () => answer([]));
    await flush();
    await flush();

    expect(noticeMarks()).toEqual([1, 0]);
    act(() => {
      renderer!.container
        .querySelector<HTMLElement>('[data-testid="viewer-model-result-ready-view"]')!
        .click();
    });
    expect(drawers()).toEqual(['execution-whole']);
  });

  test('a run the backend does not list is provisional by what its run detail says', async () => {
    const repo = repository([]);
    repo.runModel.mockResolvedValue({
      runId: 'run-viewer',
      runNumber: 1,
      trigger: 'VIEWER_REQUEST',
      executionId: 'execution-viewer',
      modelName: 'DeepCORO-JEPA',
      modelVersion: '2.3.0',
    });
    repo.loadRunStatus.mockResolvedValue({
      phase: 'TERMINAL',
      outcome: 'SUCCESS',
      executions: [
        {
          executionId: 'execution-viewer',
          status: 'completed',
          completedAt: '2026-12-25T10:00:00Z',
          examCoverage: PARTIAL,
        },
      ],
    });
    await mount(repo);
    await act(async () => {
      await context!.startManagedRun({ model, studyInstanceUID: STUDY });
    });
    await tick();
    await tick();

    expect(
      renderer!.container.querySelectorAll('[data-testid="viewer-model-result-ready-provisional"]')
    ).toHaveLength(1);
  });

  test('an exam that never completes is not asked about for ever', async () => {
    const repo = repository(provisionalOnly);
    await mount(repo, 3000);
    repo.loadLatestResults.mockClear();

    await tick(10_000);
    const asked = repo.loadLatestResults.mock.calls.length;
    expect(asked).toBeGreaterThanOrEqual(2);
    expect(asked).toBeLessThanOrEqual(4);
  });

  test('an exam whose results are all final is never asked about on its own', async () => {
    const repo = repository([{ ...whole, runs: [whole] }]);
    await mount(repo);
    act(() => context!.openResult(context!.getLatestResult(model) as ViewerModelResult));
    repo.loadLatestResults.mockClear();

    await tick(5000);

    expect(repo.loadLatestResults).not.toHaveBeenCalled();
    expect(drawers()).toEqual(['execution-whole']);
  });

  test('results without coverage are never asked about on their own, nor replaced', async () => {
    // The switch of the backend is off: the viewer behaves as it did.
    const plain = result({ examCoverage: undefined });
    const newer = result({
      runId: 'run-2',
      executionId: 'execution-2',
      completedAt: '2026-12-25T11:00:00Z',
    });
    const repo = repository([{ ...plain, runs: [plain] }]);
    await mount(repo);
    act(() => context!.openResult(context!.getLatestResult(model) as ViewerModelResult));
    repo.loadLatestResults.mockClear();
    await tick(5000);
    expect(repo.loadLatestResults).not.toHaveBeenCalled();

    repo.loadLatestResults.mockResolvedValue([{ ...newer, runs: [newer, plain] }]);
    await act(async () => {
      await context!.refreshLatestResults();
    });
    expect(drawers()).toEqual(['execution-early']);
  });
});
