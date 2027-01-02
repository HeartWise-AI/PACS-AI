import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import OpenStudy, { openViewerWithPageLoad } from './OpenStudy';
import type { OpenStudyRepository } from '@pacs-ai/extension-inference/src/studyRefresh/openStudyRetrieve';
import { PENDING_RETRIEVE_STORAGE_KEY } from '@pacs-ai/extension-inference/src/studyRefresh/progressiveRetrieve';
import {
  arrivedJob,
  expectNoIdentifiers,
  PARTIAL_FR,
  REFUSED_FR,
  refusedJob,
  STATUS_DETAIL_FR,
  CONNECTION_DETAIL_FR,
  consoleText,
  UNREACHABLE_FR,
  unreachableJob,
  TIMED_OUT_FR,
  UNKNOWN_FR,
} from '@pacs-ai/extension-inference/src/studyRefresh/pacsRetrieveFailure.testSupport';
import {
  takeViewerStudyToRetrieve,
  recordViewerStudyRequest,
} from '@pacs-ai/extension-core/src/utils/viewerUrl';

// The shared retrieval-failure sentences are real; the other strings are their keys.
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      jest
        .requireActual(
          '@pacs-ai/extension-inference/src/studyRefresh/pacsRetrieveFailure.testSupport'
        )
        .pacsRetrieveTranslator('fr')(key, options),
  }),
}));

const UID = '1.2.840.113619.2.1';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

// The page opens the viewer with a full page load; here the router stands in.
function RoutedOpenStudy({
  repository,
  uploads = [],
}: {
  repository: OpenStudyRepository;
  uploads?: string[];
}) {
  const navigate = useNavigate();
  const openViewer = React.useCallback((to: string) => navigate(to, { replace: true }), [navigate]);
  const loadUploads = React.useCallback(async () => new Set(uploads), [uploads.join()]);
  return (
    <OpenStudy
      repository={repository}
      loadUploadedStudyUIDs={loadUploads}
      openViewer={openViewer}
    />
  );
}

function renderAt(path: string, repository: OpenStudyRepository, uploads?: string[]) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/open-study"
          element={
            <RoutedOpenStudy
              repository={repository}
              uploads={uploads}
            />
          }
        />
        <Route
          path="*"
          element={<div>other page</div>}
        />
      </Routes>
      <LocationProbe />
    </MemoryRouter>
  );
}

function repo(overrides: Partial<OpenStudyRepository> = {}): OpenStudyRepository {
  return {
    loadModalities: jest.fn(async () => ({ PACS_QUERY: {} })),
    retrieveStudy: jest.fn(async () => []),
    loadJobs: jest.fn(async () => []),
    isStored: jest.fn(async () => false),
    ...overrides,
  };
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

test('retrieves the study, then replaces itself with the viewer (no patient keys)', async () => {
  let release: (jobs: unknown[]) => void = () => undefined;
  const repository = repo({
    retrieveStudy: jest.fn(
      () =>
        new Promise(resolve => {
          release = resolve as (jobs: unknown[]) => void;
        })
    ) as OpenStudyRepository['retrieveStudy'],
    loadJobs: jest.fn(async () => [
      { id: 'a', progress: 100, state: 'Success' },
      { id: 'b', progress: 0, state: 'Pending' },
    ]),
  });
  renderAt(`/open-study?StudyInstanceUIDs=${UID}&modalitiesInStudy=XA&patientId=MRN1`, repository);
  // Loading state while the PACS answers.
  expect(screen.getByRole('status').textContent).toContain('OpenStudyRetrieving');
  await waitFor(() => expect(repository.retrieveStudy).toHaveBeenCalled());
  release([
    { id: 'a', order: 0 },
    { id: 'b', order: 1 },
  ]);
  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toBe(
      `/viewer?StudyInstanceUIDs=${UID}&modalitiesInStudy=XA`
    )
  );
  expect(repository.retrieveStudy).toHaveBeenCalledWith({
    modalityId: 'PACS_QUERY',
    studyInstanceUID: UID,
  });
  // The viewer follows the series still arriving.
  expect(
    JSON.parse(window.sessionStorage.getItem(PENDING_RETRIEVE_STORAGE_KEY) || '{}')[UID].jobIds
  ).toEqual(['b']);
  // The not-found page will not retrieve it a second time.
  recordViewerStudyRequest('/viewer', `?StudyInstanceUIDs=${UID}`);
  expect(takeViewerStudyToRetrieve()).toBeNull();
});

test('shows why a study cannot be opened, with a retry and a way back', async () => {
  const repository = repo({
    retrieveStudy: jest.fn(async () => {
      throw new Error('C-MOVE refused');
    }),
  });
  renderAt(`/open-study?StudyInstanceUIDs=${UID}`, repository);
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(UNKNOWN_FR));
  expect(screen.getByRole('link', { name: 'OpenStudyBackToList' }).getAttribute('href')).toBe('/');

  (repository.retrieveStudy as jest.Mock).mockResolvedValueOnce([]);
  fireEvent.click(screen.getByRole('button', { name: 'OpenStudyTryAgain' }));
  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toBe(`/viewer?StudyInstanceUIDs=${UID}`)
  );
});

const FIVE_JOBS = ['a', 'b', 'c', 'd', 'e'].map((id, order) => ({ id, order }));

test.each<[string, Partial<OpenStudyRepository>, string, string | null]>([
  [
    'every job failed: the PACS refused',
    {
      retrieveStudy: jest.fn(async () => FIVE_JOBS.slice(0, 3)),
      loadJobs: jest.fn(async () => [refusedJob('a'), refusedJob('b'), refusedJob('c')]),
    },
    REFUSED_FR,
    STATUS_DETAIL_FR,
  ],
  [
    'the PACS refuses the connection',
    {
      retrieveStudy: jest.fn(async () => FIVE_JOBS.slice(0, 3)),
      loadJobs: jest.fn(async () => [
        unreachableJob('a'),
        unreachableJob('b'),
        unreachableJob('c'),
      ]),
    },
    UNREACHABLE_FR,
    CONNECTION_DETAIL_FR,
  ],
  [
    'some series arrived, the first and others were refused',
    {
      retrieveStudy: jest.fn(async () => FIVE_JOBS),
      loadJobs: jest.fn(async () => [
        refusedJob('a'),
        arrivedJob('b'),
        refusedJob('c'),
        arrivedJob('d'),
        refusedJob('e'),
      ]),
    },
    PARTIAL_FR,
    STATUS_DETAIL_FR,
  ],
  [
    'the request was rejected',
    {
      retrieveStudy: jest.fn(async () => {
        throw { errorCode: 'ORTHANC_ERROR' };
      }),
    },
    UNKNOWN_FR,
    null,
  ],
])(
  'says why the PACS retrieval failed, and keeps saying it: %s',
  async (_name, overrides, message, detail) => {
    const consoles = (['log', 'info', 'warn', 'error'] as const).map(method =>
      jest.spyOn(console, method).mockImplementation(() => undefined)
    );
    renderAt(`/open-study?StudyInstanceUIDs=${UID}`, repo(overrides));
    const alert = await screen.findByRole('alert');
    expect(alert.querySelector('h4')?.textContent).toBe(message);
    expect(alert.querySelector('[data-cy="open-study-failure-detail"]')?.textContent ?? null).toBe(
      detail
    );
    expectNoIdentifiers(alert);
    expectNoIdentifiers(consoleText(...consoles));
    consoles.forEach(spy => spy.mockRestore());
    // Not a toast: still there later, with the retry.
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.getByRole('alert').querySelector('h4')?.textContent).toBe(message);
    expect(screen.getByRole('button', { name: 'OpenStudyTryAgain' })).toBeTruthy();
  }
);

test('a retrieval that takes too long says so', async () => {
  jest.useFakeTimers();
  try {
    renderAt(
      `/open-study?StudyInstanceUIDs=${UID}`,
      repo({
        retrieveStudy: jest.fn(async () => [{ id: 'a', order: 0 }]),
        loadJobs: jest.fn(async () => [{ id: 'a', progress: 10, state: 'Running' }]),
      })
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(601_000);
    });
    expect(screen.getByRole('alert').querySelector('h4')?.textContent).toBe(TIMED_OUT_FR);
  } finally {
    jest.useRealTimers();
  }
});

test('a direct link finds the PACS source, except for an upload', async () => {
  const pacs = { allowMove: false, targetCMoveEnabled: true };
  const loadModalities = async () => ({ A: pacs, B: pacs });
  const exam = repo({ loadModalities });
  const { unmount } = renderAt(`/open-study?StudyInstanceUIDs=${UID}`, exam);
  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toBe(`/viewer?StudyInstanceUIDs=${UID}`)
  );
  expect(exam.retrieveStudy).toHaveBeenCalledWith({ modalityId: 'A', studyInstanceUID: UID });
  unmount();

  const upload = repo({ loadModalities });
  renderAt(`/open-study?StudyInstanceUIDs=${UID}`, upload, [UID]);
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('OpenStudyNoSource'));
  expect(upload.retrieveStudy).not.toHaveBeenCalled();
});

test('a multi-study link retrieves each study and opens them together', async () => {
  const repository = repo();
  renderAt('/open-study?StudyInstanceUIDs=1.2.3,4.5.6', repository);
  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toBe(
      '/viewer?StudyInstanceUIDs=1.2.3%2C4.5.6'
    )
  );
  expect(
    (repository.retrieveStudy as jest.Mock).mock.calls.map(([r]) => r.studyInstanceUID)
  ).toEqual(['1.2.3', '4.5.6']);
});

test('viewer options of the link reach the viewer, patient keys do not', async () => {
  renderAt(
    '/open-study?StudyInstanceUIDs=1.2.3&initialSOPInstanceUID=9.9&hangingprotocolId=mpr&mrn=7',
    repo()
  );
  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toBe(
      '/viewer?StudyInstanceUIDs=1.2.3&initialSOPInstanceUID=9.9&hangingprotocolId=mpr'
    )
  );
});

test('a link without a study UID says so and retrieves nothing', async () => {
  const repository = repo();
  renderAt('/open-study?patientId=MRN1', repository);
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('OpenStudyMissing'));
  expect(screen.queryByRole('button', { name: 'OpenStudyTryAgain' })).toBeNull();
  expect(repository.loadModalities).not.toHaveBeenCalled();
});

// Same bound as the work list bulk selection (bulkStudySelection.ts).
const MAX_OPEN_STUDY_SELECTION = 10;

function studyUids(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `1.2.840.${index + 1}`);
}

test('a link longer than the viewer selection starts no PACS retrieval', async () => {
  const tooMany = studyUids(MAX_OPEN_STUDY_SELECTION + 1);
  const paths = [
    `/open-study?StudyInstanceUIDs=${tooMany.join(',')}`,
    `/open-study?${tooMany.map(uid => `StudyInstanceUIDs=${uid}`).join('&')}`,
    `/open-study?studyInstanceUIDs=${tooMany.join(',')}`,
  ];

  for (const path of paths) {
    const repository = repo();
    const view = renderAt(path, repository);
    await waitFor(() => {
      const location = screen.getByTestId('location').textContent ?? '';
      if (location.startsWith('/viewer') || screen.queryByRole('alert')) {
        return;
      }
      throw new Error('open-study has not settled');
    });
    expect((repository.retrieveStudy as jest.Mock).mock.calls).toEqual([]);
    expect(repository.loadModalities).not.toHaveBeenCalled();
    expect(repository.isStored).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByTestId('location').textContent?.startsWith('/open-study')).toBe(true);
    expect(window.sessionStorage.getItem(PENDING_RETRIEVE_STORAGE_KEY)).toBeNull();
    view.unmount();
  }

  const allowed = studyUids(MAX_OPEN_STUDY_SELECTION);
  const repository = repo();
  const allowedView = renderAt(`/open-study?StudyInstanceUIDs=${allowed.join(',')}`, repository);
  await waitFor(() =>
    expect(
      screen.getByTestId('location').textContent?.startsWith('/viewer?StudyInstanceUIDs=')
    ).toBe(true)
  );
  expect(
    (repository.retrieveStudy as jest.Mock).mock.calls.map(([request]) => request.studyInstanceUID)
  ).toEqual(allowed);
  allowedView.unmount();

  const duplicates = repo();
  const repeatedUid = Array(MAX_OPEN_STUDY_SELECTION + 5)
    .fill('1.2.840.9')
    .join(',');
  const duplicateView = renderAt(`/open-study?StudyInstanceUIDs=${repeatedUid}`, duplicates);
  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toBe('/viewer?StudyInstanceUIDs=1.2.840.9')
  );
  expect(
    (duplicates.retrieveStudy as jest.Mock).mock.calls.map(([request]) => request.studyInstanceUID)
  ).toEqual(['1.2.840.9']);
  duplicateView.unmount();
});

test('opens the viewer with a full page load under the router basename', () => {
  const replace = jest.fn();
  openViewerWithPageLoad('/viewer?StudyInstanceUIDs=1.2', {
    config: { routerBasename: '/base/' },
    location: { replace },
  } as unknown as Window);
  expect(replace).toHaveBeenCalledWith('/base/viewer?StudyInstanceUIDs=1.2');
  openViewerWithPageLoad('/viewer?StudyInstanceUIDs=1.2', {
    location: { replace },
  } as unknown as Window);
  expect(replace).toHaveBeenLastCalledWith('/viewer?StudyInstanceUIDs=1.2');
  // routerBasename unset: the PUBLIC_URL fallback, as OHIF's router uses.
  openViewerWithPageLoad('/viewer?StudyInstanceUIDs=1.2', {
    config: {},
    PUBLIC_URL: '/pacs/',
    location: { replace },
  } as unknown as Window);
  expect(replace).toHaveBeenLastCalledWith('/pacs/viewer?StudyInstanceUIDs=1.2');
});
