import React from 'react';
import { act, render } from '@testing-library/react';
import AIModelButton from './AIModelButton';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import { useViewerModelResults } from '../viewerResults/ViewerModelResultsProvider';

// Regression (2026-12-08): "Analyse with AI" after an upload said "AI models
// cannot be run here" when the viewer opened before the user's access loaded
// (canRunManaged is false for everyone until then), and no model ran.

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
    GetInferenceAvailableModels: jest.fn(async () => ({ data: [] })),
  },
}));
jest.mock('@pacs-ai/extension-core/src/providers/AlertProvider', () => ({
  AlertContext: jest.requireActual('react').createContext(null),
}));
jest.mock('@pacs-ai/extension-core/src/utils/aiAnalysisUrl', () => ({
  ...jest.requireActual('@pacs-ai/extension-core/src/utils/aiAnalysisUrl'),
  consumeAiAutoRunGrant: () => '2.25.1',
}));
jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => ({
  __esModule: true,
  default: () => ({
    selectedModalities: {
      XA: { modality: 'XA', displaySets: [{ StudyInstanceUID: '2.25.1', studyDate: '20261208' }] },
    },
  }),
}));
jest.mock('./UploadExamType', () => ({
  __esModule: true,
  default: () => null,
  useUploadedStudyUIDs: () => new Set(['2.25.1']),
}));
jest.mock('../utils/addSegmentation', () => ({ addSegmentationFromLabelmap: jest.fn() }));
jest.mock('../studyBrowser/pacsStudies', () => ({
  retrievePacsStudy: jest.fn(),
  usePacsRetrievals: () => new Map(),
}));
jest.mock('../viewerResults/ViewerModelResultsProvider', () => ({
  useViewerModelResults: jest.fn(),
}));
jest.mock('../JSONOutputModeModal', () => () => null);
jest.mock('../WebappOutputModeModal', () => () => null);
jest.mock('../HTMLOutputModeModal', () => () => null);
jest.mock('../PDFOutputModeModal', () => () => null);
jest.mock(
  '@pacs-ai/ui/src/components/SelectSeriesModal',
  () => props => props.initialSeriesSelection.studyInstanceUID
);

const model = {
  modelId: 'scad',
  containerId: 'container-1',
  containerName: 'scad',
  modelName: 'DeepCORO-SCAD',
  version: '1.1.0',
  outputMode: 'HTML',
  supportedDicomModalities: ['XA'],
  supportedAdditionalMetadata: [],
};

function viewerResults(access: { canRunManaged: boolean; accessResolved: boolean }) {
  return {
    ...access,
    latestResultsStatus: 'ready',
    getLatestResultsStatus: jest.fn().mockReturnValue('ready'),
    refreshLatestResults: jest.fn().mockResolvedValue(undefined),
    getLatestResult: jest.fn().mockReturnValue(null),
    getPendingRun: jest.fn().mockReturnValue(null),
    startManagedRun: jest.fn().mockResolvedValue(undefined),
    startForegroundRun: jest.fn(),
    dismissForegroundRun: jest.fn(),
    openResult: jest.fn(),
  };
}

describe('upload auto-run', () => {
  test('the upload auto-run waits for the user access instead of refusing', async () => {
    const showAlert = jest.fn();
    const loading = viewerResults({ canRunManaged: false, accessResolved: false });
    (useViewerModelResults as jest.Mock).mockReturnValue(loading);
    const ui = () => (
      <AlertContext.Provider value={showAlert}>
        <AIModelButton
          servicesManager={{ services: {} } as any}
          inferenceAvailableModels={[model] as any}
        />
      </AlertContext.Provider>
    );
    const { rerender } = render(ui());
    await act(async () => {});

    expect(showAlert).not.toHaveBeenCalledWith('AutoRunUnavailable', 'error');
    expect(loading.startManagedRun).not.toHaveBeenCalled();

    const loaded = viewerResults({ canRunManaged: true, accessResolved: true });
    (useViewerModelResults as jest.Mock).mockReturnValue(loaded);
    await act(async () => {
      rerender(ui());
    });

    expect(showAlert).not.toHaveBeenCalledWith('AutoRunUnavailable', 'error');
    expect(loaded.startManagedRun).toHaveBeenCalledTimes(1);
    expect(loaded.startManagedRun.mock.calls[0][0]).toMatchObject({
      studyInstanceUID: '2.25.1',
      origin: 'upload-autorun',
    });
  });

  test('a fast sleeping model list waits for the awake models before spending the grant', async () => {
    const provider = viewerResults({ canRunManaged: true, accessResolved: true });
    (useViewerModelResults as jest.Mock).mockReturnValue(provider);
    const alert = jest.fn();
    const repo = jest.requireMock('@pacs-ai/extension-core/src/api/inferenceRepository').default;
    repo.GetInferenceAvailableModels.mockResolvedValueOnce({
      data: [
        {
          ...model,
          modelId: 'sleep',
          modelName: 'Sleep',
          containerId: 'sleep',
          state: 'sleeping',
          registrationId: 'sleep',
        },
      ],
    });
    repo.WakeInferenceModel = jest
      .fn()
      .mockRejectedValue({ errorCode: 'MODEL_WAKE_NO_GPU_CAPACITY' });
    const view = (loading: boolean) => (
      <AlertContext.Provider value={alert}>
        <AIModelButton
          servicesManager={{ services: {} }}
          loading={loading}
          inferenceAvailableModels={loading ? [] : ([model] as any)}
        />
      </AlertContext.Provider>
    );
    const ui = render(view(true));
    await act(async () => {});
    expect(repo.WakeInferenceModel).not.toHaveBeenCalled();
    ui.rerender(view(false));
    await act(async () => {});
    expect(repo.WakeInferenceModel).toHaveBeenCalledTimes(1);
    expect(provider.startManagedRun).toHaveBeenCalledTimes(1);
    expect(provider.startManagedRun).toHaveBeenCalledWith(expect.objectContaining({ model }));
  });

  test('a correctable upload with no matching models yet keeps the grant until models arrive', async () => {
    const provider = viewerResults({ canRunManaged: true, accessResolved: true });
    (useViewerModelResults as jest.Mock).mockReturnValue(provider);
    const alert = jest.fn();
    const viewer = models => (
      <AlertContext.Provider value={alert}>
        <AIModelButton
          servicesManager={{ services: {} }}
          inferenceAvailableModels={models}
        />
      </AlertContext.Provider>
    );
    const ui = render(viewer([]));
    expect(alert).not.toHaveBeenCalled();
    ui.rerender(viewer([model]));
    await act(async () => {});
    expect(provider.startManagedRun).toHaveBeenCalledTimes(1);
  });

  test('does not repeat analysis when only the other exam loaded successfully', async () => {
    const provider = viewerResults({ canRunManaged: true, accessResolved: true });
    provider.getLatestResultsStatus.mockImplementation(uid =>
      uid === '2.25.1' ? 'error' : 'ready'
    );
    (useViewerModelResults as jest.Mock).mockReturnValue(provider);
    const alert = jest.fn();
    render(
      <AlertContext.Provider value={alert}>
        <AIModelButton
          servicesManager={{ services: {} }}
          inferenceAvailableModels={[model] as any}
        />
      </AlertContext.Provider>
    );
    await act(async () => {});
    expect(provider.startManagedRun).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith('AutoRunUnavailable', 'error');
  });

  test('a gateway without managed runs opens one manual fallback on the uploaded exam', async () => {
    const provider = viewerResults({ canRunManaged: true, accessResolved: true });
    provider.startManagedRun.mockResolvedValue('fallback');
    (useViewerModelResults as jest.Mock).mockReturnValue(provider);
    const ui = render(
      <AlertContext.Provider value={jest.fn()}>
        <AIModelButton
          servicesManager={{ services: {} }}
          inferenceAvailableModels={[
            model,
            { ...model, modelId: 'two', containerId: 'two', modelName: 'Two' },
          ]}
        />
      </AlertContext.Provider>
    );
    await act(async () => {});
    expect(ui.getByText('2.25.1')).toBeTruthy();
    expect(provider.startManagedRun).toHaveBeenCalledTimes(1);
  });

  test('a user who may not run models is still told so once access is known', async () => {
    const showAlert = jest.fn();
    const denied = viewerResults({ canRunManaged: false, accessResolved: true });
    denied.getLatestResultsStatus.mockReturnValue('idle');
    (useViewerModelResults as jest.Mock).mockReturnValue(denied);
    render(
      <AlertContext.Provider value={showAlert}>
        <AIModelButton
          servicesManager={{ services: {} } as any}
          inferenceAvailableModels={[model] as any}
        />
      </AlertContext.Provider>
    );
    await act(async () => {});
    expect(showAlert).toHaveBeenCalledWith('AutoRunUnavailable', 'error');
    expect(denied.startManagedRun).not.toHaveBeenCalled();
  });
});
