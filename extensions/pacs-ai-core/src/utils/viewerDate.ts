// Dates and times shown by the viewer, in the language of the viewer (the top-bar selector), not
// in that of the browser.
// The i18next singleton that @ohif/i18n configures (same package version).
import i18n from 'i18next';

const FALLBACK_LOCALE = 'en-US';

/** "fr-CA" for "fr_CA.UTF-8" or "fr-CA@euro"; undefined for what is not a language Intl knows. */
function knownLocale(language: string | undefined): string | undefined {
  try {
    const tag = (language ?? '').split(/[.@]/)[0].replace(/_/g, '-');
    return tag ? Intl.DateTimeFormat.supportedLocalesOf(tag)[0] : undefined;
  } catch (error: unknown) {
    return undefined;
  }
}

/**
 * The language of the viewer as a tag Intl knows. i18n can report one that makes Intl throw (seen:
 * "en-US@POSIX"); for an unknown one ("POSIX") Intl would silently take the language of the browser.
 */
export function viewerLocale(language: string | undefined = i18n.language): string {
  return knownLocale(language) ?? knownLocale(i18n.language) ?? FALLBACK_LOCALE;
}

/**
 * A date without a time is that day here: Date would read it as midnight UTC, the day before. One
 * that no calendar has (February 31) is not a date: Date would go on to March.
 */
function readDate(value: Date | string | number): Date {
  const parts = typeof value === 'string' ? /^(\d{4}-\d{2}-(\d{2}))([T ]|$)/.exec(value) : null;
  if (!parts) {
    return new Date(value);
  }
  const [, day, dayOfMonth, time] = parts;
  const midnight = new Date(`${day}T00:00:00`);
  if (midnight.getDate() !== Number(dayOfMonth)) {
    return new Date(NaN);
  }
  return time ? new Date(value) : midnight;
}

/** "25 déc. 2026, 17:54", or as `options` asks; empty when the date is missing or cannot be read. */
export function formatViewerDate(
  value: Date | string | number | null | undefined,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
  language?: string
): string {
  const date = value === null || value === undefined ? null : readDate(value);
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat(viewerLocale(language), options).format(date)
    : '';
}

/** "25 déc. 2026" for the DICOM date "20261225"; empty when it is missing or not a date. */
export function formatViewerDICOMDate(value: string | null | undefined): string {
  const [, year, month, day] = /^(\d{4})\.?(\d{2})\.?(\d{2})$/.exec(value?.trim() ?? '') ?? [];
  return year ? formatViewerDate(`${year}-${month}-${day}`, { dateStyle: 'medium' }) : '';
}

/**
 * The day of an exam as the study lists carry it: a DICOM date, an ISO date or OHIF's own text, which
 * has English months in every language ("25 Dec 2026"). Text that is no date is returned as it is.
 */
export function formatViewerDay(value: string | null | undefined): string {
  const text = value?.trim() ?? '';
  return formatViewerDICOMDate(text) || formatViewerDate(text, { dateStyle: 'medium' }) || text;
}

/** The format of a typed date for moment: "DD/MM/YYYY" in French, "MM/DD/YYYY" in English. */
export function viewerDateInputFormat(): string {
  const parts = new Intl.DateTimeFormat(viewerLocale(), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(new Date(2026, 11, 25));
  const tokens = { day: 'DD', month: 'MM', year: 'YYYY' };
  // Arabic adds invisible direction marks, which cannot be typed.
  return parts.map(({ type, value }) => tokens[type] ?? value.replace(/\u200f/g, '')).join('');
}

/** "janvier" to "décembre". */
export function viewerMonthNames(): string[] {
  return Array.from({ length: 12 }, (_, month) =>
    formatViewerDate(new Date(2026, month, 1), { month: 'long' })
  );
}
