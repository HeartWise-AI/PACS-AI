import englishStudyList from '@pacs-ai/extension-core/src/locales/en-US/StudyList.json';
import frenchStudyList from '@pacs-ai/extension-core/src/locales/fr/StudyList.json';
import testStudyList from '@pacs-ai/extension-core/src/locales/test-LNG/StudyList.json';

const readableKeys = Object.keys(englishStudyList).filter(key =>
  key.startsWith('ProcessingReadableResult')
);

test('the result drawer has all its own words in both languages', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const source: string = require('fs').readFileSync(
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('path').join(__dirname, 'ModelExecutionResultDrawer.tsx'),
    'utf8'
  );
  const keys = [...source.matchAll(/\bt\('(\w+)'/g)].map(match => match[1]);
  expect(keys).toContain('Close');
  for (const texts of [englishStudyList, frenchStudyList]) {
    expect(keys.filter(key => !(key in texts))).toEqual([]);
  }
  expect((frenchStudyList as Record<string, string>).Close).toBe('Fermer');
});

describe('readable result translations', () => {
  test.each([
    ['English', englishStudyList],
    ['French', frenchStudyList],
    ['Test', testStudyList],
  ])('%s defines every readable result string', (_language, studyList) => {
    expect(readableKeys).toHaveLength(12);
    readableKeys.forEach(key => {
      expect(studyList[key as keyof typeof studyList]).toBeTruthy();
    });
    expect(studyList.ProcessingReadableResultOmitted).toContain('{{fields}}');
  });
});
