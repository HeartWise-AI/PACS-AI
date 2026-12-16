import { readFileSync } from 'fs';
import { resolve } from 'path';

test('memoizes full-result sorting across interaction-only renders', () => {
  const source = readFileSync(resolve(__dirname, 'WorkList.tsx'), 'utf8');

  expect(source).toMatch(/const sortedListSource = useMemo\(/);
  expect(source).not.toMatch(/const sortedListSource = sortWorklistStudies\(/);
  expect(source).toMatch(/const processingSortMetadataByStudyInstanceUID = useMemo\(/);
});
