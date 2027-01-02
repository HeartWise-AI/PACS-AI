import { loadStudyPatientSex, patientSexFromDisplaySets } from './patientSex';

describe('patientSexFromDisplaySets', () => {
  it('reads PatientSex of the study from its display sets', () => {
    const sets = [
      { StudyInstanceUID: 'other', instances: [{ PatientSex: 'F' }] },
      { StudyInstanceUID: 'study', instances: [{ PatientSex: '' }, { PatientSex: 'm' }] },
    ];
    expect(patientSexFromDisplaySets(sets, 'study')).toBe('M');
    expect(
      patientSexFromDisplaySets(
        [{ StudyInstanceUID: 'study', instance: { PatientSex: 'F' } }],
        'study'
      )
    ).toBe('F');
  });

  it('is null when unknown or not loaded', () => {
    expect(patientSexFromDisplaySets([], 'study')).toBeNull();
    expect(
      patientSexFromDisplaySets(
        [{ StudyInstanceUID: 'study', instances: [{ PatientSex: 'O' }] }],
        'study'
      )
    ).toBeNull();
  });
});

describe('the sex of the patient of a study that is not open', () => {
  const study = (uid: string, sex: unknown) => ({
    '0020000D': { vr: 'UI', Value: [uid] },
    '00100040': { vr: 'CS', Value: [sex] },
  });

  test.each([
    ['its own entry', [study('1.2.9', 'M'), study('1.2.3', 'f ')], 'F'],
    ['a sex without its own limits', [study('1.2.3', 'O')], null],
    ['another study only', [study('1.2.9', 'M')], null],
    ['no list', '<html></html>', null],
  ])('%s', async (_name, data, expected) => {
    const get = jest.fn(async () => ({ data }));
    await expect(loadStudyPatientSex('1.2.3', get)).resolves.toBe(expected);
    expect(get).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ params: expect.objectContaining({ StudyInstanceUID: '1.2.3' }) })
    );
  });

  test('is unknown when it cannot be read', async () => {
    await expect(
      loadStudyPatientSex('1.2.3', () => Promise.reject(new Error('timeout')))
    ).resolves.toBeNull();
  });
});
