import React from 'react';
import { act, fireEvent, render, type RenderResult } from '@testing-library/react';
import AIModelButton from './AIModelButton';
import inferenceRepository from '@pacs-ai/extension-core/src/api/inferenceRepository';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import { pacsAiModelsService } from '@pacs-ai/extension-core/src/services/PacsAiModelsService';
import { ViewerModelResultsProvider } from '../viewerResults/ViewerModelResultsProvider';
import { ViewerResultsRequestError } from '../viewerResults/viewerResultsRepository';
import { processingRun, STUDY_UID, viewerResult } from '../runningJobs/testSupport';
import { resetWakingModels } from '../runningJobs/wakingModelsStore';

// The AI menu with the real results provider, running-jobs card and stores:
// only the HTTP repositories are replaced.

const mockT = jest.fn((key: string) => key);
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));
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
jest.mock('@pacs-ai/extension-core/src/inferenceProcessing/InferenceProcessingProvider', () => ({
  useOptionalInferenceProcessing: () => ({
    canViewStudyProcessing: true,
    canViewStudyProcessingRunHistory: true,
    canUseStudyProcessingREST: true,
  }),
}));
const mockProcessing = {
  loadWorklistStudyStatuses: jest.fn(),
  loadProcessingRunDetail: jest.fn(),
};
jest.mock('@pacs-ai/extension-core/src/studyProcessing/restRepository', () => ({
  ...jest.requireActual('@pacs-ai/extension-core/src/studyProcessing/restRepository'),
  createStudyProcessingRESTRepository: () => mockProcessing,
}));
const mockStudyContext = {
  selectedModalities: {
    XA: {
      modality: 'XA',
      studies: [{ studyInstanceUID: '1.2.3', date: '2026-11-20', description: 'CORO' }],
    },
  },
};
jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => ({
  __esModule: true,
  default: () => mockStudyContext,
}));
const mockAutoRun: { studyUID: string | null } = { studyUID: null };
jest.mock('@pacs-ai/extension-core/src/utils/aiAnalysisUrl', () => ({
  ...jest.requireActual('@pacs-ai/extension-core/src/utils/aiAnalysisUrl'),
  consumeAiAutoRunGrant: () => mockAutoRun.studyUID,
}));
jest.mock('./UploadExamType', () => ({
  __esModule: true,
  default: () => null,
  useUploadedStudyUIDs: () => new Set(),
}));
jest.mock('../utils/addSegmentation', () => ({ addSegmentationFromLabelmap: jest.fn() }));
jest.mock('../studyBrowser/pacsStudies', () => ({
  retrievePacsStudy: jest.fn(async () => true),
  usePacsRetrievals: () => new Map(),
}));
jest.mock('../viewerResults/ViewerModelResultDrawer', () => () => null);
jest.mock('../JSONOutputModeModal', () => () => null);
jest.mock('../WebappOutputModeModal', () => () => null);
jest.mock('../HTMLOutputModeModal', () => () => null);
jest.mock('../PDFOutputModeModal', () => () => null);
jest.mock('@pacs-ai/ui/src/components/SelectSeriesModal', () => () => null);

const menuModel = (name: string, overrides = {}) => ({
  modelId: `id-${name}`,
  registrationId: `reg-${name}`,
  containerId: `container-${name}`,
  containerName: name,
  modelName: name,
  version: '1.0.0',
  outputMode: 'HTML',
  supportedDicomModalities: ['XA'],
  supportedAdditionalMetadata: [],
  ...overrides,
});
const execution = (name: string, status: string) => ({
  id: `execution-${name}`,
  modelName: name,
  modelVersion: '1.0.0',
  modality: 'XA',
  status,
  skipReason: null,
  error: null,
  queuedAt: null,
  startedAt: null,
  completedAt: null,
  updatedAt: '2026-11-10T10:00:30Z',
});
const conflict = () => new ViewerResultsRequestError('active', 409, 'RUN_ALREADY_ACTIVE');

describe('AI menu rows', () => {
  let renderer: RenderResult | null = null;
  let refresh: jest.SpyInstance;
  const showAlert = jest.fn();
  const wake = inferenceRepository.WakeInferenceModel as jest.Mock;
  const getModels = inferenceRepository.GetInferenceAvailableModels as jest.Mock;
  const results = {
    loadLatestResults: jest.fn(),
    loadReport: jest.fn(),
    runModel: jest.fn(),
    loadRunStatus: jest.fn(),
  };

  const all = (selector: string) =>
    Array.from(document.body.querySelectorAll<HTMLElement>(selector));
  const row = (name: string) =>
    all('[data-model]').find(node => node.dataset.model?.startsWith(`${name} `))!;
  const inRow = (name: string, selector: string) =>
    row(name).querySelector<HTMLButtonElement & HTMLInputElement>(selector)!;
  const flush = () =>
    act(async () => {
      for (let i = 0; i < 60; i++) {
        await Promise.resolve();
      }
    });
  const advance = async (ms: number) => {
    act(() => {
      jest.advanceTimersByTime(ms);
    });
    await flush();
  };
  const click = async (node: Element) => {
    act(() => {
      fireEvent.click(node);
    });
    await flush();
  };
  const toggleMenu = () => click(all('[data-tour-id="ai-model-button"]')[0]);

  const mount = async (models: unknown[]) => {
    renderer = render(
      <AlertContext.Provider value={showAlert as never}>
        <ViewerModelResultsProvider
          studyInstanceUID={STUDY_UID}
          servicesManager={{ services: {} } as never}
          repository={results as never}
        >
          <AIModelButton
            servicesManager={{}}
            inferenceAvailableModels={models as never}
          />
        </ViewerModelResultsProvider>
      </AlertContext.Provider>
    );
    await flush();
  };
  const serverComputes = (...executions: ReturnType<typeof execution>[]) => {
    const run = processingRun({
      expectedModels: executions.length,
      modelExecutions: executions as never,
    });
    const { id, modelExecutions, createdAt, ...summary } = run;
    void modelExecutions;
    void createdAt;
    mockProcessing.loadWorklistStudyStatuses.mockResolvedValue({
      summaries: [{ ...summary, runId: id, lifecycle: 'PROCESSING' }],
    });
    mockProcessing.loadProcessingRunDetail.mockResolvedValue(run);
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    window.localStorage.clear();
    resetWakingModels();
    mockAutoRun.studyUID = null;
    getModels.mockResolvedValue({ data: [] });
    refresh = jest.spyOn(pacsAiModelsService, 'refreshAvailableModels').mockResolvedValue([]);
    wake.mockResolvedValue({ data: { state: 'waking' } });
    mockProcessing.loadWorklistStudyStatuses.mockResolvedValue({ summaries: [] });
    results.loadLatestResults.mockResolvedValue([]);
    results.loadRunStatus.mockResolvedValue({ phase: 'QUEUED', outcome: null, executions: [] });
    results.runModel.mockImplementation(async ({ modelRef }) => ({
      runId: `run-${modelRef}`,
      executionId: `execution-${modelRef}`,
      modelName: modelRef.replace('container-', ''),
      modelVersion: '1.0.0',
    }));
  });

  afterEach(() => {
    renderer?.unmount();
    renderer = null;
    refresh.mockRestore();
    jest.useRealTimers();
  });

  test('harm a: a model this tab is waking cannot be woken or ticked again', async () => {
    getModels.mockResolvedValue({ data: [menuModel('Sleepy', { state: 'sleeping' })] });
    await mount([]);
    await toggleMenu();
    await click(inRow('Sleepy', '[data-testid="ai-menu-wake"]'));
    expect(wake).toHaveBeenCalledTimes(1);

    await toggleMenu();
    await click(inRow('Sleepy', '[data-testid="ai-menu-wake"]'));
    expect(wake).toHaveBeenCalledTimes(1);
    expect(inRow('Sleepy', '[data-testid="ai-menu-wake"]').disabled).toBe(true);
    expect(inRow('Sleepy', 'input[type="checkbox"]').disabled).toBe(true);
    expect(inRow('Sleepy', '[role="status"]').textContent).toBe('AIMenuWaking');
    // One row on the card, not one per click.
    expect(all('[data-testid="running-jobs-row"]')).toHaveLength(1);

    // Up: the same open menu offers it.
    refresh.mockResolvedValue([menuModel('Sleepy')] as never);
    await advance(5_000);
    expect(all('[data-testid="ai-menu-waking"]')).toHaveLength(0);
  });

  test('harm a: a failed wake gives the Wake button back', async () => {
    getModels.mockResolvedValue({ data: [menuModel('Sleepy', { state: 'sleeping' })] });
    wake.mockRejectedValue({ errorCode: 'MODEL_WAKE_NO_GPU_CAPACITY' });
    await mount([]);
    await toggleMenu();
    await click(inRow('Sleepy', '[data-testid="ai-menu-wake"]'));
    expect(showAlert).toHaveBeenCalledWith('AIMenuWakeNoGpu', 'error');
    await toggleMenu();
    expect(inRow('Sleepy', '[data-testid="ai-menu-wake"]').disabled).toBe(false);
  });

  test('harm b: models the automatic run computes are not listed under "To run"', async () => {
    serverComputes(execution('Computing', 'running'), execution('Next', 'queued'));
    await mount([menuModel('Computing'), menuModel('Next'), menuModel('Free')]);
    await toggleMenu();
    expect(all('[data-testid="ai-menu-runnable"]').map(node => node.dataset.model)).toEqual([
      'Free (1.0.0-HTML)',
    ]);
    expect(
      all('[data-testid="ai-menu-running-row"]').map(node => [
        node.dataset.state,
        node.querySelector('[role="status"]')!.textContent,
      ])
    ).toEqual([
      ['running', 'ViewerRunInProgress'],
      ['queued', 'RunningJobsStateQueued'],
    ]);
    expect(all('[data-testid="ai-menu-running-count"]')[0].textContent).toBe('2');
  });

  test('the rows follow the automatic run: done offers the result, failed says so', async () => {
    serverComputes(execution('Works', 'running'), execution('Breaks', 'running'));
    await mount([menuModel('Works'), menuModel('Breaks')]);
    await toggleMenu();
    serverComputes(execution('Works', 'completed'), execution('Breaks', 'failed'));
    results.loadLatestResults.mockResolvedValue([
      viewerResult({
        modelName: 'Works',
        containerId: 'container-Works',
        artifactModelId: null,
        executionId: 'execution-Works',
      }),
    ]);
    await advance(5_000);
    expect(row('Works').dataset.state).toBe('done');
    expect(row('Works').textContent).toContain('ViewerViewResult');
    expect(row('Breaks').dataset.state).toBe('failed');
    expect(inRow('Breaks', '[data-testid="ai-menu-last-run-failed"]')).not.toBeNull();
    expect(inRow('Breaks', 'input[type="checkbox"]').disabled).toBe(false);
  });

  test('a run that starts after the viewer opened is found when the menu opens', async () => {
    await mount([menuModel('Late')]);
    serverComputes(execution('Late', 'running'));
    await toggleMenu();
    expect(row('Late').dataset.state).toBe('running');
  });

  test('harm c: a 409 on one ticked model does not stop the others', async () => {
    results.runModel.mockRejectedValueOnce(conflict());
    await mount([menuModel('Active'), menuModel('Second'), menuModel('Third')]);
    await toggleMenu();
    await click(all('[data-testid="ai-menu-select-all"]')[0]);
    await click(all('[data-testid="ai-menu-run-selected"]')[0]);

    expect(results.runModel.mock.calls.map(([request]) => request.modelRef)).toEqual([
      'container-Active',
      'container-Second',
      'container-Third',
    ]);
    // The menu stays open on the row that was already running.
    expect(['Active', 'Second', 'Third'].map(name => row(name).dataset.state)).toEqual([
      'running',
      'queued',
      'queued',
    ]);
    expect(showAlert).not.toHaveBeenCalled();
  });

  test('another refusal is reported once, keeps its tick, and does not stop the others', async () => {
    results.runModel
      .mockRejectedValueOnce(new ViewerResultsRequestError('x', 500, null, 'no room'))
      .mockRejectedValueOnce(new ViewerResultsRequestError('x', 500, null, 'no room'));
    await mount([menuModel('One'), menuModel('Two'), menuModel('Three')]);
    await toggleMenu();
    await click(all('[data-testid="ai-menu-select-all"]')[0]);
    await click(all('[data-testid="ai-menu-run-selected"]')[0]);
    expect(results.runModel).toHaveBeenCalledTimes(3);
    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(inRow('One', 'input[type="checkbox"]').checked).toBe(true);
    expect(row('Three').dataset.state).toBe('queued');
  });

  test('"Analyse with AI" raises no error for a model the server already computes', async () => {
    mockAutoRun.studyUID = STUDY_UID;
    results.runModel.mockRejectedValue(conflict());
    await mount([menuModel('Computing')]);
    await flush();
    expect(results.runModel).toHaveBeenCalledTimes(1);
    expect(showAlert).toHaveBeenCalledTimes(1);
    expect(showAlert).toHaveBeenCalledWith('AutoRunStarted', 'info');
  });

  test('a poll that brings nothing new does not render the rows again', async () => {
    await mount([menuModel('Ran'), menuModel('Idle')]);
    await toggleMenu();
    await click(inRow('Ran', 'input[type="checkbox"]'));
    await click(all('[data-testid="ai-menu-run-selected"]')[0]);
    await toggleMenu();
    await advance(10_000);

    // Texts only the rows ask for.
    const rowRenders = () =>
      mockT.mock.calls.filter(([key]) => ['AIMenuSeries', 'RunningJobsStateQueued'].includes(key))
        .length;
    // The card shows the queued text too: leave it out by closing it.
    await click(all('[data-testid="running-jobs-close"]')[0]);
    const polls = results.loadRunStatus.mock.calls.length;
    const before = rowRenders();
    expect(before).toBeGreaterThan(0);
    await advance(10_000);
    await advance(10_000);
    expect(results.loadRunStatus.mock.calls.length).toBe(polls + 2);
    expect(rowRenders()).toBe(before);

    results.loadRunStatus.mockResolvedValue({ phase: 'PROCESSING', outcome: null, executions: [] });
    await advance(10_000);
    expect(row('Ran').dataset.state).toBe('running');
  });
});
