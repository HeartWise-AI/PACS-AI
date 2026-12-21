// The work list itself: Basic Viewer on a study that is not stored yet.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from 'react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import orthancRepository from '@pacs-ai/extension-core/src/api/orthancRepository';
import WorkList from './WorkList';

const UID = '1.2.840.10008.1';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@pacs-ai/ui', () => ({
  Button: ({ children, onClick }) => <button onClick={onClick}>{children}</button>,
  Input: () => null,
}));
jest.mock('react-dates', () => ({ DateRangePicker: () => null }));
jest.mock('../alerts', () => ({
  AlertContext: jest.requireActual('react').createContext(() => undefined),
}));
jest.mock('./WorklistTopNavigation', () => () => null);
jest.mock('./uploads/UploadStudiesButton', () => () => null);
jest.mock('./uploads/useStudyUploads', () => {
  const uploads = { available: false, uploads: [], ownStudyUIDs: new Set() };
  return { useStudyUploads: () => uploads };
});
jest.mock('@pacs-ai/extension-core/src/pacsAPIAxios', () => () => ({
  get: jest.fn(async () => ({ data: [] })),
}));
jest.mock('@pacs-ai/extension-core/src/api/orthancRepository', () => ({
  __esModule: true,
  default: {
    GetDICOMModalities: jest.fn(),
    GetModalityStudies: jest.fn(),
    RetrieveModalityStudy: jest.fn(),
    GetJobsInfo: jest.fn(),
  },
}));
jest.mock('@pacs-ai/extension-core/src/inferenceProcessing/InferenceProcessingProvider', () => {
  const value = {
    setVisibleStudyNotificationMetadata: () => undefined,
    studyProcessingAuthIdentity: 'test-user',
  };
  return { useInferenceProcessing: () => value };
});
jest.mock('@pacs-ai/extension-inference/src/studyProcessing', () => {
  const none = () => null;
  const processing = {
    getStudyReprocessRequestEntry: none,
    getStudySummary: none,
    getVisibleSummaries: () => [],
  };
  return {
    createFixtureStudyProcessingSnapshotTransport: none,
    createRESTRunHistoryTransport: none,
    createStudyProcessingRESTRepository: none,
    createRESTStudyProcessingSnapshotTransport: none,
    ModelExecutionResultDrawer: none,
    StudyBulkReprocessAction: none,
    StudyProcessingAttention: none,
    StudyProcessingConnectionBanner: none,
    StudyProcessingRunHistoryPanel: none,
    StudyProcessingStatus: none,
    StudyProcessingUpdated: none,
    useModelExecutionResultViewer: () => ({ state: null }),
    useStudyProcessing: () => processing,
    useStudyProcessingRealtime: () => ({}),
    useVisibleStudyProcessingSnapshot: () => none,
  };
});

const api = orthancRepository as jest.Mocked<typeof orthancRepository>;

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

const elapse = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const shownPath = () => screen.getByTestId('location').textContent;

async function openWorkList() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, cacheTime: 0 } } })}
    >
      <MemoryRouter>
        <WorkList />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  );
  await elapse(0);
  fireEvent.click(screen.getByText('Search'));
  await elapse(100);
  fireEvent.click(screen.getByTitle('ExpandStudyDetails'));
  await elapse(0);
}

const clickBasicViewer = async () => {
  fireEvent.click(screen.getByText('BasicViewer'));
  await elapse(0);
};

beforeEach(() => {
  jest.useFakeTimers();
  sessionStorage.clear();
  localStorage.clear();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  api.GetDICOMModalities.mockResolvedValue({ data: { modalities: { PACS: {} } } } as never);
  api.GetModalityStudies.mockResolvedValue({
    data: {
      queryId: 'q',
      studies: [
        {
          studyInstanceUID: UID,
          studyDate: '20260101',
          studyTime: '120000',
          patientId: 'TEST',
        },
      ],
    },
  } as never);
  api.RetrieveModalityStudy.mockResolvedValue({ data: [{ id: 'a', order: 0 }] } as never);
  api.GetJobsInfo.mockResolvedValue({
    data: [{ id: 'a', progress: 10, state: 'Running' }],
  } as never);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('opening a study that must be retrieved', () => {
  test('opens the viewer once the first series is stored', async () => {
    await openWorkList();
    await clickBasicViewer();
    expect(screen.getByRole('dialog')).toBeTruthy();
    api.GetJobsInfo.mockResolvedValue({
      data: [{ id: 'a', progress: 100, state: 'Success' }],
    } as never);
    await elapse(1_000);
    expect(shownPath()).toContain(`/viewer?StudyInstanceUIDs=${UID}`);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test.each<[string, () => void, number]>([
    ['HTTP 500', () => api.RetrieveModalityStudy.mockRejectedValue({ success: false }), 1_000],
    [
      'a failed job',
      () =>
        api.GetJobsInfo.mockResolvedValue({
          data: [{ id: 'a', progress: 20, state: 'Failure' }],
        } as never),
      1_000,
    ],
    [
      'a paused job',
      () =>
        api.GetJobsInfo.mockResolvedValue({
          data: [{ id: 'a', progress: 20, state: 'Paused' }],
        } as never),
      601_000,
    ],
  ])('%s ends in a message that can be closed', async (_name, arrange, ms) => {
    arrange();
    await openWorkList();
    await clickBasicViewer();
    await elapse(ms);
    fireEvent.click(screen.getByRole('button', { name: 'RetrieveStudyClose' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(shownPath()).toBe('/');
  });

  test('Cancel closes the modal; a late success does not open the viewer', async () => {
    await openWorkList();
    await clickBasicViewer();
    fireEvent.click(screen.getByRole('button', { name: 'RetrieveStudyCancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    api.GetJobsInfo.mockResolvedValue({
      data: [{ id: 'a', progress: 100, state: 'Success' }],
    } as never);
    await elapse(5_000);
    expect(shownPath()).toBe('/');
  });
});
