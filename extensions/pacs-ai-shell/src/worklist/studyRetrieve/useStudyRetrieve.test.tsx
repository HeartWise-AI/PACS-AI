import { act, renderHook } from '@testing-library/react';
import type { OpenStudyRepository } from '@pacs-ai/extension-inference/src/studyRefresh/openStudyRetrieve';
import { useStudyRetrieve } from './useStudyRetrieve';
import {
  consoleText,
  expectNoIdentifiers,
  REFUSED,
  refusedJob,
  UNREACHABLE,
  unreachableJob,
} from '@pacs-ai/extension-inference/src/studyRefresh/pacsRetrieveFailure.testSupport';

const UID = '1.2.840.10008.1';

function setup(overrides: Partial<OpenStudyRepository> = {}, modalityId: string | null = 'PACS') {
  const api: jest.Mocked<OpenStudyRepository> = {
    loadModalities: jest.fn(async () => ({ A: {}, B: {} })),
    retrieveStudy: jest.fn(async () => [{ id: 'a', order: 0 }]),
    loadJobs: jest.fn(async () => [{ id: 'a', progress: 10, state: 'Running' }]),
    isStored: jest.fn(async () => false),
    ...overrides,
  } as never;
  const signals: AbortSignal[] = [];
  const onOpen = jest.fn();
  const onUnauthorized = jest.fn();
  const view = renderHook(() =>
    useStudyRetrieve(signal => {
      signals.push(signal);
      return api;
    })
  );
  const start = () =>
    act(async () => {
      void view.result.current.start({ studyInstanceUID: UID, modalityId, onOpen, onUnauthorized });
    });
  return { api, signals, onOpen, onUnauthorized, start, ...view };
}

const elapse = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let warn: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers();
  sessionStorage.clear();
  localStorage.clear();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  warn.mockRestore();
});

describe('useStudyRetrieve', () => {
  test('retrieves from the selected modality, reports progress and opens once', async () => {
    const h = setup({
      retrieveStudy: jest.fn(async () => [
        { id: 'a', order: 0 },
        { id: 'b', order: 1 },
      ]),
      loadJobs: jest
        .fn()
        .mockResolvedValueOnce([
          { id: 'a', progress: 10, state: 'Running' },
          { id: 'b', progress: 0, state: 'Pending' },
        ])
        .mockResolvedValue([
          { id: 'a', progress: 100, state: 'Success' },
          { id: 'b', progress: 0, state: 'Running' },
        ]),
    });
    await h.start();
    expect(h.result.current.phase).toEqual({ status: 'working', percent: 0 });
    // A second click while working starts nothing.
    await h.start();
    expect(h.api.retrieveStudy).toHaveBeenCalledTimes(1);
    expect(h.api.retrieveStudy).toHaveBeenCalledWith({ modalityId: 'PACS', studyInstanceUID: UID });
    expect(h.api.loadModalities).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(1);

    await elapse(1000);
    expect(h.onOpen).toHaveBeenCalledTimes(1);
    expect(h.onOpen).toHaveBeenCalledWith(['b']);
    expect(h.result.current.phase).toEqual({ status: 'idle' });
    expect(jest.getTimerCount()).toBe(0);
  });

  test.each<[string, Partial<OpenStudyRepository>, string | null, number, string]>([
    [
      'the retrieve request fails (HTTP 500)',
      {
        retrieveStudy: async () => {
          throw { success: false };
        },
      },
      'PACS',
      0,
      'retrieveFailed',
    ],
    [
      'the store cannot be asked either',
      {
        retrieveStudy: async () => {
          throw {};
        },
        isStored: async () => {
          throw {};
        },
      },
      'PACS',
      0,
      'retrieveFailed',
    ],
    [
      'the job failed',
      { loadJobs: async () => [{ id: 'a', progress: 20, state: 'Failure' }] },
      'PACS',
      0,
      'retrieveFailed',
    ],
    [
      'the job failed at progress 100',
      { loadJobs: async () => [{ id: 'a', progress: 100, state: 'Failure' }] },
      'PACS',
      0,
      'retrieveFailed',
    ],
    [
      'the PACS sources cannot be listed',
      {
        loadModalities: async () => {
          throw {};
        },
      },
      null,
      0,
      'unavailable',
    ],
    ['no modality is selected', {}, null, 0, 'noSource'],
    [
      'the job status cannot be read',
      {
        loadJobs: async () => {
          throw {};
        },
      },
      'PACS',
      3_000,
      'unavailable',
    ],
    [
      'the job stays paused',
      { loadJobs: async () => [{ id: 'a', progress: 20, state: 'Paused' }] },
      'PACS',
      601_000,
      'timedOut',
    ],
    ['the job list stays empty', { loadJobs: async () => [] }, 'PACS', 601_000, 'timedOut'],
    ['the retrieve never ends', {}, 'PACS', 601_000, 'timedOut'],
  ])('ends in failed when %s', async (_name, overrides, modalityId, ms, reason) => {
    const h = setup(overrides, modalityId);
    await h.start();
    await elapse(ms);
    expect(h.result.current.phase).toMatchObject({ status: 'failed', reason });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(UID);
    expect(jest.getTimerCount()).toBe(0);

    act(() => h.result.current.close());
    expect(h.result.current.phase).toEqual({ status: 'idle' });
    await elapse(5_000);
    expect(h.onOpen).not.toHaveBeenCalled();
  });

  test.each<[string, unknown[], unknown]>([
    ['the PACS refused every series', [refusedJob('a'), refusedJob('b'), refusedJob('c')], REFUSED],
    [
      'the PACS refuses the connection',
      [unreachableJob('a'), unreachableJob('b'), unreachableJob('c')],
      UNREACHABLE,
    ],
  ])('the failed phase says why, the log only the reason: %s', async (_name, jobs, failure) => {
    const h = setup({ loadJobs: async () => jobs as never }, 'PACS');
    await h.start();
    await elapse(0);
    expect(h.result.current.phase).toEqual({ status: 'failed', reason: 'retrieveFailed', failure });
    expect(warn.mock.calls).toEqual([['Work list: study retrieve failed (retrieveFailed)']]);
    expectNoIdentifiers(consoleText(warn));
    expectNoIdentifiers(JSON.stringify(h.result.current.phase));
  });

  test('cancel aborts the retrieve request; its late success opens nothing', async () => {
    const answer = deferred<Array<{ id: string; order: number }>>();
    const h = setup({ retrieveStudy: () => answer.promise });
    await h.start();
    act(() => h.result.current.cancel());
    expect(h.signals[0].aborted).toBe(true);
    expect(h.result.current.phase).toEqual({ status: 'idle' });

    await act(async () => answer.resolve([]));
    await elapse(5_000);
    expect(h.onOpen).not.toHaveBeenCalled();
    expect(h.api.loadJobs).not.toHaveBeenCalled();
    expect(h.result.current.phase).toEqual({ status: 'idle' });
  });

  test('a cancelled request that rejects neither fails the modal nor asks the store', async () => {
    const answer = deferred<never>();
    const h = setup({ retrieveStudy: () => answer.promise });
    await h.start();
    act(() => h.result.current.cancel());
    await act(async () => answer.reject({}));
    expect(h.result.current.phase).toEqual({ status: 'idle' });
    expect(h.api.isStored).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  test('cancel stops the polling, and its late status does not touch the next retrieve', async () => {
    const status = deferred<Array<{ id: string; progress: number; state: string }>>();
    const loadJobs = jest
      .fn()
      .mockReturnValueOnce(status.promise)
      .mockResolvedValue([{ id: 'a', progress: 10, state: 'Running' }]);
    const h = setup({ loadJobs });
    await h.start();
    act(() => h.result.current.cancel());
    await h.start();
    await act(async () => status.resolve([{ id: 'a', progress: 100, state: 'Success' }]));
    expect(h.onOpen).not.toHaveBeenCalled();
    expect(h.result.current.phase).toEqual({ status: 'working', percent: 0 });

    act(() => h.result.current.cancel());
    const calls = loadJobs.mock.calls.length;
    await elapse(10_000);
    expect(loadJobs).toHaveBeenCalledTimes(calls);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('leaving the work list aborts the run and clears the timer', async () => {
    const h = setup();
    await h.start();
    const calls = h.api.loadJobs.mock.calls.length;
    h.unmount();
    expect(h.signals[0].aborted).toBe(true);
    await elapse(10_000);
    expect(h.api.loadJobs).toHaveBeenCalledTimes(calls);
    expect(jest.getTimerCount()).toBe(0);
    expect(h.onOpen).not.toHaveBeenCalled();
  });

  test.each<[string, string | null]>([
    ['loadModalities', null],
    ['retrieveStudy', 'PACS'],
    ['loadJobs', 'PACS'],
  ])('a session refused by %s is reported and never opens the viewer', async (call, modalityId) => {
    const refuse = jest.fn(async () => {
      throw { errorCode: 'UNAUTHORIZED_ACCESS', message: 'Unauthorized' };
    });
    const h = setup({ [call]: refuse, isStored: async () => true }, modalityId);
    await h.start();
    await elapse(5_000);
    expect(refuse).toHaveBeenCalledTimes(1);
    expect(h.onUnauthorized).toHaveBeenCalledTimes(1);
    expect(h.onUnauthorized).toHaveBeenCalledWith('Unauthorized');
    expect(h.result.current.phase).toEqual({ status: 'failed', reason: 'retrieveFailed' });
    expect(h.onOpen).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });
});
