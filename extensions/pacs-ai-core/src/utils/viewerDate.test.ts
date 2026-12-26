import i18n from 'i18next';
import {
  formatViewerDate,
  formatViewerDay,
  formatViewerDICOMDate,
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

  test('text that is no date stays as it is', () => {
    expect(['', undefined, null, 'unknown', '20001399'].map(formatViewerDay)).toEqual([
      '',
      '',
      '',
      'unknown',
      '20001399',
    ]);
  });
});

test.each([
  ['fr', 'DD/MM/YYYY'],
  ['en-US', 'MM/DD/YYYY'],
  ['de', 'DD.MM.YYYY'],
  ['ar', 'DD/MM/YYYY'],
])('the format of a typed date: %s', (viewer, expected) => {
  i18n.language = viewer;
  expect(viewerDateInputFormat()).toBe(expected);
});
