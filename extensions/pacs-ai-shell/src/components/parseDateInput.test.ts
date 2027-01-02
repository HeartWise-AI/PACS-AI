import { parseDateInput } from './parseDateInput';

test.each([
  ['DD/MM/YYYY', '05/12/2026', '2026-12-05'],
  ['DD/MM/YYYY', '1/2/2026', '2026-02-01'],
  ['DD/MM/YYYY', ' 01-02-2026 ', '2026-02-01'],
  ['DD/MM/YYYY', '2026-02-01', '2026-02-01'],
  ['DD/MM/YYYY', '29/02/2028', '2028-02-29'],
  ['DD/MM/YYYY', '29/02/2026', null],
  ['DD/MM/YYYY', '12/25/2026', null],
  ['DD/MM/YYYY', '02/28/2026', null],
  ['MM/DD/YYYY', '1/2/2026', '2026-01-02'],
  ['MM/DD/YYYY', '02/29/2028', '2028-02-29'],
  ['MM/DD/YYYY', '25/12/2026', null],
  ['YYYY-MM-DD', '2026-2-1', '2026-02-01'],
  ['YYYY-MM-DD', '05/12/2026', null],
  ['MM/DD/YYYY', '1/2/26', null],
  ['MM/DD/YYYY', '1/2/0202', null],
  ['MM/DD/YYYY', '', null],
])('a date typed as %s: "%s" is %s', (format, text, expected) => {
  expect(parseDateInput(text, format)?.format('YYYY-MM-DD') ?? null).toBe(expected);
});
