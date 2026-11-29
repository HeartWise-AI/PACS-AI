const FORMULA_START = /^[\t\r]|^\s*[=+\-@]/;

/**
 * Formats one CSV field. Values come from DICOM metadata and user labels, so a
 * value a spreadsheet would evaluate as a formula is prefixed with a single
 * quote, and every field is quoted so separators and quotes stay inside it.
 * Finite numbers always serialize as plain numeric literals, so negative
 * measurements keep their sign without the prefix.
 */
function csvCell(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `"${value}"`;
  }
  const text = value === undefined || value === null ? '' : String(value);
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Serializes rows to CSV, escaping every field with `csvCell`. */
function toCSV(rows: unknown[][]): string {
  return rows.map(row => Array.from(row, csvCell).join(',')).join('\n');
}

export { toCSV };
