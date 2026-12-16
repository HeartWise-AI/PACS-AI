import { readFileSync } from 'fs';
import { resolve } from 'path';

test('memoizes full-result sorting across interaction-only renders', () => {
  const source = readFileSync(resolve(__dirname, 'WorkList.tsx'), 'utf8');

  expect(source).toMatch(/const sortedListSource = useMemo\(/);
  expect(source).not.toMatch(/const sortedListSource = sortWorklistStudies\(/);
  expect(source).toMatch(/const processingSortMetadataByStudyInstanceUID = useMemo\(/);
});

test('memoizes the current page to prevent a processing metadata render loop after search', () => {
  const source = readFileSync(resolve(__dirname, 'WorkList.tsx'), 'utf8');

  expect(source).toMatch(
    /const currentItems = useMemo\([\s\S]*?sortedListSource\.slice\([\s\S]*?\[currentPage, itemsPerPage, sortedListSource\]/
  );
  expect(source).not.toMatch(/const currentItems = sortedListSource\.slice\(/);
});
