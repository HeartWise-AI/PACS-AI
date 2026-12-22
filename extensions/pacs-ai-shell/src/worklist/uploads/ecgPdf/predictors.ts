/**
 * PDF stream predictors (DecodeParms) used by FlateDecode on xref streams.
 * Predictor 1 = none; 2 = TIFF; 10–15 = PNG filters (per-row filter byte).
 */

import { EcgPdfError } from './errors';

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) {
    return a;
  }
  if (pb <= pc) {
    return b;
  }
  return c;
}

/** Undo TIFF Predictor 2 (horizontal differencing) for 8-bit samples. */
function undoTiffPredictor(data: Uint8Array, columns: number): Uint8Array {
  const out = new Uint8Array(data.length);
  for (let row = 0; row * columns < data.length; row += 1) {
    const base = row * columns;
    out[base] = data[base];
    for (let i = 1; i < columns && base + i < data.length; i += 1) {
      out[base + i] = (data[base + i] + out[base + i - 1]) & 0xff;
    }
  }
  return out;
}

/** Undo PNG predictors (10–15): each row is `filterByte + columns` bytes. */
function undoPngPredictor(data: Uint8Array, columns: number): Uint8Array {
  const rowLen = columns + 1;
  if (columns < 1 || data.length % rowLen !== 0) {
    throw new EcgPdfError('unsupported PDF structure (PNG predictor row size)');
  }
  const rows = data.length / rowLen;
  const out = new Uint8Array(rows * columns);
  let prev = new Uint8Array(columns);
  for (let r = 0; r < rows; r += 1) {
    const filter = data[r * rowLen];
    const cur = new Uint8Array(columns);
    for (let i = 0; i < columns; i += 1) {
      const raw = data[r * rowLen + 1 + i];
      const left = i > 0 ? cur[i - 1] : 0;
      const up = prev[i];
      const upLeft = i > 0 ? prev[i - 1] : 0;
      let val = raw;
      if (filter === 1) {
        val = (raw + left) & 0xff;
      } else if (filter === 2) {
        val = (raw + up) & 0xff;
      } else if (filter === 3) {
        val = (raw + ((left + up) >> 1)) & 0xff;
      } else if (filter === 4) {
        val = (raw + paeth(left, up, upLeft)) & 0xff;
      } else if (filter !== 0) {
        throw new EcgPdfError('unsupported PDF structure (PNG filter)');
      }
      cur[i] = val;
    }
    out.set(cur, r * columns);
    prev = cur;
  }
  return out;
}

/**
 * Apply DecodeParms predictor after FlateDecode.
 * `columns` is usually /Columns (bytes per sample row); for xref streams it equals sum(/W).
 */
export function applyPredictor(data: Uint8Array, predictor: number, columns: number): Uint8Array {
  if (!predictor || predictor === 1) {
    return data;
  }
  if (predictor === 2) {
    return undoTiffPredictor(data, columns);
  }
  if (predictor >= 10 && predictor <= 15) {
    return undoPngPredictor(data, columns);
  }
  throw new EcgPdfError(`unsupported PDF predictor ${predictor}`);
}
