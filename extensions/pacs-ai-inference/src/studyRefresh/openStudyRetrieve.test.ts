import Api from '@pacs-ai/extension-core/src/pacsAPIAxios';
import {
  createOpenStudyRepository,
  isStudyInLocalStore,
  prepareStudyForViewer,
  type OpenStudyRepository,
} from './openStudyRetrieve';
import { STUDY_SOURCE_MODALITY_STORAGE_KEY } from './sourceModality';
import {
  arrivedJob,
  expectNoIdentifiers,
  PARTIAL,
  REFUSED,
  refusedJob,
  UNREACHABLE,
  unreachableJob,
} from './pacsRetrieveFailure.testSupport';

jest.mock('@pacs-ai/extension-core/src/pacsAPIAxios');

const UID = '1.2.840.10008.1';

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

function repository(overrides: Partial<OpenStudyRepository> = {}): OpenStudyRepository {
  return {
    loadModalities: jest.fn(async () => ({ PACS_QUERY: { allowMove: true } })),
    retrieveStudy: jest.fn(async () => []),
    loadJobs: jest.fn(async () => []),
    isStored: jest.fn(async () => false),
    ...overrides,
  };
}

const noWait = async () => undefined;

describe('prepareStudyForViewer (the work list open, for every study link)', () => {
  it('retrieves from the PACS source and opens once the first series is stored', async () => {
    const polls = [
      [
        { id: 'a', progress: 40, state: 'Running' },
        { id: 'b', progress: 0, state: 'Pending' },
      ],
      [
        { id: 'a', progress: 100, state: 'Success' },
        { id: 'b', progress: 10, state: 'Running' },
      ],
    ];
    const repo = repository({
      retrieveStudy: jest.fn(async () => [
        { id: 'a', order: 0 },
        { id: 'b', order: 1 },
      ]),
      loadJobs: jest.fn(async () => polls.shift() ?? []),
    });
    const progress: Array<number | null> = [];
    const session = memory();
    const outcome = await prepareStudyForViewer({
      studyInstanceUID: UID,
      repository: repo,
      onProgress: p => progress.push(p),
      wait: noWait,
      sessionStorage: session,
      localStorage: memory(),
    });
    expect(repo.retrieveStudy).toHaveBeenCalledWith({
      modalityId: 'PACS_QUERY',
      studyInstanceUID: UID,
    });
    expect(outcome).toEqual({ status: 'open', remainingJobIds: ['b'], modalityId: 'PACS_QUERY' });
    expect(progress).toEqual([0, 0, 50]);
    // The viewer's "Refresh study from PACS" knows the source.
    expect(session.getItem(STUDY_SOURCE_MODALITY_STORAGE_KEY)).toContain('PACS_QUERY');
    expect(repo.isStored).not.toHaveBeenCalled();
  });

  it('can wait for every series (studies after the first of a selection)', async () => {
    const polls = [
      [
        { id: 'a', progress: 100, state: 'Success' },
        { id: 'b', progress: 10, state: 'Running' },
      ],
      [
        { id: 'a', progress: 100, state: 'Success' },
        { id: 'b', progress: 100, state: 'Success' },
      ],
    ];
    const repo = repository({
      retrieveStudy: jest.fn(async () => [
        { id: 'a', order: 0 },
        { id: 'b', order: 1 },
      ]),
      loadJobs: jest.fn(async () => polls.shift() ?? []),
    });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: repo,
        openOnFirstSeries: false,
        wait: noWait,
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({ status: 'open', remainingJobIds: [], modalityId: 'PACS_QUERY' });
    expect(repo.loadJobs).toHaveBeenCalledTimes(2);

    // A later series failed: what arrived is opened, nothing left to follow.
    const partial = repository({
      retrieveStudy: jest.fn(async () => [
        { id: 'a', order: 0 },
        { id: 'b', order: 1 },
      ]),
      loadJobs: jest.fn(async () => [
        { id: 'a', progress: 100, state: 'Success' },
        { id: 'b', progress: 30, state: 'Failure' },
      ]),
      isStored: jest.fn(async () => true),
    });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: partial,
        openOnFirstSeries: false,
        wait: noWait,
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({ status: 'open', remainingJobIds: [], modalityId: null });
  });

  it('opens at once when the local copy is already complete (no jobs)', async () => {
    const repo = repository();
    const outcome = await prepareStudyForViewer({
      studyInstanceUID: UID,
      repository: repo,
      sessionStorage: memory(),
      localStorage: memory(),
    });
    expect(outcome).toEqual({ status: 'open', remainingJobIds: [], modalityId: 'PACS_QUERY' });
    expect(repo.loadJobs).not.toHaveBeenCalled();
  });

  it('prefers the work list modality when the tenant has several', async () => {
    const repo = repository({
      loadModalities: jest.fn(async () => ({ A: {}, B: {} })),
    });
    await prepareStudyForViewer({
      studyInstanceUID: UID,
      repository: repo,
      sessionStorage: memory(),
      localStorage: memory({ selectedDICOMModality: 'B' }),
    });
    expect(repo.retrieveStudy).toHaveBeenCalledWith({ modalityId: 'B', studyInstanceUID: UID });
  });

  it('without a PACS source opens a stored copy, or fails with noSource', async () => {
    const twoSources = jest.fn(async () => ({ A: {}, B: {} }));
    const stored = repository({ loadModalities: twoSources, isStored: jest.fn(async () => true) });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: stored,
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({ status: 'open', remainingJobIds: [], modalityId: null });
    expect(stored.retrieveStudy).not.toHaveBeenCalled();

    const missing = repository({ loadModalities: twoSources });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: missing,
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({ status: 'failed', reason: 'noSource' });
  });

  it('when the PACS refuses, opens a stored copy or reports the failure', async () => {
    const refuse = jest.fn(async () => {
      throw new Error('C-MOVE failed');
    });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: repository({ retrieveStudy: refuse, isStored: jest.fn(async () => true) }),
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({ status: 'open', remainingJobIds: [], modalityId: null });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: repository({ retrieveStudy: refuse }),
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({ status: 'failed', reason: 'retrieveFailed' });
  });

  it.each<[string, unknown[], boolean, unknown]>([
    ['every job is Failure', [refusedJob('a'), refusedJob('b'), refusedJob('c')], true, REFUSED],
    [
      'the PACS refuses the connection',
      [unreachableJob('a'), unreachableJob('b'), unreachableJob('c')],
      true,
      UNREACHABLE,
    ],
    [
      'every job is Failure, waiting for all',
      [refusedJob('a'), refusedJob('b'), refusedJob('c')],
      false,
      REFUSED,
    ],
    [
      'some arrived, the first was refused',
      [refusedJob('a'), arrivedJob('b'), refusedJob('c'), arrivedJob('d'), refusedJob('e')],
      true,
      PARTIAL,
    ],
    [
      'some arrived, some refused, waiting for all',
      [arrivedJob('a'), refusedJob('b'), arrivedJob('c'), refusedJob('d'), refusedJob('e')],
      false,
      PARTIAL,
    ],
  ])('says why the retrieval failed: %s', async (_name, jobs, openOnFirstSeries, failure) => {
    const outcome = await prepareStudyForViewer({
      studyInstanceUID: UID,
      repository: repository({
        retrieveStudy: jest.fn(async () =>
          (jobs as Array<{ id: string }>).map((job, order) => ({ id: job.id, order }))
        ),
        loadJobs: jest.fn(async () => jobs as never),
      }),
      openOnFirstSeries,
      wait: noWait,
      sessionStorage: memory(),
      localStorage: memory(),
    });
    expect(outcome).toEqual({ status: 'failed', reason: 'retrieveFailed', failure });
    expectNoIdentifiers(JSON.stringify(outcome));
  });

  it('gives up when the first series fails or the retrieve takes too long', async () => {
    const failing = repository({
      retrieveStudy: jest.fn(async () => [{ id: 'a', order: 0 }]),
      loadJobs: jest.fn(async () => [{ id: 'a', progress: 20, state: 'Failure' }]),
    });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: failing,
        wait: noWait,
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({
      status: 'failed',
      reason: 'retrieveFailed',
      failure: { reason: 'unknown', arrived: 0, total: 1, detail: null, status: null },
    });

    let t = 0;
    const slow = repository({
      retrieveStudy: jest.fn(async () => [{ id: 'a', order: 0 }]),
      loadJobs: jest.fn(async () => [{ id: 'a', progress: 10, state: 'Running' }]),
    });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: slow,
        timeoutMs: 5_000,
        now: () => t,
        wait: async ms => {
          t += ms;
        },
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({ status: 'failed', reason: 'timedOut' });
  });

  it('opening a partial copy after a failure hands the still-running jobs to the viewer', async () => {
    const repo = repository({
      retrieveStudy: jest.fn(async () => [
        { id: 'a', order: 0 },
        { id: 'b', order: 1 },
        { id: 'c', order: 2 },
      ]),
      loadJobs: jest.fn(async () => [
        { id: 'a', progress: 30, state: 'Failure' },
        { id: 'b', progress: 40, state: 'Running' },
        { id: 'c', progress: 100, state: 'Success' },
      ]),
      isStored: jest.fn(async () => true),
    });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: repo,
        wait: noWait,
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({ status: 'open', remainingJobIds: ['b'], modalityId: null });

    // Status unreadable three times: every job is handed over.
    const blind = repository({
      retrieveStudy: jest.fn(async () => [
        { id: 'a', order: 0 },
        { id: 'b', order: 1 },
      ]),
      loadJobs: jest.fn(async () => {
        throw new Error('502');
      }),
      isStored: jest.fn(async () => true),
    });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: blind,
        wait: noWait,
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({ status: 'open', remainingJobIds: ['a', 'b'], modalityId: null });
  });

  it('stops quietly when the page is left', async () => {
    let cancelled = false;
    const repo = repository({
      retrieveStudy: jest.fn(async () => {
        cancelled = true;
        return [{ id: 'a', order: 0 }];
      }),
    });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: repo,
        isCancelled: () => cancelled,
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({ status: 'cancelled' });
    expect(repo.loadJobs).not.toHaveBeenCalled();
  });

  it('reports unreadable progress as unavailable when nothing is stored', async () => {
    const blind = repository({
      retrieveStudy: jest.fn(async () => [{ id: 'a', order: 0 }]),
      loadJobs: jest.fn(async () => {
        throw new Error('502');
      }),
    });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: blind,
        wait: noWait,
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({ status: 'failed', reason: 'unavailable' });
    expect(blind.loadJobs).toHaveBeenCalledTimes(3);
  });

  it.each([true, false])(
    'a job that failed at progress 100 is a failure (openOnFirstSeries %s)',
    async openOnFirstSeries => {
      const failed = repository({
        retrieveStudy: jest.fn(async () => [{ id: 'a', order: 0 }]),
        loadJobs: jest.fn(async () => [{ id: 'a', progress: 100, state: 'Failure' }]),
      });
      expect(
        await prepareStudyForViewer({
          studyInstanceUID: UID,
          repository: failed,
          openOnFirstSeries,
          wait: noWait,
          sessionStorage: memory(),
          localStorage: memory(),
        })
      ).toEqual({
        status: 'failed',
        reason: 'retrieveFailed',
        failure: { reason: 'unknown', arrived: 0, total: 1, detail: null, status: null },
      });
      expect(failed.isStored).toHaveBeenCalledTimes(1);
    }
  );

  it('waits for success at progress 100 and hands over only the jobs still moving', async () => {
    const first = (state: string) => [
      { id: 'a', progress: 100, state },
      { id: 'b', progress: 100, state: 'Failure' },
      { id: 'c', progress: 100, state: 'Running' },
    ];
    const repo = repository({
      retrieveStudy: jest.fn(async () => [
        { id: 'a', order: 0 },
        { id: 'b', order: 1 },
        { id: 'c', order: 2 },
      ]),
      loadJobs: jest
        .fn()
        .mockResolvedValueOnce(first('Running'))
        .mockResolvedValueOnce(first('Paused'))
        .mockResolvedValue(first('Success')),
    });
    expect(
      await prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: repo,
        wait: noWait,
        sessionStorage: memory(),
        localStorage: memory(),
      })
    ).toEqual({ status: 'open', remainingJobIds: ['c'], modalityId: 'PACS_QUERY' });
    expect(repo.loadJobs).toHaveBeenCalledTimes(3);
  });

  it('an outage ends in unavailable, not in a viewer that cannot load the study', async () => {
    const down = jest.fn(async () => {
      throw new Error('502');
    });
    const open = (overrides: Partial<OpenStudyRepository>) =>
      prepareStudyForViewer({
        studyInstanceUID: UID,
        repository: repository({ isStored: down, ...overrides }),
        wait: noWait,
        sessionStorage: memory(),
        localStorage: memory(),
      });
    expect(
      await open({ retrieveStudy: async () => [{ id: 'a', order: 0 }], loadJobs: down })
    ).toEqual({ status: 'failed', reason: 'unavailable' });
    // The PACS sources cannot be listed: that is not "no source is set up".
    expect(await open({ loadModalities: down })).toEqual({
      status: 'failed',
      reason: 'unavailable',
    });
  });

  it('sends no further request once cancelled', async () => {
    let cancelled = false;
    const polling = repository({
      retrieveStudy: jest.fn(async () => [{ id: 'a', order: 0 }]),
      loadJobs: jest.fn(async () => [{ id: 'a', progress: 10, state: 'Running' }]),
    });
    const options = {
      studyInstanceUID: UID,
      isCancelled: () => cancelled,
      sessionStorage: memory(),
      localStorage: memory(),
    };
    expect(
      await prepareStudyForViewer({
        ...options,
        repository: polling,
        wait: async () => {
          cancelled = true;
        },
      })
    ).toEqual({ status: 'cancelled' });
    expect(polling.loadJobs).toHaveBeenCalledTimes(1);

    cancelled = false;
    const aborted = repository({
      retrieveStudy: jest.fn(async () => {
        cancelled = true;
        throw new Error('aborted');
      }),
    });
    expect(await prepareStudyForViewer({ ...options, repository: aborted })).toEqual({
      status: 'cancelled',
    });
    expect(aborted.isStored).not.toHaveBeenCalled();
  });
});

describe('an exam nobody recorded or selected a source for', () => {
  const pacs = { allowMove: false, targetCMoveEnabled: true };
  const storeOnly = { allowMove: false, targetCMoveEnabled: false };
  const job = [{ id: 'a', order: 0 }];
  const done = [{ id: 'a', progress: 100, state: 'Success' }];
  // The API's answer when the PACS does not have the exam.
  const refuse = async () => {
    throw { success: false, errorCode: 'MISSING_RECORD' };
  };

  async function open(
    overrides: Partial<OpenStudyRepository>,
    options: Partial<Parameters<typeof prepareStudyForViewer>[0]> = {}
  ) {
    const repo = repository({
      loadModalities: jest.fn(async () => ({ A_STORE: storeOnly, B: pacs, C: pacs })),
      retrieveStudy: jest.fn(async () => job),
      loadJobs: jest.fn(async () => done),
      ...overrides,
    });
    const session = memory();
    const outcome = await prepareStudyForViewer({
      studyInstanceUID: UID,
      repository: repo,
      guessSourceUnlessUploaded: async () => new Set(),
      wait: noWait,
      sessionStorage: session,
      localStorage: memory(),
      ...options,
    });
    const asked = (repo.retrieveStudy as jest.Mock).mock.calls.map(([r]) => r.modalityId);
    return { outcome, asked, recorded: session.getItem(STUDY_SOURCE_MODALITY_STORAGE_KEY) };
  }

  it('is retrieved from the only PACS, which is not recorded as its source', async () => {
    expect(await open({ loadModalities: async () => ({ B: pacs }) })).toEqual({
      outcome: { status: 'open', remainingJobIds: [], modalityId: 'B' },
      asked: ['B'],
      recorded: null,
    });
  });

  it('is asked of each PACS once, in order, until one delivers it', async () => {
    const onlyOnC = jest.fn(async ({ modalityId }) => (modalityId === 'C' ? job : refuse()));
    expect(await open({ retrieveStudy: onlyOnC })).toEqual({
      outcome: { status: 'open', remainingJobIds: [], modalityId: 'C' },
      asked: ['B', 'C'],
      recorded: null,
    });
    expect((await open({})).asked).toEqual(['B']);
    // None has it: the user is told to choose a source.
    expect(await open({ retrieveStudy: jest.fn(refuse) })).toEqual({
      outcome: { status: 'failed', reason: 'noSource' },
      asked: ['B', 'C'],
      recorded: null,
    });
  });

  it.each([
    ['a request timeout', new Error('timeout of 300000ms exceeded')],
    ['a server error', { success: false, errorCode: 'ORTHANC_ERROR' }],
    ['an expired session', { success: false, errorCode: 'UNAUTHORIZED_ACCESS' }],
  ])('stops at %s: a failed retrieval, not a missing source', async (_, error) => {
    const retrieveStudy = jest.fn().mockRejectedValue(error);
    expect(await open({ retrieveStudy })).toEqual({
      outcome: { status: 'failed', reason: 'retrieveFailed' },
      asked: ['B'],
      recorded: null,
    });
    // Also after a PACS that does not have the exam.
    const second = jest.fn().mockImplementationOnce(refuse).mockRejectedValue(error);
    expect((await open({ retrieveStudy: second })).outcome).toEqual({
      status: 'failed',
      reason: 'retrieveFailed',
    });
  });

  it('stops when a started retrieval fails: that PACS has the exam', async () => {
    const failed = await open({
      loadJobs: jest.fn(async () => [{ id: 'a', progress: 20, state: 'Failure' }]),
    });
    expect(failed.outcome).toEqual({
      status: 'failed',
      reason: 'retrieveFailed',
      failure: { reason: 'unknown', arrived: 0, total: 1, detail: null, status: null },
    });
    expect(failed.asked).toEqual(['B']);
  });

  it('is not asked of the next PACS after a timeout or when the page is left', async () => {
    let t = 0;
    const slow = await open(
      { loadJobs: jest.fn(async () => [{ id: 'a', progress: 10, state: 'Running' }]) },
      {
        timeoutMs: 5_000,
        now: () => t,
        wait: async ms => {
          t += ms;
        },
      }
    );
    expect(slow.outcome).toEqual({ status: 'failed', reason: 'timedOut' });
    expect(slow.asked).toEqual(['B']);

    let cancelled = false;
    const left = await open(
      {
        retrieveStudy: jest.fn(async () => {
          cancelled = true;
          return refuse();
        }),
      },
      { isCancelled: () => cancelled }
    );
    expect(left.outcome).toEqual({ status: 'cancelled' });
    expect(left.asked).toEqual(['B']);
  });

  it('is retrieved although the work list stored a store-only modality', async () => {
    const localStorage = memory({ selectedDICOMModality: 'A_STORE' });
    const { outcome, asked } = await open({}, { localStorage });
    expect(outcome).toEqual({ status: 'open', remainingJobIds: [], modalityId: 'B' });
    expect(asked).toEqual(['B']);
  });

  it('asks only the selected PACS, recorded once it delivered', async () => {
    const localStorage = memory({ selectedDICOMModality: 'C' });
    expect(await open({}, { localStorage })).toEqual({
      outcome: { status: 'open', remainingJobIds: [], modalityId: 'C' },
      asked: ['C'],
      recorded: JSON.stringify([[UID, 'C']]),
    });
    expect(await open({ retrieveStudy: jest.fn(refuse) }, { localStorage })).toEqual({
      outcome: { status: 'failed', reason: 'retrieveFailed' },
      asked: ['C'],
      recorded: null,
    });
  });

  it('opens a stored copy, an upload included, without asking a PACS', async () => {
    const { outcome, asked } = await open({ isStored: jest.fn(async () => true) });
    expect(outcome).toEqual({ status: 'open', remainingJobIds: [], modalityId: null });
    expect(asked).toEqual([]);
  });

  it('never asks a PACS for an upload, nor when uploads cannot be read', async () => {
    const upload = await open({}, { guessSourceUnlessUploaded: async () => new Set([UID]) });
    expect(upload.outcome).toEqual({ status: 'failed', reason: 'noSource' });
    expect(upload.asked).toEqual([]);

    const unknown = await open({}, { guessSourceUnlessUploaded: refuse });
    expect(unknown.outcome).toEqual({ status: 'failed', reason: 'unavailable' });
    expect(unknown.asked).toEqual([]);
  });

  it('is noSource without a PACS, or when guessing is not asked for (work list)', async () => {
    const none = await open({ loadModalities: async () => ({ A_STORE: storeOnly }) });
    expect(none.outcome).toEqual({ status: 'failed', reason: 'noSource' });
    const worklist = await open(
      { loadModalities: async () => ({ B: pacs }) },
      { guessSourceUnlessUploaded: undefined }
    );
    expect(worklist.outcome).toEqual({ status: 'failed', reason: 'noSource' });
    expect(worklist.asked).toEqual([]);
  });
});

describe('the api-pacs calls', () => {
  it('maps the retrieve answer, treats "duplicate" as nothing to wait for', async () => {
    const api = {
      GetDICOMModalities: jest.fn(async () => ({ data: { modalities: { A: {} } } })),
      RetrieveModalityStudy: jest.fn(async () => ({ data: [{ id: 'j1', order: 0 }, { id: '' }] })),
      GetJobsInfo: jest.fn(async () => ({ data: [{ id: 'j1', progress: 100 }] })),
    };
    const repo = createOpenStudyRepository(api as never, async () => true);
    expect(await repo.loadModalities()).toEqual({ A: {} });
    expect(await repo.retrieveStudy({ modalityId: 'A', studyInstanceUID: UID })).toEqual([
      { id: 'j1', order: 0 },
    ]);
    expect(await repo.loadJobs(['j1'])).toEqual([{ id: 'j1', progress: 100 }]);

    api.RetrieveModalityStudy.mockRejectedValueOnce({ errorCode: 'DUPLICATE_RECORD' });
    expect(await repo.retrieveStudy({ modalityId: 'A', studyInstanceUID: UID })).toEqual([]);
    api.RetrieveModalityStudy.mockRejectedValueOnce({ errorCode: 'MODALITY_ERROR' });
    await expect(repo.retrieveStudy({ modalityId: 'A', studyInstanceUID: UID })).rejects.toEqual({
      errorCode: 'MODALITY_ERROR',
    });
  });

  it('bounds every request in time and passes the abort signal on', async () => {
    const api = {
      GetDICOMModalities: jest.fn(async () => ({ data: { modalities: {} } })),
      RetrieveModalityStudy: jest.fn(async () => ({ data: [] })),
      GetJobsInfo: jest.fn(async () => ({ data: [] })),
    };
    const { signal } = new AbortController();
    const get = jest.fn(async () => ({ data: [] }));
    (Api as jest.Mock).mockReturnValue({ get });
    const repo = createOpenStudyRepository(api as never, undefined, signal);
    await repo.loadModalities();
    await repo.retrieveStudy({ modalityId: 'A', studyInstanceUID: UID });
    await repo.loadJobs(['j1']);
    const bounded = { signal, timeout: expect.any(Number) };
    expect(api.GetDICOMModalities).toHaveBeenCalledWith(bounded);
    expect(api.RetrieveModalityStudy).toHaveBeenCalledWith(
      { modalityId: 'A', studyInstanceUID: UID },
      bounded
    );
    expect(api.GetJobsInfo).toHaveBeenCalledWith({ jobIds: ['j1'] }, bounded);
    // The default local store lookup.
    expect(await repo.isStored(UID)).toBe(false);
    expect(get).toHaveBeenCalledWith(expect.any(String), expect.objectContaining(bounded));
  });

  it('asks the local store with a study-level QIDO and needs the exact UID back', async () => {
    const get = jest.fn(async () => ({ data: [{ '0020000D': { Value: [UID] } }] }));
    expect(await isStudyInLocalStore(UID, get)).toBe(true);
    expect(get).toHaveBeenCalledWith('/proxy/orthanc/dicom-web/studies', {
      headers: { Accept: 'application/dicom+json' },
      params: { StudyInstanceUID: UID, limit: '2' },
      timeout: 10_000,
    });
    expect(await isStudyInLocalStore(UID, async () => ({ data: [] }))).toBe(false);
    expect(
      await isStudyInLocalStore(UID, async () => ({ data: [{ '0020000D': { Value: ['9.9'] } }] }))
    ).toBe(false);
  });
});
