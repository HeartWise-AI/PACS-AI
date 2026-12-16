import { nextWorklistSort, sortStudiesNewestFirst, sortWorklistStudies } from './sortStudies';

describe('sortStudiesNewestFirst', () => {
  it('puts the most recent study first, by date then time', () => {
    const studies = [
      { studyInstanceUID: 'a', patientName: 'ALPHA', studyDate: '20100101', studyTime: '090000' },
      { studyInstanceUID: 'b', patientName: 'BRAVO', studyDate: '20261118', studyTime: '081500' },
      {
        studyInstanceUID: 'c',
        patientName: 'CHARLIE',
        studyDate: '20261118',
        studyTime: '143000.25',
      },
      { studyInstanceUID: 'd', patientName: 'DELTA', studyDate: '', studyTime: '' },
      { studyInstanceUID: 'e', patientName: 'ECHO', studyDate: '20261117', studyTime: '235959' },
    ];
    expect(sortStudiesNewestFirst(studies).map(study => study.studyInstanceUID)).toEqual([
      'c',
      'b',
      'e',
      'a',
      'd',
    ]);
  });

  it('keeps name order for studies at the same time and does not change the input', () => {
    const studies = [
      { patientName: 'ZULU', studyDate: '20261118', studyTime: '100000' },
      { patientName: 'ALPHA', studyDate: '20261118', studyTime: '100000' },
    ];
    expect(sortStudiesNewestFirst(studies).map(study => study.patientName)).toEqual([
      'ALPHA',
      'ZULU',
    ]);
    expect(studies[0].patientName).toBe('ZULU');
  });
});

describe('sortWorklistStudies', () => {
  const studies = [
    {
      studyInstanceUID: 'study-b',
      patientName: 'Zulu',
      studyDate: '20261201',
      studyTime: '100000',
      modalitiesInStudy: 'XA',
      numberOfStudyRelatedSeries: 2,
    },
    {
      studyInstanceUID: 'study-a',
      patientName: 'Alpha',
      studyDate: '20261101',
      studyTime: '120000',
      modalitiesInStudy: 'CT',
      numberOfStudyRelatedSeries: 10,
    },
    {
      studyInstanceUID: 'study-c',
      patientName: 'Bravo',
      studyDate: '',
      studyTime: '',
      modalitiesInStudy: '',
      numberOfStudyRelatedSeries: 4,
    },
  ];

  it('sorts text and numeric worklist columns without changing the input', () => {
    expect(
      sortWorklistStudies(studies, { key: 'patientName', direction: 'asc' }).map(
        study => study.studyInstanceUID
      )
    ).toEqual(['study-a', 'study-c', 'study-b']);
    expect(
      sortWorklistStudies(studies, {
        key: 'numberOfStudyRelatedSeries',
        direction: 'desc',
      }).map(study => study.studyInstanceUID)
    ).toEqual(['study-a', 'study-c', 'study-b']);
    expect(studies[0].studyInstanceUID).toBe('study-b');
  });

  it('keeps missing values last in either direction', () => {
    expect(
      sortWorklistStudies(studies, { key: 'modalitiesInStudy', direction: 'asc' }).map(
        study => study.studyInstanceUID
      )
    ).toEqual(['study-a', 'study-b', 'study-c']);
    expect(
      sortWorklistStudies(studies, { key: 'modalitiesInStudy', direction: 'desc' }).map(
        study => study.studyInstanceUID
      )
    ).toEqual(['study-b', 'study-a', 'study-c']);
  });

  it('sorts processing status and updated time through supplied metadata', () => {
    const processing = {
      'study-a': { status: 'SUCCESS', updatedAt: '2026-12-01T12:00:00Z' },
      'study-b': { status: 'FAILED', updatedAt: '2026-12-02T12:00:00Z' },
      'study-c': null,
    };
    const metadata = study => processing[study.studyInstanceUID];

    expect(
      sortWorklistStudies(studies, { key: 'processingStatus', direction: 'asc' }, metadata).map(
        study => study.studyInstanceUID
      )
    ).toEqual(['study-b', 'study-a', 'study-c']);
    expect(
      sortWorklistStudies(studies, { key: 'processingUpdated', direction: 'desc' }, metadata).map(
        study => study.studyInstanceUID
      )
    ).toEqual(['study-b', 'study-a', 'study-c']);
  });

  it('defaults new text sorts to ascending and date sorts to descending', () => {
    expect(nextWorklistSort({ key: 'studyDate', direction: 'desc' }, 'patientName')).toEqual({
      key: 'patientName',
      direction: 'asc',
    });
    expect(nextWorklistSort({ key: 'patientName', direction: 'asc' }, 'studyDate')).toEqual({
      key: 'studyDate',
      direction: 'desc',
    });
    expect(nextWorklistSort({ key: 'patientName', direction: 'asc' }, 'patientName')).toEqual({
      key: 'patientName',
      direction: 'desc',
    });
  });
});
