import React from 'react';
import type { ExamCoverage } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import { act, fireEvent, render, type RenderResult } from '@testing-library/react';
import AIModelButton from './AIModelButton';
import inferenceRepository from '@pacs-ai/extension-core/src/api/inferenceRepository';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import { pacsAiModelsService } from '@pacs-ai/extension-core/src/services/PacsAiModelsService';
import useAvailableModels from '@pacs-ai/extension-core/src/hooks/useAvailableModels';
import { pacsAiStudyContextService } from '@pacs-ai/extension-core/src/services/PacsAiStudyContextService';
import { clearAuthenticatedSession } from '@pacs-ai/extension-core/src/utils/authenticatedSession';
import { ViewerModelResultsProvider } from '../viewerResults/ViewerModelResultsProvider';
import { ViewerResultsRequestError } from '../viewerResults/viewerResultsRepository';
import { processingRun, STUDY_UID, viewerResult } from '../runningJobs/testSupport';
import { resetWakingModels } from '../runningJobs/wakingModelsStore';
import { describeModelRow } from './modelRow';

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
const mockStudyContext: { selectedModalities: Record<string, unknown> } = {
  selectedModalities: {},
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
const mockDrawer = jest.fn();
jest.mock('../viewerResults/ViewerModelResultDrawer', () => (props: unknown) => {
  mockDrawer(props);
  return null;
});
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
const exam = (studyInstanceUID: string, description: string) => ({
  modality: 'XA',
  studies: [{ studyInstanceUID, date: '2026-11-20', description }],
});
const deferred = () => {
  let resolve: (value?: unknown) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
};
const conflict = () => new ViewerResultsRequestError('active', 409, 'RUN_ALREADY_ACTIVE');

describe('AI menu rows', () => {
  let renderer: RenderResult | null = null;
  // What api-pacs answers: the running models, and all of them with their power.
  let running: unknown[] = [];
  let listed: unknown[] = [];
  const showAlert = jest.fn();
  const wake = inferenceRepository.WakeInferenceModel as jest.Mock;
  const getModels = inferenceRepository.GetInferenceAvailableModels as jest.Mock;
  const results = {
    loadLatestResults: jest.fn(),
    loadReport: jest.fn(),
    runModel: jest.fn(),
    loadRunStatus: jest.fn(),
    findModelRuns: jest.fn(),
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

  // The menu as the toolbar mounts it, on the real list of models.
  function Menu() {
    const { inferenceAvailableModels, fetchingAvailableModels } = useAvailableModels();
    return (
      <AIModelButton
        servicesManager={{}}
        inferenceAvailableModels={inferenceAvailableModels}
        loading={fetchingAvailableModels}
      />
    );
  }

  // As the viewer layout does: the models load once everything has mounted.
  function Layout({ children }: { children: React.ReactNode }) {
    React.useEffect(() => {
      void pacsAiModelsService.loadAvailableModels();
    }, []);
    return <>{children}</>;
  }

  const mount = async (models: unknown[]) => {
    running = models;
    renderer = render(
      <AlertContext.Provider value={showAlert as never}>
        <ViewerModelResultsProvider
          studyInstanceUID={STUDY_UID}
          servicesManager={{ services: {} } as never}
          repository={results as never}
        >
          <Layout>
            <Menu />
          </Layout>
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
    running = [];
    listed = [];
    getModels.mockImplementation(async (params?: { includeSleeping?: boolean }) => ({
      data: params?.includeSleeping ? listed : running,
    }));
    pacsAiModelsService.reset();
    mockStudyContext.selectedModalities = { XA: exam(STUDY_UID, 'CORO') };
    pacsAiStudyContextService.reset();
    results.findModelRuns.mockResolvedValue(new Map());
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
    jest.useRealTimers();
  });

  test('harm a: a model this tab is waking cannot be woken or ticked again', async () => {
    listed = [menuModel('Sleepy', { state: 'sleeping' })];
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
    running = [menuModel('Sleepy')];
    listed = [menuModel('Sleepy', { state: 'running' })];
    await advance(5_000);
    expect(row('Sleepy').dataset.state).toBe('runnable');
    expect(inRow('Sleepy', 'input[type="checkbox"]').disabled).toBe(false);
    expect(inRow('Sleepy', '[data-testid="ai-menu-choose-series"]')).not.toBeNull();
    expect(all('[data-testid="running-jobs-row"]')).toHaveLength(0);
  });

  test('harm a: a failed wake gives the Wake button back', async () => {
    listed = [menuModel('Sleepy', { state: 'sleeping' })];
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
      ['running', 'RunStatus:running'],
      ['queued', 'RunStatus:queued'],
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
    await advance(1_000);
    expect(row('Works').textContent).toContain('ViewerViewResult');
    expect(row('Breaks').dataset.state).toBe('failed');
    expect(inRow('Breaks', '[data-testid="ai-menu-last-run-failed"]')).not.toBeNull();
    expect(inRow('Breaks', 'input[type="checkbox"]').disabled).toBe(false);
  });

  // Two exams are open: the menu shows one chip per exam, with the count of its results.
  const twoExams = () => {
    mockStudyContext.selectedModalities = {
      XA: exam(STUDY_UID, 'CORO'),
      XA2: exam('4.5.6', 'AUTRE'),
    };
    pacsAiStudyContextService.setSelectedModalities({
      XA: { modality: 'XA', displaySets: [], ...exam(STUDY_UID, 'CORO') },
      XA2: { modality: 'XA', displaySets: [], ...exam('4.5.6', 'AUTRE') },
    } as never);
  };

  test('a provisional result is marked on its row and counted apart on the exam chip', async () => {
    const latest = (name: string, examCoverage?: ExamCoverage) =>
      viewerResult({
        modelName: name,
        containerId: `container-${name}`,
        artifactModelId: null,
        runId: `run-${name}`,
        executionId: `execution-${name}`,
        ...(examCoverage ? { examCoverage } : {}),
      });
    twoExams();
    results.loadLatestResults.mockImplementation(async (uid: string) =>
      uid === STUDY_UID
        ? [
            latest('Early', {
              kind: 'partial',
              seriesRead: 4,
              seriesAnnounced: 6,
              reason: 'early',
            }),
            latest('Whole', {
              kind: 'whole',
              seriesRead: 6,
              seriesAnnounced: 6,
              reason: 'complete_exam',
            }),
            latest('Before'),
          ]
        : []
    );
    await mount([menuModel('Early'), menuModel('Whole'), menuModel('Before')]);
    await toggleMenu();

    // Not the green tick of a final result, and the reason in words.
    expect(inRow('Early', '[data-testid="ai-model-provisional-mark"]').getAttribute('stroke')).toBe(
      '#F5B942'
    );
    expect(inRow('Early', '[data-testid="ai-model-provisional"]').textContent).toBe(
      'ViewerProvisionalExamSeries'
    );
    for (const name of ['Whole', 'Before']) {
      expect(inRow(name, '[data-testid="ai-model-provisional-mark"]')).toBeNull();
      expect(inRow(name, 'svg[stroke="#7FD48B"]')).not.toBeNull();
      expect(inRow(name, '[data-testid="ai-model-provisional"]')).toBeNull();
    }
    // The exam chip: two results, and one provisional result that is not one of them.
    expect(all('[data-testid="ai-menu-exam-chip-results"]').map(node => node.textContent)).toEqual([
      '✓2',
    ]);
    expect(
      all('[data-testid="ai-menu-exam-chip-provisional"]').map(node => node.textContent)
    ).toEqual(['~1']);
    // The header of the menu counts them apart too.
    expect(all('[data-testid="ai-menu-summary"]').map(node => node.textContent)).toEqual([
      'AIMenuExamsOpen · AIMenuResultsCount · ViewerProvisional (1)',
    ]);
    // Two results, not three.
    const counted = (mockT.mock.calls as unknown[][])
      .filter(([key]) => key === 'AIMenuResultsCount')
      .map(([, options]) => (options as { count: number }).count);
    expect(new Set(counted)).toEqual(new Set([2]));
  });

  test('an exam whose results are all provisional has no green count on its chip', async () => {
    twoExams();
    results.loadLatestResults.mockImplementation(async (uid: string) =>
      uid === STUDY_UID
        ? [
            viewerResult({
              modelName: 'Early',
              containerId: 'container-Early',
              artifactModelId: null,
              examCoverage: {
                kind: 'partial',
                seriesRead: null,
                seriesAnnounced: null,
                reason: 'unknown',
              },
            }),
          ]
        : []
    );
    await mount([menuModel('Early')]);
    await toggleMenu();

    expect(all('[data-testid="ai-menu-exam-chip-results"]')).toHaveLength(0);
    expect(
      all('[data-testid="ai-menu-exam-chip-provisional"]').map(node => node.textContent)
    ).toEqual(['~1']);
    // No "0 results" beside it.
    expect(all('[data-testid="ai-menu-summary"]').map(node => node.textContent)).toEqual([
      'AIMenuExamsOpen · ViewerProvisional (1)',
    ]);
    expect(inRow('Early', '[data-testid="ai-model-provisional"]').textContent).toBe(
      'ViewerProvisionalExam'
    );
  });

  test('a model with a result per procedure phase has one line per phase and counts once', async () => {
    const diagnostic = viewerResult({
      modelName: 'Reads',
      containerId: 'container-Reads',
      artifactModelId: null,
      executionId: 'execution-Reads',
      studyServiceJobId: 'job-diagnostic',
      runPhase: 'diagnostic',
    });
    const postPci = {
      ...diagnostic,
      runId: null,
      executionId: null,
      studyServiceJobId: 'job-post-pci',
      runPhase: 'post_pci',
    };
    const other = viewerResult({
      modelName: 'Scores',
      containerId: 'container-Scores',
      artifactModelId: null,
      executionId: 'execution-Scores',
    });
    results.loadLatestResults.mockResolvedValue([
      { ...diagnostic, phaseResults: [postPci] },
      other,
    ]);
    await mount([menuModel('Reads'), menuModel('Scores')]);
    await toggleMenu();

    const lines = Array.from(row('Reads').querySelectorAll('[data-testid="ai-model-phase-line"]'));
    expect(lines.map(line => line.getAttribute('data-phase'))).toEqual(['diagnostic', 'post_pci']);
    expect(
      row('Reads').querySelectorAll('[data-testid="ai-model-phase-less-reliable"]')
    ).toHaveLength(1);
    // A model with one result is drawn as before.
    expect(row('Scores').querySelectorAll('[data-testid="ai-model-phase-line"]')).toHaveLength(0);
    expect(row('Scores').querySelectorAll('[data-testid="ai-model-phase-tag"]')).toHaveLength(0);
    // Two models have a result: the phases of one are not counted.
    const counts = (mockT.mock.calls as unknown[][])
      .filter(([key]) => key === 'AIMenuResultsCount')
      .map(([, options]) => (options as unknown as { count: number }).count);
    expect(new Set(counts)).toEqual(new Set([2]));
    expect(all('[data-testid="ai-model-previous-result"]')).toHaveLength(2);

    expect(lines.map(line => line.querySelector('button')?.getAttribute('aria-label'))).toEqual([
      'ViewerViewResult · ViewerPhaseDiagnostic',
      'ViewerViewResult · ViewerPhasePostPci · ViewerPhaseLessReliable',
    ]);
    const opened = () => mockDrawer.mock.calls.at(-1)?.[0].result.studyServiceJobId;
    await click(lines[1].querySelector('button')!);
    expect(opened()).toBe('job-post-pci');
    expect(
      mockDrawer.mock.calls.at(-1)?.[0].phases.map((tab: { phase: string }) => tab.phase)
    ).toEqual(['diagnostic', 'post_pci']);
    // The runs offered with it are its own.
    expect(
      mockDrawer.mock.calls
        .at(-1)?.[0]
        .runs.map((run: { studyServiceJobId: string }) => run.studyServiceJobId)
    ).toEqual(['job-post-pci']);

    await toggleMenu();
    await click(row('Reads').querySelector('[data-testid="ai-model-phase-line"] button')!);
    expect(opened()).toBe('job-diagnostic');
  });

  test('a post-PCI result without a diagnostic one has its own line; the model stays to run', async () => {
    const postPci = viewerResult({
      modelName: 'Reads',
      containerId: 'container-Reads',
      artifactModelId: null,
      runId: null,
      executionId: null,
      studyServiceJobId: 'job-post-pci',
      runPhase: 'post_pci',
    });
    const byPhase = jest.fn().mockResolvedValue({ results: [], phaseOnly: [postPci] });
    (results as Record<string, unknown>).loadLatestResultsByPhase = byPhase;
    try {
      await mount([menuModel('Reads')]);
      await toggleMenu();

      // No result of the model: it is offered to run, and no result is counted.
      expect(row('Reads').dataset.testid).toBe('ai-menu-runnable');
      expect(all('[data-testid="ai-model-previous-result"]')).toHaveLength(0);
      const counts = (mockT.mock.calls as unknown[][])
        .filter(([key]) => key === 'AIMenuResultsCount')
        .map(([, options]) => (options as unknown as { count: number }).count);
      expect(new Set(counts)).toEqual(new Set([0]));

      const [line] = all('[data-testid="ai-model-phase-only-result"]');
      expect(line.dataset.model).toBe('Reads');
      expect(
        line.querySelector('[data-testid="ai-model-phase-line"]')?.getAttribute('data-phase')
      ).toBe('post_pci');
      expect(line.querySelector('[data-testid="ai-model-phase-tag"]')?.textContent).toBe(
        'ViewerPhasePostPci'
      );
      // Read aloud: the model, the phase, and that it is less reliable.
      expect(line.querySelector('button')?.getAttribute('aria-label')).toBe(
        'ViewerViewResult · Reads · ViewerPhasePostPci · ViewerPhaseLessReliable'
      );
      expect(line.querySelectorAll('[data-testid="ai-model-phase-less-reliable"]')).toHaveLength(1);

      await click(line.querySelector('button')!);
      const drawer = mockDrawer.mock.calls.at(-1)?.[0];
      expect(drawer.result.studyServiceJobId).toBe('job-post-pci');
      expect(drawer.phases.map((tab: { phase: string }) => tab.phase)).toEqual(['post_pci']);
      expect(
        drawer.runs.map((run: { studyServiceJobId: string }) => run.studyServiceJobId)
      ).toEqual(['job-post-pci']);
    } finally {
      delete (results as Record<string, unknown>).loadLatestResultsByPhase;
    }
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
      mockT.mock.calls.filter(([key]) => ['AIMenuSeries', 'RunStatus:queued'].includes(key)).length;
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

  // Ticks a model and presses Run.
  const runModel = async (name: string) => {
    await click(inRow(name, 'input[type="checkbox"]'));
    await click(all('[data-testid="ai-menu-run-selected"]')[0]);
  };

  test('a wake is over only when the model runs again, not when an old list says so', async () => {
    // It ran when the viewer opened, and has gone to sleep since.
    listed = [menuModel('Sleepy', { state: 'sleeping' })];
    await mount([menuModel('Sleepy')]);
    await toggleMenu();
    await runModel('Sleepy');
    running = [];
    await advance(5_000);
    await advance(5_000);
    expect(results.runModel).not.toHaveBeenCalled();
    await toggleMenu();
    expect(row('Sleepy').dataset.state).toBe('waking');

    listed = [menuModel('Sleepy', { state: 'running', power: 'waking' })];
    await advance(5_000);
    expect(results.runModel).not.toHaveBeenCalled();
    listed = [menuModel('Sleepy', { state: 'running', power: 'running' })];
    await advance(5_000);
    expect(results.runModel).toHaveBeenCalledTimes(1);
    expect(row('Sleepy').dataset.state).toBe('queued');
  });

  test('a list asked for before the wake ended does not put the model back to sleep', async () => {
    listed = [menuModel('Sleepy', { state: 'sleeping' })];
    await mount([]);
    await toggleMenu();
    await click(inRow('Sleepy', '[data-testid="ai-menu-wake"]'));
    const old = deferred();
    getModels.mockImplementation(async (params?: { includeSleeping?: boolean }) =>
      params?.includeSleeping ? old.promise : { data: running }
    );
    await toggleMenu();
    running = [menuModel('Sleepy')];
    await advance(5_000);
    getModels.mockImplementation(async () => ({
      data: [menuModel('Sleepy', { state: 'running' })],
    }));
    old.resolve({ data: [menuModel('Sleepy', { state: 'sleeping' })] });
    await flush();
    await advance(5_000);
    expect(row('Sleepy').dataset.state).toBe('runnable');
  });

  test('a woken model stays waking until its run is accepted', async () => {
    listed = [menuModel('Sleepy', { state: 'sleeping' })];
    const accepted = deferred();
    results.runModel.mockReturnValue(accepted.promise);
    await mount([]);
    await toggleMenu();
    await runModel('Sleepy');
    running = [menuModel('Sleepy')];
    listed = [menuModel('Sleepy', { state: 'running' })];
    await advance(5_000);
    await toggleMenu();
    expect(results.runModel).toHaveBeenCalledTimes(1);
    expect(row('Sleepy').dataset.state).toBe('waking');
    accepted.resolve({ runId: 'run-1', executionId: 'execution-1', modelName: 'Sleepy' });
    await flush();
    expect(row('Sleepy').dataset.state).toBe('queued');
  });

  test('signing out ends a wake: its run is not sent', async () => {
    listed = [menuModel('Sleepy', { state: 'sleeping' })];
    await mount([]);
    await toggleMenu();
    await runModel('Sleepy');
    await act(async () => clearAuthenticatedSession());
    running = [menuModel('Sleepy')];
    listed = [menuModel('Sleepy', { state: 'running' })];
    await advance(5_000);
    expect(results.runModel).not.toHaveBeenCalled();
    expect(all('[data-testid="running-jobs-row"]')).toHaveLength(0);
  });

  test('a list that cannot be read keeps the sleeping models', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    listed = [menuModel('Sleepy', { state: 'sleeping' })];
    await mount([menuModel('Free')]);
    await toggleMenu();
    getModels.mockRejectedValue(new Error('offline'));
    await toggleMenu();
    await toggleMenu();
    expect(row('Sleepy').dataset.state).toBe('sleeping');
    warn.mockRestore();
  });

  test('the power api-pacs reports decides the row, whatever the older state says', async () => {
    const names = ['Asleep', 'Waking', 'Stopping', 'Broken', 'Up'];
    listed = [
      menuModel('Asleep', { state: 'sleeping', power: 'sleeping' }),
      menuModel('Waking', { state: 'running', power: 'waking' }),
      menuModel('Stopping', { state: 'running', power: 'idle_stopping' }),
      menuModel('Broken', { state: 'sleeping', power: 'unavailable' }),
      menuModel('Up', { state: 'running', power: 'running' }),
    ];
    await mount(names.map(name => menuModel(name)));
    await toggleMenu();
    expect(names.map(name => row(name).dataset.state)).toEqual([
      'sleeping',
      'waking',
      'idle_stopping',
      'unavailable',
      'runnable',
    ]);
    const canTick = (name: string) => !inRow(name, 'input[type="checkbox"]').disabled;
    expect(names.filter(canTick)).toEqual(['Asleep', 'Up']);
    expect(
      names.filter(name => inRow(name, '[data-testid="ai-menu-wake"]')?.disabled === false)
    ).toEqual(['Asleep']);
    expect(row('Stopping').textContent).toContain('AIMenuGoingToSleep');
    expect(row('Broken').textContent).toContain('AIMenuUnavailable');

    // The next look follows the backend.
    listed = [menuModel('Waking', { state: 'running', power: 'running' })];
    await toggleMenu();
    await toggleMenu();
    expect(row('Waking').dataset.state).toBe('runnable');
  });

  test.each([
    ['MODEL_GOING_TO_SLEEP', 'idle_stopping', 'AIMenuWakeGoingToSleep'],
    ['INFERENCE_MODEL_UNAVAILABLE', 'unavailable', 'AIMenuWakeUnavailable'],
    ['MODEL_WAKE_NO_GPU_CAPACITY', 'sleeping', 'AIMenuWakeNoGpu'],
    ['MODEL_WAKE_RATE_LIMITED', 'sleeping', 'AIMenuWakeRateLimited'],
    ['INFERENCE_UPGRADE_CONFLICT', 'sleeping', 'from api-pacs'],
  ])('a wake refused with %s leaves the row %s and the others run', async (code, power, text) => {
    listed = [menuModel('Sleepy', { state: 'sleeping', power: 'sleeping' })];
    wake.mockImplementation(async () => {
      listed = [menuModel('Sleepy', { state: 'sleeping', power })];
      return Promise.reject({ errorCode: code, message: 'from api-pacs' });
    });
    await mount([menuModel('Free')]);
    await toggleMenu();
    await click(all('[data-testid="ai-menu-select-all"]')[0]);
    await click(all('[data-testid="ai-menu-run-selected"]')[0]);
    expect(showAlert.mock.calls).toEqual([[text, 'error']]);
    expect(results.runModel).toHaveBeenCalledTimes(1);
    await toggleMenu();
    expect(row('Sleepy').dataset.state).toBe(power);
    expect(row('Free').dataset.state).toBe('queued');
  });

  test('a model that fails to start gives up at once, not after the time limit', async () => {
    listed = [menuModel('Sleepy', { state: 'sleeping', power: 'sleeping' })];
    await mount([]);
    await toggleMenu();
    await click(inRow('Sleepy', '[data-testid="ai-menu-wake"]'));
    listed = [menuModel('Sleepy', { state: 'sleeping', power: 'unavailable' })];
    await advance(5_000);
    expect(showAlert.mock.calls).toEqual([['AIMenuWakeFailed', 'error']]);
    await toggleMenu();
    expect(row('Sleepy').dataset.state).toBe('unavailable');
  });

  test('a run that was already active is followed to its end, also when it fails', async () => {
    results.runModel.mockRejectedValue(conflict());
    results.findModelRuns.mockResolvedValue(
      new Map([['Active', { runId: 'auto-9', executionId: 'execution-Active' }]])
    );
    results.loadRunStatus.mockResolvedValue({
      phase: 'PROCESSING',
      outcome: null,
      executions: [
        { executionId: 'execution-Other', status: 'failed' },
        { executionId: 'execution-Active', status: 'running' },
      ],
    });
    await mount([menuModel('Active')]);
    await toggleMenu();
    await runModel('Active');
    await advance(10_000);
    expect(row('Active').dataset.state).toBe('running');
    expect(results.loadRunStatus).toHaveBeenCalledWith('auto-9');

    results.loadRunStatus.mockResolvedValue({
      phase: 'PROCESSING',
      outcome: null,
      executions: [
        { executionId: 'execution-Active', status: 'failed', completedAt: '2026-11-10T10:02:00Z' },
      ],
    });
    await advance(10_000);
    expect(row('Active').dataset.state).toBe('failed');
    // Its run was looked up once.
    expect(results.findModelRuns).toHaveBeenCalledTimes(1);
  });

  test('"Analyse with AI" wakes the sleeping models although the viewer is still loading its own', async () => {
    mockAutoRun.studyUID = STUDY_UID;
    listed = [menuModel('Sleepy', { state: 'sleeping' }), menuModel('Up', { state: 'running' })];
    await mount([menuModel('Up')]);
    await flush();
    expect(wake.mock.calls).toEqual([['reg-Sleepy']]);
    expect(results.runModel).toHaveBeenCalledTimes(1);
  });

  test('several models adopted from one run cost one request each time', async () => {
    const names = ['One', 'Two', 'Three'];
    results.runModel.mockRejectedValue(conflict());
    results.loadRunStatus.mockResolvedValue({
      phase: 'PROCESSING',
      outcome: null,
      executions: names.map(name => ({ executionId: `execution-${name}`, status: 'running' })),
    });
    await mount(names.map(name => menuModel(name)));
    await toggleMenu();
    await click(all('[data-testid="ai-menu-select-all"]')[0]);
    await click(all('[data-testid="ai-menu-run-selected"]')[0]);

    // Not listed yet: one look for the study.
    await advance(10_000);
    expect(results.findModelRuns.mock.calls).toEqual([[STUDY_UID, names]]);
    results.findModelRuns.mockResolvedValue(
      new Map(names.map(name => [name, { runId: 'auto-9', executionId: `execution-${name}` }]))
    );
    await advance(10_000);
    expect(results.findModelRuns).toHaveBeenCalledTimes(2);
    expect(results.loadRunStatus.mock.calls).toEqual([['auto-9']]);
    expect(names.map(name => row(name).dataset.state)).toEqual(names.map(() => 'running'));

    // Each model still ends on its own.
    results.loadRunStatus.mockResolvedValue({
      phase: 'PROCESSING',
      outcome: null,
      executions: names.map(name => ({
        executionId: `execution-${name}`,
        status: name === 'Two' ? 'failed' : 'running',
      })),
    });
    await advance(10_000);
    expect(results.loadRunStatus).toHaveBeenCalledTimes(2);
    expect(names.map(name => row(name).dataset.state)).toEqual(['running', 'failed', 'running']);
  });

  test('every open exam shows the runs the server computes for it', async () => {
    mockStudyContext.selectedModalities = {
      XA: exam(STUDY_UID, 'CORO'),
      XA2: exam('4.5.6', 'AUTRE'),
    };
    pacsAiStudyContextService.setSelectedModalities({
      XA: { modality: 'XA', displaySets: [], ...exam(STUDY_UID, 'CORO') },
      XA2: { modality: 'XA', displaySets: [], ...exam('4.5.6', 'AUTRE') },
    } as never);
    serverComputes(execution('Computing', 'running'));
    const detail = await mockProcessing.loadProcessingRunDetail();
    mockProcessing.loadProcessingRunDetail.mockResolvedValue({
      ...detail,
      studyInstanceUID: '4.5.6',
    });
    const { summaries } = await mockProcessing.loadWorklistStudyStatuses();
    mockProcessing.loadWorklistStudyStatuses.mockImplementation(
      async ({ studyInstanceUIDs }: { studyInstanceUIDs: string[] }) => ({
        summaries: summaries
          .map((item: object) => ({ ...item, studyInstanceUID: '4.5.6' }))
          .filter(() => studyInstanceUIDs.includes('4.5.6')),
      })
    );
    await mount([menuModel('Computing')]);
    await toggleMenu();
    const chip = all('button').find(node => node.textContent?.includes('AUTRE'))!;
    await click(chip);
    expect(row('Computing').dataset.state).toBe('running');
  });

  test('a finished model says its result is on its way, then offers it', async () => {
    serverComputes(execution('Works', 'running'));
    await mount([menuModel('Works')]);
    await toggleMenu();
    serverComputes(execution('Works', 'completed'));
    await advance(5_000);
    expect(row('Works').dataset.state).toBe('done');
    expect(inRow('Works', '[data-testid="ai-menu-result-pending"]')).not.toBeNull();
    // The first look finds nothing yet.
    await advance(1_000);
    results.loadLatestResults.mockResolvedValue([
      viewerResult({
        modelName: 'Works',
        containerId: 'container-Works',
        artifactModelId: null,
        executionId: 'execution-Works',
      }),
    ]);
    await advance(4_000);
    expect(row('Works').textContent).toContain('ViewerViewResult');
    expect(inRow('Works', '[data-testid="ai-menu-result-pending"]')).toBeNull();
  });

  test('running the ticks of one exam keeps those of the others', async () => {
    mockStudyContext.selectedModalities = {
      XA: exam(STUDY_UID, 'CORO'),
      XA2: exam('4.5.6', 'AUTRE'),
    };
    results.runModel.mockRejectedValue(new ViewerResultsRequestError('x', 500, null, 'no room'));
    await mount([menuModel('One')]);
    await toggleMenu();
    const chip = (text: string) =>
      all('button').find(
        node => node.textContent?.includes(text) && !node.dataset.testid?.includes('run')
      )!;
    await click(chip('AUTRE'));
    await click(inRow('One', 'input[type="checkbox"]'));
    await click(chip('CORO'));
    await runModel('One');
    await click(chip('AUTRE'));
    expect(inRow('One', 'input[type="checkbox"]').checked).toBe(true);
  });

  test('a refusal is still reported when a later model falls back to the series pop-up', async () => {
    results.runModel
      .mockRejectedValueOnce(new ViewerResultsRequestError('x', 500, null, 'no room'))
      .mockRejectedValueOnce(new ViewerResultsRequestError('x', 404));
    await mount([menuModel('One'), menuModel('Two')]);
    await toggleMenu();
    await click(all('[data-testid="ai-menu-select-all"]')[0]);
    await click(all('[data-testid="ai-menu-run-selected"]')[0]);
    expect(results.runModel).toHaveBeenCalledTimes(2);
    expect(showAlert.mock.calls).toEqual([['no room', 'error']]);
  });

  describe('which run counts', () => {
    const model = menuModel('Works');
    const ended = (outcome: string, endedAt: string) => ({
      run: { runId: 'mine', baselineCompletedAt: null },
      outcome,
      endedAt: Date.parse(endedAt),
      result: null,
    });
    const stateOf = ({
      end = null as unknown,
      stored = null as unknown,
      endedAt = null as string | null,
      status = 'completed',
      canViewResults = true,
    }) =>
      describeModelRow(model, STUDY_UID, {
        viewerResults: {
          canViewResults,
          getLatestResult: () => stored,
          getPendingRun: () => null,
          getLastRunEnd: () => end,
        } as never,
        waking: [],
        serverRuns: new Map([
          [
            STUDY_UID,
            {
              studyInstanceUID: STUDY_UID,
              runId: 'server',
              active: false,
              models: [
                {
                  executionId: 'e',
                  modelName: 'Works',
                  modelVersion: '1.0.0',
                  status,
                  endedAt,
                },
              ],
            },
          ],
        ]),
      }).state;

    test('of a viewer run and a server run, the one that ended last', () => {
      const end = ended('failed', '2026-11-10T10:00:00Z');
      expect(stateOf({ end, endedAt: '2026-11-10T10:05:00Z' })).toBe('done');
      expect(stateOf({ end, endedAt: '2026-11-10T09:00:00Z' })).toBe('failed');
    });

    test('a completion is not announced to a user who may not see results', () => {
      expect(stateOf({ endedAt: '2026-11-10T10:05:00Z', canViewResults: false })).toBe('runnable');
    });
  });

  test('a rerun that failed without a completion time still says so', async () => {
    results.loadLatestResults.mockResolvedValue([
      viewerResult({
        modelName: 'Works',
        containerId: 'container-Works',
        artifactModelId: null,
        executionId: 'execution-before',
        completedAt: '2026-11-10T09:00:00Z',
      }),
    ]);
    serverComputes(execution('Works', 'running'));
    await mount([menuModel('Works')]);
    await toggleMenu();
    expect(row('Works').dataset.state).toBe('running');
    // completedAt is null; updatedAt is after the stored result.
    serverComputes(execution('Works', 'failed'));
    await advance(5_000);
    expect(row('Works').dataset.state).toBe('failed');
    expect(row('Works').textContent).toContain('ViewerViewResult');
  });
});
