import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';
import AIModelButton from './AIModelButton';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import PacsAiErrorBoundary from '../../pacs-ai-shell/src/components/PacsAiErrorBoundary';

const mockPredictState: { body: unknown } = { body: null };
const mockViewerState: { provider: Record<string, unknown> | null } = { provider: null };
const mockHttp: { post: jest.Mock; get: jest.Mock } = {
  post: jest.fn(),
  get: jest.fn(),
};

jest.mock('axios', () => ({
  __esModule: true,
  default: { create: jest.fn() },
}));

jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('react-router', () => ({ useNavigate: () => jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en' },
  }),
}));
jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => ({
  __esModule: true,
  default: () => ({
    selectedModalities: {
      US: {
        modality: 'US',
        studies: [{ studyInstanceUID: '1.2.3', date: '2026-01-01', description: 'Echo' }],
      },
    },
  }),
}));
jest.mock('./utils/addSegmentation', () => ({
  addSegmentationFromLabelmap: jest.fn(),
}));
jest.mock('./viewerResults/ViewerModelResultsProvider', () => ({
  useViewerModelResults: () => mockViewerState.provider,
}));
jest.mock('@pacs-ai/ui', () => ({
  Button: (props: { children?: React.ReactNode }) => (
    <button type="button">{props.children}</button>
  ),
}));
jest.mock('@pacs-ai/ui/src/components/SelectSeriesModal', () => {
  return function SelectSeriesModalStub(props: {
    applyPredictInferenceModel: (
      containerId: string,
      seriesInstanceUIDs: string[],
      studyInstanceUID: string,
      additionalMetadata: { [key: string]: string | null },
      outputMode: string
    ) => void;
    selectedInferenceModel: { containerId: string; outputMode: string };
  }) {
    return (
      <button
        type="button"
        data-testid="run-json-predict"
        onClick={() =>
          props.applyPredictInferenceModel(
            props.selectedInferenceModel.containerId,
            ['series-1'],
            '1.2.3',
            { age: '40' },
            props.selectedInferenceModel.outputMode
          )
        }
      >
        Run model
      </button>
    );
  };
});

const baseModel = {
  modelId: 'json-model',
  containerId: 'container-json',
  containerName: 'json-model',
  modelName: 'JSON Model',
  version: '1.0.0',
  outputMode: 'JSON',
  supportedDicomModalities: ['US'],
  supportedAdditionalMetadata: [{ id: 'age', name: 'Age', type: 'string', required: false }],
};

const recommendations = { en: 'Refer', fr: 'Orienter', presentable: true };

function viewerProvider(overrides: Record<string, unknown> = {}) {
  return {
    canRunManaged: true,
    refreshLatestResults: jest.fn().mockResolvedValue(undefined),
    getLatestResult: jest.fn().mockReturnValue(null),
    getPendingRun: jest.fn().mockReturnValue(null),
    getResultRuns: jest.fn().mockReturnValue([]),
    startForegroundRun: jest.fn().mockResolvedValue({ status: 'completed' }),
    dismissForegroundRun: jest.fn(),
    openResult: jest.fn(),
    ...overrides,
  };
}

function installHttp() {
  let onSuccess = (response: unknown) => response;
  mockHttp.post = jest.fn((url: string) => {
    const data = String(url).includes('/predict') ? mockPredictState.body : null;
    return Promise.resolve(
      onSuccess({
        data: { success: true, message: 'ok', data },
        status: 200,
        headers: {},
        config: {},
      })
    );
  });
  mockHttp.get = jest.fn(() =>
    Promise.resolve(
      onSuccess({
        data: { success: true, message: 'ok', data: [] },
        status: 200,
        headers: {},
        config: {},
      })
    )
  );
  const api = {
    interceptors: {
      request: { use: jest.fn() },
      response: {
        use: (success: (response: unknown) => unknown) => {
          onSuccess = success;
        },
      },
    },
    post: mockHttp.post,
    get: mockHttp.get,
  };
  (axios.create as jest.Mock).mockReturnValue(api);
}

function renderViewer(model = baseModel) {
  return render(
    <AlertContext.Provider value={jest.fn()}>
      <div data-testid="route-shell">
        <PacsAiErrorBoundary context="Viewer layout">
          <div data-testid="viewer-study">study on screen</div>
          <AIModelButton
            servicesManager={{}}
            inferenceAvailableModels={[model]}
          />
        </PacsAiErrorBoundary>
      </div>
    </AlertContext.Provider>
  );
}

async function runModel() {
  fireEvent.click(document.querySelector('[data-tour-id="ai-model-button"]') as Element);
  fireEvent.click(screen.getByRole('heading', { name: /Apply JSON Model/ }));
  fireEvent.click(screen.getByTestId('run-json-predict'));
  await waitFor(() => {
    expect(mockHttp.post).toHaveBeenCalledWith(
      '/v1/inference/model/proxy/container/container-json/predict',
      {
        studyInstanceUID: '1.2.3',
        seriesInstanceUIDs: ['series-1'],
        additionalMetadata: { age: '40' },
      }
    );
  });
  // The modal renders on the tick after predict resolves. A throw lands in the
  // viewer-layout error boundary instead of the dialog.
  await waitFor(() => {
    const settled =
      screen.queryByRole('dialog') !== null ||
      screen.queryByTestId('pacs-ai-error-fallback') !== null;
    expect(settled).toBe(true);
  });
}

function expectViewerKeptResult(text: string) {
  expect(screen.getByTestId('viewer-study').textContent).toContain('study on screen');
  expect(screen.queryByTestId('pacs-ai-error-fallback')).toBeNull();
  expect(screen.getByRole('dialog').textContent).toContain(text);
}

describe('JSON predict results that are outside the diagnosis table', () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockPredictState.body = null;
    mockViewerState.provider = viewerProvider();
    installHttp();
  });

  afterEach(() => {
    consoleError.mockRestore();
    jest.restoreAllMocks();
  });

  test('shows the mapped label for a known diagnosis', async () => {
    mockPredictState.body = {
      diagnosis: 'pathological',
      predictions: {},
      modelRecommendations: recommendations,
    };

    renderViewer();
    await runModel();

    expectViewerKeptResult('Pathological');
    expect(screen.getByRole('dialog').textContent).toContain('Refer');
    expect(mockViewerState.provider?.startForegroundRun).not.toHaveBeenCalled();
  });

  test('shows the mapped label when the known diagnosis uses different casing', async () => {
    mockPredictState.body = {
      diagnosis: 'NORMAL',
      predictions: {},
      modelRecommendations: recommendations,
    };

    renderViewer();
    await runModel();

    expectViewerKeptResult('Normal');
  });

  test('keeps the viewer up and shows an unexpected diagnosis string', async () => {
    mockPredictState.body = {
      diagnosis: 'severe stenosis',
      predictions: {},
      modelRecommendations: recommendations,
    };

    renderViewer();
    await runModel();

    expectViewerKeptResult('severe stenosis');
    expect(screen.getByRole('dialog').textContent).toContain('Refer');
  });

  test('keeps the viewer up when the diagnosis is not a string', async () => {
    mockPredictState.body = {
      diagnosis: 1,
      predictions: {},
      modelRecommendations: recommendations,
    };

    renderViewer();
    await runModel();

    expectViewerKeptResult('1');
  });

  test('keeps the viewer up when the diagnosis only looks like a known label', async () => {
    mockPredictState.body = {
      diagnosis: 'limit ',
      predictions: {},
      modelRecommendations: recommendations,
    };

    renderViewer();
    await runModel();

    expectViewerKeptResult('limit ');
  });

  test('keeps the viewer up when the recommendation object is omitted', async () => {
    mockPredictState.body = {
      diagnosis: 'normal',
      predictions: {},
    };

    renderViewer();
    await runModel();

    expectViewerKeptResult('Normal');
  });

  test('keeps the viewer up when the recommendation object is null', async () => {
    mockPredictState.body = {
      diagnosis: 'limit',
      predictions: {},
      modelRecommendations: null,
    };

    renderViewer();
    await runModel();

    expectViewerKeptResult('Limit');
  });

  test('keeps the viewer up when the response has no diagnosis and no recommendation', async () => {
    mockPredictState.body = {
      diagnosis: '',
      predictions: {},
    };

    renderViewer();
    await runModel();

    expect(screen.getByTestId('viewer-study').textContent).toContain('study on screen');
    expect(screen.queryByTestId('pacs-ai-error-fallback')).toBeNull();
    expect(screen.getByRole('dialog').textContent).toContain('JSON Model (1.0.0-JSON)');
  });

  test('keeps the viewer up when predictions are omitted', async () => {
    mockPredictState.body = {
      diagnosis: 'normal',
      modelRecommendations: recommendations,
    };

    renderViewer();
    await runModel();

    expectViewerKeptResult('Normal');
    expect(screen.getByRole('dialog').textContent).toContain('Refer');
  });

  test('keeps the viewer up when predictions is null', async () => {
    mockPredictState.body = {
      diagnosis: 'normal',
      predictions: null,
      modelRecommendations: recommendations,
    };

    renderViewer();
    await runModel();

    expectViewerKeptResult('Refer');
  });

  test('keeps the viewer up when a prediction entry is null', async () => {
    mockPredictState.body = {
      diagnosis: 'normal',
      predictions: { LVEF: null },
      modelRecommendations: recommendations,
    };

    renderViewer();
    await runModel();

    expectViewerKeptResult('Refer');
  });

  test('keeps the viewer up when a managed run falls back to the direct predict call', async () => {
    mockPredictState.body = {
      diagnosis: 'severe stenosis',
      predictions: {},
      modelRecommendations: recommendations,
    };
    const startForegroundRun = jest.fn().mockResolvedValue({ status: 'fallback' });
    mockViewerState.provider = viewerProvider({ startForegroundRun });

    renderViewer({ ...baseModel, supportedAdditionalMetadata: [] });
    await runModel();

    expect(startForegroundRun).toHaveBeenCalled();
    expectViewerKeptResult('severe stenosis');
  });
});
