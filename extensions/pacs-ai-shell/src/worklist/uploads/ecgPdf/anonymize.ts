/**
 * Anonymize an accepted ECG PDF by rebuilding a clean vector page that keeps
 * only grid/traces/calibration strokes plus allowlisted lead labels and scale
 * text. Info dictionary and XMP are omitted. Images (possible burned-in PHI)
 * cause refusal rather than a partial scrub.
 *
 * Strokes/text from the walker are in display space (after /Rotate). The
 * rebuilt page uses that display size as MediaBox with /Rotate 0 so nothing
 * is clipped (portrait carts with /Rotate 90 would otherwise lose the right
 * columns when MediaBox stayed unrotated).
 */

import { GAIN_RE, LEAD_LABEL, SPEED_RE } from './constants';
import { displayPageSize, type Stroke } from './contentWalk';
import { EcgPdfError } from './errors';
import type { EcgPdfAccept } from './validate';

function escapePdfString(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function formatColor(rgb: [number, number, number]): string {
  return `${rgb[0]} ${rgb[1]} ${rgb[2]} RG`;
}

function strokeOps(stroke: Stroke): string {
  const lines: string[] = [formatColor(stroke.rgb), `${stroke.width} w`];
  stroke.points.forEach(([x, y], i) => {
    lines.push(`${x.toFixed(3)} ${y.toFixed(3)} ${i === 0 ? 'm' : 'l'}`);
  });
  lines.push('S');
  return lines.join('\n');
}

/** Common printed scale numerics only — not arbitrary ≤4-digit numbers (HR, etc.). */
const SCALE_NUMBER = /^(5|10|20|25|50)([.,]0+)?$/;

/**
 * Keep only whole runs that are lead labels or scale-only.
 * A run that mixes scale tokens with other text (e.g. a name + "25 mm/s")
 * is refused so adjacent PHI cannot ride along.
 */
function isAllowlistedText(text: string): boolean {
  const t = text.trim();
  if (!t) {
    return true;
  }
  if (LEAD_LABEL.test(t)) {
    return true;
  }
  if (SCALE_NUMBER.test(t)) {
    return true;
  }
  if (/^mm\s*\/\s*s$/i.test(t) || /^mm\s*\/\s*mV$/i.test(t)) {
    return true;
  }
  SPEED_RE.lastIndex = 0;
  GAIN_RE.lastIndex = 0;
  const hasSpeed = SPEED_RE.test(t);
  SPEED_RE.lastIndex = 0;
  const hasGain = GAIN_RE.test(t);
  SPEED_RE.lastIndex = 0;
  GAIN_RE.lastIndex = 0;
  if (!hasSpeed && !hasGain) {
    return false;
  }
  const leftover = t.replace(SPEED_RE, ' ').replace(GAIN_RE, ' ').replace(/\s+/g, ' ').trim();
  return leftover === '';
}

/**
 * Conservative Helvetica advance estimate (average ~0.5 em; 0.55 leaves margin
 * for wide glyphs like "W" / "m"). Used to keep redrawn text inside MediaBox.
 */
export function estimateHelveticaWidth(text: string, size: number): number {
  return text.length * size * 0.55;
}

const PAGE_MARGIN = 2;
const DEFAULT_FONT_SIZE = 9;
const MIN_FONT_SIZE = 4;

/**
 * Fit text into [0, pageW] by shrinking then shifting left if Helvetica would
 * overrun the right edge (subset fonts are often narrower than Helvetica).
 */
export function fitTextInPage(
  text: string,
  x: number,
  size: number,
  pageW: number
): { x: number; size: number } {
  let s = Number.isFinite(size) && size > 0 ? size : DEFAULT_FONT_SIZE;
  let px = x;
  const maxRight = pageW - PAGE_MARGIN;
  let width = estimateHelveticaWidth(text, s);
  if (px + width > maxRight) {
    const available = Math.max(maxRight - px, 1);
    if (width > available) {
      s = Math.max(MIN_FONT_SIZE, s * (available / width));
      width = estimateHelveticaWidth(text, s);
    }
    if (px + width > maxRight) {
      px = Math.max(PAGE_MARGIN, maxRight - width);
    }
  }
  if (px < 0) {
    px = 0;
  }
  return { x: px, size: s };
}

/**
 * Rebuild a single-page vector ECG PDF from accepted strokes + allowlisted text.
 * Throws if Image XObjects are present (cannot scrub burned-in text safely).
 */
export function anonymizeAcceptedEcgPdf(accepted: EcgPdfAccept): Uint8Array {
  if (accepted.doc.hasImageXObject) {
    throw new EcgPdfError('PDF has image XObjects; identifying text may remain after cleaning');
  }

  const page = accepted.doc.pages[accepted.pageIndex];
  const [pageW, pageH] = displayPageSize(page);

  // Keep vector drawing (grid, traces, calibration). Drop filled/other text.
  const body: string[] = [];
  for (const stroke of accepted.strokes) {
    body.push(strokeOps(stroke));
  }

  // Allowlisted text only (lead labels + scale). Anything else is omitted.
  const kept: Array<{ text: string; x: number; y: number; size: number }> = [];
  for (const [text, x, y, , size] of accepted.texts) {
    if (isAllowlistedText(text)) {
      if (text.trim()) {
        kept.push({ text: text.trim(), x, y, size });
      }
    }
  }
  // Ensure scale is present as a single line if labels were split oddly.
  const joined = kept.map(k => k.text).join(' ');
  SPEED_RE.lastIndex = 0;
  GAIN_RE.lastIndex = 0;
  const hasSpeed = SPEED_RE.test(joined);
  const hasGain = GAIN_RE.test(joined);
  if (!hasSpeed || !hasGain) {
    kept.push({
      text: `${accepted.speedMmS} mm/s  ${accepted.gainMmMv} mm/mV`,
      x: 40,
      y: 20,
      size: DEFAULT_FONT_SIZE,
    });
  }

  for (const { text, x, y, size } of kept) {
    const fitted = fitTextInPage(text, x, size, pageW);
    body.push('BT');
    body.push(`/F1 ${fitted.size.toFixed(3)} Tf`);
    body.push(`1 0 0 1 ${fitted.x.toFixed(3)} ${y.toFixed(3)} Tm`);
    body.push(`(${escapePdfString(text)}) Tj`);
    body.push('ET');
  }

  const content = body.join('\n');
  const contentBytes = new TextEncoder().encode(content);

  const objects: string[] = [];
  objects.push('1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n');
  objects.push('2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n');
  objects.push(
    `3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>endobj\n`
  );
  objects.push(
    `4 0 obj<< /Length ${contentBytes.byteLength} >>stream\n${content}\nendstream\nendobj\n`
  );
  objects.push('5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n');
  // Empty Info: no Author/Title/Creator/Keywords/XMP.
  objects.push('6 0 obj<< >>endobj\n');

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  let offset = new TextEncoder().encode(pdf).byteLength;
  for (const obj of objects) {
    offsets.push(offset);
    pdf += obj;
    offset += new TextEncoder().encode(obj).byteLength;
  }
  const xrefPos = offset;
  const xrefLines = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f '];
  for (let i = 1; i <= objects.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  pdf += `${xrefLines.join('\n')}\n`;
  pdf += `trailer<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\n`;
  pdf += `startxref\n${xrefPos}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
