import { createExamRetriever, ExamRetrievalError } from './examRetrieval';
import type { PacsRetrieveFailure } from '@pacs-ai/extension-inference/src/studyRefresh/pacsRetrieveFailure';
import {
  arrivedJob,
  expectNoIdentifiers,
  PARTIAL,
  REFUSED,
  refusedJob,
  UNREACHABLE,
  unreachableJob,
} from '@pacs-ai/extension-inference/src/studyRefresh/pacsRetrieveFailure.testSupport';
import {
  SELECTED_DICOM_MODALITY_STORAGE_KEY,
  STUDY_SOURCE_MODALITY_STORAGE_KEY,
} from '@pacs-ai/extension-inference/src/studyRefresh/sourceModality';

const STUDY = '1.2.826.0.1.3680043.10.1';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

function repository(overrides = {}) {
  return {
    loadModalities: jest.fn(async () => ({ PACS1: { allowMove: true } })),
    retrieveStudy: jest.fn(async () => ['job-1', 'job-2']),
    loadJobs: jest
      .fn()
      .mockResolvedValueOnce([{ progress: 40 }, { progress: 60 }])
      .mockResolvedValue([{ progress: 100 }, { progress: 100 }]),
    ...overrides,
  };
}

describe('AI predictions exam retrieval', () => {
  test.each<[string, unknown[], PacsRetrieveFailure]>([
    ['every job is Failure', [refusedJob('a'), refusedJob('b'), refusedJob('c')], REFUSED],
    [
      'the PACS refuses the connection',
      [unreachableJob('a'), unreachableJob('b'), unreachableJob('c')],
      UNREACHABLE,
    ],
    [
      'some arrived, some were refused',
      [arrivedJob('a'), refusedJob('b'), arrivedJob('c'), refusedJob('d'), refusedJob('e')],
      PARTIAL,
    ],
  ])('says why the retrieval failed: %s', async (_name, jobs, expected) => {
    const retriever = createExamRetriever(repository({ loadJobs: jest.fn(async () => jobs) }), {
      wait: async () => undefined,
      sessionStorage: memoryStorage(),
    });
    const error = await retriever.retrieve(STUDY, 'PACS1', () => undefined).catch(caught => caught);
    expect(error).toBeInstanceOf(ExamRetrievalError);
    expect(error.failure).toEqual(expected);
    expectNoIdentifiers(JSON.stringify({ ...error, message: error.message }));
  });

  test('an error made without a cause goes by its reason', () => {
    expect(new ExamRetrievalError('timedOut').failure.reason).toBe('timedOut');
    expect(new ExamRetrievalError('startFailed').failure.reason).toBe('unknown');
  });

  test('resolves the PACS source once per page and retrieves with progress', async () => {
    const api = repository();
    const session = memoryStorage();
    const retriever = createExamRetriever(api, {
      wait: async () => undefined,
      sessionStorage: session,
      localStorage: memoryStorage(),
    });
    expect(await retriever.source(STUDY)).toBe('PACS1');
    expect(await retriever.source('1.2.3')).toBe('PACS1');
    expect(api.loadModalities).toHaveBeenCalledTimes(1);

    const progress: Array<number | null> = [];
    expect(await retriever.retrieve(STUDY, 'PACS1', value => progress.push(value))).toBe(true);
    expect(api.retrieveStudy).toHaveBeenCalledWith({
      modalityId: 'PACS1',
      studyInstanceUID: STUDY,
    });
    expect(progress).toEqual([50, 100]);
    // The viewer's "Refresh study from PACS" then knows where the study came from.
    expect(session.getItem(STUDY_SOURCE_MODALITY_STORAGE_KEY)).toBe(
      JSON.stringify([[STUDY, 'PACS1']])
    );
  });

  describe('nobody chose a source', () => {
    const pacs = { allowMove: false, targetCMoveEnabled: true };
    const guessing = (overrides = {}, uploads = async () => new Set<string>()) => {
      const session = memoryStorage();
      const api = repository({
        loadModalities: jest.fn(async () => ({
          STORE: { targetCMoveEnabled: false },
          A: pacs,
          B: pacs,
        })),
        loadJobs: jest.fn(async () => [{ progress: 100 }]),
        ...overrides,
      });
      const retriever = createExamRetriever(api, {
        wait: async () => undefined,
        sessionStorage: session,
        localStorage: memoryStorage({ [SELECTED_DICOM_MODALITY_STORAGE_KEY]: 'STORE' }),
        loadUploadedStudyUIDs: uploads,
      });
      const asked = () => api.retrieveStudy.mock.calls.map(([r]) => r.modalityId);
      return { retriever, session, asked };
    };

    test('asks each PACS once until one delivers, and does not record it', async () => {
      const onlyOnB = guessing({
        retrieveStudy: jest.fn(async ({ modalityId }) => {
          if (modalityId !== 'B') {
            throw { errorCode: 'MISSING_RECORD' };
          }
          return ['job-1'];
        }),
      });
      expect(await onlyOnB.retriever.source(STUDY)).toBe('A');
      expect(await onlyOnB.retriever.retrieve(STUDY, 'A', () => undefined)).toBe(true);
      expect(onlyOnB.asked()).toEqual(['A', 'B']);
      expect(onlyOnB.session.getItem(STUDY_SOURCE_MODALITY_STORAGE_KEY)).toBeNull();

      const nowhere = guessing({
        retrieveStudy: jest.fn().mockRejectedValue({ errorCode: 'MISSING_RECORD' }),
      });
      await nowhere.retriever.source(STUDY);
      await expect(nowhere.retriever.retrieve(STUDY, 'A', () => undefined)).rejects.toMatchObject({
        reason: 'noSource',
      });
      expect(nowhere.asked()).toEqual(['A', 'B']);
    });

    test.each([
      ['a request timeout', new Error('timeout of 300000ms exceeded')],
      ['a server error', { errorCode: 'ORTHANC_ERROR' }],
      ['an expired session', { errorCode: 'UNAUTHORIZED_ACCESS' }],
    ])('stops at %s, and can be tried again', async (_, error) => {
      const { retriever, asked } = guessing({
        retrieveStudy: jest.fn().mockRejectedValueOnce(error).mockResolvedValue(['job-1']),
      });
      await retriever.source(STUDY);
      await expect(retriever.retrieve(STUDY, 'A', () => undefined)).rejects.toMatchObject({
        reason: 'startFailed',
      });
      expect(asked()).toEqual(['A']);
      expect(await retriever.retrieve(STUDY, 'A', () => undefined)).toBe(true);
    });

    test('has no source for an upload, or while uploads cannot be read', async () => {
      const upload = guessing({}, async () => new Set([STUDY]));
      expect(await upload.retriever.source(STUDY)).toBeNull();
      const unknown = guessing({}, async () => {
        throw new Error('503');
      });
      await expect(unknown.retriever.source(STUDY)).rejects.toThrow('503');
    });
  });

  test('the first PACS when the tenant has several and none was chosen', async () => {
    const api = repository({
      loadModalities: jest.fn(async () => ({
        A: { targetCMoveEnabled: false },
        B: {},
        C: {},
      })),
    });
    const retriever = createExamRetriever(api, {
      sessionStorage: memoryStorage(),
      localStorage: memoryStorage(),
      loadUploadedStudyUIDs: async () => new Set(),
    });
    expect(await retriever.source(STUDY)).toBe('B');
    const chosen = createExamRetriever(api, {
      sessionStorage: memoryStorage(),
      localStorage: memoryStorage({ [SELECTED_DICOM_MODALITY_STORAGE_KEY]: 'C' }),
    });
    expect(await chosen.source(STUDY)).toBe('C');
  });

  test('a retrieval that cannot start, fails or takes too long is reported', async () => {
    const options = { wait: async () => undefined, sessionStorage: memoryStorage() };
    const notStarted = createExamRetriever(
      repository({ retrieveStudy: jest.fn().mockRejectedValue({ errorCode: 'X' }) }),
      options
    );
    await expect(notStarted.retrieve(STUDY, 'PACS1', () => undefined)).rejects.toMatchObject({
      reason: 'startFailed',
      failure: { reason: 'unknown' },
    });

    const failed = createExamRetriever(
      repository({ loadJobs: jest.fn(async () => [{ progress: 10, state: 'Failure' }]) }),
      options
    );
    const failure = await failed.retrieve(STUDY, 'PACS1', () => undefined).catch(error => error);
    expect(failure).toBeInstanceOf(ExamRetrievalError);
    expect(failure.reason).toBe('failed');
    expect(failure.failure).toEqual({
      reason: 'unknown',
      arrived: 0,
      total: 1,
      detail: null,
      status: null,
    });

    let clock = 0;
    const slow = createExamRetriever(
      repository({ loadJobs: jest.fn(async () => [{ progress: 10 }]) }),
      {
        ...options,
        timeoutMs: 1000,
        wait: async () => {
          clock += 600;
        },
      }
    );
    const originalNow = Date.now;
    Date.now = () => clock;
    try {
      await expect(slow.retrieve(STUDY, 'PACS1', () => undefined)).rejects.toMatchObject({
        reason: 'timedOut',
        failure: { reason: 'timedOut', arrived: 0, total: 1 },
      });
    } finally {
      Date.now = originalNow;
    }
  });
});
