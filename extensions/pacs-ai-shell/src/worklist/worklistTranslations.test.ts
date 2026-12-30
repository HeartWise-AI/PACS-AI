import { readFileSync } from 'fs';
import { join } from 'path';
import en from '@pacs-ai/extension-core/src/locales/en-US/StudyList.json';
import fr from '@pacs-ai/extension-core/src/locales/fr/StudyList.json';

const french = fr as Record<string, string>;

test('every text of the study list has a French one', () => {
  // The texts that only have their English in the code (defaultValue) are in the French file only.
  const keys = [
    ...Object.keys(en),
    ...['RowsPerPage', 'Columns', 'WorklistShowingRange', 'ProcessingRunNumber', 'NoOptions'],
    ...['ExpandStudyDetails', 'CollapseStudyDetails', 'NextPage', 'PreviousPage', 'GoToPage'],
    ...['WorklistPagination', 'Cancel'],
    ...Object.keys(french)
      .filter(key => key.endsWith('_one'))
      .map(key => key.replace(/_one$/, '_other')),
  ];
  expect(keys.filter(key => !french[key]?.trim())).toEqual([]);
  expect(Object.keys(french).filter(key => !french[key].trim())).toEqual([]);
});

test('every sentence of the connection banner that the transport writes is a key', () => {
  const folder = join(__dirname, '../../../pacs-ai-inference/src/studyProcessing');
  const sentences = ['sseTransport.ts', 'sseConnection.ts', 'sseReconnect.ts', 'sseRecovery.ts']
    .flatMap(
      file => readFileSync(join(folder, file), 'utf8').match(/'[A-Z][^'\n]* [^'\n]*\.'/g) ?? []
    )
    .map(text => text.slice(1, -1))
    // Only a reason to connect again: the banner says that the connection was interrupted.
    .filter(text => text !== 'The live processing stream closed.');
  expect(sentences.length).toBeGreaterThan(8);
  expect(sentences.filter(text => !(text in en) || !french[text])).toEqual([]);
});
