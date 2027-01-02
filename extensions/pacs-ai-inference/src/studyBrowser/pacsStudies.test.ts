import { readStudySourceModality } from '../studyRefresh/sourceModality';
jest.mock('@pacs-ai/extension-core/src/api/orthancRepository', () => ({
  __esModule: true,
  default: {},
}));
jest.mock('@pacs-ai/extension-core/src/pacsAPIAxios', () => ({
  __esModule: true,
  default: jest.fn(),
}));

import {
  findPacsOnlyStudies,
  forgetPacsStudy,
  isExamStudy,
  isRetrievablePacsStudy,
  onPacsStudyStored,
  registerPacsStudies,
  resetPacsStudiesStore,
  retrievePacsStudy,
  getPacsRetrievalState,
  usePacsRetrievals,
  PACS_STUDIES_LIMIT,
} from './pacsStudies';
import { act, renderHook } from '@testing-library/react';
import {
  arrivedJob,
  expectNoIdentifiers,
  PARTIAL,
  REFUSED,
  refusedJob,
  UNKNOWN,
  consoleText,
  TEST_AET,
  TEST_PERSON,
  UNREACHABLE,
  unreachableJob,
} from '../studyRefresh/pacsRetrieveFailure.testSupport';

const loadModalities = async () => ({ PACS_QUERY: { aet: 'PACS', retrieve: true } as never });

beforeEach(() => {
  resetPacsStudiesStore();
  window.sessionStorage.clear();
  window.localStorage.setItem('selectedDICOMModality', 'PACS_QUERY');
});

describe('findPacsOnlyStudies', () => {
  test('lists the PACS exams the local store lacks, newest first, without report-only studies', async () => {
    const find = jest.fn(async () => [
      { studyInstanceUID: 'local', studyDate: '20261126', modalitiesInStudy: 'XA' },
      {
        studyInstanceUID: 'ct',
        studyDate: '20261120',
        modalitiesInStudy: 'CT',
        studyDescription: '',
      },
      {
        studyInstanceUID: 'echo',
        studyDate: '20261126',
        modalitiesInStudy: 'US',
        numberOfStudyRelatedSeries: '4',
      },
      { studyInstanceUID: 'doc', studyDate: '20261127', modalitiesInStudy: 'DOC\\SR' },
      { studyInstanceUID: 'echo', studyDate: '20261126', modalitiesInStudy: 'US' },
    ]);
    const studies = await findPacsOnlyStudies({
      patientId: ' 123 ',
      studyInstanceUID: 'local',
      localStudyInstanceUIDs: ['local'],
      find,
      loadModalities,
    });
    expect(find).toHaveBeenCalledWith({ modalityId: 'PACS_QUERY', patientId: '123' });
    expect(studies.map(study => study.studyInstanceUid)).toEqual(['echo', 'ct']);
    expect(studies[0]).toMatchObject({
      rawDate: '20261126',
      numSeries: 4,
      modalityId: 'PACS_QUERY',
    });
  });

  test('keeps at most the newest PACS_STUDIES_LIMIT exams', async () => {
    const find = async () =>
      Array.from({ length: PACS_STUDIES_LIMIT + 5 }, (_, i) => ({
        studyInstanceUID: `s${i}`,
        studyDate: `2026${String(1 + (i % 12)).padStart(2, '0')}01`,
        modalitiesInStudy: 'US',
      }));
    const studies = await findPacsOnlyStudies({
      patientId: '1',
      studyInstanceUID: 'x',
      localStudyInstanceUIDs: [],
      find,
      loadModalities,
    });
    expect(studies).toHaveLength(PACS_STUDIES_LIMIT);
  });

  test('resolves [] without a patient, without a PACS, or when the C-FIND fails', async () => {
    const find = jest.fn(async () => {
      throw new Error('down');
    });
    expect(
      await findPacsOnlyStudies({
        patientId: '',
        studyInstanceUID: 'x',
        localStudyInstanceUIDs: [],
        find,
        loadModalities,
      })
    ).toEqual([]);
    expect(
      await findPacsOnlyStudies({
        patientId: '1',
        studyInstanceUID: 'x',
        localStudyInstanceUIDs: [],
        find,
        loadModalities,
      })
    ).toEqual([]);
    window.localStorage.clear();
    expect(
      await findPacsOnlyStudies({
        patientId: '1',
        studyInstanceUID: 'x',
        localStudyInstanceUIDs: [],
        find,
        loadModalities: async () => ({}),
      })
    ).toEqual([]);
  });

  test('never searches a patient ID on a PACS nobody chose', async () => {
    window.localStorage.clear();
    const pacs = { allowMove: false, targetCMoveEnabled: true };
    const find = jest.fn(async () => [
      { studyInstanceUID: 'someone-else', studyDate: '20261120', modalitiesInStudy: 'CT' },
    ]);
    for (const modalities of [{ A: pacs }, { A: pacs, B: pacs }]) {
      expect(
        await findPacsOnlyStudies({
          patientId: '123',
          studyInstanceUID: 'x',
          localStudyInstanceUIDs: ['x'],
          find,
          loadModalities: async () => modalities,
        })
      ).toEqual([]);
    }
    expect(find).not.toHaveBeenCalled();
  });

  test('isExamStudy needs an imaging modality', () => {
    expect(isExamStudy('US\\DOC\\SR')).toBe(true);
    expect(isExamStudy('DOC\\SR')).toBe(false);
    expect(isExamStudy('')).toBe(false);
  });
});

describe('retrievePacsStudy', () => {
  const study = {
    studyInstanceUid: 'echo',
    rawDate: '20261126',
    description: '',
    modalities: 'US',
    numSeries: 4,
    modalityId: 'PACS_QUERY',
  };

  test('retrieves once per study, reports progress and announces the stored study', async () => {
    registerPacsStudies([study]);
    expect(isRetrievablePacsStudy('echo')).toBe(true);
    const stored = jest.fn();
    onPacsStudyStored(stored);
    const retrieveStudy = jest.fn(async () => ['job-1', 'job-2']);
    let calls = 0;
    const loadJobs = jest.fn(async () => {
      calls += 1;
      return calls === 1
        ? [{ progress: 100 }, { progress: 10 }]
        : [{ progress: 100 }, { progress: 100 }];
    });
    const wait = jest.fn(async () => {});
    const first = retrievePacsStudy('echo', { retrieveStudy, loadJobs, wait });
    const second = retrievePacsStudy('echo', { retrieveStudy, loadJobs, wait });
    expect(second).toBe(first);
    await expect(first).resolves.toBe(true);
    expect(retrieveStudy).toHaveBeenCalledTimes(1);
    expect(retrieveStudy).toHaveBeenCalledWith({
      modalityId: 'PACS_QUERY',
      studyInstanceUID: 'echo',
    });
    expect(stored).toHaveBeenCalledWith('echo');
    expect(readStudySourceModality('echo')).toBe('PACS_QUERY');
    forgetPacsStudy('echo');
    expect(isRetrievablePacsStudy('echo')).toBe(false);
  });

  test('a failed retrieval resolves false and can be retried', async () => {
    registerPacsStudies([study]);
    const retrieveStudy = jest.fn(async () => {
      throw new Error('C-MOVE refused');
    });
    await expect(retrievePacsStudy('echo', { retrieveStudy })).resolves.toBe(false);
    await expect(retrievePacsStudy('echo', { retrieveStudy })).resolves.toBe(false);
    expect(retrieveStudy).toHaveBeenCalledTimes(2);
    expect(readStudySourceModality('echo')).toBeNull();
  });

  test.each<[string, unknown[] | null, unknown]>([
    ['every job is Failure: refused', [refusedJob('a'), refusedJob('b'), refusedJob('c')], REFUSED],
    [
      'mixed: partial, with the counts',
      [arrivedJob('a'), refusedJob('b'), arrivedJob('c'), refusedJob('d'), refusedJob('e')],
      PARTIAL,
    ],
    [
      'the PACS refuses the connection: unreachable',
      [unreachableJob('a'), unreachableJob('b'), unreachableJob('c')],
      UNREACHABLE,
    ],
    ['the request was rejected: unknown', null, UNKNOWN],
  ])('a failed retrieval says why: %s', async (_name, jobs, failure) => {
    registerPacsStudies([study]);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const view = renderHook(() => usePacsRetrievals());
      await act(async () => {
        await retrievePacsStudy('echo', {
          retrieveStudy: jest.fn(async () => {
            if (!jobs) {
              throw {
                errorCode: 'ORTHANC_ERROR',
                message: `No answer from ${TEST_AET} for ${TEST_PERSON}`,
              };
            }
            return (jobs as Array<{ id: string }>).map(job => job.id);
          }),
          loadJobs: jest.fn(async () => (jobs ?? []) as never),
          wait: async () => undefined,
        });
      });
      expect(view.result.current.get('echo')).toEqual({
        phase: 'failed',
        completed: 0,
        total: 0,
        progress: 0,
        failure,
      });
      expect(getPacsRetrievalState('echo')).toEqual(view.result.current.get('echo'));
      expect(getPacsRetrievalState('other')).toBeUndefined();
      expectNoIdentifiers(JSON.stringify([...view.result.current.values()]));
      // The log names the reason, nothing the server answered.
      expect(warn.mock.calls).toEqual([
        [`PACS retrieval failed (${(failure as { reason: string }).reason})`],
      ]);
      expectNoIdentifiers(consoleText(warn));
      view.unmount();
    } finally {
      warn.mockRestore();
    }
  });

  test('an unknown study is not retrieved', async () => {
    const retrieveStudy = jest.fn();
    await expect(retrievePacsStudy('nope', { retrieveStudy })).resolves.toBe(false);
    expect(retrieveStudy).not.toHaveBeenCalled();
  });
});

describe('retrieved study import', () => {
  test('the study stays retrievable until the study browser imported it', async () => {
    registerPacsStudies([
      {
        studyInstanceUid: 'ct',
        rawDate: '20261120',
        description: '',
        modalities: 'CT',
        numSeries: 3,
        modalityId: 'PACS_QUERY',
      },
    ]);
    const retrieveStudy = jest.fn(async () => []);
    await expect(retrievePacsStudy('ct', { retrieveStudy })).resolves.toBe(true);
    // Import failed (no forget): a second click retrieves (and announces) again.
    expect(isRetrievablePacsStudy('ct')).toBe(true);
    forgetPacsStudy('ct');
    expect(isRetrievablePacsStudy('ct')).toBe(false);
  });
});
