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

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}.*)?$/;
const DICOM_DAY = /^(\d{4})(\.?)(\d{2})\2(\d{2})$/;
// OHIF's own text, with English months in every language.
const OHIF_DAY = /^(\d{1,2})[ -]([a-z]{3})[ -](\d{4})$/i;

function dayParts(text: string): [number, number, number] | null {
  const iso = ISO_DAY.exec(text);
  if (iso) {
    return [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  }
  const dicom = DICOM_DAY.exec(text);
  if (dicom) {
    return [Number(dicom[1]), Number(dicom[3]), Number(dicom[4])];
  }
  const ohif = OHIF_DAY.exec(text);
  return ohif
    ? [Number(ohif[3]), MONTHS.indexOf(ohif[2].toLowerCase()) + 1, Number(ohif[1])]
    : null;
}

/**
 * Text is a date only when it names a whole day that a calendar has: Date would make one of "2026",
 * "12" or February 31. A day without a time is that day here: Date would read it as midnight UTC,
 * the day before in Montreal.
 */
function readDate(value: Date | string | number): Date {
  if (typeof value !== 'string') {
    return new Date(value);
  }
  const text = value.trim();
  const parts = dayParts(text);
  if (!parts) {
    return new Date(NaN);
  }
  const [year, month, dayOfMonth] = parts;
  const day = new Date(year, month - 1, dayOfMonth);
  if (day.getFullYear() !== year || day.getMonth() !== month - 1 || day.getDate() !== dayOfMonth) {
    return new Date(NaN);
  }
  return text.includes(':') ? new Date(text) : day;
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

/** The year only when it is not this one. */
export function shortDayOptions(date: Date, now: Date = new Date()): Intl.DateTimeFormatOptions {
  return {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  };
}

/**
 * "30 déc., 12:02" for the DICOM date "20261230" and time "120245.5", with the year when it is
 * not this one, on 24 hours in every language. The day alone without a time; empty without a day.
 */
export function formatViewerDICOMDateTime(
  day: string | null | undefined,
  time: string | null | undefined,
  now?: Date
): string {
  const [, year, month, date] = /^(\d{4})\.?(\d{2})\.?(\d{2})$/.exec(day?.trim() ?? '') ?? [];
  if (!year) {
    return '';
  }
  const [, hours, minutes] = /^([01]\d|2[0-3]):?([0-5]\d)/.exec(time?.trim() ?? '') ?? [];
  const options = shortDayOptions(new Date(Number(year), Number(month) - 1, Number(date)), now);
  return hours
    ? formatViewerDate(`${year}-${month}-${date}T${hours}:${minutes}`, {
        ...options,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
    : formatViewerDate(`${year}-${month}-${date}`, options);
}

/**
 * The day of an exam as the study lists carry it: a DICOM date, an ISO date or OHIF's own text
 * ("25 Dec 2026"). Empty when it is missing or not a whole date.
 */
export function formatViewerDay(value: string | null | undefined): string {
  return formatViewerDate(value, { dateStyle: 'medium' });
}

// Written out: Intl gives another order than readers use for some tags (year first for "fr-CA").
const INPUT_FORMATS: Record<string, string> = {
  en: 'MM/DD/YYYY',
  'en-US': 'MM/DD/YYYY',
  fr: 'DD/MM/YYYY',
  de: 'DD.MM.YYYY',
  ar: 'DD/MM/YYYY',
  es: 'DD/MM/YYYY',
  it: 'DD/MM/YYYY',
  nl: 'DD/MM/YYYY',
  pt: 'DD/MM/YYYY',
};

/**
 * The format of a typed date for moment: day first in every French, month first in American English
 * and year first, which cannot be misread, where it is not known.
 */
export function viewerDateInputFormat(): string {
  const locale = viewerLocale();
  const [language] = locale.split('-');
  return (
    INPUT_FORMATS[locale] ??
    (language === 'en' ? undefined : INPUT_FORMATS[language]) ??
    'YYYY-MM-DD'
  );
}

/** The same format as a reader of the viewer's language writes it: "JJ/MM/AAAA" in French. */
export function viewerDateFormatLabel(): string {
  const format = viewerDateInputFormat();
  return viewerLocale().startsWith('fr') ? format.replace(/D/g, 'J').replace(/Y/g, 'A') : format;
}

/** "janvier" to "décembre". */
export function viewerMonthNames(): string[] {
  return Array.from({ length: 12 }, (_, month) =>
    formatViewerDate(new Date(2026, month, 1), { month: 'long' })
  );
}
