/**
 * Limits and layout constants aligned with DeepECG-CLIP-DINOv3
 * `utils/ecg_pdf.py` (pacs-ai-backend). Keep in sync when that file changes.
 */

export const MAX_PDF_BYTES = 20_000_000;
export const MAX_PDF_PAGES = 20;
export const PDF_HEADER_WINDOW = 1024;
export const GRID_MIN_LINES = 60;
export const MAX_PDF_OPERATIONS = 2_000_000;
export const MAX_PDF_CONTENT_BYTES = 20_000_000;
export const MAX_PDF_TEXT_OPERATIONS = 100_000;
export const MAX_PDF_TEXT_BYTES = 2_000_000;
export const MAX_FONT_MAP_BYTES = 1_000_000;
export const MAX_FONT_MAP_ENTRIES = 65_536;
export const MAX_FORM_DEPTH = 8;

export const LEAD_ORDER = [
  'I',
  'II',
  'III',
  'aVR',
  'aVL',
  'aVF',
  'V1',
  'V2',
  'V3',
  'V4',
  'V5',
  'V6',
] as const;

export const STANDARD_ROWS: readonly (readonly string[])[] = [
  ['I', 'aVR', 'V1', 'V4'],
  ['II', 'aVL', 'V2', 'V5'],
  ['III', 'aVF', 'V3', 'V6'],
];

export const RHYTHM_LEAD = 'II';
export const COLUMN_SECONDS = 2.5;
export const RECORD_SECONDS = 10.0;
/** Max gap (seconds) between consecutive samples of a lead / rhythm strip. */
export const MAX_TRACE_GAP_S = 0.02;

export const LEAD_LABEL = /^(I|II|III|aVR|aVL|aVF|V[1-6])$/;
export const SPEED_RE = /(?<![\d.,])(\d{1,4}(?:[.,]\d{1,3})?)\s{0,3}mm\s{0,3}\/\s{0,3}s(?![a-z])/gi;
export const GAIN_RE = /(?<![\d.,])(\d{1,4}(?:[.,]\d{1,3})?)\s{0,3}mm\s{0,3}\/\s{0,3}mV/gi;
