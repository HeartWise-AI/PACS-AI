import { aiModelMenuSectionTitle, buildAIModelMenuSections } from './aiModelMenuSections';

const echoModel = { modelName: 'PanEcho', supportedDicomModalities: ['US'] };
const angioModel = { modelName: 'DeepCORO-JEPA', supportedDicomModalities: ['XA'] };
const ctModel = { modelName: 'TotalSegmentator', supportedDicomModalities: ['CT'] };

test('one section per open exam, each with only the models of its modality', () => {
  const sections = buildAIModelMenuSections(
    {
      'US\\SR': {
        studies: [{ studyInstanceUID: 'tte', date: '2026-10-09', description: 'ECHO TTE' }],
      },
      XA: {
        studies: [{ studyInstanceUID: 'cath', date: '2026-11-17', description: 'CORONAROGRAPHIE' }],
      },
    },
    [echoModel, angioModel, ctModel]
  );

  expect(
    sections.map(section => [section.studyInstanceUID, section.models.map(m => m.modelName)])
  ).toEqual([
    ['tte', ['PanEcho']],
    ['cath', ['DeepCORO-JEPA']],
  ]);
  expect(aiModelMenuSectionTitle(sections[0])).toBe('US/SR · 2026-10-09 · ECHO TTE');
});

test('two exams of the same modality get a section each', () => {
  const sections = buildAIModelMenuSections(
    { XA: { studies: [{ studyInstanceUID: 'old' }, { studyInstanceUID: 'new' }] } },
    [angioModel]
  );
  expect(sections.map(section => section.studyInstanceUID)).toEqual(['old', 'new']);
});

test('falls back to the images when the study list has no entries, and skips modalities without models', () => {
  const sections = buildAIModelMenuSections(
    {
      XA: {
        displaySets: [
          { StudyInstanceUID: 'cath', studyDate: '2026-11-17' },
          { StudyInstanceUID: 'cath' },
        ],
      },
      MR: { studies: [{ studyInstanceUID: 'mr' }] },
      US: {},
    },
    [angioModel, echoModel]
  );
  expect(
    sections.map(section => [section.modality, section.studyInstanceUID, section.date])
  ).toEqual([
    ['XA', 'cath', '2026-11-17'],
    ['US', null, undefined],
  ]);
});

test('no open exam means no section', () => {
  expect(buildAIModelMenuSections({}, [angioModel])).toEqual([]);
  expect(buildAIModelMenuSections(null, [angioModel])).toEqual([]);
});

describe('exam chip helpers', () => {
  const { mainModality, formatExamDate, aiModelMenuSectionKey } = jest.requireActual(
    './aiModelMenuSections'
  ) as typeof import('./aiModelMenuSections');

  test('the imaging modality names the exam', () => {
    expect(mainModality('XA\\DOC\\OT\\SR')).toBe('XA');
    expect(mainModality('SR\\US')).toBe('US');
    expect(mainModality('ECG')).toBe('ECG');
    expect(mainModality('DOC')).toBe('DOC');
  });

  test('dates are shortened; other text is kept', () => {
    expect(formatExamDate('20261126', 'en-US', true)).toBe('Nov 26, 2026');
    expect(formatExamDate('2026-11-26', 'en-US', false)).toBe('Nov 26');
    expect(formatExamDate('26 Nov 2026', 'en-US', true)).toBe('Nov 26, 2026');
    expect(formatExamDate('n/a', 'fr', false)).toBe('n/a');
    expect(formatExamDate(undefined, 'fr', false)).toBe('');
  });

  test('section keys are unique per exam', () => {
    expect(aiModelMenuSectionKey({ studyInstanceUID: 'a', modality: 'XA', models: [] })).toBe(
      'a|XA'
    );
  });
});

describe('exams only on the PACS', () => {
  test('a section is flagged onPacs until its images (display sets) are loaded', () => {
    const models = [{ modelName: 'PanEcho', supportedDicomModalities: ['US'] }];
    const onPacs = buildAIModelMenuSections(
      { US: { studies: [{ studyInstanceUID: 'echo', onPacs: true }], displaySets: [] } },
      models
    );
    expect(onPacs[0].onPacs).toBe(true);
    const stored = buildAIModelMenuSections(
      {
        US: {
          studies: [{ studyInstanceUID: 'echo', onPacs: true }],
          displaySets: [{ StudyInstanceUID: 'echo' }],
        },
      },
      models
    );
    expect(stored[0].onPacs).toBeUndefined();
  });
});

describe('modelFitsExam', () => {
  const { modelFitsExam } = jest.requireActual('./aiModelMenuSections');
  const ecgPdf = { supportedDicomModalities: ['DOC'] };
  const echo = { supportedDicomModalities: ['US'] };
  const both = { supportedDicomModalities: ['US', 'XA'] };

  test('an imaging exam is matched on its imaging modality, not on its report series', () => {
    expect(modelFitsExam(ecgPdf, 'US\\DOC\\SR')).toBe(false);
    expect(modelFitsExam(ecgPdf, 'XA\\DOC\\OT\\SR')).toBe(false);
    expect(modelFitsExam(echo, 'US\\DOC\\SR')).toBe(true);
    expect(modelFitsExam(both, 'XA\\SR')).toBe(true);
  });

  test('an exam without an imaging modality keeps the previous matching', () => {
    expect(modelFitsExam(ecgPdf, 'DOC')).toBe(true);
    expect(modelFitsExam(echo, 'DOC')).toBe(false);
  });
});

test('an upload with the wrong modality remains reachable to correct its exam type', () => {
  const studies = ['uploaded', 'other'].map(studyInstanceUID => ({ studyInstanceUID }));
  expect(
    buildAIModelMenuSections({ OT: { studies } }, [echoModel], new Set(['uploaded']))
  ).toMatchObject([{ studyInstanceUID: 'uploaded', modality: 'OT', models: [] }]);
});
