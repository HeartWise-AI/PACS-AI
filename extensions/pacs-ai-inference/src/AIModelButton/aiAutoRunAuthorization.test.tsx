import React from 'react';
import { storeSession } from '@pacs-ai/extension-core/src/service/pageSession';
import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import { pacsAiModelsService } from '@pacs-ai/extension-core/src/services/PacsAiModelsService';
import { pacsAiStudyContextService } from '@pacs-ai/extension-core/src/services/PacsAiStudyContextService';
import { aiAnalysisPath } from '@pacs-ai/extension-core/src/utils/aiAnalysisUrl';
import OpenStudy from '../../../pacs-ai-shell/src/routes/OpenStudy/OpenStudy';
import type { OpenStudyRepository } from '../studyRefresh/openStudyRetrieve';
import { resetWakingModels } from '../runningJobs/wakingModelsStore';
import { ViewerModelResultsProvider } from '../viewerResults/ViewerModelResultsProvider';
import AIModelButton from './AIModelButton';

/**
 * "Analyse with AI" may queue model runs only for the upload that armed it.
 * That arm is one sessionStorage grant, key `pacsai.aiAutoRunNonce`, value
 * `{ studyInstanceUID, nonce }`. `aiAnalysisPath` writes it and puts `nonce`
 * in the `aiAutoRun` parameter. The viewer starts runs only when the parameter
 * equals that nonce and the study is the one in the grant, then deletes the
 * grant before it asks which models are sleeping. A later change to the
 * address or the grant does not retarget the runs.
 */
const AI_AUTORUN_NONCE_STORAGE_KEY = 'pacsai.aiAutoRunNonce';
const PLACEHOLDER_SESSION_TOKEN = 'placeholder-session-token';

const STUDY_A = '1.2.840.113619.2.55';
const STUDY_B = '1.2.840.113619.2.66';

jest.mock('axios', () => ({
  __esModule: true,
  default: {
    create: () => mockCreateClient(),
  },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en' },
  }),
}));

jest.mock('@pacs-ai/extension-core/src/inferenceProcessing/InferenceProcessingProvider', () => ({
  useOptionalInferenceProcessing: () => ({
    canViewStudyProcessingRunHistory: true,
    canUseStudyProcessingREST: true,
  }),
}));

jest.mock('@pacs-ai/extension-core/src/service/userService', () => ({ logoutUser: jest.fn() }));
jest.mock('../utils/addSegmentation', () => ({ addSegmentationFromLabelmap: jest.fn() }));
jest.mock('../viewerResults/ViewerModelResultDrawer', () => () => null);
jest.mock('../viewerResults/ViewerModelResultReadyNotice', () => () => null);
jest.mock('../runningJobs/ViewerRunningJobsIndicator', () => ({
  ViewerRunningJobsIndicator: () => null,
}));
jest.mock('../JSONOutputModeModal', () => () => null);
jest.mock('../WebappOutputModeModal', () => () => null);
jest.mock('../HTMLOutputModeModal', () => () => null);
jest.mock('../PDFOutputModeModal', () => () => null);
jest.mock('@pacs-ai/ui/src/components/SelectSeriesModal', () => () => null);

type HttpCall = {
  method: string;
  url: string;
  data?: unknown;
  params?: { includeSleeping?: boolean };
  headers: { Authorization?: string };
  grantAtSend: string | null;
};

const mockHttp: {
  requests: HttpCall[];
  holdSleepingList: Promise<void> | null;
  sleepingListStarted: boolean;
  grantAtSleepingList: string | null;
  sleepingModels: Array<Record<string, unknown>>;
  runningAfterWake: Array<Record<string, unknown>>;
  resultsByStudy: Record<string, Array<Record<string, unknown>>>;
} = {
  requests: [],
  holdSleepingList: null,
  sleepingListStarted: false,
  grantAtSleepingList: null,
  sleepingModels: [],
  runningAfterWake: [],
  resultsByStudy: {},
};

function mockCreateClient() {
  const client: {
    requestHandler: ((config: HttpCall) => HttpCall) | null;
    interceptors: {
      request: { use: (fn: (config: HttpCall) => HttpCall) => void };
      response: { use: () => void };
    };
    get: (
      url: string,
      config?: { params?: { includeSleeping?: boolean } }
    ) => Promise<{ data: unknown }>;
    post: (url: string, data?: unknown) => Promise<{ data: unknown }>;
  } = {
    requestHandler: null,
    interceptors: {
      request: { use: fn => void (client.requestHandler = fn) },
      response: { use: () => undefined },
    },
    get: (url, config) => mockDispatch(client, 'get', url, undefined, config),
    post: (url, data) => mockDispatch(client, 'post', url, data),
  };
  return client;
}

function mockBody(method: string, url: string, params?: { includeSleeping?: boolean }): unknown {
  if (method === 'get' && url.includes('/latest-results')) {
    const study = decodeURIComponent(url.match(/\/studies\/([^/]+)\/latest-results/)?.[1] ?? '');
    return { results: mockHttp.resultsByStudy[study] ?? [] };
  }
  if (method === 'get' && url.includes('/available')) {
    const models = params?.includeSleeping ? mockHttp.sleepingModels : mockHttp.runningAfterWake;
    return { success: true, message: '', data: models };
  }
  if (method === 'post' && url.endsWith('/run')) {
    return { runId: 'run-1', executionId: 'exec-1', modelName: 'Model', modelVersion: '1' };
  }
  if (method === 'post' && url.endsWith('/wake')) {
    return {
      success: true,
      message: '',
      data: { state: 'waking', containerId: 'container-sleep' },
    };
  }
  return {};
}

async function mockDispatch(
  client: { requestHandler: ((config: HttpCall) => HttpCall) | null },
  method: string,
  url: string,
  data?: unknown,
  config?: { params?: { includeSleeping?: boolean } }
): Promise<{ data: unknown }> {
  const call: HttpCall = {
    method,
    url,
    data,
    params: config?.params,
    headers: {},
    grantAtSend: null,
  };
  const next = client.requestHandler ? client.requestHandler(call) : call;
  next.grantAtSend = window.sessionStorage.getItem(AI_AUTORUN_NONCE_STORAGE_KEY);
  mockHttp.requests.push(next);
  const holdsSleepingList =
    method === 'get' &&
    url.includes('/available') &&
    config?.params?.includeSleeping &&
    mockHttp.holdSleepingList;
  if (holdsSleepingList) {
    mockHttp.sleepingListStarted = true;
    mockHttp.grantAtSleepingList = next.grantAtSend;
    await mockHttp.holdSleepingList;
  }
  return { data: mockBody(method, url, config?.params) };
}

const xaModel = {
  modelId: 'deepcoro',
  containerId: 'container-xa',
  containerName: 'deepcoro',
  modelName: 'DeepCORO-JEPA',
  version: '1.3.0',
  outputMode: 'HTML',
  supportedDicomModalities: ['XA'],
  supportedAdditionalMetadata: [],
};
const storedModel = {
  ...xaModel,
  modelId: 'cathef',
  containerId: 'container-xa-2',
  containerName: 'cathef',
  modelName: 'CathEF',
};
const jsonModel = {
  ...xaModel,
  modelId: 'views',
  containerId: 'container-json',
  containerName: 'views',
  modelName: 'ViewClassifier',
  outputMode: 'JSON',
};
const sleepingModel = {
  ...xaModel,
  modelId: 'sleep',
  containerId: 'container-sleep',
  containerName: 'sleep',
  modelName: 'SleepingXA',
  state: 'sleeping',
  registrationId: 'reg-sleep',
};

const showAlert = jest.fn();
let mounted: { unmount: () => void } | null = null;

function readGrant(): { studyInstanceUID?: string; nonce?: string } | null {
  const raw = window.sessionStorage.getItem(AI_AUTORUN_NONCE_STORAGE_KEY);
  return raw ? (JSON.parse(raw) as { studyInstanceUID?: string; nonce?: string }) : null;
}

function flagOf(path: string): string | null {
  return new URLSearchParams(path.split('?')[1] ?? '').get('aiAutoRun');
}

function posts(kind: 'run' | 'wake'): HttpCall[] {
  const suffix = kind === 'run' ? '/run' : '/wake';
  return mockHttp.requests.filter(call => call.method === 'post' && call.url.endsWith(suffix));
}

function predictPosts(): HttpCall[] {
  return mockHttp.requests.filter(call => call.method === 'post' && call.url.includes('/predict'));
}

function studyOf(call: HttpCall): string {
  return decodeURIComponent(call.url.match(/\/studies\/([^/]+)\//)?.[1] ?? '');
}

function modelOf(call: HttpCall): string {
  return decodeURIComponent(call.url.match(/\/models\/([^/]+)\/run$/)?.[1] ?? '');
}

function setStudies(...uids: string[]) {
  pacsAiStudyContextService.setSelectedModalities({
    XA: {
      modality: 'XA',
      studies: uids.map(uid => ({ studyInstanceUID: uid, date: '2026-11-26', description: 'XA' })),
    },
  });
}

function openRepo(): OpenStudyRepository {
  return {
    loadModalities: jest.fn(async () => ({ PACS_QUERY: {} })),
    retrieveStudy: jest.fn(async () => []),
    loadJobs: jest.fn(async () => []),
    isStored: jest.fn(async () => false),
  };
}

function mountViewer(models: Array<Record<string, unknown>>) {
  mounted?.unmount();
  mounted = render(
    <MemoryRouter>
      <AlertContext.Provider value={showAlert}>
        <ViewerModelResultsProvider
          studyInstanceUID={STUDY_A}
          servicesManager={{ services: {} }}
          pollIntervalMs={60_000}
        >
          <AIModelButton
            servicesManager={{ services: {} }}
            inferenceAvailableModels={models}
          />
        </ViewerModelResultsProvider>
      </AlertContext.Provider>
    </MemoryRouter>
  );
}

async function settle() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 100));
  });
}

beforeEach(() => {
  mockHttp.requests = [];
  mockHttp.holdSleepingList = null;
  mockHttp.sleepingListStarted = false;
  mockHttp.grantAtSleepingList = null;
  mockHttp.sleepingModels = [];
  mockHttp.runningAfterWake = [];
  mockHttp.resultsByStudy = {
    [STUDY_A]: [
      {
        modelName: storedModel.modelName,
        containerId: storedModel.containerId,
        modelVersion: storedModel.version,
        completedAt: '2026-11-10T10:00:00Z',
      },
    ],
  };
  showAlert.mockClear();
  window.sessionStorage.clear();
  window.localStorage.clear();
  storeSession(PLACEHOLDER_SESSION_TOKEN);
  window.history.replaceState(null, '', '/');
  pacsAiStudyContextService.reset();
  pacsAiModelsService.reset();
  resetWakingModels();
  setStudies(STUDY_A);
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  jest.useRealTimers();
});

test('analyse-with-AI arms a one-time nonce for that study and no other', () => {
  const first = aiAnalysisPath(STUDY_A);
  const firstNonce = flagOf(first);
  expect(readGrant()).toMatchObject({ studyInstanceUID: STUDY_A, nonce: firstNonce });
  expect(firstNonce).toEqual(expect.stringMatching(/^[A-Za-z0-9_-]{22,}$/));

  const second = aiAnalysisPath(STUDY_B);
  const secondNonce = flagOf(second);
  expect(secondNonce).not.toBe(firstNonce);
  expect(readGrant()).toMatchObject({ studyInstanceUID: STUDY_B, nonce: secondNonce });
  expect(posts('run')).toHaveLength(0);
  expect(posts('wake')).toHaveLength(0);
});

test('a viewer link with aiAutoRun=1 does not queue, wake, or predict', async () => {
  mockHttp.sleepingModels = [sleepingModel];
  window.history.replaceState(
    null,
    '',
    `/viewer?StudyInstanceUIDs=${STUDY_A}&aiAutoRun=1&initialSeriesInstanceUID=9.9.9`
  );
  mountViewer([xaModel, storedModel, jsonModel]);
  await settle();

  expect(posts('run')).toEqual([]);
  expect(posts('wake')).toEqual([]);
  expect(predictPosts()).toEqual([]);
});

test('an open-study link with aiAutoRun=1 does not queue or wake models', async () => {
  mockHttp.sleepingModels = [sleepingModel];
  const opened: string[] = [];
  const view = render(
    <MemoryRouter
      initialEntries={[
        `/open-study?StudyInstanceUIDs=${STUDY_A}&aiAutoRun=1&initialSeriesInstanceUID=9.9.9`,
      ]}
    >
      <Routes>
        <Route
          path="/open-study"
          element={
            <OpenStudy
              repository={openRepo()}
              openViewer={path => opened.push(path)}
            />
          }
        />
      </Routes>
    </MemoryRouter>
  );
  await waitFor(() => expect(opened).toHaveLength(1));
  view.unmount();

  window.history.replaceState(null, '', opened[0]);
  mountViewer([xaModel, storedModel, jsonModel]);
  await settle();

  expect(posts('run')).toEqual([]);
  expect(posts('wake')).toEqual([]);
});

test('a stored grant does not authorize aiAutoRun=1', async () => {
  window.sessionStorage.setItem(
    AI_AUTORUN_NONCE_STORAGE_KEY,
    JSON.stringify({ studyInstanceUID: STUDY_A, nonce: 'a'.repeat(22) })
  );
  window.history.replaceState(null, '', `/viewer?StudyInstanceUIDs=${STUDY_A}&aiAutoRun=1`);
  mountViewer([xaModel, storedModel, jsonModel]);
  await settle();

  expect(posts('run')).toEqual([]);
  expect(posts('wake')).toEqual([]);
  expect(readGrant()).toMatchObject({ studyInstanceUID: STUDY_A, nonce: 'a'.repeat(22) });
});

test('a grant for one study does not run another study that presents the same nonce', async () => {
  const nonce = 'b'.repeat(22);
  window.sessionStorage.setItem(
    AI_AUTORUN_NONCE_STORAGE_KEY,
    JSON.stringify({ studyInstanceUID: STUDY_A, nonce })
  );
  setStudies(STUDY_A, STUDY_B);
  window.history.replaceState(null, '', `/viewer?StudyInstanceUIDs=${STUDY_B}&aiAutoRun=${nonce}`);
  mountViewer([xaModel, storedModel, jsonModel]);
  await settle();

  expect(posts('run')).toEqual([]);
  expect(posts('wake')).toEqual([]);
});

test('an armed link runs each runnable model of that study once, then the nonce is spent', async () => {
  let releaseSleepingList: () => void = () => undefined;
  mockHttp.holdSleepingList = new Promise(resolve => {
    releaseSleepingList = resolve;
  });
  setStudies(STUDY_A, STUDY_B);
  const path = `${aiAnalysisPath(STUDY_A)}&initialSeriesInstanceUID=9.9.9`;
  const nonce = flagOf(path);
  window.history.replaceState(null, '', path);
  mountViewer([xaModel, storedModel, jsonModel]);

  await waitFor(() => expect(mockHttp.sleepingListStarted).toBe(true));
  expect(mockHttp.grantAtSleepingList).toBeNull();
  window.sessionStorage.setItem(
    AI_AUTORUN_NONCE_STORAGE_KEY,
    JSON.stringify({ studyInstanceUID: STUDY_B, nonce: 'c'.repeat(22) })
  );
  window.history.replaceState(
    null,
    '',
    `/viewer?StudyInstanceUIDs=${STUDY_B}&aiAutoRun=${'c'.repeat(22)}`
  );
  mockHttp.holdSleepingList = null;
  releaseSleepingList();
  await settle();

  expect(posts('run').map(call => [studyOf(call), modelOf(call)])).toEqual([
    [STUDY_A, xaModel.containerId],
  ]);
  // The run says it was started by the upload auto-run (AI usage log).
  expect(posts('run')[0].data).toEqual({ origin: 'upload-autorun' });
  expect(posts('run')[0].headers.Authorization).toBe(`Bearer ${PLACEHOLDER_SESSION_TOKEN}`);
  expect(posts('wake')).toEqual([]);
  expect(predictPosts()).toEqual([]);

  mounted?.unmount();
  mounted = null;
  mockHttp.requests = [];
  window.history.replaceState(null, '', `/viewer?StudyInstanceUIDs=${STUDY_A}&aiAutoRun=${nonce}`);
  mountViewer([xaModel, storedModel, jsonModel]);
  await settle();
  expect(posts('run')).toEqual([]);
});

test('an armed link wakes a sleeping model and then queues it; aiAutoRun=1 does not', async () => {
  jest.useFakeTimers();
  mockHttp.sleepingModels = [sleepingModel];
  mockHttp.runningAfterWake = [{ ...sleepingModel, state: 'running' }];
  const path = aiAnalysisPath(STUDY_A);
  window.history.replaceState(null, '', path);
  mountViewer([]);

  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  mockHttp.sleepingModels = mockHttp.runningAfterWake;
  await act(async () => {
    await jest.advanceTimersByTimeAsync(5_000);
  });

  expect(posts('wake').map(call => call.url)).toEqual([
    `/v1/inference/model/proxy/${sleepingModel.registrationId}/wake`,
  ]);
  expect(posts('wake')[0].headers.Authorization).toBe(`Bearer ${PLACEHOLDER_SESSION_TOKEN}`);
  expect(posts('wake')[0].grantAtSend).toBeNull();
  expect(posts('run').map(call => [studyOf(call), modelOf(call)])).toEqual([
    [STUDY_A, sleepingModel.containerId],
  ]);

  mounted?.unmount();
  mounted = null;
  mockHttp.requests = [];
  jest.useRealTimers();
  mockHttp.sleepingModels = [sleepingModel];
  window.history.replaceState(null, '', `/viewer?StudyInstanceUIDs=${STUDY_A}&aiAutoRun=1`);
  mountViewer([]);
  await settle();
  expect(posts('wake')).toEqual([]);
  expect(posts('run')).toEqual([]);
});
