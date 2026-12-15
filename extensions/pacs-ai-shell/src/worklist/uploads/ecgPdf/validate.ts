/**
 * Structural ECG PDF acceptance rules ported from DeepECG `ecg_pdf.read_ecg_pdf`.
 * See PORTED_RULES.md for intentional omissions (lead-relation RMS QC, PDF crypto).
 */

import {
  COLUMN_SECONDS,
  GAIN_RE,
  GRID_MIN_LINES,
  LEAD_LABEL,
  MAX_TRACE_GAP_S,
  RECORD_SECONDS,
  RHYTHM_LEAD,
  SPEED_RE,
  STANDARD_ROWS,
} from './constants';
import { walkPage, type Stroke, type TextRun } from './contentWalk';
import { EcgPdfError } from './errors';
import { PdfDocument, PdfReader } from './pdfReader';

export interface EcgPdfAccept {
  doc: PdfDocument;
  reader: PdfReader;
  pageIndex: number;
  strokes: Stroke[];
  texts: TextRun[];
  labels: Array<{ name: string; x: number; y: number }>;
  speedMmS: number;
  gainMmMv: number;
  ptPerMm: number;
}

function isGrid(s: Stroke): boolean {
  const [r, g, b] = s.rgb;
  return s.points.length === 2 && r >= 0.6 && r - Math.max(g, b) >= 0.15;
}

function isDark(s: Stroke): boolean {
  return Math.max(...s.rgb) <= 0.35;
}

function uniqueSorted(xs: number[], decimals = 4): number[] {
  const scale = 10 ** decimals;
  const set = new Set(xs.map(x => Math.round(x * scale) / scale));
  return [...set].sort((a, b) => a - b);
}

function median(xs: number[]): number {
  if (!xs.length) {
    return NaN;
  }
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function ptp(vals: number[]): number {
  return Math.max(...vals) - Math.min(...vals);
}

function fitLattice(xs: number[], step: number): number {
  const k = xs.map(x => Math.round((x - xs[0]) / step));
  // Least-squares slope of x vs k
  const n = xs.length;
  let sumK = 0;
  let sumX = 0;
  let sumKK = 0;
  let sumKX = 0;
  for (let i = 0; i < n; i += 1) {
    sumK += k[i];
    sumX += xs[i];
    sumKK += k[i] * k[i];
    sumKX += k[i] * xs[i];
  }
  const denom = n * sumKK - sumK * sumK;
  const slope = denom === 0 ? step : (n * sumKX - sumK * sumX) / denom;
  const icpt = (sumX - slope * sumK) / n;
  let maxRes = 0;
  for (let i = 0; i < n; i += 1) {
    maxRes = Math.max(maxRes, Math.abs(xs[i] - (slope * k[i] + icpt)));
  }
  if (maxRes > 0.2 * step) {
    throw new EcgPdfError('grid lines are not on a regular 1 mm / 5 mm lattice');
  }
  return slope;
}

function gridPtPerMm(strokes: Stroke[]): { ptPerMm: number; spacings: number[] } {
  const groups = new Map<string, number[]>();
  for (const s of strokes) {
    if (!isGrid(s)) {
      continue;
    }
    const [[x0, y0], [x1, y1]] = s.points;
    if (Math.abs(x0 - x1) < 1e-6) {
      const key = `${s.rgb.join(',')}|${Math.round(s.width * 10000) / 10000}`;
      const list = groups.get(key) ?? [];
      list.push(x0);
      groups.set(key, list);
    }
    void y0;
    void y1;
  }
  const lines = [...groups.values()].map(xs => uniqueSorted(xs)).filter(xs => xs.length >= 5);
  if (!lines.length) {
    throw new EcgPdfError('no millimetre grid found (not a vector ECG?)');
  }
  const medians = lines.map(xs => {
    const diffs: number[] = [];
    for (let i = 1; i < xs.length; i += 1) {
      diffs.push(xs[i] - xs[i - 1]);
    }
    return median(diffs);
  });
  const majorIdx = medians.indexOf(Math.max(...medians));
  const major = fitLattice(lines[majorIdx], medians[majorIdx]);
  const spacings = [major];
  for (let i = 0; i < lines.length; i += 1) {
    if (i !== majorIdx) {
      spacings.push(fitLattice(lines[i], major / 5));
    }
  }
  spacings.sort((a, b) => a - b);
  if (spacings.length >= 2 && !(4.9 <= major / spacings[0] && major / spacings[0] <= 5.1)) {
    throw new EcgPdfError('grid spacings are not a 1 mm / 5 mm pair');
  }
  return { ptPerMm: major / 5, spacings };
}

function calibrationPulses(strokes: Stroke[], ptPerMm: number): Stroke[] {
  const pulses: Stroke[] = [];
  for (const s of strokes) {
    if (!isDark(s) || s.points.length < 4 || s.points.length > 16) {
      continue;
    }
    const xs = s.points.map(p => p[0]);
    const ys = s.points.map(p => p[1]);
    const w = ptp(xs) / ptPerMm;
    const h = ptp(ys) / ptPerMm;
    if (w >= 1 && w <= 12 && h >= 2 && h <= 30) {
      pulses.push(s);
    }
  }
  return pulses;
}

function readLabelsAndScale(texts: TextRun[]): {
  labels: Array<{ name: string; x: number; y: number }>;
  speeds: Set<number>;
  gains: Set<number>;
} {
  const labels: Array<{ name: string; x: number; y: number }> = [];
  const speeds = new Set<number>();
  const gains = new Set<number>();
  const objects = new Map<number, string[]>();
  for (const [text, x, y, block] of texts) {
    const t = text
      .replace(/\/uni([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .trim();
    if (!t) {
      continue;
    }
    if (LEAD_LABEL.test(t)) {
      labels.push({ name: t, x, y });
      continue;
    }
    const pieces = objects.get(block) ?? [];
    pieces.push(t);
    objects.set(block, pieces);
  }
  for (const pieces of objects.values()) {
    const joined = pieces.join(' ');
    SPEED_RE.lastIndex = 0;
    for (const m of joined.matchAll(SPEED_RE)) {
      speeds.add(parseFloat(m[1].replace(',', '.')));
    }
    GAIN_RE.lastIndex = 0;
    for (const m of joined.matchAll(GAIN_RE)) {
      gains.add(parseFloat(m[1].replace(',', '.')));
    }
  }
  return { labels, speeds, gains };
}

function series(
  pointArrays: Array<Array<[number, number]>>,
  t0x: number,
  baselineY: number,
  ptPerS: number,
  ptPerMv: number
): { t: number[]; v: number[] } {
  const arrays = [...pointArrays].sort((a, b) => a[0][0] - b[0][0]);
  const steps: number[] = [];
  for (const a of arrays) {
    for (let i = 1; i < a.length; i += 1) {
      const d = a[i][0] - a[i - 1][0];
      if (d > 0) {
        steps.push(d);
      }
    }
  }
  const step = steps.length ? median(steps) : 0;
  for (let i = 0; i < arrays.length - 1; i += 1) {
    const prev = arrays[i];
    const nxt = arrays[i + 1];
    if (prev[prev.length - 1][0] - nxt[0][0] > 0.5 * step) {
      throw new EcgPdfError('trace pieces overlap in time (a lead runs into its neighbour)');
    }
  }
  const pts = arrays.flat();
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const buckets = new Map<number, { sum: number; n: number }>();
  for (const [x, y] of pts) {
    const key = Math.round(x * 1e6) / 1e6;
    const b = buckets.get(key) ?? { sum: 0, n: 0 };
    b.sum += y;
    b.n += 1;
    buckets.set(key, b);
  }
  const ux = [...buckets.keys()].sort((a, b) => a - b);
  const uy = ux.map(k => buckets.get(k)!.sum / buckets.get(k)!.n);
  return {
    t: ux.map(x => (x - t0x) / ptPerS),
    v: uy.map(y => (y - baselineY) / ptPerMv),
  };
}

function splitColumns(
  pieces: Stroke[],
  t0x: number,
  ptPerS: number,
  nCols = 4
): Array<Array<Array<[number, number]>>> {
  const cols: Array<Array<Array<[number, number]>>> = Array.from({ length: nCols }, () => []);
  for (const p of pieces) {
    for (let i = 1; i < p.points.length; i += 1) {
      if (p.points[i][0] - p.points[i - 1][0] < -1e-6) {
        throw new EcgPdfError('a trace runs backwards in time');
      }
    }
    const t = p.points.map(pt => (pt[0] - t0x) / ptPerS);
    const inner = t.length > 2 ? t.slice(1, -1) : t;
    const idx = inner.map(v =>
      Math.min(nCols - 1, Math.max(0, Math.floor(v / COLUMN_SECONDS + 1e-9)))
    );
    if (Math.min(...idx) === Math.max(...idx)) {
      cols[idx[0]].push(p.points);
      continue;
    }
    const which = t.map(v =>
      Math.min(nCols - 1, Math.max(0, Math.floor(v / COLUMN_SECONDS + 1e-6)))
    );
    const byCol = new Map<number, Array<[number, number]>>();
    for (let i = 0; i < p.points.length; i += 1) {
      const c = which[i];
      const list = byCol.get(c) ?? [];
      list.push(p.points[i]);
      byCol.set(c, list);
    }
    for (const [c, pts] of byCol) {
      cols[c].push(pts);
    }
  }
  return cols;
}

function checkCoverage(t: number[], tLo: number, tHi: number, what: string): void {
  if (!t.length) {
    throw new EcgPdfError(`${what} does not cover ${tLo}-${tHi} s without gaps`);
  }
  const gaps: number[] = [];
  for (let i = 1; i < t.length; i += 1) {
    gaps.push(t[i] - t[i - 1]);
  }
  const maxGap = gaps.length ? Math.max(...gaps) : 0;
  if (
    t[0] > tLo + MAX_TRACE_GAP_S ||
    t[t.length - 1] < tHi - MAX_TRACE_GAP_S ||
    maxGap > MAX_TRACE_GAP_S
  ) {
    throw new EcgPdfError(`${what} does not cover ${tLo}-${tHi} s without gaps`);
  }
}

async function analysePage(
  reader: PdfReader,
  doc: PdfDocument,
  pageIndex: number
): Promise<{
  strokes: Stroke[];
  texts: TextRun[];
  hasGrid: boolean;
  hasTrace: boolean;
}> {
  const { strokes, texts } = await walkPage(reader, doc.pages[pageIndex]);
  const hasGrid = strokes.filter(isGrid).length >= GRID_MIN_LINES;
  const hasTrace = strokes.some(s => isDark(s) && s.points.length >= 20);
  return { strokes, texts, hasGrid, hasTrace };
}

/**
 * Accept only a vector ECG PDF in the standard 3x4 + lead-II rhythm layout.
 * Throws EcgPdfError (messages never quote page text).
 */
export async function acceptEcgPdf(buffer: ArrayBuffer | Uint8Array): Promise<EcgPdfAccept> {
  const reader = await PdfReader.open(buffer);
  const doc = await reader.loadDocument();

  const candidates: Array<{
    pageIndex: number;
    strokes: Stroke[];
    texts: TextRun[];
    complete: boolean;
  }> = [];

  for (let i = 0; i < doc.pages.length; i += 1) {
    const analysed = await analysePage(reader, doc, i);
    if (analysed.hasGrid || analysed.hasTrace) {
      candidates.push({
        pageIndex: i,
        strokes: analysed.strokes,
        texts: analysed.texts,
        complete: analysed.hasGrid && analysed.hasTrace,
      });
    }
  }

  if (candidates.length !== 1) {
    throw new EcgPdfError(
      `expected exactly one ECG page, found ${candidates.length} of ${doc.pages.length} pages`
    );
  }
  const candidate = candidates[0];
  if (!candidate.complete) {
    throw new EcgPdfError(
      'the ECG page lacks a red millimetre grid or traces (polylines of 20+ points)'
    );
  }

  const { labels, speeds, gains } = readLabelsAndScale(candidate.texts);
  if (speeds.size !== 1 || gains.size !== 1) {
    throw new EcgPdfError(
      `printed scale not found or ambiguous (${speeds.size} speeds, ${gains.size} gains)`
    );
  }
  const speedMmS = [...speeds][0];
  const gainMmMv = [...gains][0];
  const { ptPerMm } = gridPtPerMm(candidate.strokes);
  const ptPerS = speedMmS * ptPerMm;
  const ptPerMv = gainMmMv * ptPerMm;

  const pulses = calibrationPulses(candidate.strokes, ptPerMm);
  const traces = candidate.strokes.filter(s => isDark(s) && s.points.length >= 20);
  if (!traces.length) {
    throw new EcgPdfError('no ECG traces found');
  }
  if (pulses.length !== 4) {
    throw new EcgPdfError(
      `expected 4 calibration pulses (3 lead rows + rhythm), found ${pulses.length}`
    );
  }
  const heightsMm = pulses.map(p => ptp(p.points.map(pt => pt[1])) / ptPerMm);
  if (heightsMm.some(h => Math.abs(h - gainMmMv) > 0.05 * gainMmMv)) {
    throw new EcgPdfError('calibration pulses do not match the printed gain');
  }
  for (const pl of pulses) {
    const ys = pl.points.map(p => p[1]);
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    const tol = 0.03 * (hi - lo);
    if (!ys.every(y => Math.abs(y - lo) <= tol || Math.abs(y - hi) <= tol)) {
      throw new EcgPdfError(
        'a calibration pulse has more than two levels (mixed gains are not supported)'
      );
    }
  }

  const baselines = pulses.map(p => Math.min(...p.points.map(pt => pt[1]))).sort((a, b) => b - a);
  const rows: Stroke[][] = baselines.map(() => []);
  for (const s of traces) {
    const mid = median(s.points.map(p => p[1]));
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < baselines.length; i += 1) {
      const d = Math.abs(mid - baselines[i]);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    rows[best].push(s);
  }
  if (rows.some(r => !r.length)) {
    throw new EcgPdfError('a calibrated row has no trace');
  }
  const t0x = Math.min(...traces.map(s => Math.min(...s.points.map(p => p[0]))));

  const colX = [0, 1, 2, 3].map(k => t0x + k * COLUMN_SECONDS * ptPerS);
  const found = new Map<string, string>();
  for (const { name, x, y } of labels) {
    let r = 0;
    let bestR = Infinity;
    for (let i = 0; i < baselines.length; i += 1) {
      const d = Math.abs(y - baselines[i]);
      if (d < bestR) {
        bestR = d;
        r = i;
      }
    }
    let c = 0;
    let bestC = Infinity;
    for (let i = 0; i < colX.length; i += 1) {
      const d = Math.abs(x - colX[i]);
      if (d < bestC) {
        bestC = d;
        c = i;
      }
    }
    if (Math.abs(x - colX[c]) <= 5 * ptPerMm) {
      found.set(`${r},${c}`, name);
    }
  }
  const expected = new Map<string, string>();
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 4; c += 1) {
      expected.set(`${r},${c}`, STANDARD_ROWS[r][c]);
    }
  }
  expected.set('3,0', RHYTHM_LEAD);
  if (!found.size) {
    throw new EcgPdfError(
      'lead labels could not be read, so the chest-lead order cannot be verified'
    );
  }
  const expectedKeys = [...expected.keys()].sort().join('|');
  const foundKeys = [...found.keys()].sort().join('|');
  let wrong = false;
  for (const [k, v] of found) {
    if (expected.get(k) !== v) {
      wrong = true;
    }
  }
  if (wrong || expectedKeys !== foundKeys) {
    throw new EcgPdfError('lead labels do not match the standard 3x4 + lead-II rhythm layout');
  }

  for (let r = 0; r < 3; r += 1) {
    const cols = splitColumns(rows[r], t0x, ptPerS);
    for (let c = 0; c < 4; c += 1) {
      const name = STANDARD_ROWS[r][c];
      if (!cols[c].length) {
        throw new EcgPdfError(`no trace for ${name}`);
      }
      const { t } = series(cols[c], t0x, baselines[r], ptPerS, ptPerMv);
      checkCoverage(t, c * COLUMN_SECONDS, (c + 1) * COLUMN_SECONDS, name);
    }
  }
  const rhythm = series(
    rows[3].map(s => s.points),
    t0x,
    baselines[3],
    ptPerS,
    ptPerMv
  );
  checkCoverage(rhythm.t, 0, RECORD_SECONDS, 'the rhythm strip');

  return {
    doc,
    reader,
    pageIndex: candidate.pageIndex,
    strokes: candidate.strokes,
    texts: candidate.texts,
    labels,
    speedMmS,
    gainMmMv,
    ptPerMm,
  };
}
