// The work list and the status of its studies' runs: chip, sort, eligibility.
/* eslint-disable react/prop-types */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from 'react-query';
import { MemoryRouter } from 'react-router-dom';
import orthancRepository from '@pacs-ai/extension-core/src/api/orthancRepository';
import { studyProcessingSummaryFixtures as fixtures } from '@pacs-ai/extension-core/src/studyProcessing/fixtures';
import WorkList from './WorkList';

const mockSummaries: Record<string, unknown> = {};
const mockRequests: Record<string, unknown> = {};
const mockSnapshotUIDs: { current: string[] } = { current: [] };

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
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
  default: { GetDICOMModalities: jest.fn(), GetModalityStudies: jest.fn() },
}));
jest.mock('@pacs-ai/extension-core/src/inferenceProcessing/InferenceProcessingProvider', () => {
  const value = {
    canReprocessStudy: true,
    canViewStudyProcessing: true,
    canUseStudyProcessingREST: true,
    canViewStudyProcessingRunHistory: true,
    setVisibleStudyNotificationMetadata: () => undefined,
    studyProcessingAuthIdentity: 'test-user',
  };
  return { useInferenceProcessing: () => value };
});
jest.mock('@pacs-ai/extension-inference/src/studyProcessing', () => {
  const none = () => null;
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
    StudyProcessingStatus: ({ studyInstanceUID }) => (
      <span data-testid="row-status">{studyInstanceUID}</span>
    ),
    StudyProcessingUpdated: none,
    useModelExecutionResultViewer: () => ({ state: null }),
    // New functions on each render, as after a status event.
    useStudyProcessing: () => ({
      getStudyReprocessRequestEntry: (uid: string) => mockRequests[uid] ?? { status: 'idle' },
      getStudySummary: (uid: string) => mockSummaries[uid],
      getVisibleSummaries: (uids: string[]) => uids.map(uid => mockSummaries[uid]),
    }),
    useStudyProcessingRealtime: () => ({}),
    useVisibleStudyProcessingSnapshot: ({ studyInstanceUIDs }) => {
      mockSnapshotUIDs.current = studyInstanceUIDs;
      return none;
    },
  };
});

const api = orthancRepository as jest.Mocked<typeof orthancRepository>;
const elapse = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const client = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, cacheTime: 0 } } });

async function openWorkList(uids: string[]) {
  api.GetModalityStudies.mockResolvedValue({
    data: {
      queryId: 'q',
      studies: uids.map(studyInstanceUID => ({
        studyInstanceUID,
        studyDate: '20260101',
        studyTime: '120000',
        patientId: 'TEST',
      })),
    },
  } as never);
  const queryClient = client();
  const tree = () => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <WorkList key="list" />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree());
  await elapse(0);
  fireEvent.click(screen.getByText('Search'));
  await elapse(100);
  return async () => {
    view.rerender(tree());
    await elapse(0);
  };
}

const checkbox = () => screen.getByLabelText('Select study for reprocessing') as HTMLInputElement;

beforeEach(() => {
  jest.useFakeTimers();
  sessionStorage.clear();
  localStorage.clear();
  [mockSummaries, mockRequests].forEach(map => Object.keys(map).forEach(key => delete map[key]));
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  api.GetDICOMModalities.mockResolvedValue({ data: { modalities: { PACS: {} } } } as never);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('the Queued chip of a bulk request leaves once the status describes its run', async () => {
  mockSummaries.study = { ...fixtures.success, runNumber: 1 };
  mockRequests.study = { status: 'success', createdRun: { runNumber: 2 }, error: null };
  const rerender = await openWorkList(['study']);
  expect(screen.queryByText('Queued')).toBeTruthy();

  mockSummaries.study = { ...fixtures.success, runNumber: 2 };
  await rerender();
  expect(screen.queryByText('Queued')).toBeNull();
});

test('a study can be reprocessed exactly when its run has ended', async () => {
  mockSummaries.study = fixtures.processing;
  const rerender = await openWorkList(['study']);
  expect(checkbox().disabled).toBe(true);
  mockSummaries.study = fixtures.queued;
  await rerender();
  expect(checkbox().disabled).toBe(true);
  mockSummaries.study = fixtures.noResult;
  await rerender();
  expect(checkbox().disabled).toBe(false);
});

test('the Status column sorts by the status shown', async () => {
  const names = ['success', 'failed', 'noResult', 'cancelled', 'partialSuccess'] as const;
  names.forEach(name => (mockSummaries[name] = fixtures[name]));
  await openWorkList([...names]);
  fireEvent.click(screen.getByRole('button', { name: 'Processing' }));
  await elapse(0);
  expect(screen.getAllByTestId('row-status').map(node => node.textContent)).toEqual([
    'failed',
    'cancelled',
    'noResult',
    'partialSuccess',
    'success',
  ]);
});

test('a study labelled Queued cannot be selected again', async () => {
  mockSummaries.study = { ...fixtures.failed, runNumber: 1 };
  mockRequests.study = { status: 'success', createdRun: { runNumber: 2 }, error: null };
  await openWorkList(['study']);
  expect(screen.queryByText('Queued')).toBeTruthy();
  expect(checkbox().disabled).toBe(true);
  const selectAll = screen.getByLabelText(/all eligible/) as HTMLInputElement;
  expect(selectAll.disabled).toBe(true);
});

test('sorting by status loads the status of the studies of every page', async () => {
  const uids = Array.from({ length: 25 }, (_, index) => `study-${index}`);
  await openWorkList(uids);
  expect(mockSnapshotUIDs.current).toHaveLength(10);
  fireEvent.click(screen.getByRole('button', { name: 'Processing' }));
  await elapse(0);
  expect([...mockSnapshotUIDs.current].sort()).toEqual([...uids].sort());
  // Once: the pages of a sorted list do not load it again.
  const loaded = mockSnapshotUIDs.current;
  fireEvent.click(screen.getByText('2', { selector: 'button' }));
  await elapse(0);
  expect(mockSnapshotUIDs.current).toBe(loaded);
});
