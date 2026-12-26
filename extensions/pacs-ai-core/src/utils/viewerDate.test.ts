import i18n from 'i18next';
import { formatViewerDate, viewerLocale, viewerMonthNames } from './viewerDate';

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
    expect(viewerLocale('not a language')).toBe('en-US');
    i18n.language = undefined as unknown as string;
    expect(viewerLocale()).toBe('en-US');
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
