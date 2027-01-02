import moment, { type Moment } from 'moment';

/**
 * The day typed in `format`, at noon; null for any other text. A day or month may have one digit,
 * and "2026-12-25" is read in every language. Never another order: 12/25/2026 is no day in French.
 */
export function parseDateInput(text: string, format: string): Moment | null {
  const parts = text.trim().split(/[/.-]/);
  const isYearFirst = /^\d{4}$/.test(parts[0]);
  const order = (isYearFirst ? 'YYYY-MM-DD' : format).split(/[/.-]/);
  if (parts.length !== 3) {
    return null;
  }
  const part = (token: string) => parts[order.indexOf(token)] ?? '';
  const [year, month, day] = ['YYYY', 'MM', 'DD'].map(part);
  if (!/^(19|2\d)\d\d$/.test(year) || !/^\d{1,2}$/.test(month) || !/^\d{1,2}$/.test(day)) {
    return null;
  }
  const date = moment([Number(year), Number(month) - 1, Number(day), 12]);
  return date.isValid() ? date : null;
}
