// Spreadsheets run a cell as a formula when it starts with one of these, even
// after CSV quotes are removed, so such cells are prefixed with ' to stay text.
const FORMULA_START = /^[=+\-@\t\r]/;

function csvCell(value: unknown): string {
  const text = value === undefined || value === null ? '' : String(value);
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows: unknown[][]): string {
  return rows.map(row => Array.from(row, csvCell).join(',')).join('\n');
}
