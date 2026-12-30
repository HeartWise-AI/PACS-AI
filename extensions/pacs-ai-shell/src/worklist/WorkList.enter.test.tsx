// Enter in a filter of the work list searches, as the button does.
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from 'react-query';
import { MemoryRouter } from 'react-router-dom';
import 'react-dates/initialize';
import orthancRepository from '@pacs-ai/extension-core/src/api/orthancRepository';
import WorkList from './WorkList';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@pacs-ai/ui', () => ({
  Button: ({ children, onClick }) => <button onClick={onClick}>{children}</button>,
  Input: props => <input {...props} />,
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
const elapse = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const enter = async (field: Element, more = {}) => {
  fireEvent.keyDown(field, { key: 'Enter', ...more });
  await elapse(0);
};
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const modality = () => document.querySelector('.select__input') as HTMLInputElement;
const searches = () => api.GetModalityStudies.mock.calls.map(([filters]) => ({ ...filters }));

beforeEach(async () => {
  jest.useFakeTimers();
  sessionStorage.clear();
  localStorage.clear();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  api.GetModalityStudies.mockReset();
  api.GetDICOMModalities.mockResolvedValue({ data: { modalities: { PACS: {} } } } as never);
  api.GetModalityStudies.mockResolvedValue({ data: { queryId: 'q', studies: [] } } as never);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, cacheTime: 0 } } })}
    >
      <MemoryRouter>
        <WorkList />
      </MemoryRouter>
    </QueryClientProvider>
  );
  await elapse(100);
  api.GetModalityStudies.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test.each([
  ['PatientName', 'patientName', 'ZZ'],
  ['MRN', 'patientId', '9990001'],
  ['Description', 'studyDescription', 'CORO'],
  ['Accession', 'accessionNumber', '9990002'],
])('Enter in %s searches once, with what was typed', async (id, filter, value) => {
  fireEvent.change(field(id), { target: { value } });
  expect(searches()).toHaveLength(0);
  await enter(field(id));
  expect(searches()).toHaveLength(1);
  expect(searches()[0]).toMatchObject({ [filter]: value });
});

test('Enter in a date searches and closes the calendar; not with half a date', async () => {
  const start = field('FilterStartDate');
  act(() => start.focus());
  expect(document.querySelector('.DayPicker')).toBeTruthy();
  await enter(start);
  expect(searches()).toHaveLength(1);
  expect(document.querySelector('.DayPicker')).toBeNull();

  fireEvent.change(start, { target: { value: '02/3' } });
  await enter(start);
  expect(searches()).toHaveLength(1);
  expect(screen.getByRole('alert')).toBeTruthy();
});

test('Enter picks the option of an open modality list, and searches once it is closed', async () => {
  fireEvent.keyDown(modality(), { key: 'ArrowDown' });
  await enter(modality());
  expect(document.querySelector('.select__multi-value')).toBeTruthy();
  expect(searches()).toHaveLength(0);
  fireEvent.keyDown(modality(), { key: 'Escape' });
  await enter(modality());
  expect(searches()).toHaveLength(1);
  expect(searches()[0].modalitiesInStudy).not.toBe('');
});

test('Enter does not search while a text that is no modality is typed', async () => {
  fireEvent.change(modality(), { target: { value: 'MRI' } });
  await enter(modality());
  expect(modality().value).toBe('MRI');
  expect(searches()).toHaveLength(0);
});

test('a held key, a word being composed and a running search do not search again', async () => {
  await enter(field('MRN'), { repeat: true });
  await enter(field('MRN'), { isComposing: true });
  await enter(field('MRN'), { key: 'a' });
  expect(searches()).toHaveLength(0);
  api.GetModalityStudies.mockReturnValue(new Promise(() => undefined) as never);
  await enter(field('MRN'));
  await enter(field('MRN'));
  expect(searches()).toHaveLength(1);
});
