import React from 'react';
import { act, fireEvent, render, type RenderResult } from '@testing-library/react';
import AIModelButton from './AIModelButton';
import inferenceRepository from '@pacs-ai/extension-core/src/api/inferenceRepository';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import { useViewerModelResults } from '../viewerResults/ViewerModelResultsProvider';
import { pacsRetrieveFailureText } from '../studyRefresh/pacsRetrieveFailure';
import {
  expectNoIdentifiers,
  MESSAGE_CASES,
  UNKNOWN,
} from '../studyRefresh/pacsRetrieveFailure.testSupport';

jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) =>
      options.modelName ? `${key}:${options.modelName}` : key,
  }),
}));
jest.mock('@pacs-ai/extension-core/src/api/dto', () => ({
  Error: { UNAUTHORIZED_ACCESS: 'UNAUTHORIZED_ACCESS' },
}));
jest.mock('@pacs-ai/extension-core/src/service/userService', () => ({ logoutUser: jest.fn() }));
jest.mock('@pacs-ai/extension-core/src/api/inferenceRepository', () => ({
  __esModule: true,
  default: { PredictInferenceModel: jest.fn(), GetInferenceAvailableModels: jest.fn() },
}));
jest.mock('@pacs-ai/extension-core/src/providers/AlertProvider', () => ({
  AlertContext: jest.requireActual('react').createContext(null),
}));
const mockStudyContext = {
  selectedModalities: { XA: { modality: 'XA' } } as Record<string, unknown>,
};
jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => ({
  __esModule: true,
  default: () => mockStudyContext,
}));
const mockApi = { post: jest.fn() };
jest.mock('@pacs-ai/extension-core/src/pacsAPIAxios', () => ({
  __esModule: true,
  default: () => mockApi,
}));
jest.mock('../utils/addSegmentation', () => ({
  addSegmentationFromLabelmap: jest.fn(),
}));
const mockPacs = {
  retrievePacsStudy: jest.fn(async () => true),
  retrievals: new Map(),
};
jest.mock('../studyBrowser/pacsStudies', () => ({
  retrievePacsStudy: (uid: string) => mockPacs.retrievePacsStudy(uid),
  usePacsRetrievals: () => mockPacs.retrievals,
  getPacsRetrievalState: (uid: string) => mockPacs.retrievals.get(uid),
}));
jest.mock('../viewerResults/ViewerModelResultsProvider', () => ({
  useViewerModelResults: jest.fn(),
}));
// The modals are replaced by stubs that render a marker element and record the props of
// each mounted instance, keyed by that element.
const mockStubProps = new WeakMap<Element, Record<string, any>>();
function mockRecordingStub(name: string) {
  return function RecordingStub(props: Record<string, any>) {
    const ref = React.useRef<HTMLDivElement | null>(null);
    React.useLayoutEffect(() => {
      mockStubProps.set(ref.current!, props);
    });
    return (
      <div
        data-stub={name}
        ref={ref}
      />
    );
  };
}
jest.mock('../JSONOutputModeModal', () => mockRecordingStub('json-output-modal'));
jest.mock('../WebappOutputModeModal', () => mockRecordingStub('webapp-output-modal'));
jest.mock('../HTMLOutputModeModal', () => mockRecordingStub('html-output-modal'));
jest.mock('../PDFOutputModeModal', () => mockRecordingStub('pdf-output-modal'));
jest.mock('@pacs-ai/ui/src/components/SelectSeriesModal', () =>
  mockRecordingStub('select-series-modal')
);

const model = {
  modelId: 'deepcoro-jepa',
  containerId: 'container-1',
  containerName: 'deepcoro',
  modelName: 'DeepCORO-JEPA',
  version: '1.3.0',
  outputMode: 'HTML',
  supportedDicomModalities: ['XA'],
  supportedAdditionalMetadata: [],
};
const storedResult = { runId: 'run-1', completedAt: '2026-11-10T10:00:00Z' };

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

describe('AIModelButton runs', () => {
  let renderer: RenderResult;
  const showAlert = jest.fn();
  const predict = inferenceRepository.PredictInferenceModel as jest.Mock;

  const viewerResults = (overrides = {}) => ({
    canRunManaged: true,
    refreshLatestResults: jest.fn().mockResolvedValue(undefined),
    getLatestResult: jest.fn().mockReturnValue(null),
    getPendingRun: jest.fn().mockReturnValue(null),
    startManagedRun: jest.fn(),
    startForegroundRun: jest.fn().mockReturnValue(new Promise(() => {})),
    dismissForegroundRun: jest.fn(),
    openResult: jest.fn(),
    ...overrides,
  });

  // The menu is portalled to the document body.
  const all = (selector: string) => Array.from(document.body.querySelectorAll(selector));
  const openMenu = () => {
    const buttons = all('[data-tour-id="ai-model-button"]');
    expect(buttons).toHaveLength(1);
    act(() => {
      fireEvent.click(buttons[0]);
    });
  };

  const mount = (provider: ReturnType<typeof viewerResults> | null, models = [model]) => {
    (useViewerModelResults as jest.Mock).mockReturnValue(provider);
    renderer = render(
      <AlertContext.Provider value={showAlert}>
        <AIModelButton
          servicesManager={{}}
          inferenceAvailableModels={models}
        />
      </AlertContext.Provider>
    );
    openMenu();
  };

  const seriesModals = () => all('[data-stub="select-series-modal"]');
  // The props the first series pop-up was last rendered with.
  const seriesModal = () => ({ props: mockStubProps.get(seriesModals()[0])! });
  // Clicks the one element that holds this exact text; the click reaches its handler.
  const clickText = (text: string) => {
    const nodes = all('*').filter(element =>
      Array.from(element.childNodes).some(
        child => child.nodeType === Node.TEXT_NODE && child.textContent === text
      )
    );
    expect(nodes).toHaveLength(1);
    act(() => {
      fireEvent.click(nodes[0]);
    });
  };
  // The per-model "Series…" button: the series pop-up, as Apply was.
  const chooseSeries = () => {
    const buttons = all('[data-testid="ai-menu-choose-series"]');
    expect(buttons).toHaveLength(1);
    act(() => {
      fireEvent.click(buttons[0]);
    });
  };
  const confirmSeries = async (series = ['series-1', 'series-2'], study = '1.2.3') => {
    await act(async () => {
      void seriesModal().props.applyPredictInferenceModel(
        model.containerId,
        series,
        study,
        {},
        model.outputMode
      );
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    predict.mockResolvedValue({ data: { html: '<p>report</p>' } });
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    renderer?.unmount();
    jest.restoreAllMocks();
  });

  test('with a TTE and an angiogram open, each exam lists only its models and its own results', () => {
    const echoModel = {
      ...model,
      modelId: 'panecho',
      containerId: 'container-echo',
      containerName: 'panecho',
      modelName: 'PanEcho',
      supportedDicomModalities: ['US'],
    };
    mockStudyContext.selectedModalities = {
      US: {
        modality: 'US',
        studies: [{ studyInstanceUID: 'tte', date: '2026-10-09', description: 'TTE' }],
      },
      XA: {
        modality: 'XA',
        studies: [{ studyInstanceUID: 'cath', date: '2026-11-17', description: 'CATH' }],
      },
    };
    const getLatestResult = jest.fn((m: { modelName: string }, study: string) =>
      m.modelName === 'DeepCORO-JEPA' && study === 'cath' ? storedResult : null
    );
    try {
      mount(viewerResults({ getLatestResult }), [model, echoModel]);

      // One chip per exam, newest first; the first is selected when no viewport says otherwise.
      const chips = all('[data-testid="ai-menu-exam-chip"]');
      expect(chips).toHaveLength(2);
      expect(chips.map(chip => chip.getAttribute('aria-selected'))).toEqual(['true', 'false']);
      expect(chips[0].textContent).toContain('XA');
      expect(chips[0].textContent).toContain('CATH');
      expect(getLatestResult).toHaveBeenCalledWith(echoModel, 'tte');
      expect(getLatestResult).toHaveBeenCalledWith(model, 'cath');
      expect(getLatestResult).not.toHaveBeenCalledWith(echoModel, 'cath');
      // The angiogram shows its stored result and its model only.
      const rows = () => all('li').map(item => item.textContent || '');
      expect(rows().some(text => text.includes('PanEcho'))).toBe(false);
      expect(all('[data-testid="ai-model-previous-result"]')).toHaveLength(1);
      expect(all('[data-testid="ai-menu-exam-card"]')[0].textContent).toContain('CATH');
      // The TTE's chip shows only PanEcho, to run; no result yet.
      act(() => {
        fireEvent.click(chips[1]);
      });
      expect(rows().some(text => text.includes('PanEcho'))).toBe(true);
      expect(rows().some(text => text.includes('DeepCORO-JEPA'))).toBe(false);
      expect(all('[data-testid="ai-model-previous-result"]')).toHaveLength(0);
      expect(all('[data-testid="ai-menu-exam-card"]')[0].textContent).toContain('TTE');
    } finally {
      mockStudyContext.selectedModalities = { XA: { modality: 'XA' } };
    }
  });

  describe('stored study-service results (echo SR measurements)', () => {
    const srResult = {
      studyInstanceUID: 'tte',
      modelName: 'echo-sr-measurements',
      modelVersion: '1.0.0',
      studyServiceJobId: 'job-sr',
      completedAt: '2026-11-10T10:00:00Z',
    };
    const echoModel = {
      ...model,
      modelId: 'panecho',
      containerId: 'container-echo',
      modelName: 'PanEcho',
      supportedDicomModalities: ['US'],
    };
    const tteOpen = {
      US: { modality: 'US', studies: [{ studyInstanceUID: 'tte', date: '2026-10-09' }] },
    };

    afterEach(() => {
      mockStudyContext.selectedModalities = { XA: { modality: 'XA' } };
    });

    test('are listed in the exam block next to the echo models, once', () => {
      mockStudyContext.selectedModalities = tteOpen;
      const openResult = jest.fn();
      mount(
        viewerResults({
          openResult,
          getStudyServiceResults: jest.fn((study: string) => (study === 'tte' ? [srResult] : [])),
          getOpenStudyServiceResults: jest.fn(() => [srResult]),
        }),
        [echoModel]
      );

      const rows = all('[data-testid="ai-model-study-service-result"]');
      expect(rows).toHaveLength(1);
      expect(rows[0].textContent).toContain('EchoSrTitle');
      // Shown inside the model section, not repeated in the unlisted block.
      expect(all('[data-testid="ai-model-study-service-results"]')).toHaveLength(0);
      act(() => {
        fireEvent.click(rows[0].querySelector('button')!);
      });
      expect(openResult).toHaveBeenCalledWith(srResult);
    });

    test('a provisional one says so on its own line, wrapped under the row', () => {
      mockStudyContext.selectedModalities = tteOpen;
      const provisional = {
        ...srResult,
        examCoverage: { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' },
      };
      mount(
        viewerResults({
          getStudyServiceResults: jest.fn((study: string) =>
            study === 'tte' ? [provisional] : []
          ),
          getOpenStudyServiceResults: jest.fn(() => [provisional]),
        }),
        [echoModel]
      );

      const [row] = all('[data-testid="ai-model-study-service-result"]');
      expect(row.querySelector('[data-testid="ai-model-provisional"]')).not.toBeNull();
      // Two classes, not one that does not exist: the row keeps its padding and wraps.
      expect(row.classList.contains('py-2.5')).toBe(true);
      expect(row.classList.contains('flex-wrap')).toBe(true);
    });

    test('are listed even when no echo model is available', () => {
      mockStudyContext.selectedModalities = tteOpen;
      mount(
        viewerResults({
          getStudyServiceResults: jest.fn(() => [srResult]),
          getOpenStudyServiceResults: jest.fn(() => [srResult]),
        }),
        [model]
      );

      const block = all('[data-testid="ai-model-study-service-results"]');
      expect(block).toHaveLength(1);
      expect(
        block[0].querySelectorAll('[data-testid="ai-model-study-service-result"]')
      ).toHaveLength(1);
      // The "no models" notice stays for the models themselves.
      expect(all('[data-testid="ai-model-menu-empty"]')).toHaveLength(1);
    });
  });

  test('Series… opens the series pop-up instead of queueing a run', () => {
    const provider = viewerResults();
    mount(provider);

    chooseSeries();

    expect(seriesModals()).toHaveLength(1);
    expect(seriesModal().props).toMatchObject({ isOpen: true, loading: false });
    expect(seriesModal().props.onDismissLoading).toBeUndefined();
    expect(provider.startManagedRun).not.toHaveBeenCalled();
    expect(provider.startForegroundRun).not.toHaveBeenCalled();
  });

  test('confirming Rerun reruns the model with automatic series, like the first run', async () => {
    const provider = viewerResults({ getLatestResult: jest.fn().mockReturnValue(storedResult) });
    mount(provider);

    clickText('ViewerRerun');
    expect(seriesModals()).toHaveLength(0);
    expect(document.body.textContent).toContain('ViewerRerunAutoSeries');
    clickText('ViewerRerunConfirmAction');
    await act(async () => {});

    expect(seriesModals()).toHaveLength(0);
    expect(provider.startManagedRun).toHaveBeenCalledWith(expect.objectContaining({ model }));
    expect(provider.startManagedRun.mock.calls[0][0].seriesInstanceUIDs).toBeUndefined();
    expect(provider.startForegroundRun).not.toHaveBeenCalled();
  });

  test('Rerun → Choose series… opens the series pop-up', () => {
    const provider = viewerResults({ getLatestResult: jest.fn().mockReturnValue(storedResult) });
    mount(provider);

    clickText('ViewerRerun');
    clickText('ViewerRerunChooseSeries');

    expect(seriesModals()).toHaveLength(1);
    expect(provider.startManagedRun).not.toHaveBeenCalled();
  });

  test('confirming the series starts a managed run with them and waits in the pop-up', async () => {
    const run = deferred<{ status: string }>();
    const provider = viewerResults({ startForegroundRun: jest.fn().mockReturnValue(run.promise) });
    mount(provider);
    chooseSeries();

    await confirmSeries();

    expect(provider.startForegroundRun).toHaveBeenCalledWith({
      model,
      modality: null,
      seriesInstanceUIDs: ['series-1', 'series-2'],
      studyInstanceUID: '1.2.3',
    });
    expect(provider.startManagedRun).not.toHaveBeenCalled();
    expect(predict).not.toHaveBeenCalled();
    expect(seriesModal().props).toMatchObject({
      loading: true,
      loadingMessage: 'ViewerRunForeground:DeepCORO-JEPA',
      dismissLoadingLabel: 'ViewerRunForegroundDismiss',
    });

    // The provider opens the result itself; the pop-up only has to close.
    await act(async () => {
      run.resolve({ status: 'completed' });
    });
    expect(seriesModals()).toHaveLength(0);
    expect(showAlert).not.toHaveBeenCalled();
  });

  test('no series confirmed: the server selects them, in a managed run', async () => {
    const provider = viewerResults();
    mount(provider);
    chooseSeries();
    expect(seriesModal().props.automaticSelection).toBe(true);
    // The menu entry that opened it is gone: the focus goes back to the toolbar button.
    expect((seriesModal().props.returnFocusTo as React.RefObject<HTMLElement>).current).toBe(
      all('[data-tour-id="ai-model-button"]')[0]
    );

    await confirmSeries([]);

    expect(provider.startForegroundRun).toHaveBeenCalledTimes(1);
    expect(provider.startForegroundRun.mock.calls[0][0]).not.toHaveProperty('seriesInstanceUIDs');
    expect(predict).not.toHaveBeenCalled();
  });

  test('without managed runs, automatic selection becomes a choice by hand', async () => {
    const provider = viewerResults({
      startForegroundRun: jest.fn().mockResolvedValue({ status: 'fallback' }),
    });
    mount(provider);
    chooseSeries();

    await confirmSeries([]);

    expect(predict).not.toHaveBeenCalled();
    expect(showAlert).toHaveBeenCalledWith('SeriesModalAutomaticUnavailable', 'error');
    expect(seriesModal().props).toMatchObject({ automaticSelection: false, loading: false });
  });

  test.each([
    [{ supportedAdditionalMetadata: [{ id: 'age' }] }],
    [{ outputMode: 'OHIF_ANNOTATIONS' }],
    [{ outputMode: 'JSON' }],
  ])('the user chooses the series of a model a managed run cannot carry: %j', async change => {
    mount(viewerResults(), [{ ...model, ...change } as never]);
    chooseSeries();
    expect(seriesModal().props.automaticSelection).toBe(false);
  });

  test('dismissing the pop-up stops waiting and leaves the run to the provider', async () => {
    const run = deferred<{ status: string }>();
    const provider = viewerResults({ startForegroundRun: jest.fn().mockReturnValue(run.promise) });
    const nextRun = deferred<{ status: string }>();
    mount(provider);
    chooseSeries();
    await confirmSeries();

    await act(async () => {
      seriesModal().props.onDismissLoading();
    });

    expect(provider.dismissForegroundRun).toHaveBeenCalledTimes(1);
    expect(seriesModals()).toHaveLength(0);

    // The pop-up is usable again for another run.
    openMenu();
    chooseSeries();
    expect(seriesModal().props.loading).toBe(false);
    provider.startForegroundRun.mockReturnValue(nextRun.promise);
    await confirmSeries();
    await act(async () => {
      run.resolve({ status: 'dismissed' });
    });
    expect(seriesModal().props.loading).toBe(true);
    await act(async () => {
      nextRun.resolve({ status: 'failed' });
    });
    expect(seriesModal().props.loading).toBe(false);
  });

  describe('procedure phase declared in the series pop-up', () => {
    const setSwitch = (enabled: boolean) => {
      (window as unknown as { config?: Record<string, unknown> }).config = {
        phases: { enabled },
      };
    };
    afterEach(() => setSwitch(false));

    test('with the switch on, the pop-up gets what it needs to ask the phase', () => {
      setSwitch(true);
      mount(viewerResults());
      chooseSeries();

      expect(seriesModal().props.runPhases).toEqual({ advise: expect.any(Function) });
    });

    test('with the switch off, the pop-up asks nothing', () => {
      setSwitch(false);
      mount(viewerResults());
      chooseSeries();

      expect(seriesModal().props.runPhases).toBeNull();
    });

    test('a run that is not managed has no phase to declare', () => {
      setSwitch(true);
      mount(viewerResults({ canRunManaged: false }));
      chooseSeries();

      expect(seriesModal().props.runPhases).toBeNull();
    });

    test('the declared phase goes with the picked series', async () => {
      setSwitch(true);
      const provider = viewerResults();
      mount(provider);
      chooseSeries();

      await act(async () => {
        void seriesModal().props.applyPredictInferenceModel(
          model.containerId,
          ['series-1'],
          '1.2.3',
          {},
          model.outputMode,
          'post_pci'
        );
      });

      expect(provider.startForegroundRun).toHaveBeenCalledWith({
        model,
        modality: null,
        seriesInstanceUIDs: ['series-1'],
        runPhase: 'post_pci',
        studyInstanceUID: '1.2.3',
      });
    });

    test('a run refused for want of its phase: the pop-up stays and asks the phases of the refusal', async () => {
      setSwitch(true);
      const provider = viewerResults();
      const refusal = Object.assign(new Error('ViewerRunPhaseRequired'), {
        errorCode: 'PHASE_REQUIRED',
        details: { phases: [{ phase: 'diagnostic' }, { phase: 'post_pci', warning: 'w' }] },
      });
      provider.startForegroundRun.mockRejectedValue(refusal);
      mount(provider);
      chooseSeries();
      const before = seriesModal().props.runPhases;

      await confirmSeries(['series-1']);

      expect(seriesModals()).toHaveLength(1);
      expect(seriesModal().props.loading).toBe(false);
      expect(showAlert).toHaveBeenCalledWith('ViewerRunPhaseRequired', 'error');
      // A new source: the pop-up asks again, and gets the phases of the refusal when the
      // advice itself cannot be read.
      const source = seriesModal().props.runPhases;
      expect(source).not.toBe(before);
      mockApi.post.mockRejectedValue(new Error('503'));
      expect(await before.advise('1.2.3', ['series-1'])).toEqual({
        phases: [],
        suggestedPhase: null,
        reason: null,
      });
      expect((await source.advise('1.2.3', ['series-1'])).phases).toEqual([
        { phase: 'diagnostic', label: { fr: null, en: null } },
        { phase: 'post_pci', label: { fr: null, en: null }, warning: 'w' },
      ]);

      // Run again with the phase chosen: sent with it.
      provider.startForegroundRun.mockResolvedValue({ status: 'dismissed' });
      await act(async () => {
        void seriesModal().props.applyPredictInferenceModel(
          model.containerId,
          ['series-1'],
          '1.2.3',
          {},
          model.outputMode,
          'post_pci'
        );
      });
      expect(provider.startForegroundRun.mock.calls.at(-1)[0]).toMatchObject({
        seriesInstanceUIDs: ['series-1'],
        runPhase: 'post_pci',
      });
    });

    test.each([
      [
        'the viewer does not ask the phase (switch off)',
        false,
        [{ phase: 'diagnostic' }, { phase: 'post_pci' }],
      ],
      ['the refusal lists nothing to choose from', true, []],
    ])(
      'a refusal when %s: the message is shown and no phase is asked',
      async (_name, on, phases) => {
        setSwitch(on);
        const provider = viewerResults();
        provider.startForegroundRun.mockRejectedValue(
          Object.assign(new Error('ViewerRunPhasesUnavailable'), {
            errorCode: 'PHASE_REQUIRED',
            details: { phases },
          })
        );
        mount(provider);
        chooseSeries();
        const before = seriesModal().props.runPhases;

        await confirmSeries(['series-1']);

        expect(showAlert).toHaveBeenCalledWith('ViewerRunPhasesUnavailable', 'error');
        expect(seriesModals()).toHaveLength(1);
        expect(seriesModal().props.loading).toBe(false);
        // The pop-up is as before: no question appears that Run could loop on.
        expect(seriesModal().props.runPhases).toBe(before);
        if (!on) {
          expect(before).toBeNull();
        }
      }
    );

    const declaredResult = {
      ...storedResult,
      runPhase: undefined,
      dispatchSeriesInstanceUIDs: ['series-4', 'series-7'],
      phasePlan: { phase: 'diagnostic', declared: true },
    };

    test('Rerun of a declared run starts it again with its series and its phase', async () => {
      setSwitch(true);
      const provider = viewerResults({
        getLatestResult: jest.fn().mockReturnValue(declaredResult),
      });
      mount(provider);

      clickText('ViewerRerun');
      expect(document.body.textContent).toContain('ViewerRerunSameSeries');
      expect(document.body.textContent).not.toContain('ViewerRerunAutoSeries');
      clickText('ViewerRerunConfirmAction');
      await act(async () => {});

      expect(provider.startManagedRun).toHaveBeenCalledWith(
        expect.objectContaining({
          model,
          seriesInstanceUIDs: ['series-4', 'series-7'],
          runPhase: 'diagnostic',
        })
      );
    });

    test.each([
      ['an automatic run', { ...declaredResult, phasePlan: { phase: 'diagnostic' } }],
      ['a run whose series are not known', { ...declaredResult, dispatchSeriesInstanceUIDs: null }],
    ])('Rerun of %s is a run on the whole exam', async (_name, latest) => {
      setSwitch(true);
      const provider = viewerResults({ getLatestResult: jest.fn().mockReturnValue(latest) });
      mount(provider);

      clickText('ViewerRerun');
      expect(document.body.textContent).toContain('ViewerRerunAutoSeries');
      clickText('ViewerRerunConfirmAction');
      await act(async () => {});

      expect(provider.startManagedRun.mock.calls[0][0]).not.toHaveProperty('seriesInstanceUIDs');
      expect(provider.startManagedRun.mock.calls[0][0]).not.toHaveProperty('runPhase');
    });

    test('with the switch off, Rerun is as before', async () => {
      setSwitch(false);
      const provider = viewerResults({
        getLatestResult: jest.fn().mockReturnValue(declaredResult),
      });
      mount(provider);

      clickText('ViewerRerun');
      clickText('ViewerRerunConfirmAction');
      await act(async () => {});

      expect(provider.startManagedRun.mock.calls[0][0]).not.toHaveProperty('seriesInstanceUIDs');
    });

    test('automatic selection never carries a phase', async () => {
      setSwitch(true);
      const provider = viewerResults();
      mount(provider);
      chooseSeries();

      await act(async () => {
        void seriesModal().props.applyPredictInferenceModel(
          model.containerId,
          [],
          '1.2.3',
          {},
          model.outputMode,
          'post_pci'
        );
      });

      expect(provider.startForegroundRun.mock.calls[0][0]).not.toHaveProperty('runPhase');
      expect(provider.startForegroundRun.mock.calls[0][0]).not.toHaveProperty('seriesInstanceUIDs');
    });
  });

  test('a start error is shown and keeps the pop-up usable', async () => {
    const provider = viewerResults({
      startForegroundRun: jest.fn().mockRejectedValue(new Error('ViewerRunQuotaExceeded')),
    });
    mount(provider);
    chooseSeries();

    await confirmSeries();

    expect(showAlert).toHaveBeenCalledWith('ViewerRunQuotaExceeded', 'error');
    expect(seriesModals()).toHaveLength(1);
    expect(seriesModal().props).toMatchObject({ isOpen: true, loading: false });
    expect(seriesModal().props.loadingMessage).toBeUndefined();
  });

  test.each(['failed', 'timedOut'])(
    'a run that ends %s stops the busy state and keeps the pop-up open',
    async status => {
      const provider = viewerResults({
        startForegroundRun: jest.fn().mockResolvedValue({ status }),
      });
      mount(provider);
      chooseSeries();

      await confirmSeries();

      expect(seriesModals()).toHaveLength(1);
      expect(seriesModal().props.loading).toBe(false);
    }
  );

  const expectDirectPredict = () => {
    expect(predict).toHaveBeenCalledWith('container-1', {
      studyInstanceUID: '1.2.3',
      seriesInstanceUIDs: ['series-1', 'series-2'],
      additionalMetadata: {},
    });
    expect(seriesModals()).toHaveLength(0);
    expect(all('[data-stub="html-output-modal"]')).toHaveLength(1);
  };

  test('falls back to the direct predict call when the provider reports fallback', async () => {
    const provider = viewerResults({
      startForegroundRun: jest.fn().mockResolvedValue({ status: 'fallback' }),
    });
    mount(provider);
    chooseSeries();

    await confirmSeries();

    expectDirectPredict();
    // The next pop-up does not offer what this server cannot do.
    openMenu();
    chooseSeries();
    expect(seriesModal().props.automaticSelection).toBe(false);
  });

  // The direct prediction, refused or failed: what is thrown is the body of
  // the answer, or anything else. The alert always gets a sentence.
  test.each([
    [
      { errorCode: 'STUDY_STILL_BEING_UPLOADED', message: 'Server text.' },
      'ViewerStudyStillBeingUploaded',
    ],
    [
      { errorCode: 'STUDY_NOT_COMPLETE_LOCALLY', message: 'Server text.' },
      'ViewerStudyNotCompleteLocally',
    ],
    [{ errorCode: 'OTHER', message: 'Server text.' }, 'Server text.'],
    [{ message: { detail: 'not text' } }, 'ViewerRunFailed'],
    ['<html>502 Bad Gateway</html>', 'ViewerRunFailed'],
    [null, 'ViewerRunFailed'],
  ])('a direct prediction that throws %p alerts %p', async (thrown, shown) => {
    predict.mockRejectedValue(thrown);
    mount(null);
    chooseSeries();

    await confirmSeries();

    expect(predict).toHaveBeenCalled();
    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(showAlert).toHaveBeenCalledWith(shown, 'error');
  });

  test('keeps the direct predict call for models that need additional metadata', async () => {
    const provider = viewerResults();
    mount(provider, [{ ...model, supportedAdditionalMetadata: [{ id: 'age' }] } as never]);
    chooseSeries();

    await confirmSeries();

    expect(provider.startForegroundRun).not.toHaveBeenCalled();
    expectDirectPredict();
  });

  test('keeps the direct predict call for segmentation models (OHIF_ANNOTATIONS)', async () => {
    const provider = viewerResults();
    mount(provider, [{ ...model, outputMode: 'OHIF_ANNOTATIONS' } as never]);
    chooseSeries();

    await confirmSeries();

    expect(provider.startForegroundRun).not.toHaveBeenCalled();
    expect(predict).toHaveBeenCalled();
  });

  test('keeps the direct predict call outside the viewer results provider', async () => {
    mount(null);
    chooseSeries();

    await confirmSeries();

    expectDirectPredict();
  });

  test.each([
    ['a subset run', { kind: 'subset', used: 4, total: 12, series: [] }, 1],
    ['a full-study run', { kind: 'all', series: [] }, 0],
    ['a run of unknown total', { kind: 'count', used: 4, series: [] }, 0],
    ['an unknown scope', null, 0],
  ])('marks the latest result of %s', (_name, scope, markers) => {
    const getResultSeriesScope = jest.fn().mockReturnValue(scope);
    mount(
      viewerResults({
        getLatestResult: jest.fn().mockReturnValue(storedResult),
        getResultSeriesScope,
      })
    );

    expect(getResultSeriesScope).toHaveBeenCalledWith(storedResult);
    const found = all('[data-testid="ai-model-result-subset"]');
    expect(found).toHaveLength(markers);
    if (markers) {
      expect(found[0].textContent).toBe(' · ViewerResultSeriesCount');
    }
  });

  test('shows stored results from a provider without series scope support', () => {
    mount(viewerResults({ getLatestResult: jest.fn().mockReturnValue(storedResult) }));

    expect(all('[data-testid="ai-model-result-subset"]')).toHaveLength(0);
    expect(all('[data-testid="ai-model-previous-result"]')).toHaveLength(1);
  });

  test('offers the newest run next to the default result when it is not the best run', () => {
    const bestRun = {
      studyInstanceUID: '1.2.3',
      modelName: 'DeepCORO-JEPA',
      runId: 'run-auto',
      executionId: 'execution-auto',
      completedAt: '2026-11-26T08:41:20-05:00',
    };
    const rerun = { ...bestRun, runId: 'run-viewer', executionId: 'execution-viewer' };
    const provider = viewerResults({
      getLatestResult: jest.fn().mockReturnValue(bestRun),
      getResultRuns: jest.fn().mockReturnValue([rerun, bestRun]),
    });
    mount(provider);

    const latest = all('[data-testid="ai-model-latest-run"]');
    expect(latest).toHaveLength(1);
    act(() => {
      fireEvent.click(latest[0]);
    });
    expect(provider.openResult).toHaveBeenCalledWith(rerun);
    expect(all('[data-testid="ai-model-latest-run-provisional"]')).toHaveLength(0);
  });

  test('the button of a newest run that is provisional says so', () => {
    const whole = {
      studyInstanceUID: '1.2.3',
      modelName: 'DeepCORO-JEPA',
      runId: 'run-auto',
      executionId: 'execution-auto',
      completedAt: '2026-11-26T08:41:20-05:00',
    };
    const early = {
      ...whole,
      runId: 'partial-exam-1',
      executionId: 'execution-early',
      examCoverage: { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' },
    };
    mount(
      viewerResults({
        getLatestResult: jest.fn().mockReturnValue(whole),
        getResultRuns: jest.fn().mockReturnValue([early, whole]),
      })
    );

    const [button] = all('[data-testid="ai-model-latest-run"]');
    expect(
      button.querySelector('[data-testid="ai-model-latest-run-provisional"]')?.textContent
    ).toBe(' · ViewerProvisional');
  });

  test('shows no latest-run button when the default result is the newest run', () => {
    const only = {
      studyInstanceUID: '1.2.3',
      modelName: 'DeepCORO-JEPA',
      runId: 'run-auto',
      executionId: 'execution-auto',
      completedAt: '2026-11-26T08:41:20-05:00',
    };
    mount(
      viewerResults({
        getLatestResult: jest.fn().mockReturnValue(only),
        getResultRuns: jest.fn().mockReturnValue([only]),
      })
    );

    expect(all('[data-testid="ai-model-latest-run"]')).toHaveLength(0);
    expect(all('[data-testid="ai-model-previous-result"]')).toHaveLength(1);
  });

  describe('exam chips, checklist and panel (A+ redesign)', () => {
    const echoModel = {
      ...model,
      modelId: 'panecho',
      containerId: 'container-echo',
      containerName: 'panecho',
      modelName: 'PanEcho',
      supportedDicomModalities: ['US'],
    };
    const cathModel2 = {
      ...model,
      modelId: 'cathef',
      containerId: 'container-cathef',
      modelName: 'CathEF-CLIP',
    };
    const twoExams = {
      US: {
        modality: 'US',
        studies: [{ studyInstanceUID: 'tte', date: '2026-10-09', description: 'TTE' }],
      },
      'XA\\SR': {
        modality: 'XA\\SR',
        studies: [{ studyInstanceUID: 'cath', date: '2026-11-26', description: 'TAVI' }],
        displaySets: [
          { StudyInstanceUID: 'cath' },
          { StudyInstanceUID: 'cath' },
          { StudyInstanceUID: 'cath' },
        ],
      },
    };
    // The active viewport shows the angiogram.
    const servicesWithActive = (studyUID: string) => ({
      services: {
        viewportGridService: {
          getState: () => ({
            activeViewportId: 'vp-1',
            viewports: new Map([['vp-1', { displaySetInstanceUIDs: ['ds-1'] }]]),
          }),
        },
        displaySetService: {
          getDisplaySetByUID: (uid: string) =>
            uid === 'ds-1' ? { StudyInstanceUID: studyUID } : null,
        },
      },
    });
    const mountWith = (
      provider: ReturnType<typeof viewerResults>,
      models: Array<Record<string, unknown>>,
      servicesManager: unknown = {}
    ) => {
      (useViewerModelResults as jest.Mock).mockReturnValue(provider);
      renderer = render(
        <AlertContext.Provider value={showAlert}>
          <AIModelButton
            servicesManager={servicesManager}
            inferenceAvailableModels={models}
          />
        </AlertContext.Provider>
      );
      openMenu();
    };
    const checkbox = (name: string) =>
      all('[data-testid="ai-menu-runnable"]')
        .find(row => row.textContent?.includes(name))!
        .querySelector('input[type="checkbox"]') as HTMLInputElement;

    afterEach(() => {
      mockStudyContext.selectedModalities = { XA: { modality: 'XA' } };
    });

    test('opens on the exam of the active viewport and marks it', () => {
      mockStudyContext.selectedModalities = twoExams;
      mountWith(viewerResults(), [model, echoModel], servicesWithActive('cath'));

      const chips = all('[data-testid="ai-menu-exam-chip"]');
      expect(chips.map(chip => chip.getAttribute('aria-selected'))).toEqual(['true', 'false']);
      const card = all('[data-testid="ai-menu-exam-card"]')[0];
      expect(card.textContent).toContain('TAVI');
      expect(card.textContent).toContain('AIMenuSeriesCount');
      expect(all('[data-testid="ai-menu-active-exam"]')).toHaveLength(1);
      // Modality badge names the imaging modality, not the whole study list key.
      expect(chips[0].textContent).toContain('XA');
    });

    test('manual runs carry the chosen exam and use its modality, even with US listed first', async () => {
      mockStudyContext.selectedModalities = twoExams;
      const both = { ...model, supportedDicomModalities: ['US', 'XA'] };
      const provider = viewerResults();
      mountWith(provider, [both], servicesWithActive('tte'));
      fireEvent.click(all('[data-testid="ai-menu-exam-chip"]')[0]);
      chooseSeries();
      expect(seriesModal().props.initialSeriesSelection.studyInstanceUID).toBe('cath');
      await confirmSeries(['cine'], 'cath');
      expect(provider.startForegroundRun).toHaveBeenCalledWith(
        expect.objectContaining({
          studyInstanceUID: 'cath',
          modality: 'XA',
          seriesInstanceUIDs: ['cine'],
        })
      );
    });

    test('a direct prediction cannot supply a patient or PACS write target', async () => {
      mockStudyContext.selectedModalities = twoExams;
      mountWith(viewerResults({ canRunManaged: false }), [model]);
      chooseSeries();
      await confirmSeries(['cine'], 'cath');
      expect(mockStubProps.get(all('[data-stub="html-output-modal"]')[0])).not.toHaveProperty(
        'target'
      );
    });

    test('chips are ordered newest exam first', () => {
      mockStudyContext.selectedModalities = twoExams;
      mountWith(viewerResults(), [model, echoModel]);
      const chips = all('[data-testid="ai-menu-exam-chip"]');
      // The angiogram (2026-11-26) comes before the TTE (2026-10-09).
      expect(chips[0].textContent).toContain('TAVI');
      expect(chips[1].textContent).toContain('TTE');
    });

    test('a single exam shows the exam card without chips', () => {
      mockStudyContext.selectedModalities = {
        XA: { modality: 'XA', studies: [{ studyInstanceUID: 'cath', description: 'CORO' }] },
      };
      mountWith(viewerResults(), [model]);

      expect(all('[data-testid="ai-menu-exam-chip"]')).toHaveLength(0);
      expect(all('[data-testid="ai-menu-exam-card"]')).toHaveLength(1);
      expect(all('[data-testid="ai-menu-active-exam"]')).toHaveLength(0);
    });

    test('ticked models run on the selected exam, one managed run each', async () => {
      mockStudyContext.selectedModalities = twoExams;
      const provider = viewerResults({ startManagedRun: jest.fn().mockResolvedValue('queued') });
      mountWith(provider, [model, cathModel2, echoModel], servicesWithActive('cath'));

      const run = () => all('[data-testid="ai-menu-run-selected"]')[0] as HTMLButtonElement;
      expect(run().disabled).toBe(true);
      act(() => {
        fireEvent.click(checkbox('DeepCORO-JEPA'));
      });
      act(() => {
        fireEvent.click(checkbox('CathEF-CLIP'));
      });
      expect(run().disabled).toBe(false);
      expect(run().textContent).toBe('AIMenuRunMany');
      await act(async () => {
        fireEvent.click(run());
      });

      expect(provider.startManagedRun).toHaveBeenCalledTimes(2);
      expect(provider.startManagedRun).toHaveBeenCalledWith(
        expect.objectContaining({ model, studyInstanceUID: 'cath' })
      );
      expect(provider.startManagedRun).toHaveBeenCalledWith(
        expect.objectContaining({ model: cathModel2, studyInstanceUID: 'cath' })
      );
      expect(provider.startForegroundRun).not.toHaveBeenCalled();
      expect(seriesModals()).toHaveLength(0);
      // The menu closes; the runs are tracked by the provider.
      expect(all('[data-testid="ai-menu-panel"]')).toHaveLength(0);
    });

    test("a model of several modalities runs with the selected exam's modality", async () => {
      mockStudyContext.selectedModalities = twoExams;
      const both = {
        ...model,
        modelId: 'both',
        containerId: 'container-both',
        modelName: 'Both',
        supportedDicomModalities: ['US', 'XA'],
      };
      const provider = viewerResults({ startManagedRun: jest.fn().mockResolvedValue('queued') });
      mountWith(provider, [both], servicesWithActive('cath'));
      act(() => {
        fireEvent.click(checkbox('Both'));
      });
      await act(async () => {
        fireEvent.click(all('[data-testid="ai-menu-run-selected"]')[0]);
      });
      expect(provider.startManagedRun).toHaveBeenCalledWith(
        expect.objectContaining({ model: both, modality: 'XA', studyInstanceUID: 'cath' })
      );
    });

    test('the chip of an exam being retrieved says so', () => {
      mockStudyContext.selectedModalities = {
        ...twoExams,
        US: {
          modality: 'US',
          studies: [
            { studyInstanceUID: 'tte', date: '2026-10-09', description: 'TTE', onPacs: true },
          ],
        },
      };
      const before = mockPacs.retrievals;
      mockPacs.retrievals = new Map([['tte', { phase: 'retrieving' }]]) as typeof before;
      try {
        mountWith(viewerResults(), [model, echoModel], servicesWithActive('cath'));
        const chip = all('[data-testid="ai-menu-exam-chip"]')[1];
        expect(chip.getAttribute('aria-label')).toContain('PacsOnlyRetrieving');
        expect(chip.getAttribute('aria-label')).not.toContain('AIMenuOnPacs');
      } finally {
        mockPacs.retrievals = before;
      }
    });

    test.each(MESSAGE_CASES)(
      'a failed retrieval says why in the exam card, with the retry: %s',
      (_name, failure) => {
        mockPacs.retrievePacsStudy.mockClear();
        mockStudyContext.selectedModalities = {
          ...twoExams,
          US: {
            modality: 'US',
            studies: [
              { studyInstanceUID: 'tte', date: '2026-10-09', description: 'TTE', onPacs: true },
            ],
          },
        };
        const before = mockPacs.retrievals;
        mockPacs.retrievals = new Map([
          ['tte', { phase: 'failed', ...(failure ? { failure } : {}) }],
        ]) as typeof before;
        try {
          mountWith(viewerResults(), [model, echoModel], servicesWithActive('cath'));
          act(() => {
            fireEvent.click(all('[data-testid="ai-menu-exam-chip"]')[1]);
          });
          // This file's t gives the keys back: the shared helper is asked with them.
          const expected = pacsRetrieveFailureText(failure ?? UNKNOWN, key => key);
          const alerts = all('[data-testid="ai-menu-exam-pacs-failure"]');
          expect(alerts).toHaveLength(1);
          expect(alerts[0].getAttribute('role')).toBe('alert');
          expect(alerts[0].textContent).toBe(expected.message);
          expect(alerts[0].getAttribute('title')).toBe(expected.title);
          expect(expected.message).toContain(
            {
              pacsRefused: 'Common:PacsRetrieveRefused Common:PacsRetrieveNotStored',
              pacsUnreachable: 'Common:PacsRetrieveUnreachable Common:PacsRetrieveNotStored',
              partial: 'Common:PacsRetrievePartial',
              timedOut: 'Common:PacsRetrieveTimedOut',
              unknown: 'Common:PacsRetrieveUnknown',
            }[(failure ?? UNKNOWN).reason]
          );
          expectNoIdentifiers(all('[data-testid="ai-menu-exam-pacs"]')[0]);
          const retry = all('[data-testid="ai-menu-exam-pacs-retrieve"]');
          expect(retry).toHaveLength(1);
          expect(retry[0].textContent).toBe('PacsOnlyRetry');
          act(() => {
            fireEvent.click(retry[0]);
          });
          expect(mockPacs.retrievePacsStudy).toHaveBeenCalledWith('tte');
        } finally {
          mockPacs.retrievals = before;
        }
      }
    );

    test.each(MESSAGE_CASES)(
      'a run or Series… on an exam whose retrieval fails says why, not a generic failure: %s',
      async (_name, failure) => {
        mockStudyContext.selectedModalities = {
          ...twoExams,
          US: {
            modality: 'US',
            studies: [
              { studyInstanceUID: 'tte', date: '2026-10-09', description: 'TTE', onPacs: true },
            ],
          },
        };
        const before = mockPacs.retrievals;
        // The state is read after the retrieval ended, not from the render before it.
        mockPacs.retrievePacsStudy.mockImplementation(async () => {
          mockPacs.retrievals = new Map([
            ['tte', { phase: 'failed', ...(failure ? { failure } : {}) }],
          ]) as typeof before;
          return false;
        });
        try {
          const provider = viewerResults({ startManagedRun: jest.fn(async () => 'queued') });
          mountWith(provider, [model, echoModel], servicesWithActive('cath'));
          act(() => {
            fireEvent.click(all('[data-testid="ai-menu-exam-chip"]')[1]);
          });
          const expected = pacsRetrieveFailureText(failure ?? UNKNOWN, key => key).message;
          act(() => {
            fireEvent.click(checkbox('PanEcho'));
          });
          await act(async () => {
            fireEvent.click(all('[data-testid="ai-menu-run-selected"]')[0]);
          });
          expect(showAlert.mock.calls).toEqual([[expected, 'error']]);
          expect(provider.startManagedRun).not.toHaveBeenCalled();

          showAlert.mockClear();
          await act(async () => {
            chooseSeries();
          });
          expect(showAlert.mock.calls).toEqual([[expected, 'error']]);
          expect(JSON.stringify(showAlert.mock.calls)).not.toContain('AIMenuPacsFailed');
          expectNoIdentifiers(JSON.stringify(showAlert.mock.calls));
        } finally {
          mockPacs.retrievals = before;
          mockPacs.retrievePacsStudy.mockImplementation(async () => true);
        }
      }
    );

    test('an exam only on the PACS is marked, can be retrieved, and is retrieved before its run', async () => {
      mockPacs.retrievePacsStudy.mockClear();
      mockStudyContext.selectedModalities = {
        ...twoExams,
        US: {
          modality: 'US',
          studies: [
            { studyInstanceUID: 'tte', date: '2026-10-09', description: 'TTE', onPacs: true },
          ],
        },
      };
      const order: string[] = [];
      mockPacs.retrievePacsStudy.mockImplementation(async () => {
        order.push('retrieve');
        return true;
      });
      const provider = viewerResults({
        startManagedRun: jest.fn(async () => {
          order.push('run');
          return 'queued';
        }),
      });
      mountWith(provider, [model, echoModel], servicesWithActive('cath'));
      expect(all('[data-testid="ai-menu-exam-chip-pacs"]')).toHaveLength(1);
      // Select the echo exam (second chip: older).
      act(() => {
        fireEvent.click(all('[data-testid="ai-menu-exam-chip"]')[1]);
      });
      expect(all('[data-testid="ai-menu-exam-pacs"]')).toHaveLength(1);
      act(() => {
        fireEvent.click(all('[data-testid="ai-menu-exam-pacs-retrieve"]')[0]);
      });
      expect(mockPacs.retrievePacsStudy).toHaveBeenCalledWith('tte');
      act(() => {
        fireEvent.click(checkbox('PanEcho'));
      });
      await act(async () => {
        fireEvent.click(all('[data-testid="ai-menu-run-selected"]')[0]);
      });
      expect(order).toEqual(['retrieve', 'retrieve', 'run']);
      expect(provider.startManagedRun).toHaveBeenCalledWith(
        expect.objectContaining({ model: echoModel, studyInstanceUID: 'tte' })
      );
    });

    test('a JSON model (view classifier) cannot be ticked: it keeps the series pop-up', () => {
      const classifier = {
        ...model,
        modelId: 'pvc',
        containerId: 'container-pvc',
        modelName: 'ProcedureViewClassifier',
        outputMode: 'JSON',
      };
      mountWith(viewerResults(), [model, classifier]);
      expect(checkbox('ProcedureViewClassifier').disabled).toBe(true);
      expect(checkbox('DeepCORO-JEPA').disabled).toBe(false);
    });

    test('All ticks every queueable model; models needing series cannot be ticked', () => {
      const metadataModel = {
        ...model,
        modelId: 'meta',
        containerId: 'container-meta',
        modelName: 'NeedsMetadata',
        supportedAdditionalMetadata: [{ name: 'height' }],
      };
      mountWith(viewerResults(), [model, cathModel2, metadataModel]);

      expect(checkbox('NeedsMetadata').disabled).toBe(true);
      act(() => {
        fireEvent.click(all('[data-testid="ai-menu-select-all"]')[0]);
      });
      expect(checkbox('DeepCORO-JEPA').checked).toBe(true);
      expect(checkbox('CathEF-CLIP').checked).toBe(true);
      expect(checkbox('NeedsMetadata').checked).toBe(false);
    });

    test('the filter narrows the models to run', () => {
      mountWith(viewerResults(), [model, cathModel2]);
      act(() => {
        fireEvent.change(all('[data-testid="ai-menu-filter"]')[0], { target: { value: 'cathef' } });
      });
      const rows = all('[data-testid="ai-menu-runnable"]').map(row => row.textContent || '');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toContain('CathEF-CLIP');
    });

    test('a backend without managed runs falls back to the series pop-up', async () => {
      const provider = viewerResults({ startManagedRun: jest.fn().mockResolvedValue('fallback') });
      mountWith(provider, [model]);
      act(() => {
        fireEvent.click(checkbox('DeepCORO-JEPA'));
      });
      await act(async () => {
        fireEvent.click(all('[data-testid="ai-menu-run-selected"]')[0]);
      });
      expect(seriesModals()).toHaveLength(1);
      // By hand at once: this server cannot select the series.
      expect(seriesModal().props.automaticSelection).toBe(false);
    });

    test('runs in progress get their own section, a chip spinner and a toolbar count', () => {
      mockStudyContext.selectedModalities = twoExams;
      const getPendingRun = jest.fn((m: { modelName: string }, study: string) =>
        m.modelName === 'CathEF-CLIP' && study === 'cath' ? { key: 'k' } : null
      );
      mountWith(
        viewerResults({ getPendingRun }),
        [model, cathModel2, echoModel],
        servicesWithActive('cath')
      );

      expect(all('[data-testid="ai-menu-running-count"]')[0].textContent).toBe('1');
      expect(all('[data-testid="ai-menu-section-running"]')).toHaveLength(1);
      expect(all('[data-testid="ai-menu-running-row"]')[0].textContent).toContain('CathEF-CLIP');
      expect(all('[data-testid="ai-menu-exam-chip-running"]')).toHaveLength(1);
      // A running model is not offered to run again.
      expect(
        all('[data-testid="ai-menu-runnable"]').some(row =>
          row.textContent?.includes('CathEF-CLIP')
        )
      ).toBe(false);
    });

    test('more than six exams: five chips plus "+n" listing the others', () => {
      const studies = Array.from({ length: 8 }, (_, index) => ({
        studyInstanceUID: `xa-${index}`,
        date: `2026-11-0${index + 1}`,
        description: `EXAM ${index}`,
      }));
      mockStudyContext.selectedModalities = { XA: { modality: 'XA', studies } };
      mountWith(viewerResults(), [model]);

      expect(all('[data-testid="ai-menu-exam-chip"]')).toHaveLength(5);
      const more = all('[data-testid="ai-menu-exam-more"]')[0];
      expect(more.textContent).toBe('AIMenuMoreExams');
      // A list of tabs holds tabs only.
      expect(all('[role="tablist"] button:not([role="tab"])')).toHaveLength(0);
      // One size for every chip, "+n" included, selected or not.
      const sizes = [...all('[data-testid="ai-menu-exam-chip"]'), more].map(chip =>
        chip.className
          .split(' ')
          .filter(name => /^(h|w|min-w|px|py|border)$|^(h|w|min-w|px|py)-/.test(name))
      );
      sizes.forEach(size => expect(size).toEqual(sizes[0]));
      expect(sizes[0]).toContain('h-[72px]');
      // Cut on screen, in full for assistive technology.
      expect(all('[data-testid="ai-menu-exam-chip"]')[0].getAttribute('aria-label')).toMatch(
        /^XA · .*2026 · EXAM 7/
      );
      act(() => {
        fireEvent.click(more);
      });
      const hidden = all('[data-testid="ai-menu-exam-more-list"] button');
      expect(hidden).toHaveLength(3);
      act(() => {
        fireEvent.click(hidden[2]);
      });
      // The chosen exam takes the last chip and is selected.
      const chips = all('[data-testid="ai-menu-exam-chip"]');
      expect(chips[4].getAttribute('aria-selected')).toBe('true');
      // Newest first: the hidden ones are the oldest; the last listed is EXAM 0.
      expect(all('[data-testid="ai-menu-exam-card"]')[0].textContent).toContain('EXAM 0');
    });

    test('the panel is capped to the viewport height and its list scrolls', () => {
      const height = window.innerHeight;
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 500 });
      try {
        mountWith(viewerResults(), [model]);
        const panel = all('[data-testid="ai-menu-panel"]')[0] as HTMLElement;
        expect(parseInt(panel.style.maxHeight, 10)).toBeLessThanOrEqual(500);
        expect(parseInt(panel.style.maxHeight, 10)).toBeGreaterThanOrEqual(240);
        expect(all('[data-testid="ai-menu-scroll"]')[0].className).toContain('overflow-y-auto');
      } finally {
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
      }
    });

    test('no model carries a research badge', () => {
      const research = { ...echoModel, modelName: 'EchoAlign' };
      mockStudyContext.selectedModalities = {
        US: { modality: 'US', studies: [{ studyInstanceUID: 'tte', description: 'TTE' }] },
      };
      mountWith(viewerResults(), [research]);
      expect(all('[data-testid="ai-menu-research-badge"]')).toHaveLength(0);
    });
  });
});

describe('AIModelButton model list', () => {
  const getModels = inferenceRepository.GetInferenceAvailableModels as jest.Mock;
  const panEcho = {
    modelId: 'panecho',
    containerId: 'container-panecho',
    containerName: 'panecho',
    modelName: 'PanEcho',
    version: '1.0.3',
    outputMode: 'HTML',
    supportedDicomModalities: ['US'],
    supportedAdditionalMetadata: [],
  };

  beforeEach(() => {
    const { pacsAiModelsService } = jest.requireActual(
      '@pacs-ai/extension-core/src/services/PacsAiModelsService'
    );
    pacsAiModelsService.reset();
    getModels.mockReset();
    mockStudyContext.selectedModalities = { 'US\\SR': { modality: 'US\\SR' } };
    (useViewerModelResults as jest.Mock).mockReturnValue(null);
  });

  afterEach(() => {
    mockStudyContext.selectedModalities = { XA: { modality: 'XA' } };
  });

  function renderButton(models: unknown[]) {
    return render(
      <AlertContext.Provider value={jest.fn() as any}>
        <AIModelButton
          servicesManager={{ services: {} } as any}
          inferenceAvailableModels={models as any}
        />
      </AlertContext.Provider>
    );
  }

  test('opening the menu asks api-pacs again for the models', async () => {
    getModels.mockResolvedValue({ data: [panEcho] });
    const { container } = renderButton([model]);

    await act(async () => {
      fireEvent.click(container.querySelector('[data-tour-id="ai-model-button"]')!);
    });

    // The menu also asks for sleeping models (includeSleeping): not counted here.
    expect(getModels.mock.calls.filter(call => !call[0]?.includeSleeping)).toHaveLength(1);
  });

  test('a study whose model is missing offers a retry instead of a dead end', async () => {
    getModels.mockResolvedValue({ data: [model] });
    const { container, getByText } = renderButton([model]);

    await act(async () => {
      fireEvent.click(container.querySelector('[data-tour-id="ai-model-button"]')!);
    });

    expect(getByText('No inference models found')).toBeTruthy();
    expect(getByText('ModelsMayBeBusy')).toBeTruthy();
    await act(async () => {
      fireEvent.click(getByText('TryAgain'));
    });
    // The menu also asks for sleeping models (includeSleeping): not counted here.
    expect(getModels.mock.calls.filter(call => !call[0]?.includeSleeping)).toHaveLength(2);
  });
});
