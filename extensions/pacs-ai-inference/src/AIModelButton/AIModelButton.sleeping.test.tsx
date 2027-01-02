import React from 'react';
import { act, fireEvent, render, type RenderResult } from '@testing-library/react';
import AIModelButton from './AIModelButton';
import inferenceRepository from '@pacs-ai/extension-core/src/api/inferenceRepository';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import { pacsAiModelsService } from '@pacs-ai/extension-core/src/services/PacsAiModelsService';
import { useViewerModelResults } from '../viewerResults/ViewerModelResultsProvider';
import { getWakingModels, resetWakingModels } from '../runningJobs/wakingModelsStore';

jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@pacs-ai/extension-core/src/api/dto', () => ({
  Error: { UNAUTHORIZED_ACCESS: 'UNAUTHORIZED_ACCESS' },
}));
jest.mock('@pacs-ai/extension-core/src/service/userService', () => ({ logoutUser: jest.fn() }));
jest.mock('@pacs-ai/extension-core/src/api/inferenceRepository', () => ({
  __esModule: true,
  default: {
    PredictInferenceModel: jest.fn(),
    GetInferenceAvailableModels: jest.fn(),
    WakeInferenceModel: jest.fn(),
  },
}));
jest.mock('@pacs-ai/extension-core/src/providers/AlertProvider', () => ({
  AlertContext: jest.requireActual('react').createContext(null),
}));
jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => ({
  __esModule: true,
  default: () => ({
    selectedModalities: {
      DX: {
        modality: 'DX',
        studies: [{ studyInstanceUID: 'chest', date: '2026-11-20', description: 'THORAX' }],
      },
    },
  }),
}));
jest.mock('../utils/addSegmentation', () => ({ addSegmentationFromLabelmap: jest.fn() }));
jest.mock('../studyBrowser/pacsStudies', () => ({
  retrievePacsStudy: jest.fn(async () => true),
  usePacsRetrievals: () => new Map(),
}));
jest.mock('../viewerResults/ViewerModelResultsProvider', () => ({
  useViewerModelResults: jest.fn(),
}));
jest.mock('../JSONOutputModeModal', () => () => null);
jest.mock('../WebappOutputModeModal', () => () => null);
jest.mock('../HTMLOutputModeModal', () => () => null);
jest.mock('../PDFOutputModeModal', () => () => null);
jest.mock('@pacs-ai/ui/src/components/SelectSeriesModal', () => () => null);

const sleepingMedGemma = {
  modelId: 'MedGemma_1.5',
  registrationId: 'reg-medgemma',
  containerId: 'container-medgemma',
  containerName: 'med-gemma',
  modelName: 'MedGemma_1.5',
  version: '1.5.3',
  outputMode: 'HTML',
  supportedDicomModalities: ['DX', 'CR'],
  supportedAdditionalMetadata: [],
  state: 'sleeping',
};
const runningMedGemma = {
  ...sleepingMedGemma,
  state: 'running',
  containerId: 'container-medgemma-up',
};

describe('AIModelButton sleeping models', () => {
  let renderer: RenderResult;
  const showAlert = jest.fn();
  const getModels = inferenceRepository.GetInferenceAvailableModels as jest.Mock;
  const wake = (inferenceRepository as any).WakeInferenceModel as jest.Mock;
  let refresh: jest.SpyInstance;
  const all = (selector: string) => Array.from(document.body.querySelectorAll(selector));

  const provider = () => ({
    canRunManaged: true,
    refreshLatestResults: jest.fn().mockResolvedValue(undefined),
    getLatestResult: jest.fn().mockReturnValue(null),
    getPendingRun: jest.fn().mockReturnValue(null),
    startManagedRun: jest.fn().mockResolvedValue('started'),
    dismissForegroundRun: jest.fn(),
    openResult: jest.fn(),
  });

  const mountAndOpen = async (results = provider(), cached: unknown[] = []) => {
    (useViewerModelResults as jest.Mock).mockReturnValue(results);
    renderer = render(
      <AlertContext.Provider value={showAlert as any}>
        <AIModelButton
          servicesManager={{}}
          inferenceAvailableModels={cached as any}
        />
      </AlertContext.Provider>
    );
    await act(async () => {
      fireEvent.click(all('[data-tour-id="ai-model-button"]')[0]);
    });
    return results;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    resetWakingModels();
    pacsAiModelsService.reset();
    getModels.mockResolvedValue({ data: [sleepingMedGemma] });
    refresh = jest
      .spyOn(pacsAiModelsService, 'refreshAvailableModels')
      .mockResolvedValue([runningMedGemma] as any);
    wake.mockResolvedValue({ data: { state: 'waking', containerId: 'container-medgemma' } });
  });

  afterEach(() => {
    (window as unknown as { config?: Record<string, unknown> }).config = {};
    renderer?.unmount();
    refresh.mockRestore();
    jest.useRealTimers();
  });

  test('a retired model has its stored result and nothing to run', async () => {
    const old = {
      ...sleepingMedGemma,
      modelName: 'OldModel',
      registrationId: 'reg-old',
      containerId: 'c-old',
      containerName: 'old',
      retired: true,
    };
    getModels.mockResolvedValue({ data: [sleepingMedGemma, old] });
    const stored = {
      studyInstanceUID: 'chest',
      modelName: 'OldModel',
      modelVersion: '1',
      completedAt: '2026-12-01T10:00:00Z',
    };
    const results = provider();
    results.getLatestResult.mockImplementation(
      (model: any) => (model.modelName === 'OldModel' ? stored : null) as any
    );
    await mountAndOpen(results);
    const [row, ...others] = all('[data-testid="ai-model-study-service-result"]');
    expect(others).toHaveLength(0);
    expect(row.textContent).toContain('OldModel');
    expect(row.querySelector('[data-testid="ai-model-retired-tag"]')).not.toBeNull();
    expect(document.body.textContent?.match(/OldModel/g)).toHaveLength(1); // no row to run or wake
    fireEvent.click(row.querySelector('button')!);
    expect(results.openResult).toHaveBeenCalledWith(stored);

    // Without a stored result it is nowhere.
    renderer.unmount();
    await mountAndOpen();
    expect(document.body.textContent).not.toContain('OldModel');
  });

  describe('a retired model', () => {
    const old = {
      ...sleepingMedGemma,
      modelName: 'OldModel',
      modelId: 'old',
      registrationId: 'reg-old',
      containerId: 'c-old',
      retired: true,
    };
    const stored = {
      studyInstanceUID: 'chest',
      modelName: 'OldModel',
      modelVersion: '1',
      runId: 'run-old',
      completedAt: '2026-12-01T10:00:00Z',
    };
    const withStored = (value: unknown = stored) => {
      const results = provider();
      results.getLatestResult.mockImplementation(
        (model: any) => (model.modelName !== 'MedGemma_1.5' ? value : null) as any
      );
      return results;
    };
    const rows = () => all('[data-testid="ai-model-study-service-result"]');
    const tags = () => all('[data-testid="ai-model-retired-tag"]');

    test('that the viewer had loaded before is not offered, and its result is listed once', async () => {
      getModels.mockResolvedValue({ data: [sleepingMedGemma, old] });
      const { retired: _retired, registrationId: _id, ...cached } = old;
      await mountAndOpen(withStored(), [{ ...cached, state: 'running' }]);
      expect(rows()).toHaveLength(1);
      expect(document.body.textContent?.match(/OldModel/g)).toHaveLength(1);
    });

    // A hidden model: api-pacs marks it retired and returns no result of it.
    test('without any result is nowhere, also when the viewer had loaded it before', async () => {
      getModels.mockResolvedValue({ data: [sleepingMedGemma, old] });
      const { retired: _retired, registrationId: _id, ...cached } = old;
      await mountAndOpen(provider(), [{ ...cached, state: 'running' }]);
      expect(rows()).toHaveLength(0);
      expect(tags()).toHaveLength(0);
      expect(document.body.textContent).not.toContain('OldModel');
      expect(document.body.textContent).toContain('MedGemma');
    });

    test('that was the only one of the exam keeps its result, with nothing to run', async () => {
      getModels.mockResolvedValue({ data: [old] });
      await mountAndOpen(withStored());
      expect(rows()).toHaveLength(1);
      expect(tags()).toHaveLength(1);
      expect(all('[data-testid="ai-model-menu-empty"]')).toHaveLength(0);
      expect(all('[data-testid="ai-menu-section-run"]')).toHaveLength(0);

      renderer.unmount();
      await mountAndOpen();
      expect(rows()).toHaveLength(0);
      expect(all('[data-testid="ai-model-menu-empty"]')).toHaveLength(1);
    });

    test('with a result of another phase alone has it listed, marked as retired', async () => {
      getModels.mockResolvedValue({ data: [old] });
      const results = {
        ...provider(),
        getPhaseOnlyResults: jest.fn(() => [
          {
            ...stored,
            phasePlan: {
              phase: 'post_pci',
              declared: true,
              label: { en: 'Post-PCI', fr: 'Post-ICP' },
            },
          },
        ]),
      };
      await mountAndOpen(results as any);
      expect(all('[data-testid="ai-model-phase-only-result"]')).toHaveLength(1);
      expect(tags()).toHaveLength(1);
    });

    test('registered twice, or stored under an older name, has one row with the mark', async () => {
      getModels.mockResolvedValue({
        data: [sleepingMedGemma, old, { ...old, registrationId: 'reg-old-2', version: '2' }],
      });
      await mountAndOpen(withStored({ ...stored, modelName: 'OldModel (research use only)' }));
      expect(rows()).toHaveLength(1);
      expect(tags()).toHaveLength(1);
    });
  });

  test('overlapping opens share one model request, later opens still refresh', async () => {
    let resolve: (response: unknown) => void;
    getModels.mockReturnValueOnce(
      new Promise(done => {
        resolve = done;
      })
    );
    await mountAndOpen();
    const toggle = () => fireEvent.click(all('[data-tour-id="ai-model-button"]')[0]);
    await act(async () => {
      toggle();
    });
    await act(async () => {
      toggle();
    });
    expect(getModels).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve!({ data: [sleepingMedGemma] });
    });
    await act(async () => {
      toggle();
    });
    await act(async () => {
      toggle();
    });
    expect(getModels).toHaveBeenCalledTimes(2);
  });

  test('an exam whose only model sleeps gets its chip, the model shown as sleeping', async () => {
    await mountAndOpen();
    expect(getModels).toHaveBeenCalledWith({ includeSleeping: true, includeRetired: true });
    expect(all('[data-testid="ai-menu-exam-card"]')).toHaveLength(1);
    expect(all('[data-testid="ai-menu-sleeping"]')).toHaveLength(1);
    expect(all('[data-testid="ai-menu-wake"]')).toHaveLength(1);
    expect(all('[data-testid="ai-menu-choose-series"]')).toHaveLength(0);
  });

  test('ticking a sleeping model and running wakes it, waits until it runs, then runs it', async () => {
    const results = await mountAndOpen();
    await act(async () => {
      fireEvent.click(all('[data-testid="ai-menu-runnable"] input[type="checkbox"]')[0]);
    });
    await act(async () => {
      fireEvent.click(all('[data-testid="ai-menu-run-selected"]')[0]);
    });
    expect(wake).toHaveBeenCalledWith('reg-medgemma');
    expect(getWakingModels()).toHaveLength(1);
    expect(getWakingModels()[0].state).toBe('starting');
    getModels.mockResolvedValue({ data: [runningMedGemma] });
    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    await act(async () => {
      for (let i = 0; i < 30; i++) {
        await Promise.resolve();
      }
    });
    expect(results.startManagedRun).toHaveBeenCalledWith(
      expect.objectContaining({ model: runningMedGemma, studyInstanceUID: 'chest', modality: 'DX' })
    );
    expect(getWakingModels()).toHaveLength(0);
  });

  test('Rerun of a declared run on a sleeping model keeps its series and its phase', async () => {
    (window as unknown as { config?: Record<string, unknown> }).config = {
      phases: { enabled: true },
    };
    const results = provider();
    results.getLatestResult.mockReturnValue({
      runId: 'run-1',
      completedAt: '2026-11-10T10:00:00Z',
      dispatchSeriesInstanceUIDs: ['series-4', 'series-7'],
      phasePlan: { phase: 'diagnostic', declared: true },
    });
    await mountAndOpen(results);
    const click = async (text: string) => {
      const nodes = all('*').filter(element =>
        Array.from(element.childNodes).some(
          child => child.nodeType === Node.TEXT_NODE && child.textContent === text
        )
      );
      expect(nodes).toHaveLength(1);
      await act(async () => {
        fireEvent.click(nodes[0]);
      });
    };
    await click('ViewerRerun');
    await click('ViewerRerunConfirmAction');
    expect(wake).toHaveBeenCalledWith('reg-medgemma');
    getModels.mockResolvedValue({ data: [runningMedGemma] });
    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    await act(async () => {
      for (let i = 0; i < 30; i++) {
        await Promise.resolve();
      }
    });

    expect(results.startManagedRun).toHaveBeenCalledWith(
      expect.objectContaining({
        model: runningMedGemma,
        seriesInstanceUIDs: ['series-4', 'series-7'],
        runPhase: 'diagnostic',
      })
    );
  });

  test('no GPU room: the card row fails and the user is told why', async () => {
    wake.mockRejectedValue({
      success: false,
      errorCode: 'MODEL_WAKE_NO_GPU_CAPACITY',
      message: 'x',
    });
    const results = await mountAndOpen();
    await act(async () => {
      fireEvent.click(all('[data-testid="ai-menu-wake"]')[0]);
    });
    expect(results.startManagedRun).not.toHaveBeenCalled();
    expect(getWakingModels()[0].state).toBe('failed');
    expect(showAlert).toHaveBeenCalledWith('AIMenuWakeNoGpu', 'error');
  });

  test('a fresh sleeping status overrides a stale cached running entry', async () => {
    (useViewerModelResults as jest.Mock).mockReturnValue(provider());
    renderer = render(
      <AlertContext.Provider value={showAlert as any}>
        <AIModelButton
          servicesManager={{}}
          inferenceAvailableModels={[runningMedGemma]}
        />
      </AlertContext.Provider>
    );
    await act(async () => {
      fireEvent.click(all('[data-tour-id="ai-model-button"]')[0]);
    });
    expect(all('[data-testid="ai-menu-sleeping"]')).toHaveLength(1);
    expect(all('[data-testid="ai-menu-wake"]')).toHaveLength(1);
  });

  test('Wake alone starts the model without running it', async () => {
    const results = await mountAndOpen();
    await act(async () => {
      fireEvent.click(all('[data-testid="ai-menu-wake"]')[0]);
    });
    getModels.mockResolvedValue({ data: [runningMedGemma] });
    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    await act(async () => {
      for (let i = 0; i < 30; i++) {
        await Promise.resolve();
      }
    });
    expect(wake).toHaveBeenCalledTimes(1);
    expect(results.startManagedRun).not.toHaveBeenCalled();
    expect(getWakingModels()).toHaveLength(0);
  });

  describe('a model whose power changes elsewhere', () => {
    const list = (power: string) => ({ data: [{ ...sleepingMedGemma, state: undefined, power }] });
    const pass = (ms: number) =>
      act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });

    test.each(['waking', 'idle_stopping'])(
      '%s: is asked again until it has changed, then no more',
      async power => {
        getModels.mockResolvedValue(list(power));
        await mountAndOpen();
        expect(getModels).toHaveBeenCalledTimes(1);
        expect(all('[data-testid="ai-menu-choose-series"]')).toHaveLength(0);
        await pass(4_900);
        expect(getModels).toHaveBeenCalledTimes(1);
        await pass(100);
        expect(getModels).toHaveBeenCalledTimes(2);
        getModels.mockResolvedValue(list('running'));
        await pass(5_000);
        expect(getModels).toHaveBeenCalledTimes(3);
        expect(all('[data-testid="ai-menu-choose-series"]')).toHaveLength(1);
        await pass(60_000);
        expect(getModels).toHaveBeenCalledTimes(3);
        expect(wake).not.toHaveBeenCalled();
      }
    );

    test('is not asked again once the menu is closed', async () => {
      getModels.mockResolvedValue(list('waking'));
      await mountAndOpen();
      await act(async () => {
        fireEvent.click(all('[data-tour-id="ai-model-button"]')[0]);
      });
      await pass(60_000);
      expect(getModels).toHaveBeenCalledTimes(1);
    });

    test.each(['sleeping', 'running', 'unavailable'])(
      '%s: no request while the menu stays open',
      async power => {
        getModels.mockResolvedValue(list(power));
        await mountAndOpen();
        await pass(60_000);
        expect(getModels).toHaveBeenCalledTimes(1);
      }
    );

    const setVisibility = (state: string) =>
      act(async () => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
        document.dispatchEvent(new Event('visibilitychange'));
      });
    afterEach(() => {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    });

    test('a model that never changes is not followed for ever', async () => {
      getModels.mockResolvedValue(list('waking'));
      await mountAndOpen();
      await pass(6 * 60_000);
      const calls = getModels.mock.calls.length;
      expect(calls).toBeGreaterThan(60);
      await pass(30 * 60_000);
      expect(getModels).toHaveBeenCalledTimes(calls);
    });

    test('is asked less and less often while the reads fail, then at the usual pace', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      getModels.mockResolvedValueOnce(list('waking'));
      await mountAndOpen();
      getModels.mockRejectedValue(new Error('502'));
      await pass(5_000);
      expect(getModels).toHaveBeenCalledTimes(2);
      await pass(9_900);
      expect(getModels).toHaveBeenCalledTimes(2);
      await pass(100);
      expect(getModels).toHaveBeenCalledTimes(3);
      getModels.mockResolvedValue(list('waking'));
      await pass(20_000);
      expect(getModels).toHaveBeenCalledTimes(4);
      await pass(5_000);
      expect(getModels).toHaveBeenCalledTimes(5);
      warn.mockRestore();
    });

    test('is not asked while the tab is hidden, and at once when it is shown again', async () => {
      getModels.mockResolvedValue(list('waking'));
      await mountAndOpen();
      await setVisibility('hidden');
      await pass(60_000);
      expect(getModels).toHaveBeenCalledTimes(1);
      await setVisibility('visible');
      expect(getModels).toHaveBeenCalledTimes(2);
      await pass(5_000);
      expect(getModels).toHaveBeenCalledTimes(3);
    });

    test('is not asked for a model the menu does not show', async () => {
      getModels.mockResolvedValue({
        data: [
          sleepingMedGemma,
          {
            ...sleepingMedGemma,
            modelId: 'other',
            registrationId: 'reg-other',
            modelName: 'Other',
            containerId: 'c-other',
            containerName: 'other',
            supportedDicomModalities: ['US'],
            state: 'waking',
          },
        ],
      });
      await mountAndOpen();
      await pass(60_000);
      expect(getModels).toHaveBeenCalledTimes(1);
    });

    test('is read once per interval while this tab wakes the model', async () => {
      await mountAndOpen();
      await act(async () => {
        fireEvent.click(all('[data-testid="ai-menu-wake"]')[0]);
      });
      getModels.mockResolvedValue(list('waking'));
      await pass(2_000);
      await act(async () => {
        fireEvent.click(all('[data-tour-id="ai-model-button"]')[0]);
      });
      const calls = getModels.mock.calls.length;
      await pass(10_000);
      expect(getModels).toHaveBeenCalledTimes(calls + 2);
    });

    test('is not asked once the viewer is left', async () => {
      getModels.mockResolvedValue(list('waking'));
      await mountAndOpen();
      renderer.unmount();
      await pass(60_000);
      expect(getModels).toHaveBeenCalledTimes(1);
    });
  });
});
