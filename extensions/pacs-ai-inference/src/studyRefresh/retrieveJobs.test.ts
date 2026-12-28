import { pollRetrieveJobs, RetrieveJobsError, summarizeRetrieveJobs } from './retrieveJobs';
import {
  arrivedJob,
  expectNoIdentifiers,
  PARTIAL,
  REFUSED,
  refusedJob,
  UNREACHABLE,
  unreachableJob,
} from './pacsRetrieveFailure.testSupport';

const noWait = () => Promise.resolve();

describe('summarizeRetrieveJobs', () => {
  it('computes the work list progress from the completed jobs', () => {
    const summary = summarizeRetrieveJobs([
      { progress: 100, state: 'Success' },
      { progress: 40, state: 'Running' },
      { progress: 0, state: 'Pending' },
    ]);

    expect(summary).toEqual({
      total: 3,
      completed: 1,
      overallProgress: 33,
      averageProgress: 46,
      failed: false,
      done: false,
    });
  });

  it('is done only when every job is complete and reports a failed job', () => {
    expect(summarizeRetrieveJobs([{ progress: 100 }, { progress: 100 }]).done).toBe(true);
    expect(summarizeRetrieveJobs([]).done).toBe(false);
    expect(summarizeRetrieveJobs([]).overallProgress).toBe(0);
    expect(
      summarizeRetrieveJobs([{ progress: 100 }, { progress: 12, state: 'Failure' }]).failed
    ).toBe(true);
  });
});

describe('a job at progress 100 that did not succeed', () => {
  it.each(['Failure', 'Paused', 'Running', 'Pending', 'Retry'])('%s is not complete', state => {
    const summary = summarizeRetrieveJobs([{ progress: 100, state }]);
    expect(summary).toMatchObject({ completed: 0, overallProgress: 0, done: false });
    expect(summary.failed).toBe(state === 'Failure');
  });
});

describe('why the wait for the jobs failed', () => {
  it.each<[string, unknown[], unknown]>([
    ['every job is Failure: refused', [refusedJob('a'), refusedJob('b'), refusedJob('c')], REFUSED],
    [
      'the PACS refuses the connection: unreachable',
      [unreachableJob('a'), unreachableJob('b'), unreachableJob('c')],
      UNREACHABLE,
    ],
    [
      'mixed: partial, with the counts',
      [arrivedJob('a'), refusedJob('b'), arrivedJob('c'), refusedJob('d'), refusedJob('e')],
      PARTIAL,
    ],
  ])('%s', async (_name, jobs, failure) => {
    const error = await pollRetrieveJobs({
      jobIds: (jobs as Array<{ id: string }>).map(job => job.id),
      loadJobs: jest.fn(async () => jobs as never),
      wait: noWait,
    }).catch(caught => caught);
    expect(error).toBeInstanceOf(RetrieveJobsError);
    expect(error.reason).toBe('failed');
    expect(error.failure).toEqual(failure);
    // The error is logged: it must not carry what the jobs say of the exam.
    expectNoIdentifiers(JSON.stringify({ ...error, message: error.message }));
  });

  it('a wait that takes too long, or cannot read the progress, says so', async () => {
    let time = 0;
    const slow = await pollRetrieveJobs({
      jobIds: ['a', 'b'],
      loadJobs: jest.fn(async () => [arrivedJob('a'), { id: 'b', progress: 10, state: 'Running' }]),
      timeoutMs: 2_000,
      now: () => time,
      wait: async ms => {
        time += ms;
      },
    }).catch(caught => caught);
    expect(slow.failure).toEqual({
      reason: 'timedOut',
      arrived: 1,
      total: 2,
      detail: null,
      status: null,
    });

    const down = await pollRetrieveJobs({
      jobIds: ['a'],
      loadJobs: jest.fn().mockRejectedValue(new Error('network')),
      wait: noWait,
    }).catch(caught => caught);
    expect(down.failure).toEqual({
      reason: 'unknown',
      arrived: 0,
      total: 0,
      detail: null,
      status: null,
    });
  });
});

describe('pollRetrieveJobs', () => {
  it('polls until every job is complete and reports the progress', async () => {
    const loadJobs = jest
      .fn()
      .mockResolvedValueOnce([{ progress: 10 }, { progress: 30 }])
      .mockResolvedValueOnce([{ progress: 100 }, { progress: 60 }])
      .mockResolvedValueOnce([{ progress: 100 }, { progress: 100 }]);
    const progress: number[] = [];

    await expect(
      pollRetrieveJobs({
        jobIds: ['a', 'b'],
        loadJobs,
        onProgress: summary => progress.push(summary.averageProgress),
        wait: noWait,
      })
    ).resolves.toBe(true);

    expect(loadJobs).toHaveBeenCalledTimes(3);
    expect(loadJobs).toHaveBeenCalledWith(['a', 'b']);
    expect(progress).toEqual([20, 80, 100]);
  });

  it('has nothing to wait for without jobs', async () => {
    const loadJobs = jest.fn();
    await expect(pollRetrieveJobs({ jobIds: [], loadJobs, wait: noWait })).resolves.toBe(true);
    expect(loadJobs).not.toHaveBeenCalled();
  });

  it('rejects when a job fails', async () => {
    const loadJobs = jest
      .fn()
      .mockResolvedValueOnce([{ progress: 50, state: 'Running' }])
      .mockResolvedValueOnce([{ progress: 50, state: 'Failure' }]);

    await expect(pollRetrieveJobs({ jobIds: ['a'], loadJobs, wait: noWait })).rejects.toMatchObject(
      { name: 'RetrieveJobsError', reason: 'failed' }
    );
    expect(loadJobs).toHaveBeenCalledTimes(2);
  });

  it('gives up when the jobs take too long', async () => {
    let time = 0;
    const loadJobs = jest.fn().mockResolvedValue([{ progress: 50, state: 'Running' }]);

    const error = await pollRetrieveJobs({
      jobIds: ['a'],
      loadJobs,
      timeoutMs: 3_000,
      intervalMs: 1_000,
      wait: async ms => {
        time += ms;
      },
      now: () => time,
    }).catch(caught => caught);

    expect(error).toBeInstanceOf(RetrieveJobsError);
    expect(error.reason).toBe('timedOut');
    expect(loadJobs).toHaveBeenCalledTimes(4);
  });

  it('tolerates a failed status request but not three in a row', async () => {
    const recovering = jest
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce([{ progress: 100 }]);
    await expect(
      pollRetrieveJobs({ jobIds: ['a'], loadJobs: recovering, wait: noWait })
    ).resolves.toBe(true);

    const down = jest.fn().mockRejectedValue(new Error('network'));
    await expect(
      pollRetrieveJobs({ jobIds: ['a'], loadJobs: down, wait: noWait })
    ).rejects.toMatchObject({ reason: 'unavailable' });
    expect(down).toHaveBeenCalledTimes(3);
  });

  it('stops quietly once cancelled', async () => {
    let cancelled = false;
    const loadJobs = jest.fn().mockImplementation(async () => {
      cancelled = true;
      return [{ progress: 10 }];
    });
    const onProgress = jest.fn();

    await expect(
      pollRetrieveJobs({
        jobIds: ['a'],
        loadJobs,
        onProgress,
        isCancelled: () => cancelled,
        wait: noWait,
      })
    ).resolves.toBe(false);
    expect(loadJobs).toHaveBeenCalledTimes(1);
    expect(onProgress).not.toHaveBeenCalled();
  });
});
