// Spreadsheets evaluate a cell as a formula when it starts with one of these
// characters, possibly after whitespace, control characters or quotes.
// eslint-disable-next-line no-control-regex
const FORMULA_START = /^(?:[\t\r\n]|[\s\u0000-\u001f"]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/;
// Locales that split on semicolons or tabs start a new cell after them, and a
// line break starts a new row when the cell is not read as quoted.
// eslint-disable-next-line no-control-regex
const EMBEDDED_FORMULA = /([;\t\r\n])(?=[\s\u0000-\u001f"]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/g;
const PLAIN_NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const NEEDS_QUOTES = /[",;\t\r\n]/;

/**
 * Formats a value as a single CSV cell that a spreadsheet will show as text
 * rather than evaluate.
 */
export default function formatCSVCell(value: unknown): string {
  if (value === undefined || value === null) {
    return '';
  }

  let text = String(value);
  if (PLAIN_NUMBER.test(text)) {
    return text;
  }

  text = text.replace(EMBEDDED_FORMULA, "$1'");
  if (FORMULA_START.test(text)) {
    return `"'${text.replace(/"/g, '""')}"`;
  }

  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
