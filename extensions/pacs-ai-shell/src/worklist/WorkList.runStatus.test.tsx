// The work list and the status of its studies' runs: chip, sort, eligibility.
/* eslint-disable react/prop-types */
import 'react-dates/initialize';
import React from 'react';
import i18n from 'i18next';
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

describe('sorting a list of several pages by a processing column', () => {
  const uids = Array.from({ length: 25 }, (_, index) => `study-${index}`);
  const rows = () => screen.getAllByTestId('row-status').map(node => node.textContent);
  const sortBy = async (name: string) => {
    fireEvent.click(screen.getByRole('button', { name }));
    await elapse(0);
  };

  test('asks for no other study, whatever the page, and sorts the rows in view', async () => {
    const statuses = ['success', 'failed', 'cancelled', 'noResult', 'partialSuccess'] as const;
    // The second page is loaded too; its rows must stay there.
    uids.forEach((uid, index) => (mockSummaries[uid] = fixtures[statuses[index % 5]]));
    await openWorkList(uids);
    fireEvent.click(screen.getByText('2', { selector: 'button' }));
    await elapse(0);
    const page = rows();
    const asked = mockSnapshotUIDs.current;
    expect(asked).toHaveLength(10);

    const ranks = () => rows().map(uid => statuses[uids.indexOf(uid as string) % statuses.length]);
    const ascending = ['failed', 'cancelled', 'noResult', 'partialSuccess', 'success'].flatMap(
      status => [status, status]
    );
    await sortBy('Processing');
    expect(ranks()).toEqual(ascending);
    await sortBy('Processing');
    expect(ranks()).toEqual([...ascending].reverse());
    await sortBy('Updated');
    expect([...rows()].sort()).toEqual([...page].sort());
    // The same array: the snapshot hook starts a request only for another one.
    expect(mockSnapshotUIDs.current).toBe(asked);
  });

  test('on one page no sort at all asks again', async () => {
    await openWorkList(uids.slice(0, 5));
    const asked = mockSnapshotUIDs.current;
    for (const name of ['Processing', 'PatientName', 'PatientName', 'Processing']) {
      await sortBy(name);
    }
    expect(mockSnapshotUIDs.current).toBe(asked);
  });
});

test.each([
  ['fr', /^31\/12\/2026$/],
  ['fr-CA', /^31\/12\/2026$/],
  ['en-US', /^12\/31\/2026$/],
])(
  'the date filter has the day and month in the order of the viewer: %s',
  async (viewer, order) => {
    const { language } = i18n;
    i18n.language = viewer;
    try {
      await openWorkList([]);
      fireEvent.change(document.getElementById('FilterEndDate')!, {
        target: { value: '2026-12-31' },
      });
      fireEvent.blur(document.getElementById('FilterEndDate')!);
      expect((document.getElementById('FilterEndDate') as HTMLInputElement).value).toMatch(order);
    } finally {
      i18n.language = language;
    }
  }
);

test('the old date range is not searched while a date is missing or wrong', async () => {
  await openWorkList([]);
  const searches = api.GetModalityStudies.mock.calls.length;
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.change(document.getElementById('FilterStartDate')!, {
    target: { value: '02/31/2026' },
  });
  fireEvent.click(screen.getByText('Search'));
  await elapse(100);
  expect(api.GetModalityStudies).toHaveBeenCalledTimes(searches);
  expect(screen.getByRole('alert').textContent).toBe('WorklistDateInvalid');
});
