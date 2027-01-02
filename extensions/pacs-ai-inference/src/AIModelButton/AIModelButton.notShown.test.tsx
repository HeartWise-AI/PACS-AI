import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import AIModelButton from './AIModelButton';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import { ViewerModelResultsProvider } from '../viewerResults/ViewerModelResultsProvider';
import { createViewerResultsRepository } from '../viewerResults/viewerResultsRepository';
import { setPhasesSwitch } from '../viewerResults/procedurePhasesTestSupport';
import { processingRun } from '../runningJobs/testSupport';
import { publishServerRuns } from '../runningJobs/serverRunStore';

// The AI menu on the real provider and repository: only the HTTP answers are invented.

const STUDY = '1.2.826.0.1.3680043.8.498.1';
let mockLanguage = 'fr';
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      jest
        .requireActual('../viewerResults/procedurePhasesTestSupport')
        .mockLocaleText(mockLanguage, key, options),
    i18n: { language: mockLanguage },
  }),
}));
jest.mock('@pacs-ai/extension-core/src/api/dto', () => ({
  Error: { UNAUTHORIZED_ACCESS: 'UNAUTHORIZED_ACCESS' },
}));
jest.mock('@pacs-ai/extension-core/src/service/userService', () => ({ logoutUser: jest.fn() }));
jest.mock('@pacs-ai/extension-core/src/api/inferenceRepository', () => ({
  __esModule: true,
  default: {
    PredictInferenceModel: jest.fn(),
    GetInferenceAvailableModels: jest.fn(async () => ({ data: [] })),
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
jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => {
  const context = {
    selectedModalities: {
      XA: { modality: 'XA', studies: [{ studyInstanceUID: '1.2.826.0.1.3680043.8.498.1' }] },
    },
  };
  return { __esModule: true, default: () => context };
});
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
jest.mock('../runningJobs/ViewerRunningJobsIndicator', () => ({
  ViewerRunningJobsIndicator: () => null,
}));
jest.mock('../viewerResults/ViewerModelResultDrawer', () => () => null);
jest.mock('../JSONOutputModeModal', () => () => null);
jest.mock('../WebappOutputModeModal', () => () => null);
jest.mock('../HTMLOutputModeModal', () => () => null);
jest.mock('../PDFOutputModeModal', () => () => null);
jest.mock('@pacs-ai/ui/src/components/SelectSeriesModal', () => () => null);

const CTO = 'DeepCORO-CTO';
const reason = {
  fr: "DeepCORO-JEPA n'a signalé aucune occlusion chronique (CTO) sur cet examen.",
  en: 'DeepCORO-JEPA flagged no chronic total occlusion (CTO) on this exam.',
};
const notShown = (overrides = {}) => ({
  modelName: CTO,
  modality: 'angiogram',
  runPhase: 'diagnostic',
  jobId: 'job-1',
  kind: 'withheld',
  reasonCode: 'PREREQUISITE_NOT_MET',
  reason,
  createdAt: '2027-01-02T10:00:00Z',
  modelId: 'reg-cto',
  artifactModelId: 'cto',
  containerId: 'container-cto',
  ...overrides,
});
const result = (overrides = {}) => ({
  modelName: CTO,
  modelVersion: '1.0.0',
  modality: 'angiogram',
  containerId: 'container-cto',
  runId: 'run-1',
  executionId: 'execution-1',
  studyServiceJobId: 'job-2',
  completedAt: '2027-01-02T10:00:00Z',
  reportAvailable: true,
  ...overrides,
});
const model = (name: string, id: string) => ({
  modelId: id,
  containerId: `container-${id}`,
  modelName: name,
  version: '1.0.0',
  outputMode: 'HTML',
  supportedDicomModalities: ['XA'],
  supportedAdditionalMetadata: [],
});
const models = [model(CTO, 'cto'), model('DeepCORO-SYNTAX', 'syntax')];

describe('a model without a result to show in the AI menu', () => {
  const showAlert = jest.fn();
  let answer: Record<string, unknown>;
  // The run of the exam, as its history and its own route give it.
  let detail: Record<string, unknown> | null;
  const post = jest.fn();

  const openMenu = async () => {
    const client = {
      get: jest.fn(async (url: string) => {
        const data = url.includes('latest-results')
          ? answer
          : url.includes('/processing/runs/')
            ? detail
            : { runs: detail ? [detail] : [] };
        return { data: { success: true, message: '', data } };
      }),
      post,
    };
    const view = render(
      <AlertContext.Provider value={showAlert as never}>
        <ViewerModelResultsProvider
          studyInstanceUID={STUDY}
          servicesManager={{ services: {} } as never}
          repository={createViewerResultsRepository(client as never)}
        >
          <AIModelButton
            servicesManager={{}}
            inferenceAvailableModels={models}
            loading={false}
          />
        </ViewerModelResultsProvider>
      </AlertContext.Provider>
    );
    await act(async () => undefined);
    await act(async () => {
      fireEvent.click(document.querySelector('[data-tour-id="ai-model-button"]')!);
    });
    return view;
  };
  const row = (name = CTO) =>
    [...document.querySelectorAll<HTMLElement>('[data-model]')].find(node =>
      node.dataset.model?.startsWith(name)
    )!;
  const lines = () => screen.queryAllByTestId('ai-menu-not-shown').map(node => node.textContent);

  beforeEach(() => {
    mockLanguage = 'fr';
    setPhasesSwitch(undefined);
    publishServerRuns([]);
    showAlert.mockClear();
    post.mockReset();
    detail = null;
    answer = { studyInstanceUID: STUDY, results: [] };
  });
  afterEach(() => setPhasesSwitch(undefined));

  test('without the field the menu is as before', async () => {
    await openMenu();
    expect(lines()).toEqual([]);
    expect(row().dataset.testid).toBe('ai-menu-runnable');
  });

  test.each([
    ['fr', 'withheld', `Non affiché : ${reason.fr}`],
    ['fr', 'skipped', `Non exécuté : ${reason.fr}`],
    ['en-US', 'withheld', `Not shown: ${reason.en}`],
    ['en-US', 'skipped', `Not run: ${reason.en}`],
  ])('%s, %s: one line under its name, and it can be run', async (language, kind, line) => {
    mockLanguage = language;
    answer.notShown = [notShown({ kind })];
    await openMenu();
    expect(lines()).toEqual([line]);
    expect(row().textContent).toContain(line);
    const text = within(row()).getByTestId('ai-menu-not-shown');
    expect(text.closest('[aria-hidden="true"]')).toBeNull();
    expect(text.className).not.toMatch(/truncate|nowrap/);
    const tick = within(row()).getByRole<HTMLInputElement>('checkbox');
    expect(tick.disabled).toBe(false);
    fireEvent.click(tick);
    expect(within(row()).getByRole<HTMLInputElement>('checkbox').checked).toBe(true);
  });

  test('the line is there again after a reload, without any toast', async () => {
    answer.notShown = [notShown()];
    (await openMenu()).unmount();
    await openMenu();
    expect(lines()).toEqual([`Non affiché : ${reason.fr}`]);
    expect(showAlert).not.toHaveBeenCalled();
  });

  test('a completed automatic run with a withheld result is not waited for', async () => {
    publishServerRuns([
      processingRun({
        studyInstanceUID: STUDY,
        phase: 'TERMINAL',
        modelExecutions: [
          {
            id: 'execution-1',
            modelName: CTO,
            modelVersion: '1.0.0',
            status: 'completed',
            completedAt: '2027-01-02T10:00:00Z',
          },
        ] as never,
      }),
    ]);
    await openMenu();
    expect(row().dataset.state).toBe('done');
    fireEvent.click(document.querySelector('[data-tour-id="ai-model-button"]')!);

    answer.notShown = [notShown()];
    await act(async () => {
      fireEvent.click(document.querySelector('[data-tour-id="ai-model-button"]')!);
    });
    expect(row().dataset.state).toBe('runnable');
    expect(lines()).toEqual([`Non affiché : ${reason.fr}`]);
  });

  test.each([
    ['withheld: nothing is opened or announced', true],
    ['listed nowhere: it is offered, as before', false],
  ])('an automatic run joined from the menu completes, %s', async (_, withheld) => {
    jest.useFakeTimers();
    try {
      const settle = () =>
        act(async () => {
          for (let i = 0; i < 60; i++) {
            await Promise.resolve();
          }
        });
      const execution = { executionId: 'execution-1', modelName: CTO, modelVersion: '1.0.0' };
      const run = { runId: 'run-1', runNumber: 1, studyInstanceUID: STUDY };
      post.mockRejectedValue({
        response: { status: 409, data: { errorCode: 'RUN_ALREADY_ACTIVE', message: 'active' } },
      });
      detail = {
        ...run,
        phase: 'TERMINAL',
        outcome: 'SUCCESS',
        executions: [{ ...execution, status: 'completed' }],
      };
      await openMenu();
      fireEvent.click(within(row()).getByRole('checkbox'));
      await act(async () => {
        fireEvent.click(screen.getByText('Lancer 1 modèle'));
      });
      await settle();
      expect(post).toHaveBeenCalledTimes(1);
      expect(row().dataset.state).toBe('running');

      answer.notShown = withheld ? [notShown()] : undefined;
      act(() => {
        jest.advanceTimersByTime(10_000);
      });
      await settle();
      expect(row().dataset.state).toBe(withheld ? 'runnable' : 'done');
      expect(lines()).toEqual(withheld ? [`Non affiché : ${reason.fr}`] : []);
      expect(!!within(row()).queryByText(/Voir le résultat/)).toBe(!withheld);
      expect(screen.queryAllByTestId('viewer-model-result-ready')).toHaveLength(withheld ? 0 : 1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('the line of another procedure phase says its phase, beside the diagnostic result', async () => {
    setPhasesSwitch(true);
    answer.results = [result({ runPhase: 'diagnostic' })];
    answer.notShown = [notShown({ runPhase: 'post_pci', kind: 'skipped' })];
    await openMenu();
    expect(row().dataset.testid).toBe('ai-model-previous-result');
    expect(lines()).toEqual([`Post-ICP · Non exécuté : ${reason.fr}`]);
  });

  test('a diagnostic result is never said not shown, nor another phase with the phases off', async () => {
    answer.results = [result()];
    answer.notShown = [notShown(), notShown({ runPhase: 'post_pci' })];
    await openMenu();
    expect(lines()).toEqual([]);
  });

  test('a model that is not in the menu of the user brings no line', async () => {
    answer.notShown = [
      notShown({ modelName: 'Forbidden', containerId: 'x', artifactModelId: 'x', modelId: 'x' }),
    ];
    await openMenu();
    expect(lines()).toEqual([]);
    expect(document.body.textContent).not.toContain('Forbidden');
  });

  test.each([
    null,
    {},
    [null],
    [{ modelName: CTO }],
    [notShown({ kind: 'other' })],
    [notShown({ reason: null })],
  ])('an entry that cannot be read costs the exam nothing: %j', async value => {
    answer.results = [result()];
    answer.notShown = value;
    await openMenu();
    expect(lines()).toEqual([]);
    expect(row().dataset.testid).toBe('ai-model-previous-result');
  });
});
