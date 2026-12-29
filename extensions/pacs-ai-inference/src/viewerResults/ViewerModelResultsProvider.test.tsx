import React from 'react';
import { act, fireEvent, render as rtlRender, type RenderResult } from '@testing-library/react';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import { pacsAiStudyContextService } from '@pacs-ai/extension-core/src/services/PacsAiStudyContextService';
import { buildInferenceStudyModalities } from '../buildInferenceStudyModalities';
import {
  useViewerModelResults,
  ViewerModelResultsProvider,
  type ForegroundRunOutcome,
  type ViewerModelResultsContextValue,
  type ViewerModelResultsProviderProps,
} from './ViewerModelResultsProvider';
import { ViewerResultsRequestError, type ViewerResultsRepository } from './viewerResultsRepository';
import type { ViewerModelResult } from './types';

const mockInferenceProcessing = {
  canViewStudyProcessingRunHistory: true,
  canUseStudyProcessingREST: true,
};

jest.mock('@pacs-ai/extension-core/src/inferenceProcessing/InferenceProcessingProvider', () => ({
  useOptionalInferenceProcessing: () => mockInferenceProcessing,
}));

// Records the props of each drawer render, so the tests can read the series scope it got.
const mockDrawerRenders: Array<{
  result: ViewerModelResult;
  seriesScope?: unknown;
  [prop: string]: unknown;
}> = [];

jest.mock('./ViewerModelResultDrawer', () => ({
  __esModule: true,
  default: (props: { result: ViewerModelResult; seriesScope?: unknown }) => {
    const { result } = props;
    mockDrawerRenders.push({ ...props });
    return <div data-testid="drawer">{result.modelName}</div>;
  },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) =>
      options.modelName
        ? `${key}:${options.modelName}`
        : options.needed !== undefined
          ? `${key}:${options.needed}/${options.stored}`
          : key,
  }),
}));

const model = {
  modelId: 'deepcoro-jepa',
  containerId: 'container-1',
  modelName: 'DeepCORO-JEPA',
  version: '1.3.0',
};

function result(overrides: Partial<ViewerModelResult> = {}): ViewerModelResult {
  return {
    studyInstanceUID: '1.2.3',
    modelName: 'DeepCORO-JEPA',
    modelVersion: '1.3.0',
    modality: 'angiogram',
    modelId: 'model-1',
    artifactModelId: 'deepcoro-jepa',
    containerId: 'container-1',
    runId: 'run-1',
    executionId: 'execution-1',
    studyServiceJobId: 'job-1',
    completedAt: '2026-11-10T10:00:00Z',
    trigger: 'AUTO',
    selectedViews: [
      {
        sopInstanceUID: 'sop-2',
        seriesInstanceUID: 'series-1',
        viewLabel: 'LAO cranial',
        order: 0,
        role: 'diagnostic',
        extra: null,
      },
    ],
    reportAvailable: true,
    ...overrides,
  };
}

function repository(overrides: Partial<ViewerResultsRepository> = {}) {
  return {
    loadLatestResults: jest.fn().mockResolvedValue([result()]),
    loadReport: jest.fn(),
    runModel: jest.fn(),
    loadRunStatus: jest
      .fn()
      .mockResolvedValue({ phase: 'PROCESSING', outcome: null, executions: [] }),
    ...overrides,
  } as jest.Mocked<ViewerResultsRepository>;
}

function services() {
  const doubleClick = jest.fn();
  const callbackFactory = jest.fn(() => doubleClick);
  return {
    doubleClick,
    callbackFactory,
    servicesManager: {
      services: {
        displaySetService: {
          getActiveDisplaySets: () => [
            {
              displaySetInstanceUID: 'ds-1',
              SeriesInstanceUID: 'series-1',
              instances: [{ SOPInstanceUID: 'sop-1' }],
            },
            {
              displaySetInstanceUID: 'ds-2',
              SeriesInstanceUID: 'series-1',
              instances: [{ SOPInstanceUID: 'sop-2' }],
            },
          ],
        },
        viewportGridService: {
          getState: () => ({ activeViewportId: 'viewport-1', isHangingProtocolLayout: false }),
        },
        customizationService: {
          getCustomization: () => ({ callbacks: [callbackFactory] }),
        },
      },
    } as unknown as AppTypes.ServicesManager,
  };
}

const flush = () =>
  act(async () => {
    await Promise.resolve();
  });

describe('ViewerModelResultsProvider', () => {
  let renderer: RenderResult | null = null;
  let context: ViewerModelResultsContextValue | null = null;
  const showAlert = jest.fn();

  function Probe() {
    context = useViewerModelResults();
    return null;
  }

  async function render(
    repo: ViewerResultsRepository,
    servicesManager = services().servicesManager,
    props: Partial<ViewerModelResultsProviderProps> = {}
  ) {
    await act(async () => {
      renderer = rtlRender(
        <AlertContext.Provider value={showAlert}>
          <ViewerModelResultsProvider
            studyInstanceUID="1.2.3"
            servicesManager={servicesManager}
            repository={repo}
            pollIntervalMs={1000}
            {...props}
          >
            <Probe />
          </ViewerModelResultsProvider>
        </AlertContext.Provider>
      );
    });
  }

  beforeEach(() => {
    mockInferenceProcessing.canViewStudyProcessingRunHistory = true;
    mockInferenceProcessing.canUseStudyProcessingREST = true;
    showAlert.mockReset();
    mockDrawerRenders.length = 0;
    pacsAiStudyContextService.reset();
  });

  const byTestId = (id: string) =>
    Array.from(renderer!.container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));
  // Exactly one matching element.
  const oneByTestId = (id: string) => {
    const found = byTestId(id);
    expect(found).toHaveLength(1);
    return found[0];
  };

  afterEach(() => {
    renderer?.unmount();
    renderer = null;
    context = null;
    pacsAiStudyContextService.reset();
    jest.useRealTimers();
  });

  test('loads the latest results and matches them to available models', async () => {
    const repo = repository();
    await render(repo);

    await act(async () => {
      await context!.refreshLatestResults();
    });

    expect(repo.loadLatestResults).toHaveBeenCalledWith('1.2.3');
    expect(context!.latestResultsStatus).toBe('ready');
    expect(context!.getLatestResult(model)?.runId).toBe('run-1');
    expect(context!.getLatestResult({ modelName: 'EchoPrime' })).toBeNull();
  });

  describe('runs that the backend does not list', () => {
    const run = (number: number, overrides: Partial<ViewerModelResult> = {}) =>
      result({
        runId: `run-${number}`,
        executionId: `execution-${number}`,
        studyServiceJobId: `job-${number}`,
        completedAt: `2026-11-10T${10 + number}:00:00Z`,
        bestRun: false,
        ...overrides,
      });
    const history = (numbers: number[], isComplete = true) => ({
      runs: numbers.map(number => run(number, { studyServiceJobId: null, selectedViews: null })),
      isComplete,
    });
    const newest = (count: number) => Array.from({ length: count }, (_, index) => 11 - index);
    type OlderRunsProp = { status: string; onLoad: () => void } | null;
    const drawer = () => mockDrawerRenders[mockDrawerRenders.length - 1];
    const older = () => drawer().olderRuns as OlderRunsProp;
    const shownRuns = () => (drawer().runs as ViewerModelResult[]).map(item => item.runId);

    async function openWith(
      listed: ViewerModelResult[],
      overrides: Partial<ViewerResultsRepository>
    ) {
      const reported = { ...listed[0], runs: listed };
      const repo = repository({
        loadLatestResults: jest.fn().mockResolvedValue([reported]),
        ...overrides,
      });
      await render(repo);
      await act(async () => {
        await context!.refreshLatestResults();
      });
      act(() => context!.openResult(listed[0]));
      return repo;
    }
    const load = () =>
      act(async () => {
        older()!.onLoad();
      });

    test('the eleventh run is read from the run history and can be opened', async () => {
      const loadModelRuns = jest.fn().mockResolvedValue(history(newest(11)));
      // One listed run has no execution: it is still the same run.
      const listed = newest(10).map(number =>
        run(number, number === 5 ? { executionId: null } : {})
      );
      await openWith(listed, { loadModelRuns });
      expect(shownRuns()).toHaveLength(10);
      expect(older()?.status).toBe('available');
      expect(loadModelRuns).not.toHaveBeenCalled();

      await load();
      expect(shownRuns()).toEqual(newest(11).map(number => `run-${number}`));
      expect(older()?.status).toBe('loaded');

      const oldest = (drawer().runs as ViewerModelResult[])[10];
      act(() => (drawer().onSelectRun as (item: ViewerModelResult) => void)(oldest));
      expect(drawer().result.executionId).toBe('execution-1');
      expect(shownRuns()).toHaveLength(11);
    });

    test('a list that is not full, or a repository without history, offers nothing', async () => {
      await openWith(
        newest(9).map(number => run(number)),
        { loadModelRuns: jest.fn() }
      );
      expect(older()).toBeNull();
      renderer!.unmount();
      await openWith(
        newest(10).map(number => run(number)),
        {}
      );
      expect(older()).toBeNull();
    });

    test('takes the offer away when there is no other run, and lets a failure be tried again', async () => {
      const loadModelRuns = jest
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(history(newest(10)));
      await openWith(
        newest(10).map(number => run(number)),
        { loadModelRuns }
      );
      await load();
      expect(older()?.status).toBe('error');
      await load();
      expect(older()?.status).toBe('none');
      expect(shownRuns()).toHaveLength(10);
    });

    test.each([10, 11])(
      'a history that was not read to its end is never said to be shown whole (%d runs read)',
      async count => {
        await openWith(
          newest(10).map(number => run(number)),
          { loadModelRuns: jest.fn().mockResolvedValue(history(newest(count), false)) }
        );
        await load();
        expect(older()?.status).toBe('partial');
        expect(shownRuns()).toHaveLength(count);
      }
    );

    describe('an answer that comes after a change', () => {
      const listed = newest(10).map(number => run(number));
      const reopen = async () => {
        await act(async () => {
          await context!.refreshLatestResults();
        });
        act(() => context!.openResult(listed[0]));
      };
      const rerender = (
        repo: ViewerResultsRepository,
        props: Partial<ViewerModelResultsProviderProps> = {}
      ) =>
        act(async () => {
          renderer!.rerender(
            <AlertContext.Provider value={showAlert}>
              <ViewerModelResultsProvider
                studyInstanceUID="1.2.3"
                servicesManager={sameServices}
                repository={repo}
                pollIntervalMs={1000}
                {...props}
              >
                <Probe />
              </ViewerModelResultsProvider>
            </AlertContext.Provider>
          );
        });
      const sameServices = services().servicesManager;
      const changes = [
        [
          'the exam',
          async (repo: ViewerResultsRepository) => {
            await rerender(repo, { studyInstanceUID: '4.5.6' });
            await rerender(repo);
          },
        ],
        [
          'the access of the user',
          async (repo: ViewerResultsRepository) => {
            mockInferenceProcessing.canViewStudyProcessingRunHistory = false;
            await rerender(repo);
            mockInferenceProcessing.canViewStudyProcessingRunHistory = true;
            await rerender(repo);
          },
        ],
      ] as const;

      test.each(changes)('%s: what was loaded is forgotten', async (_what, change) => {
        const repo = await openWith(listed, {
          loadModelRuns: jest.fn().mockResolvedValue(history(newest(11))),
        });
        await load();
        expect(shownRuns()).toHaveLength(11);
        await change(repo);
        await reopen();
        expect(older()?.status).toBe('available');
        expect(shownRuns()).toHaveLength(10);
      });

      test.each(changes)('%s: a late answer is ignored', async (_what, change) => {
        const answers: Array<{ resolve: (value: unknown) => void; reject: () => void }> = [];
        const repo = await openWith(listed, {
          loadModelRuns: jest.fn(
            () =>
              new Promise((resolve, reject) =>
                answers.push({ resolve, reject: () => reject(new Error('offline')) })
              )
          ) as unknown as ViewerResultsRepository['loadModelRuns'],
        });
        await load();
        await change(repo);
        await reopen();
        await load();
        expect(answers).toHaveLength(2);
        await act(async () => answers[0].resolve(history(newest(11))));
        expect(older()?.status).toBe('loading');
        expect(shownRuns()).toHaveLength(10);
        await act(async () => answers[1].reject());
        expect(older()?.status).toBe('error');
      });

      test('another model: each keeps its own state, whichever answers first', async () => {
        const others = newest(10).map(number =>
          run(number, {
            modelName: 'PanEcho',
            executionId: `pan-${number}`,
            studyServiceJobId: null,
          })
        );
        const answers = new Map<string, (value: unknown) => void>();
        const loadModelRuns = jest.fn(
          (reported: ViewerModelResult) =>
            new Promise(resolve => answers.set(reported.modelName, resolve))
        );
        await openWith(listed, {
          loadLatestResults: jest.fn().mockResolvedValue([
            { ...listed[0], runs: listed },
            { ...others[0], runs: others },
          ]),
          loadModelRuns: loadModelRuns as unknown as ViewerResultsRepository['loadModelRuns'],
        });
        await load();
        act(() => context!.openResult(others[0]));
        await load();
        await act(async () => answers.get('DeepCORO-JEPA')!(history(newest(11))));
        expect(older()?.status).toBe('loading');
        expect(shownRuns()).toHaveLength(10);
        act(() => context!.openResult(listed[0]));
        expect(older()?.status).toBe('loaded');
        expect(shownRuns()).toHaveLength(11);
        expect(loadModelRuns).toHaveBeenCalledTimes(2);
      });
    });

    test('asks nothing when the drawer opens, and once per model of the exam', async () => {
      const listed = newest(10).map(number => run(number));
      const others = newest(10).map(number =>
        run(number, { modelName: 'PanEcho', executionId: `pan-${number}`, studyServiceJobId: null })
      );
      const loadModelRuns = jest.fn((reported: ViewerModelResult) =>
        Promise.resolve(
          reported.modelName === 'PanEcho'
            ? { runs: others, isComplete: true }
            : history(newest(11))
        )
      );
      await openWith(listed, {
        loadLatestResults: jest.fn().mockResolvedValue([
          { ...listed[0], runs: listed },
          { ...others[0], runs: others },
        ]),
        loadModelRuns,
      });
      expect(loadModelRuns).not.toHaveBeenCalled();
      await load();
      expect(older()?.status).toBe('loaded');

      act(() => context!.openResult(others[0]));
      expect(older()?.status).toBe('available');
      await load();
      expect(older()?.status).toBe('none');

      // Back and forth: what was found is remembered for both.
      act(() => context!.openResult(listed[0]));
      expect(older()?.status).toBe('loaded');
      expect(shownRuns()).toHaveLength(11);
      act(() => context!.openResult(others[0]));
      expect(older()?.status).toBe('none');
      expect(loadModelRuns).toHaveBeenCalledTimes(2);
    });
  });

  test('treats a missing latest-results endpoint as no stored results', async () => {
    const repo = repository({
      loadLatestResults: jest.fn().mockRejectedValue(new ViewerResultsRequestError('x', 404)),
    });
    await render(repo);

    await act(async () => {
      await context!.refreshLatestResults();
    });

    expect(context!.latestResultsStatus).toBe('unavailable');
    expect(context!.getLatestResult(model)).toBeNull();
  });

  test('does nothing when run history is not available to the user', async () => {
    mockInferenceProcessing.canViewStudyProcessingRunHistory = false;
    const repo = repository();
    await render(repo);

    await act(async () => {
      await context!.refreshLatestResults();
    });

    expect(repo.loadLatestResults).not.toHaveBeenCalled();
    expect(context!.canViewResults).toBe(false);
  });

  test('falls back to interactive predict when the run endpoint is absent', async () => {
    const repo = repository({
      runModel: jest.fn().mockRejectedValue(new ViewerResultsRequestError('x', 501)),
    });
    await render(repo);

    let outcome: string | undefined;
    await act(async () => {
      outcome = await context!.startManagedRun({ model, modality: 'XA' });
    });

    expect(outcome).toBe('fallback');
    expect(context!.getPendingRun(model)).toBeNull();
  });

  test('falls back without calling the API when managed runs are disabled', async () => {
    mockInferenceProcessing.canUseStudyProcessingREST = false;
    const repo = repository();
    await render(repo);

    await expect(context!.startManagedRun({ model })).resolves.toBe('fallback');
    expect(repo.runModel).not.toHaveBeenCalled();
  });

  test('reports an already active run and tracks it as in progress', async () => {
    const repo = repository({
      runModel: jest
        .fn()
        .mockRejectedValue(new ViewerResultsRequestError('x', 409, 'RUN_ALREADY_ACTIVE')),
    });
    await render(repo);

    await act(async () => {
      await expect(context!.startManagedRun({ model })).rejects.toMatchObject({
        message: 'ViewerRunAlreadyActive',
      });
    });
    expect(context!.getPendingRun(model)).toMatchObject({ runId: null, executionId: null });
  });

  test.each([
    [
      new ViewerResultsRequestError('x', 409, 'STUDY_NOT_AVAILABLE_LOCALLY'),
      'ViewerStudyNotAvailableLocally',
    ],
    // The server's own sentence is English: the viewer words the refusal itself.
    [
      new ViewerResultsRequestError(
        'x',
        409,
        'STUDY_STILL_BEING_RETRIEVED',
        'The exam is still being retrieved. Try again in a moment.'
      ),
      'ViewerStudyStillBeingRetrieved',
    ],
    // One sentence per cause of an exam that is not complete.
    [
      new ViewerResultsRequestError('x', 409, 'STUDY_STILL_BEING_UPLOADED', 'Server text.'),
      'ViewerStudyStillBeingUploaded',
    ],
    [
      new ViewerResultsRequestError('x', 409, 'STUDY_NOT_COMPLETE_LOCALLY', 'Server text.'),
      'ViewerStudyNotCompleteLocally',
    ],
    [
      new ViewerResultsRequestError('x', 409, 'STUDY_CANNOT_BE_VERIFIED', 'Server text.'),
      'ViewerStudyCannotBeVerified',
    ],
    // A model that runs on a partial exam: the refusal says how many complete series
    // it needs and how many are stored, in the viewer's words.
    [
      new ViewerResultsRequestError(
        'x',
        409,
        'NOT_ENOUGH_SERIES_STORED',
        'The exam is not complete: the model needs 4 stored series and 3 are stored.',
        false,
        { needed: 4, stored: 3 }
      ),
      'ViewerNotEnoughSeriesStored:4/3',
    ],
    // Without the two numbers, it is an exam that is not completely stored.
    [
      new ViewerResultsRequestError(
        'x',
        409,
        'NOT_ENOUGH_SERIES_STORED',
        'The exam is not complete.'
      ),
      'ViewerStudyNotCompleteLocally',
    ],
    [new ViewerResultsRequestError('x', 429, 'INFERENCE_QUOTA_EXCEEDED'), 'ViewerRunQuotaExceeded'],
    [new ViewerResultsRequestError('x', 404, 'MISSING_RECORD', 'Not found.'), 'Not found.'],
    [new ViewerResultsRequestError('x', 503, null), 'ViewerRunFailed'],
  ])('does not fall back on coded run errors (%#)', async (error, message) => {
    const repo = repository({ runModel: jest.fn().mockRejectedValue(error) });
    await render(repo);

    await expect(context!.startManagedRun({ model })).rejects.toMatchObject({ message });
    expect(context!.getPendingRun(model)).toBeNull();
  });

  describe('a run refused for want of its procedure phase', () => {
    const setPhases = (enabled: boolean) => {
      (window as unknown as { config?: Record<string, unknown> }).config = { phases: { enabled } };
    };
    afterEach(() => setPhases(false));
    const phases = [{ phase: 'diagnostic' }, { phase: 'post_pci' }];
    const refused = async (error: ViewerResultsRequestError) => {
      await render(repository({ runModel: jest.fn().mockRejectedValue(error) }));
      const thrown = await context!
        .startManagedRun({ model, seriesInstanceUIDs: ['series-1'] })
        .catch(caught => caught);
      // Nothing is followed: no run was created.
      expect(context!.getPendingRun(model)).toBeNull();
      return thrown;
    };
    const SERVER = 'The procedure phase of the selected series is required.';

    test('says so in the viewer’s words and carries the phases to ask', async () => {
      setPhases(true);
      const thrown = await refused(
        new ViewerResultsRequestError('x', 400, 'PHASE_REQUIRED', SERVER, false, { phases })
      );

      expect(thrown).toMatchObject({
        message: 'ViewerRunPhaseRequired',
        errorCode: 'PHASE_REQUIRED',
        details: { phases },
      });
    });

    test.each([
      ['a viewer that does not ask the phase (switch off)', false, 'PHASE_REQUIRED', { phases }],
      ['no phase to choose from', true, 'PHASE_REQUIRED', { phases: [] }],
      ['phases the server cannot read', true, 'PHASES_UNAVAILABLE', null],
      ['phases the server cannot read, switch off', false, 'PHASES_UNAVAILABLE', null],
    ])(
      '%s: says what can be done instead, never the server’s sentence',
      async (_n, on, code, details) => {
        setPhases(on);
        const thrown = await refused(
          new ViewerResultsRequestError(
            'x',
            code === 'PHASE_REQUIRED' ? 400 : 503,
            code,
            SERVER,
            false,
            details
          )
        );

        expect(thrown.message).toBe('ViewerRunPhasesUnavailable');
        expect(thrown.errorCode).toBe(code);
      }
    );
  });

  test('queues a managed run and offers the newer result once it completes', async () => {
    jest.useFakeTimers();
    const repo = repository({
      runModel: jest.fn().mockResolvedValue({
        runId: 'run-2',
        runNumber: 2,
        trigger: 'VIEWER_REQUEST',
        executionId: 'execution-2',
        modelName: 'DeepCORO-JEPA',
        modelVersion: '1.3.0',
      }),
    });
    await render(repo);
    await act(async () => {
      await context!.refreshLatestResults();
    });

    let outcome: string | undefined;
    await act(async () => {
      outcome = await context!.startManagedRun({ model, modality: 'XA' });
    });

    expect(outcome).toBe('queued');
    expect(repo.runModel).toHaveBeenCalledWith({
      studyInstanceUID: '1.2.3',
      modelRef: 'container-1',
      modality: 'XA',
    });
    // No queued banner: the running-jobs card (bottom right) shows the run.
    expect(showAlert).not.toHaveBeenCalledWith('ViewerRunQueued:DeepCORO-JEPA', 'info');
    expect(context!.getPendingRun(model)?.runId).toBe('run-2');

    // First poll: still the previous result.
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await flush();
    expect(context!.getPendingRun(model)).not.toBeNull();

    const newer = result({
      runId: 'run-2',
      executionId: 'execution-2',
      completedAt: '2026-11-13T10:00:00Z',
      trigger: 'VIEWER_REQUEST',
    });
    // A slower menu refresh must not replace the poll's newer result.
    let finishRefresh: (rows: ViewerModelResult[]) => void;
    repo.loadLatestResults.mockReturnValueOnce(
      new Promise<ViewerModelResult[]>(resolve => {
        finishRefresh = resolve;
      })
    );
    await act(async () => {
      void context!.refreshLatestResults();
    });
    repo.loadLatestResults.mockResolvedValue([newer]);
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await flush();

    expect(context!.getPendingRun(model)).toBeNull();
    await act(async () => {
      finishRefresh!([result({ runId: 'old' })]);
    });
    expect(context!.getLatestResult(model)?.runId).toBe('run-2');
    const notice = oneByTestId('viewer-model-result-ready-view');
    await act(async () => {
      fireEvent.click(notice);
    });
    expect(context!.openedResult?.result.runId).toBe('run-2');
    expect(oneByTestId('drawer')).toBeTruthy();
  });

  test('a slow poll cannot overwrite a newer menu refresh', async () => {
    jest.useFakeTimers();
    let finishPoll: (rows: ViewerModelResult[]) => void;
    const repo = repository({
      runModel: jest.fn().mockResolvedValue({ runId: 'run-2', executionId: 'execution-2' }),
    });
    await render(repo);
    await act(async () => {
      await context!.startManagedRun({ model });
    });
    repo.loadLatestResults.mockReturnValueOnce(
      new Promise<ViewerModelResult[]>(resolve => {
        finishPoll = resolve;
      })
    );
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    repo.loadLatestResults.mockResolvedValue([result({ runId: 'newer' })]);
    await act(async () => {
      await context!.refreshLatestResults();
    });
    await act(async () => {
      finishPoll!([result({ runId: 'older' })]);
    });
    expect(context!.getLatestResult(model)?.runId).toBe('newer');
  });

  test('opens, minimizes and closes a result', async () => {
    await render(repository());

    act(() => context!.openResult(result()));
    expect(context!.openedResult).toEqual({ result: result(), minimized: false });
    expect(byTestId('drawer')).toHaveLength(1);

    act(() => context!.setResultMinimized(true));
    expect(context!.openedResult?.minimized).toBe(true);
    expect(byTestId('drawer')).toHaveLength(0);

    act(() => context!.closeResult());
    expect(context!.openedResult).toBeNull();
  });

  test('resolves the series scope of a result from the loaded display sets', async () => {
    const listeners: Array<() => void> = [];
    const unsubscribe = jest.fn();
    const displaySets = ['series-1', 'series-2'].map(uid => ({
      StudyInstanceUID: '1.2.3',
      SeriesInstanceUID: uid,
      Modality: 'XA',
      isMultiFrame: true,
    }));
    const servicesManager = {
      services: {
        displaySetService: {
          EVENTS: { DISPLAY_SETS_ADDED: 'added' },
          getActiveDisplaySets: () => displaySets,
          subscribe: jest.fn((_event: string, listener: () => void) => {
            listeners.push(listener);
            return { unsubscribe };
          }),
        },
      },
    } as unknown as AppTypes.ServicesManager;
    await render(repository(), servicesManager);
    const subset = result({ dispatchSeriesInstanceUIDs: ['series-1'] });

    expect(context!.getResultSeriesScope(result())).toBeNull();
    expect(context!.getResultSeriesScope(result({ dispatchSeriesInstanceUIDs: null }))).toEqual({
      kind: 'all',
      series: [],
    });
    expect(context!.getResultSeriesScope(subset)).toMatchObject({
      kind: 'subset',
      used: 1,
      total: 2,
    });

    act(() => context!.openResult(subset));
    // The scope the one mounted drawer was last rendered with.
    const drawerSeriesScope = () => {
      oneByTestId('drawer');
      return mockDrawerRenders[mockDrawerRenders.length - 1].seriesScope;
    };
    expect(drawerSeriesScope()).toMatchObject({ kind: 'subset', total: 2 });

    // Series that finish loading while the drawer is open update the scope.
    displaySets.push({ ...displaySets[0], SeriesInstanceUID: 'series-3' });
    act(() => listeners.forEach(listener => listener()));
    expect(drawerSeriesScope()).toMatchObject({ kind: 'subset', total: 3 });

    act(() => context!.closeResult());
    expect(unsubscribe).toHaveBeenCalled();
  });

  test('tells the drawer whether the SR result of the study is known', async () => {
    const drawer = () => mockDrawerRenders[mockDrawerRenders.length - 1];
    let answer: (results: ViewerModelResult[]) => void = () => undefined;
    let refuse: (error: Error) => void = () => undefined;
    const loadLatestResults = jest.fn(
      () =>
        new Promise<ViewerModelResult[]>((resolve, reject) => {
          [answer, refuse] = [resolve, reject];
        })
    );
    await render(repository({ loadLatestResults }));
    const echo = result({ modelName: 'PanEcho', modelVersion: '1.3.3' });
    act(() => context!.openResult(echo));
    expect(drawer()).toMatchObject({ measuredResult: null, measuredListStatus: 'loading' });

    await act(async () => refuse(new ViewerResultsRequestError('x', 500)));
    expect(drawer()).toMatchObject({ measuredResult: null, measuredListStatus: 'error' });

    await act(async () => {
      void context!.refreshLatestResults();
    });
    const measured = result({ modelName: 'echo-sr-measurements' });
    await act(async () => answer([echo, measured]));
    expect(drawer()).toMatchObject({ measuredResult: measured, measuredListStatus: 'ready' });

    // The results of an exam that is not open are never asked for: not waited for.
    act(() => context!.openResult({ ...echo, studyInstanceUID: '9.9.9' }));
    expect(drawer()).toMatchObject({ measuredResult: null, measuredListStatus: 'unavailable' });
  });

  test('loads a selected view through the thumbnail double-click behaviour', async () => {
    const system = services();
    await render(repository(), system.servicesManager);

    let loaded = false;
    await act(async () => {
      loaded = context!.loadSelectedView(result().selectedViews![0]);
    });

    expect(loaded).toBe(true);
    expect(system.callbackFactory).toHaveBeenCalledWith(
      expect.objectContaining({ activeViewportId: 'viewport-1', isHangingProtocolLayout: false })
    );
    expect(system.doubleClick).toHaveBeenCalledWith('ds-2');

    let missing = true;
    act(() => {
      missing = context!.loadSelectedView({
        ...result().selectedViews![0],
        sopInstanceUID: 'x',
        seriesInstanceUID: null,
      });
    });
    expect(missing).toBe(false);
    expect(showAlert).toHaveBeenCalledWith('ViewerSelectedViewNotLoaded', 'info');
  });

  describe('foreground runs', () => {
    const startedRun = {
      runId: 'run-2',
      runNumber: 2,
      trigger: 'VIEWER_REQUEST',
      executionId: 'execution-2',
      modelName: 'DeepCORO-JEPA',
      modelVersion: '1.3.0',
    };
    const newer = result({
      runId: 'run-2',
      executionId: 'execution-2',
      completedAt: '2026-11-13T10:00:00Z',
      trigger: 'VIEWER_REQUEST',
    });
    const readyNotices = () => byTestId('viewer-model-result-ready-view');
    const tick = async (milliseconds: number) => {
      await act(async () => {
        jest.advanceTimersByTime(milliseconds);
      });
      await flush();
      await flush();
    };

    async function start(
      repo: ViewerResultsRepository,
      props: Partial<ViewerModelResultsProviderProps> = {}
    ) {
      jest.useFakeTimers();
      await render(repo, undefined, props);
      await act(async () => {
        await context!.refreshLatestResults();
      });
      let outcome: ForegroundRunOutcome | undefined;
      await act(async () => {
        void context!
          .startForegroundRun({
            model,
            modality: 'XA',
            seriesInstanceUIDs: ['series-1', 'series-2'],
            studyInstanceUID: '1.2.3',
          })
          .then(settled => {
            outcome = settled;
          });
      });
      return () => outcome;
    }

    test('a simultaneous upload result cannot replace the foreground report', async () => {
      const upload = { ...model, modelName: 'Other', containerId: 'other', modelId: 'other' };
      const repo = repository({
        runModel: jest
          .fn()
          .mockResolvedValueOnce(startedRun)
          .mockResolvedValueOnce({
            ...startedRun,
            runId: 'auto',
            executionId: 'auto',
            modelName: 'Other',
          }),
      });
      await start(repo);
      await act(async () => {
        await context!.startManagedRun({ model: upload, openWhenReady: true });
      });
      repo.loadLatestResults.mockResolvedValue([
        newer,
        { ...newer, runId: 'auto', executionId: 'auto', modelName: 'Other' },
      ]);
      await tick(1000);
      expect(context!.openedResult?.result.executionId).toBe('execution-2');
      expect(readyNotices()).toHaveLength(1);
    });

    test('dismiss before an unsupported run response never falls back to direct predict', async () => {
      let reject: (error: unknown) => void;
      const repo = repository({
        runModel: jest.fn().mockReturnValue(
          new Promise((_, fail) => {
            reject = fail;
          })
        ),
      });
      const outcome = await start(repo);
      act(() => context!.dismissForegroundRun());
      await act(async () => {
        reject!(new ViewerResultsRequestError('missing', 404));
      });
      expect(outcome()).toEqual({ status: 'dismissed' });
    });

    test('sends the selected series, waits without a toast and opens the result when ready', async () => {
      const repo = repository({ runModel: jest.fn().mockResolvedValue(startedRun) });
      const outcome = await start(repo);

      expect(repo.runModel).toHaveBeenCalledWith({
        studyInstanceUID: '1.2.3',
        modelRef: 'container-1',
        modality: 'XA',
        seriesInstanceUIDs: ['series-1', 'series-2'],
      });
      expect(showAlert).not.toHaveBeenCalled();
      expect(context!.getPendingRun(model)?.runId).toBe('run-2');

      await tick(1000);
      expect(outcome()).toBeUndefined();
      expect(repo.loadRunStatus).toHaveBeenCalledWith('run-2');

      repo.loadLatestResults.mockResolvedValue([newer]);
      await tick(1000);

      expect(outcome()).toEqual({ status: 'completed', result: newer });
      expect(context!.getPendingRun(model)).toBeNull();
      expect(context!.openedResult).toEqual({ result: newer, minimized: false });
      expect(byTestId('drawer')).toHaveLength(1);
      expect(readyNotices()).toHaveLength(0);
      expect(showAlert).not.toHaveBeenCalled();
    });

    test('runs the study chosen in the series pop-up', async () => {
      const repo = repository({ runModel: jest.fn().mockResolvedValue(startedRun) });
      jest.useFakeTimers();
      await render(repo);
      await act(async () => {
        void context!.startForegroundRun({ model, studyInstanceUID: '9.9.9' });
      });

      expect(repo.runModel).toHaveBeenCalledWith({
        studyInstanceUID: '9.9.9',
        modelRef: 'container-1',
        modality: undefined,
      });
      await tick(1000);
      expect(repo.loadLatestResults).toHaveBeenCalledWith('9.9.9');
    });

    test('polls faster while a foreground run is active', async () => {
      const repo = repository({ runModel: jest.fn().mockResolvedValue(startedRun) });
      await start(repo, { pollIntervalMs: 10_000 });
      repo.loadLatestResults.mockClear();

      await tick(3000);
      expect(repo.loadLatestResults).toHaveBeenCalledTimes(1);

      act(() => context!.dismissForegroundRun());
      await tick(3000);
      expect(repo.loadLatestResults).toHaveBeenCalledTimes(1);
      await tick(7000);
      expect(repo.loadLatestResults).toHaveBeenCalledTimes(2);
    });

    test('keeps a dismissed run tracked and offers its result through the notice', async () => {
      const repo = repository({ runModel: jest.fn().mockResolvedValue(startedRun) });
      const outcome = await start(repo);

      await act(async () => {
        context!.dismissForegroundRun();
      });
      expect(outcome()).toEqual({ status: 'dismissed' });
      expect(context!.getPendingRun(model)?.runId).toBe('run-2');

      repo.loadLatestResults.mockResolvedValue([newer]);
      await tick(1000);

      expect(context!.getPendingRun(model)).toBeNull();
      expect(context!.openedResult).toBeNull();
      expect(readyNotices()).toHaveLength(1);
    });

    test('does not wait on a run dismissed before its start request returned', async () => {
      let resolveRun: (run: typeof startedRun) => void = () => {};
      const repo = repository({
        runModel: jest.fn().mockReturnValue(
          new Promise(resolve => {
            resolveRun = resolve;
          })
        ),
      });
      const outcome = await start(repo);

      act(() => context!.dismissForegroundRun());
      await act(async () => {
        resolveRun(startedRun);
      });

      expect(outcome()).toEqual({ status: 'dismissed' });
      expect(context!.getPendingRun(model)?.runId).toBe('run-2');
    });

    test.each([
      ['failed', 'ViewerRunEndedFailed:DeepCORO-JEPA', 'error'],
      // Not a failure.
      ['skipped', 'ViewerRunEndedSkipped:DeepCORO-JEPA', 'info'],
    ])('stops waiting when the run ends %s', async (status, message, variant) => {
      const repo = repository({
        runModel: jest.fn().mockResolvedValue(startedRun),
        loadRunStatus: jest.fn().mockResolvedValue({
          phase: 'TERMINAL',
          outcome: 'FAILED',
          executions: [{ executionId: 'execution-2', status }],
        }),
      });
      const outcome = await start(repo);

      await tick(1000);

      expect(outcome()).toEqual({ status: 'failed', failure: status, reason: null });
      expect(showAlert).toHaveBeenCalledWith(
        message,
        variant,
        ...(status === 'skipped' ? [{ stays: true }] : [])
      );
      expect(context!.getPendingRun(model)).toBeNull();
      expect(context!.openedResult).toBeNull();
      expect(readyNotices()).toHaveLength(0);
    });

    test('keeps waiting when the run status cannot be loaded', async () => {
      const repo = repository({
        runModel: jest.fn().mockResolvedValue(startedRun),
        loadRunStatus: jest.fn().mockRejectedValue(new ViewerResultsRequestError('x', 404)),
      });
      const outcome = await start(repo);

      await tick(1000);

      expect(outcome()).toBeUndefined();
      expect(context!.getPendingRun(model)?.runId).toBe('run-2');
    });

    test('stops waiting when the run exceeds the maximum pending time', async () => {
      const repo = repository({ runModel: jest.fn().mockResolvedValue(startedRun) });
      const outcome = await start(repo, { maxPendingMs: 1500 });

      await tick(1000);
      expect(outcome()).toBeUndefined();
      await tick(1000);

      expect(outcome()).toEqual({ status: 'timedOut' });
      expect(showAlert).toHaveBeenCalledWith('ViewerRunStillRunning:DeepCORO-JEPA', 'info');
      expect(context!.getPendingRun(model)).toBeNull();
    });

    test('reports a failed background run as well', async () => {
      const repo = repository({
        runModel: jest.fn().mockResolvedValue(startedRun),
        loadRunStatus: jest.fn().mockResolvedValue({
          phase: 'TERMINAL',
          outcome: 'FAILED',
          executions: [{ executionId: 'execution-2', status: 'failed' }],
        }),
      });
      jest.useFakeTimers();
      await render(repo);
      await act(async () => {
        await context!.startManagedRun({ model });
      });

      await tick(1000);

      expect(showAlert).toHaveBeenCalledWith('ViewerRunEndedFailed:DeepCORO-JEPA', 'error');
      expect(context!.getPendingRun(model)).toBeNull();
    });

    describe('running jobs indicator', () => {
      const jobRows = () => byTestId('running-jobs-row');
      const jobStates = () => jobRows().map(row => row.getAttribute('data-state'));

      test('is hidden while the pop-up waits on the run and shows it once dismissed', async () => {
        const repo = repository({
          runModel: jest.fn().mockResolvedValue(startedRun),
          loadRunStatus: jest.fn().mockResolvedValue({
            phase: 'PROCESSING',
            outcome: null,
            executions: [{ executionId: 'execution-2', status: 'running' }],
          }),
        });
        await start(repo);
        expect(jobRows()).toHaveLength(0);
        await tick(1000);
        expect(jobRows()).toHaveLength(0);

        await act(async () => {
          context!.dismissForegroundRun();
        });
        expect(jobStates()).toEqual(['running']);

        repo.loadLatestResults.mockResolvedValue([newer]);
        await tick(1000);
        expect(jobStates()).toEqual(['done']);
        expect(readyNotices()).toHaveLength(1);

        // The finished row opens the result like the ready notice does.
        await act(async () => {
          fireEvent.click(oneByTestId('running-jobs-open-result'));
        });
        expect(context!.openedResult?.result.runId).toBe('run-2');
        expect(readyNotices()).toHaveLength(0);

        await tick(6000);
        expect(jobRows()).toHaveLength(0);
      });

      test('does not repeat a result the pop-up opened itself', async () => {
        const repo = repository({ runModel: jest.fn().mockResolvedValue(startedRun) });
        const outcome = await start(repo);
        repo.loadLatestResults.mockResolvedValue([newer]);
        await tick(1000);

        expect(outcome()).toMatchObject({ status: 'completed' });
        expect(jobRows()).toHaveLength(0);
      });

      test('shows a background run from queued to failed', async () => {
        const repo = repository({
          runModel: jest.fn().mockResolvedValue(startedRun),
          loadRunStatus: jest.fn().mockResolvedValue({
            phase: 'QUEUED',
            outcome: null,
            executions: [{ executionId: 'execution-2', status: 'queued' }],
          }),
        });
        jest.useFakeTimers();
        await render(repo);
        await act(async () => {
          await context!.startManagedRun({ model });
        });
        expect(jobStates()).toEqual(['queued']);

        repo.loadRunStatus.mockResolvedValue({
          phase: 'PROCESSING',
          outcome: null,
          executions: [{ executionId: 'execution-2', status: 'running' }],
        });
        await tick(1000);
        expect(jobStates()).toEqual(['running']);

        repo.loadRunStatus.mockResolvedValue({
          phase: 'TERMINAL',
          outcome: 'FAILED',
          executions: [{ executionId: 'execution-2', status: 'failed' }],
        });
        await tick(1000);
        expect(jobStates()).toEqual(['failed']);
        expect(showAlert).toHaveBeenCalledWith('ViewerRunEndedFailed:DeepCORO-JEPA', 'error');
      });
    });

    test('rejects with the start error and falls back like a queued run', async () => {
      const repo = repository({
        runModel: jest
          .fn()
          .mockRejectedValueOnce(
            new ViewerResultsRequestError('x', 429, 'INFERENCE_QUOTA_EXCEEDED')
          )
          .mockRejectedValueOnce(new ViewerResultsRequestError('x', 409, 'RUN_ALREADY_ACTIVE'))
          .mockRejectedValueOnce(new ViewerResultsRequestError('x', 501)),
      });
      await render(repo);

      await act(async () => {
        await expect(context!.startForegroundRun({ model })).rejects.toMatchObject({
          message: 'ViewerRunQuotaExceeded',
        });
      });
      expect(context!.getPendingRun(model)).toBeNull();

      await act(async () => {
        await expect(context!.startForegroundRun({ model })).rejects.toMatchObject({
          message: 'ViewerRunAlreadyActive',
        });
      });
      expect(context!.getPendingRun(model)).toMatchObject({ runId: null });

      await act(async () => {
        await expect(context!.startForegroundRun({ model })).resolves.toEqual({
          status: 'fallback',
        });
      });
    });
  });

  describe('several open exams', () => {
    const echoModel = {
      modelId: 'panecho',
      containerId: 'container-echo',
      modelName: 'PanEcho',
      version: '1.0.3',
    };

    it("loads every open exam's results as soon as the viewer opens", async () => {
      const repo = repository({
        loadLatestResults: jest.fn((uid: string) =>
          Promise.resolve(
            uid === '1.2.3'
              ? [result()]
              : [
                  result({
                    studyInstanceUID: '4.5.6',
                    modelName: 'PanEcho',
                    containerId: 'container-echo',
                    runId: 'run-echo',
                    artifactModelId: 'panecho',
                    modelId: 'model-echo',
                  }),
                ]
          )
        ),
      });

      await render(repo, undefined, { studyInstanceUIDs: ['1.2.3', '4.5.6', '1.2.3'] });
      await flush();

      expect(repo.loadLatestResults).toHaveBeenCalledTimes(2);
      expect(repo.loadLatestResults).toHaveBeenCalledWith('1.2.3');
      expect(repo.loadLatestResults).toHaveBeenCalledWith('4.5.6');
      expect(context!.latestResultsStatus).toBe('ready');
      expect(context!.getLatestResult(model)?.runId).toBe('run-1');
      expect(context!.getLatestResult(echoModel, '4.5.6')?.runId).toBe('run-echo');
      // Each exam only sees its own results.
      expect(context!.getLatestResult(echoModel)).toBeNull();
      expect(context!.getLatestResult(model, '4.5.6')).toBeNull();
    });

    it("keeps the other exams when one exam's results cannot be loaded", async () => {
      const repo = repository({
        loadLatestResults: jest.fn((uid: string) =>
          uid === '1.2.3'
            ? Promise.reject(new ViewerResultsRequestError('down', 500))
            : Promise.resolve([result({ studyInstanceUID: '4.5.6', runId: 'run-2' })])
        ),
      });

      await render(repo, undefined, { studyInstanceUIDs: ['1.2.3', '4.5.6'] });
      await flush();

      expect(context!.latestResultsStatus).toBe('ready');
      expect(context!.getLatestResult(model, '4.5.6')?.runId).toBe('run-2');
      expect(context!.getLatestResultsStatus('1.2.3')).toBe('error');
      expect(context!.getLatestResultsStatus('4.5.6')).toBe('ready');
      expect(context!.getLatestResultsStatus('unknown')).toBe('idle');
    });

    it('loads comparison exam results published to study context after the viewer opens', async () => {
      const repo = repository({
        loadLatestResults: jest.fn((uid: string) =>
          Promise.resolve(
            uid === '1.2.3'
              ? [result()]
              : [
                  result({
                    studyInstanceUID: '4.5.6',
                    modelName: 'PanEcho',
                    containerId: 'container-echo',
                    runId: 'run-echo',
                    artifactModelId: 'panecho',
                    modelId: 'model-echo',
                  }),
                ]
          )
        ),
      });

      await render(repo, undefined, { studyInstanceUIDs: ['1.2.3'] });
      await flush();

      expect(repo.loadLatestResults).toHaveBeenCalledTimes(1);
      expect(context!.getLatestResult(echoModel, '4.5.6')).toBeNull();

      await act(async () => {
        pacsAiStudyContextService.setSelectedModalities(
          buildInferenceStudyModalities([
            { studyInstanceUid: '1.2.3', modalities: 'XA', displaySets: [] },
            { studyInstanceUid: '4.5.6', modalities: 'US', displaySets: [] },
          ])
        );
      });
      await flush();

      expect(repo.loadLatestResults).toHaveBeenCalledWith('4.5.6');
      expect(context!.getLatestResult(echoModel, '4.5.6')?.runId).toBe('run-echo');
    });

    it('does not loop when a child re-publishes fresh selectedModalities objects for the same exam', async () => {
      const repo = repository();
      let childRenders = 0;

      function NoisyStudyBrowserChild() {
        childRenders += 1;
        useViewerModelResults();
        React.useEffect(() => {
          pacsAiStudyContextService.setSelectedModalities(
            buildInferenceStudyModalities([
              {
                studyInstanceUid: '1.2.3',
                modalities: 'XA',
                displaySets: [{ displaySetInstanceUID: 'ds-1', Modality: 'XA' }],
              },
            ])
          );
          pacsAiStudyContextService.setDisplaySets([
            { displaySetInstanceUID: 'ds-1', Modality: 'XA' },
          ]);
        });
        return null;
      }

      await act(async () => {
        renderer = rtlRender(
          <AlertContext.Provider value={showAlert}>
            <ViewerModelResultsProvider
              studyInstanceUID="1.2.3"
              studyInstanceUIDs={['1.2.3']}
              servicesManager={services().servicesManager}
              repository={repo}
              pollIntervalMs={1000}
            >
              <Probe />
              <NoisyStudyBrowserChild />
            </ViewerModelResultsProvider>
          </AlertContext.Provider>
        );
      });
      await flush();

      expect(childRenders).toBeLessThan(10);
      expect(repo.loadLatestResults).toHaveBeenCalledTimes(1);
      expect(context!.getLatestResult(model)?.runId).toBe('run-1');
    });
  });

  describe('a run declared of a procedure phase', () => {
    const started = {
      runId: 'run-9',
      runNumber: 9,
      trigger: 'VIEWER_REQUEST',
      executionId: 'execution-9',
      modelName: 'DeepCORO-JEPA',
      modelVersion: '1.3.0',
    };
    // As the repository maps a result of another phase: its job, no run ids, its phase.
    const postPci = (overrides: Partial<ViewerModelResult> = {}) =>
      result({
        runId: null,
        executionId: null,
        studyServiceJobId: 'job-post',
        completedAt: '2026-11-13T10:00:00Z',
        trigger: 'VIEWER_REQUEST',
        runPhase: 'post_pci',
        ...overrides,
      });

    test('sends the phase with the picked series, never without them', async () => {
      const repo = repository({ runModel: jest.fn().mockResolvedValue(started) });
      await render(repo);

      await act(async () => {
        await context!.startManagedRun({
          model,
          seriesInstanceUIDs: ['series-1'],
          runPhase: 'post_pci',
        });
      });
      expect(repo.runModel).toHaveBeenLastCalledWith({
        studyInstanceUID: '1.2.3',
        modelRef: 'container-1',
        seriesInstanceUIDs: ['series-1'],
        runPhase: 'post_pci',
      });
      expect(context!.getPendingRun(model)?.runPhase).toBe('post_pci');
    });

    test('automatic selection declares nothing', async () => {
      const repo = repository({ runModel: jest.fn().mockResolvedValue(started) });
      await render(repo);

      await act(async () => {
        await context!.startManagedRun({ model, runPhase: 'post_pci' });
      });
      expect(repo.runModel).toHaveBeenLastCalledWith({
        studyInstanceUID: '1.2.3',
        modelRef: 'container-1',
      });
      expect(context!.getPendingRun(model)?.runPhase).toBeUndefined();
    });

    test('ends on the result of its phase, not on a newer diagnostic one', async () => {
      jest.useFakeTimers();
      const earlier = postPci({
        studyServiceJobId: 'job-post-old',
        completedAt: '2026-11-11T10:00:00Z',
      });
      const diagnostic = result({ phaseResults: [earlier] });
      const repo = repository({
        loadLatestResults: jest.fn().mockResolvedValue([diagnostic]),
        runModel: jest.fn().mockResolvedValue(started),
        loadRunStatus: jest.fn().mockResolvedValue({
          phase: 'COMPLETED',
          outcome: 'COMPLETED',
          executions: [],
        }),
      });
      await render(repo);
      await act(async () => {
        await context!.refreshLatestResults();
      });
      let outcome: ForegroundRunOutcome | undefined;
      await act(async () => {
        void context!
          .startForegroundRun({ model, seriesInstanceUIDs: ['series-1'], runPhase: 'post_pci' })
          .then(value => {
            outcome = value;
          });
      });

      // A diagnostic run of someone else completes meanwhile: it is not this run's result,
      // and the earlier post-PCI result is not either.
      repo.loadLatestResults.mockResolvedValue([
        result({
          runId: 'run-other',
          executionId: 'execution-other',
          completedAt: '2026-11-13T09:00:00Z',
          phaseResults: [earlier],
        }),
      ]);
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await flush();
      expect(context!.getPendingRun(model)).not.toBeNull();
      expect(outcome).toBeUndefined();

      const mine = postPci();
      repo.loadLatestResults.mockResolvedValue([
        result({
          runId: 'run-other',
          executionId: 'execution-other',
          completedAt: '2026-11-13T09:00:00Z',
          phaseResults: [mine],
        }),
      ]);
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await flush();

      expect(context!.getPendingRun(model)).toBeNull();
      expect(outcome).toMatchObject({ status: 'completed' });
      expect(context!.openedResult?.result).toMatchObject({
        runPhase: 'post_pci',
        studyServiceJobId: 'job-post',
      });
      expect(context!.openedResult?.result.provisional).toBeUndefined();
    });

    // api-pacs names the run of a post-PCI result, and no execution: its report is the job's.
    test.each([
      [
        'its execution',
        (id: string) => ({ phaseExecutionId: `execution-${id}`, phaseRunId: `run-${id}` }),
      ],
      ['its run alone', (id: string) => ({ phaseRunId: `run-${id}` })],
    ])('ends on the result api-pacs names with %s, whatever the times', async (_name, ids) => {
      jest.useFakeTimers();
      const repo = repository({ runModel: jest.fn().mockResolvedValue(started) });
      await render(repo);
      await act(async () => {
        await context!.startManagedRun({
          model,
          seriesInstanceUIDs: ['series-1'],
          runPhase: 'post_pci',
        });
      });

      // Someone else's post-PCI run completes later than anything: not this request's.
      const theirs = postPci({
        studyServiceJobId: 'job-theirs',
        completedAt: '2099-01-01T00:00:00Z',
        ...ids('theirs'),
      });
      repo.loadLatestResults.mockResolvedValue([result({ phaseResults: [theirs] })]);
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await flush();
      expect(context!.getPendingRun(model)).not.toBeNull();

      // This request's, with a completion time of long ago (another clock).
      const mine = postPci({
        completedAt: '2001-01-01T00:00:00Z',
        ...ids('9'),
      });
      repo.loadLatestResults.mockResolvedValue([
        result({ phaseResults: [{ ...theirs, runs: [theirs, mine] }] }),
      ]);
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await flush();

      expect(context!.getPendingRun(model)).toBeNull();
    });

    test('a post-PCI run that was already active (409) is followed as a post-PCI run', async () => {
      jest.useFakeTimers();
      const earlier = postPci({
        studyServiceJobId: 'job-old',
        completedAt: '2026-11-13T10:00:00Z',
      });
      const diagnostic = result({ completedAt: '2026-11-12T10:00:00Z', phaseResults: [earlier] });
      const repo = repository({
        loadLatestResults: jest.fn().mockResolvedValue([diagnostic]),
        runModel: jest
          .fn()
          .mockRejectedValue(new ViewerResultsRequestError('x', 409, 'RUN_ALREADY_ACTIVE')),
        // The run history lists the earlier diagnostic run only.
        findModelRuns: jest
          .fn()
          .mockResolvedValue(
            new Map([[model.modelName, { runId: 'run-1', executionId: 'execution-1' }]])
          ),
      });
      await render(repo);
      await act(async () => {
        await context!.refreshLatestResults();
      });
      await act(async () => {
        await context!
          .startManagedRun({ model, seriesInstanceUIDs: ['series-1'], runPhase: 'post_pci' })
          .catch(() => undefined);
      });

      const pending = context!.getPendingRun(model);
      expect(pending).toMatchObject({ runId: null, adopted: true, runPhase: 'post_pci' });
      // The newest post-PCI result known, not the diagnostic one.
      expect(pending?.baselineCompletedAt).toBe('2026-11-13T10:00:00Z');

      // The earlier diagnostic run is never taken for it, and its result does not end it.
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await flush();
      expect(repo.findModelRuns).not.toHaveBeenCalled();
      expect(context!.getPendingRun(model)).toMatchObject({ runId: null, runPhase: 'post_pci' });

      // The other user's post-PCI run completes: this is the result waited for.
      repo.loadLatestResults.mockResolvedValue([
        result({
          completedAt: '2026-11-12T10:00:00Z',
          phaseResults: [
            // As api-pacs lists a run it dispatched: with the run and execution of the other
            // user's request, which this one never knew.
            postPci({
              studyServiceJobId: 'job-new',
              completedAt: '2099-01-01T00:00:00Z',
              phaseRunId: 'run-theirs',
              phaseExecutionId: 'execution-theirs',
            }),
          ],
        }),
      ]);
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await flush();
      expect(context!.getPendingRun(model)).toBeNull();
    });

    test('a diagnostic run and a post-PCI run of the same model are followed side by side', async () => {
      jest.useFakeTimers();
      const repo = repository({
        runModel: jest
          .fn()
          .mockResolvedValueOnce({ ...started, runId: 'run-d', executionId: 'execution-d' })
          .mockResolvedValueOnce(started),
      });
      await render(repo);
      await act(async () => {
        await context!.startManagedRun({ model });
      });
      await act(async () => {
        await context!.startManagedRun({
          model,
          seriesInstanceUIDs: ['series-1'],
          runPhase: 'post_pci',
        });
      });

      // The model's own run is still the diagnostic one, and both are polled.
      expect(context!.getPendingRun(model)?.runId).toBe('run-d');
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await flush();
      expect(new Set(repo.loadRunStatus.mock.calls.map(([runId]: [string]) => runId))).toEqual(
        new Set(['run-d', 'run-9'])
      );
    });

    test('on an exam without a diagnostic result, ends on the post-PCI result alone', async () => {
      jest.useFakeTimers();
      const repo = repository({ runModel: jest.fn().mockResolvedValue(started) });
      await render(repo);
      await act(async () => {
        await context!.startManagedRun({
          model,
          seriesInstanceUIDs: ['series-1'],
          runPhase: 'post_pci',
        });
      });
      const mine = postPci({ phaseExecutionId: 'execution-9', phaseRunId: 'run-9' });
      repo.loadLatestResults.mockResolvedValue([]);
      repo.loadLatestResultsByPhase = jest
        .fn()
        .mockResolvedValue({ results: [], phaseOnly: [mine] });
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await flush();

      expect(context!.getPendingRun(model)).toBeNull();
      // Listed under its phase only: the model has no (diagnostic) result on the exam.
      expect(context!.getLatestResult(model)).toBeNull();
      expect(context!.getPhaseOnlyResults?.(model)).toHaveLength(1);
      expect(context!.getPhaseOnlyResults?.(model)?.[0].runPhase).toBe('post_pci');
    });

    test('a declared diagnostic run ends as a run always did', async () => {
      jest.useFakeTimers();
      const repo = repository({ runModel: jest.fn().mockResolvedValue(started) });
      await render(repo);
      await act(async () => {
        await context!.startManagedRun({
          model,
          seriesInstanceUIDs: ['series-1'],
          runPhase: 'diagnostic',
        });
      });
      repo.loadLatestResults.mockResolvedValue([
        result({
          runId: 'run-9',
          executionId: 'execution-9',
          completedAt: '2026-11-13T10:00:00Z',
          phaseResults: [postPci({ completedAt: '2026-11-13T11:00:00Z' })],
        }),
      ]);
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await flush();

      expect(context!.getPendingRun(model)).toBeNull();
      expect(context!.getLatestResult(model)?.runId).toBe('run-9');
    });
  });
});
