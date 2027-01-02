import i18n from 'i18next';
import {
  formatViewerDate,
  formatViewerDay,
  formatViewerDICOMDate,
  formatViewerDICOMDateTime,
  viewerDateFormatLabel,
  viewerDateInputFormat,
  viewerLocale,
  viewerMonthNames,
} from './viewerDate';

const WHEN = '2026-12-25T17:54:11';
const language = i18n.language;

afterEach(() => {
  i18n.language = language;
});

describe('dates in the language of the viewer', () => {
  // The browser of these tests is in English.
  test.each([
    ['fr', '25 déc. 2026, 17:54'],
    ['en-US', 'Dec 25, 2026, 5:54 PM'],
    ['es', '25 dic 2026, 17:54'],
  ])('%s', (viewer, expected) => {
    i18n.language = viewer;
    expect(formatViewerDate(WHEN)?.replace(/\s/g, ' ')).toBe(expected);
    expect(formatViewerDate(Date.parse(WHEN))).toBe(formatViewerDate(WHEN));
    expect(formatViewerDate(new Date(WHEN))).toBe(formatViewerDate(WHEN));
  });

  test('keeps the format a place asks for', () => {
    i18n.language = 'fr';
    expect(formatViewerDate(WHEN, {})).toBe('25/12/2026');
    expect(formatViewerDate(WHEN, { hour: '2-digit', minute: '2-digit' })).toBe('17:54');
  });

  test('is empty for a date that is missing or cannot be read', () => {
    for (const value of [null, undefined, '', 'not a date', NaN]) {
      expect(formatViewerDate(value)).toBe('');
    }
  });

  test('a language that is not a valid tag does not throw nor fall back to the browser', () => {
    expect(viewerLocale('fr_CA')).toBe('fr-CA');
    expect(viewerLocale('fr-CA@euro')).toBe('fr-CA');
    expect(viewerLocale('en-US@POSIX')).toBe('en-US');
    expect(viewerLocale('fr_CA.UTF-8')).toBe('fr-CA');
    // Valid tags of no language: Intl would take that of the browser.
    for (const unknown of ['not a language', 'POSIX', 'C.UTF-8', 'invalid', '']) {
      i18n.language = 'fr';
      expect(viewerLocale(unknown)).toBe('fr');
      i18n.language = 'xx-unknown';
      expect(viewerLocale(unknown)).toBe('en-US');
    }
    i18n.language = undefined as unknown as string;
    expect(viewerLocale()).toBe('en-US');
  });

  test('a date without a time is that day in every time zone', () => {
    i18n.language = 'fr';
    expect(formatViewerDate('2026-12-25', {})).toBe('25/12/2026');
    expect(formatViewerDate('2028-02-29', {})).toBe('29/02/2028');
    expect(formatViewerDate('2026-02-31', {})).toBe('');
    expect(formatViewerDate('2026-02-31T10:00:00', {})).toBe('');
    expect(formatViewerDate('2026-02-31T10:00:00Z', {})).toBe('');
    expect(formatViewerDate('2026-02-28T10:00:00', {})).toBe('28/02/2026');
  });

  test('writes a DICOM date, and nothing for one that is empty or not a date', () => {
    i18n.language = 'fr';
    expect(formatViewerDICOMDate('20261225')).toBe('25 déc. 2026');
    for (const value of [
      '',
      undefined,
      null,
      '2026',
      '20261399',
      '20260231',
      '20260229',
      'unknown',
    ]) {
      expect(formatViewerDICOMDate(value)).toBe('');
    }
  });

  test('names the months', () => {
    i18n.language = 'fr';
    expect(viewerMonthNames()).toHaveLength(12);
    expect(viewerMonthNames()[0]).toBe('janvier');
    expect(viewerMonthNames()[11]).toBe('décembre');
    i18n.language = 'en-US';
    expect(viewerMonthNames()[1]).toBe('February');
  });
});

describe('the day of an exam', () => {
  // DICOM, ISO, and what OHIF writes in French and in English.
  test.each(['20001205', '2000-12-05', '05 Dec 2000', '05-Dec-2000'])('%s', value => {
    i18n.language = 'fr';
    expect(formatViewerDay(value)).toBe('5 déc. 2000');
    i18n.language = 'en-US';
    expect(formatViewerDay(value)).toBe('Dec 5, 2000');
  });

  test.each([
    ['2026-01-01', '1 janv. 2026'],
    ['20260101', '1 janv. 2026'],
    ['01 Jan 2026', '1 janv. 2026'],
    ['2025-12-31', '31 déc. 2025'],
    [' 2026-12-25 ', '25 déc. 2026'],
    ['29-Feb-2028', '29 févr. 2028'],
  ])('keeps its day in every time zone: %j', (value, expected) => {
    i18n.language = 'fr';
    expect(formatViewerDay(value)).toBe(expected);
    expect(formatViewerDate(value, { dateStyle: 'medium' })).toBe(expected);
  });

  test.each([
    ['nothing', ['', ' ', undefined, null]],
    ['a part of a date', ['2026', '2026-05', '202605', 'Dec 2026', '05 Dec']],
    ['a number', ['0', '1', '12', '1767225600000', '123456789']],
    ['a day no calendar has', ['31 Feb 2000', '31-Feb-2000', '29 Feb 2026', '2026-02-29']],
    ['a DICOM day no calendar has', ['20001399', '20260229', '00000000', '20260100']],
    ['no date', ['unknown', '05 Foo 2000', '12/25/2026', '2026-13-01T10:00:00']],
  ])('is empty for %s', (_name, values) => {
    expect(values.map(value => formatViewerDay(value))).toEqual(values.map(() => ''));
    expect(values.map(value => formatViewerDate(value))).toEqual(values.map(() => ''));
  });
});

test.each([
  ['fr', 'DD/MM/YYYY'],
  ['fr-CA', 'DD/MM/YYYY'],
  ['fr-FR', 'DD/MM/YYYY'],
  ['fr_CA.UTF-8', 'DD/MM/YYYY'],
  ['en', 'MM/DD/YYYY'],
  ['en-US', 'MM/DD/YYYY'],
  ['de', 'DD.MM.YYYY'],
  ['ar', 'DD/MM/YYYY'],
  // Day and month cannot be taken for each other.
  ['en-CA', 'YYYY-MM-DD'],
  ['ja', 'YYYY-MM-DD'],
])('the format of a typed date: %s', (viewer, expected) => {
  i18n.language = viewer;
  expect(viewerDateInputFormat()).toBe(expected);
});

test('the format as a French reader writes it', () => {
  i18n.language = 'fr-CA';
  expect(viewerDateFormatLabel()).toBe('JJ/MM/AAAA');
  i18n.language = 'en-US';
  expect(viewerDateFormatLabel()).toBe('MM/DD/YYYY');
});

test('day and time of an exam in a list, with another year than this one', () => {
  const now = new Date(2026, 11, 31);
  const write = (day: string | null, time: string | null) =>
    formatViewerDICOMDateTime(day, time, now).replace(/\s/g, ' ');
  i18n.language = 'fr';
  expect(write('20261230', '120245.5')).toBe('30 déc., 12:02');
  expect(write('20251230', '0005')).toBe('30 déc. 2025, 00:05');
  expect(write('20261230', '')).toBe('30 déc.');
  expect(write('20261230', '9900')).toBe('30 déc.');
  expect(write('20261340', '1202')).toBe('');
  expect(write(null, '1202')).toBe('');
  i18n.language = 'en-US';
  expect(write('20261230', '1502')).toBe('Dec 30, 15:02');
});
