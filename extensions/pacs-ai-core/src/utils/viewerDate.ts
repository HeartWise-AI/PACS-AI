// Dates and times shown by the viewer, in the language of the viewer (the top-bar selector), not
// in that of the browser. DICOM dates ("20261225") have their own formatter, ohifCompat/dates.
// The i18next singleton that @ohif/i18n configures (same package version).
import i18n from 'i18next';

const FALLBACK_LOCALE = 'en-US';

/**
 * The language of the viewer as a tag Intl accepts. i18n can report one that it does not (seen:
 * "en-US@POSIX"), which would make Intl throw a RangeError.
 */
export function viewerLocale(language: string | undefined = i18n.language): string {
  try {
    const tag = (language ?? '').split('@')[0].replace(/_/g, '-');
    return Intl.getCanonicalLocales(tag)[0] ?? FALLBACK_LOCALE;
  } catch (error: unknown) {
    return FALLBACK_LOCALE;
  }
}

/** "25 déc. 2026, 17:54", or as `options` asks; empty when the date is missing or cannot be read. */
export function formatViewerDate(
  value: Date | string | number | null | undefined,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
  language?: string
): string {
  const date = value === null || value === undefined ? null : new Date(value);
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat(viewerLocale(language), options).format(date)
    : '';
}

/** "janvier" to "décembre". */
export function viewerMonthNames(): string[] {
  return Array.from({ length: 12 }, (_, month) =>
    formatViewerDate(new Date(2026, month, 1), { month: 'long' })
  );
}
