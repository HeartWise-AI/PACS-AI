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
jest.mock('@pacs-ai/ui/src/components/SelectSeriesModal', () => () => null);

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

  test('a user who may not run models is still told so once access is known', async () => {
    const showAlert = jest.fn();
    const denied = viewerResults({ canRunManaged: false, accessResolved: true });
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
