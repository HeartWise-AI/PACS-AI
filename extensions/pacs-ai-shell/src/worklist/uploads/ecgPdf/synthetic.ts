/**
 * Synthetic vector ECG PDFs for unit tests (no patient data).
 * Layout matches the DeepECG 3x4 + lead-II rhythm template closely enough
 * for acceptEcgPdf structural checks.
 */

export interface SyntheticEcgOptions {
  /** Extra page text that is not a lead label or scale (PHI / junk). */
  extraText?: Array<{ text: string; x: number; y: number }>;
  /** Info dictionary entries (Author, Title, …). */
  info?: Record<string, string>;
  /** Omit the pink grid (raster-like / non-ECG). */
  omitGrid?: boolean;
  /** Omit dark traces. */
  omitTraces?: boolean;
  /** Wrong lead labels (e.g. swapped). */
  wrongLabels?: boolean;
  /** Page with only text (non-ECG). */
  textOnly?: boolean;
  /** Sparse traces that leave gaps > 0.02 s. */
  sparseTraces?: boolean;
  /** Add a second page that also looks like an ECG. */
  secondEcgPage?: boolean;
  /**
   * Subset TrueType font whose /Encoding /Differences maps custom codes to
   * /uniXXXX glyph names (Mortara-style labels).
   */
  differencesFont?: boolean;
  /** Same custom codes via /ToUnicode CMap (no /Differences). */
  toUnicodeFont?: boolean;
  /** Portrait MediaBox with /Rotate 90; content drawn for landscape display. */
  rotate90?: boolean;
  /**
   * Place the scale line near the right edge at a small font size (~8 pt).
   * At Helvetica 10 pt the same x would overrun MediaBox (Mortara-style).
   */
  scaleNearRightEdge?: boolean;
  /** Draw traces with cubic Bézier (`c`) instead of straight `l` segments. */
  curveTraces?: boolean;
  /** Put `/Resources` (and geometry) on the parent `/Pages` node only. */
  inheritedPageAttrs?: boolean;
}

const PT_PER_MM = 2.834;
const SPEED = 25; // mm/s
const GAIN = 10; // mm/mV
const PT_PER_S = SPEED * PT_PER_MM;
const PAGE_W = 10 * PT_PER_S + 80; // 10 s + margins
const PAGE_H = 4 * 40 * PT_PER_MM + 80;

const ROWS = [
  ['I', 'aVR', 'V1', 'V4'],
  ['II', 'aVL', 'V2', 'V5'],
  ['III', 'aVF', 'V3', 'V6'],
] as const;

/** Custom code → character for Differences / ToUnicode fixtures (not ASCII). */
const CUSTOM_GLYPHS: Array<{ code: number; ch: string; uni: string }> = (() => {
  const chars = [
    'I',
    'V',
    'a',
    'R',
    'L',
    'F',
    '0',
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
    '9',
    ' ',
    'm',
    '/',
    's',
    '.',
  ];
  return chars.map((ch, i) => ({
    code: i + 1,
    ch,
    uni: `uni${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`,
  }));
})();

const CHAR_TO_CODE = new Map(CUSTOM_GLYPHS.map(g => [g.ch, g.code]));

function escapePdfString(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function encodeCustomPdfString(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = CHAR_TO_CODE.get(ch);
    if (code === undefined) {
      throw new Error(`synthetic custom font missing glyph for ${JSON.stringify(ch)}`);
    }
    out += `\\${code.toString(8).padStart(3, '0')}`;
  }
  return out;
}

function encodeShownText(text: string, options: SyntheticEcgOptions): string {
  if (options.differencesFont || options.toUnicodeFont) {
    return encodeCustomPdfString(text);
  }
  return escapePdfString(text);
}

/** Display-space (dx,dy) → user-space for optional /Rotate 90 portrait page. */
function toUser(dx: number, dy: number, rotate90: boolean): [number, number] {
  if (!rotate90) {
    return [dx, dy];
  }
  // MediaBox [0 0 PAGE_H PAGE_W], Rotate 90 → display (y, PAGE_H - x)
  return [PAGE_H - dy, dx];
}

function xy(dx: number, dy: number, rotate90: boolean): string {
  const [x, y] = toUser(dx, dy, rotate90);
  return `${x.toFixed(3)} ${y.toFixed(3)}`;
}

function buildContent(options: SyntheticEcgOptions): string {
  const rot = !!options.rotate90;
  if (options.textOnly) {
    return [
      `BT /F1 12 Tf 1 0 0 1 ${xy(72, 400, rot)} Tm (Not an electrocardiogram) Tj ET`,
      `BT /F1 12 Tf 1 0 0 1 ${xy(72, 380, rot)} Tm (Just a report page) Tj ET`,
    ].join('\n');
  }

  const lines: string[] = [];
  const originX = 40;
  const topBaseline = PAGE_H - 60;
  const rowPitch = 40 * PT_PER_MM;
  const baselines = [0, 1, 2, 3].map(r => topBaseline - r * rowPitch);

  if (!options.omitGrid) {
    // Pink/red vertical millimetre grid: major every 5 mm, minor every 1 mm.
    const gridLeft = originX;
    const gridRight = originX + 10 * PT_PER_S;
    const gridBottom = baselines[3] - 15 * PT_PER_MM;
    const gridTop = baselines[0] + 15 * PT_PER_MM;
    lines.push('0.85 0.2 0.2 RG');
    for (let mm = 0; mm <= Math.ceil((gridRight - gridLeft) / PT_PER_MM); mm += 1) {
      const x = gridLeft + mm * PT_PER_MM;
      const major = mm % 5 === 0;
      lines.push(`${major ? 0.6 : 0.3} w`);
      lines.push(`${xy(x, gridBottom, rot)} m`);
      lines.push(`${xy(x, gridTop, rot)} l S`);
    }
    for (let mm = 0; mm <= Math.ceil((gridTop - gridBottom) / PT_PER_MM); mm += 5) {
      const y = gridBottom + mm * PT_PER_MM;
      lines.push('0.5 w');
      lines.push(`${xy(gridLeft, y, rot)} m`);
      lines.push(`${xy(gridRight, y, rot)} l S`);
    }
  }

  if (!options.omitTraces) {
    lines.push('0 0 0 RG');
    for (let r = 0; r < 4; r += 1) {
      const y0 = baselines[r];
      const y1 = y0 + GAIN * PT_PER_MM;
      const x0 = originX - 8;
      const x1 = originX - 2;
      lines.push('1 w');
      lines.push(`${xy(x0, y0, rot)} m`);
      lines.push(`${xy(x0, y1, rot)} l`);
      lines.push(`${xy(x1, y1, rot)} l`);
      lines.push(`${xy(x1, y0, rot)} l S`);
    }

    const step = options.sparseTraces ? 0.05 * PT_PER_S : 0.01 * PT_PER_S;

    const wave = (t0: number, t1: number, baseline: number, phase: number) => {
      const pts: string[] = [];
      const samples: Array<[number, number]> = [];
      for (let x = originX + t0 * PT_PER_S; x <= originX + t1 * PT_PER_S + 1e-6; x += step) {
        const t = (x - originX) / PT_PER_S;
        const y = baseline + Math.sin(2 * Math.PI * (t + phase) * 1.2) * 3;
        samples.push([x, y]);
      }
      if (!samples.length) {
        return;
      }
      pts.push(`${xy(samples[0][0], samples[0][1], rot)} m`);
      if (options.curveTraces) {
        // Cubic segments; control points offset so endpoint-only flattening would diverge.
        for (let i = 1; i < samples.length; i += 1) {
          const [x0, y0] = samples[i - 1];
          const [x1, y1] = samples[i];
          const mx = (x0 + x1) / 2;
          const bump = 4;
          pts.push(`${xy(mx, y0 + bump, rot)} ${xy(mx, y1 + bump, rot)} ${xy(x1, y1, rot)} c`);
        }
      } else {
        for (let i = 1; i < samples.length; i += 1) {
          pts.push(`${xy(samples[i][0], samples[i][1], rot)} l`);
        }
      }
      lines.push('0.8 w');
      lines.push(...pts, 'S');
    };

    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        wave(c * 2.5, (c + 1) * 2.5, baselines[r], r * 0.2 + c * 0.05);
      }
    }
    wave(0, 10, baselines[3], 0.5);
  }

  const labelRows = options.wrongLabels
    ? [
        ['V1', 'V2', 'V3', 'V4'],
        ['V5', 'V6', 'I', 'II'],
        ['III', 'aVR', 'aVL', 'aVF'],
      ]
    : ROWS;
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 4; c += 1) {
      const x = originX + c * 2.5 * PT_PER_S + 2;
      const y = baselines[r] + 8;
      lines.push('BT /F1 9 Tf');
      lines.push(`1 0 0 1 ${xy(x, y, rot)} Tm`);
      lines.push(`(${encodeShownText(labelRows[r][c], options)}) Tj ET`);
    }
  }
  lines.push('BT /F1 9 Tf');
  lines.push(`1 0 0 1 ${xy(originX + 2, baselines[3] + 8, rot)} Tm`);
  lines.push(`(${encodeShownText('II', options)}) Tj ET`);

  const scale = `${SPEED} mm/s  ${GAIN} mm/mV`;
  if (options.scaleNearRightEdge) {
    // ~8 pt, left edge chosen so 10 pt Helvetica would clip past PAGE_W.
    const scaleSize = 8;
    const approxWidthAt10 = scale.length * 10 * 0.55;
    const scaleX = PAGE_W - approxWidthAt10 + 20; // overflows at 10 pt, fits at 8 in subset
    lines.push(`BT /F1 ${scaleSize} Tf`);
    lines.push(`1 0 0 1 ${xy(scaleX, 24, rot)} Tm`);
    lines.push(`(${encodeShownText(scale, options)}) Tj ET`);
  } else {
    lines.push('BT /F1 9 Tf');
    lines.push(`1 0 0 1 ${xy(40, 24, rot)} Tm`);
    lines.push(`(${encodeShownText(scale, options)}) Tj ET`);
  }

  for (const extra of options.extraText ?? []) {
    // Extra PHI stays Helvetica/latin1 so anonymize can still see raw strings in classic fixtures;
    // for custom-font fixtures, PHI is omitted from the custom encoding path.
    if (options.differencesFont || options.toUnicodeFont) {
      continue;
    }
    lines.push('BT /F1 10 Tf');
    lines.push(`1 0 0 1 ${xy(extra.x, extra.y, rot)} Tm`);
    lines.push(`(${escapePdfString(extra.text)}) Tj ET`);
  }

  return lines.join('\n');
}

function differencesArray(): string {
  return `[${CUSTOM_GLYPHS[0].code} ${CUSTOM_GLYPHS.map(g => `/${g.uni}`).join(' ')}]`;
}

function toUnicodeCMap(): string {
  const bfchars = CUSTOM_GLYPHS.map(g => {
    const src = g.code.toString(16).toUpperCase().padStart(2, '0');
    const dst = g.ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
    return `<${src}> <${dst}>`;
  }).join('\n');
  return (
    `/CIDInit /ProcSet findresource begin\n` +
    `12 dict begin\nbegincmap\n` +
    `/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n` +
    `/CMapName /Adobe-Identity-UCS def\n` +
    `/CMapType 2 def\n` +
    `1 begincodespacerange\n<00> <FF>\nendcodespacerange\n` +
    `${CUSTOM_GLYPHS.length} beginbfchar\n${bfchars}\nendbfchar\n` +
    `endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n`
  );
}

function customFontDict(toUnicodeRef: number | null): string {
  const first = CUSTOM_GLYPHS[0].code;
  const last = CUSTOM_GLYPHS[CUSTOM_GLYPHS.length - 1].code;
  const widths = CUSTOM_GLYPHS.map(() => '600').join(' ');
  const encoding = toUnicodeRef
    ? ''
    : `/Encoding << /Type /Encoding /Differences ${differencesArray()} >> `;
  const toUnicode = toUnicodeRef !== null ? `/ToUnicode ${toUnicodeRef} 0 R ` : '';
  return (
    `<< /Type /Font /Subtype /TrueType /BaseFont /ABCDEF+EcgLabel ` +
    `/FirstChar ${first} /LastChar ${last} /Widths [${widths}] ` +
    `${encoding}${toUnicode}>>`
  );
}

function wrapPdf(content: string, options: SyntheticEcgOptions): Uint8Array {
  const pages: string[] = [content];
  if (options.secondEcgPage) {
    pages.push(buildContent({ ...options, secondEcgPage: false, extraText: undefined }));
  }

  const useCustom = !!(options.differencesFont || options.toUnicodeFont);
  const rotate90 = !!options.rotate90;
  // Portrait box + Rotate 90 → landscape display PAGE_W × PAGE_H.
  const mediaW = rotate90 ? PAGE_H : PAGE_W;
  const mediaH = rotate90 ? PAGE_W : PAGE_H;
  const rotateEntry = rotate90 ? ' /Rotate 90' : '';

  const objs: string[] = [];
  objs.push('1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n');

  const pageRefs = pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ');
  const inherit = !!options.inheritedPageAttrs;
  const pagesResources = inherit
    ? ` /Resources << /Font << /F1 FONTREF 0 R >> >>` +
      ` /MediaBox [0 0 ${mediaW.toFixed(2)} ${mediaH.toFixed(2)}]${rotateEntry}`
    : '';
  objs.push(
    `2 0 obj<< /Type /Pages /Kids [${pageRefs}] /Count ${pages.length}${pagesResources} >>endobj\n`
  );

  let next = 3;
  for (let p = 0; p < pages.length; p += 1) {
    const pageObj = next;
    const contentObj = next + 1;
    // Font object number filled after the loop (pages * 2 + 3).
    const pageGeom = inherit
      ? ''
      : ` /MediaBox [0 0 ${mediaW.toFixed(2)} ${mediaH.toFixed(2)}]${rotateEntry}` +
        ` /Resources << /Font << /F1 FONTREF 0 R >> >>`;
    objs.push(
      `${pageObj} 0 obj<< /Type /Page /Parent 2 0 R${pageGeom} ` +
        `/Contents ${contentObj} 0 R >>endobj\n`
    );
    const bytes = new TextEncoder().encode(pages[p]);
    objs.push(
      `${contentObj} 0 obj<< /Length ${bytes.byteLength} >>stream\n${pages[p]}\nendstream\nendobj\n`
    );
    next += 2;
  }

  const fontObj = next;
  let toUnicodeObj: number | null = null;
  if (options.toUnicodeFont) {
    toUnicodeObj = fontObj + 1;
    objs.push(`${fontObj} 0 obj${customFontDict(toUnicodeObj)}endobj\n`);
    next = fontObj + 1;
    const cmap = toUnicodeCMap();
    const cmapBytes = new TextEncoder().encode(cmap);
    objs.push(
      `${next} 0 obj<< /Length ${cmapBytes.byteLength} >>stream\n${cmap}\nendstream\nendobj\n`
    );
    next += 1;
  } else if (useCustom) {
    objs.push(`${fontObj} 0 obj${customFontDict(null)}endobj\n`);
    next = fontObj + 1;
  } else {
    objs.push(`${fontObj} 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n`);
    next = fontObj + 1;
  }

  // Patch FONTREF placeholders now that fontObj is known.
  for (let i = 0; i < objs.length; i += 1) {
    objs[i] = objs[i].replace(/FONTREF/g, String(fontObj));
  }

  const infoObj = next;
  const infoEntries = Object.entries(options.info ?? {})
    .map(([k, v]) => `/${k} (${escapePdfString(v)})`)
    .join(' ');
  objs.push(`${infoObj} 0 obj<< ${infoEntries} >>endobj\n`);

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  let offset = new TextEncoder().encode(pdf).byteLength;
  for (const obj of objs) {
    offsets.push(offset);
    const chunk = new TextEncoder().encode(obj);
    pdf += obj;
    offset += chunk.byteLength;
  }
  const xrefPos = offset;
  const lines = ['xref', `0 ${objs.length + 1}`, '0000000000 65535 f '];
  for (let i = 1; i <= objs.length; i += 1) {
    lines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  pdf += `${lines.join('\n')}\n`;
  pdf += `trailer<< /Size ${objs.length + 1} /Root 1 0 R /Info ${infoObj} 0 R >>\n`;
  pdf += `startxref\n${xrefPos}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

/** Valid 3x4 + II vector ECG PDF (synthetic). */
export function syntheticValidEcgPdf(options: SyntheticEcgOptions = {}): Uint8Array {
  return wrapPdf(buildContent(options), options);
}

/** Minimal non-ECG PDF. */
export function syntheticNonEcgPdf(): Uint8Array {
  return wrapPdf(buildContent({ textOnly: true }), { textOnly: true });
}

/** PDF that looks like a scanned page: no vector grid/traces. */
export function syntheticRasterLikePdf(): Uint8Array {
  return wrapPdf(
    buildContent({
      omitGrid: true,
      omitTraces: true,
      textOnly: false,
      extraText: [{ text: 'Scanned ECG image placeholder', x: 72, y: 400 }],
    }),
    { omitGrid: true, omitTraces: true }
  );
}

/** Valid layout but with header PHI text + Info metadata. */
export function syntheticEcgPdfWithPhi(): Uint8Array {
  return syntheticValidEcgPdf({
    extraText: [
      { text: 'Patient: Jane Q Public', x: 40, y: PAGE_H - 24 },
      { text: 'MRN: 1234567', x: 300, y: PAGE_H - 24 },
      { text: 'DOB: 1980-01-01', x: 420, y: PAGE_H - 24 },
      { text: 'Accession: ACC999', x: 40, y: PAGE_H - 40 },
      { text: 'Dr. Smith / General Hospital', x: 300, y: PAGE_H - 40 },
    ],
    info: {
      Author: 'Jane Q Public',
      Title: 'ECG MRN 1234567',
      Subject: 'Accession ACC999',
      Creator: 'Hospital ECG Cart',
    },
  });
}

async function deflateZlib(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function encodePngUp(data: Uint8Array, columns: number): Uint8Array {
  const rows = data.length / columns;
  const out = new Uint8Array(rows * (columns + 1));
  let prev = new Uint8Array(columns);
  for (let r = 0; r < rows; r += 1) {
    const base = r * (columns + 1);
    out[base] = 2; // Up
    for (let i = 0; i < columns; i += 1) {
      out[base + 1 + i] = (data[r * columns + i] - prev[i] + 256) & 0xff;
    }
    prev = data.subarray(r * columns, (r + 1) * columns);
  }
  return out;
}

function writeUintBE(width: number, value: number): number[] {
  const out: number[] = [];
  for (let i = width - 1; i >= 0; i -= 1) {
    out.push((value >> (8 * i)) & 0xff);
  }
  return out;
}

/**
 * Valid ECG PDF using /ObjStm + /XRef stream (FlateDecode + PNG predictor),
 * with an incremental update (/Prev) that adds Info metadata — mirrors District
 * Médical cart exports (no classic xref table).
 */
export async function syntheticModernEcgPdf(
  options: SyntheticEcgOptions = {}
): Promise<Uint8Array> {
  const content = buildContent(options);
  const contentBytes = new TextEncoder().encode(content);
  const pageW = PAGE_W.toFixed(2);
  const pageH = PAGE_H.toFixed(2);

  // Objects in the ObjStm (no streams): 1 Catalog, 2 Pages, 3 Page, 5 Font, 6 Info
  const objBodies: Array<{ num: number; body: string }> = [
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    {
      num: 3,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
    },
    { num: 5, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' },
    { num: 6, body: '<< >>' },
  ];

  let stmHeader = '';
  let stmBody = '';
  const offsets: number[] = [];
  for (const obj of objBodies) {
    offsets.push(stmBody.length);
    stmBody += `${obj.body} `;
  }
  for (let i = 0; i < objBodies.length; i += 1) {
    stmHeader += `${objBodies[i].num} ${offsets[i]} `;
  }
  const first = new TextEncoder().encode(stmHeader).byteLength;
  const objStmRaw = new TextEncoder().encode(stmHeader + stmBody);
  const objStmDeflated = await deflateZlib(objStmRaw);

  // XRef stream object number 8; Contents (4) and ObjStm (7) stay outside ObjStm.
  const w = [1, 4, 2];
  const rowSize = w[0] + w[1] + w[2];
  // Entries 0..8: free, then compressed/uncompressed as appropriate
  type Row = { type: number; f2: number; f3: number };
  const rows: Row[] = [
    { type: 0, f2: 0, f3: 65535 }, // 0 free
    { type: 2, f2: 7, f3: 0 }, // 1 in ObjStm index 0
    { type: 2, f2: 7, f3: 1 }, // 2
    { type: 2, f2: 7, f3: 2 }, // 3
    { type: 1, f2: 0, f3: 0 }, // 4 Contents — offset filled below
    { type: 2, f2: 7, f3: 3 }, // 5 Font
    { type: 2, f2: 7, f3: 4 }, // 6 Info
    { type: 1, f2: 0, f3: 0 }, // 7 ObjStm — offset filled below
    { type: 1, f2: 0, f3: 0 }, // 8 XRef — offset filled below
  ];

  // Compute offsets of objects 4 and 7 in the assembled prefix.
  const enc = new TextEncoder();
  const prefixBefore4 = enc.encode('%PDF-1.5\n%\xE2\xE3\xCF\xD3\n');
  const obj4Text = `4 0 obj<< /Length ${contentBytes.byteLength} >>stream\n${content}\nendstream\nendobj\n`;
  const offset4 = prefixBefore4.byteLength;
  const after4 = offset4 + enc.encode(obj4Text).byteLength;
  const obj7Header = `7 0 obj<< /Type /ObjStm /N ${objBodies.length} /First ${first} /Filter /FlateDecode /Length ${objStmDeflated.byteLength} >>stream\n`;
  const offset7 = after4;
  const after7 =
    offset7 +
    enc.encode(obj7Header).byteLength +
    objStmDeflated.byteLength +
    enc.encode('\nendstream\nendobj\n').byteLength;

  rows[4].f2 = offset4;
  rows[7].f2 = offset7;

  // Assemble bytes up to (but not including) xref stream object.
  const beforeXref = new Uint8Array(after7);
  beforeXref.set(prefixBefore4, 0);
  beforeXref.set(enc.encode(obj4Text), offset4);
  beforeXref.set(enc.encode(obj7Header), offset7);
  beforeXref.set(objStmDeflated, offset7 + enc.encode(obj7Header).byteLength);
  beforeXref.set(
    enc.encode('\nendstream\nendobj\n'),
    offset7 + enc.encode(obj7Header).byteLength + objStmDeflated.byteLength
  );

  const offset8 = beforeXref.byteLength;
  rows[8].f2 = offset8;

  // Encode xref rows
  const xrefRaw = new Uint8Array(rows.length * rowSize);
  for (let r = 0; r < rows.length; r += 1) {
    const base = r * rowSize;
    xrefRaw.set(writeUintBE(w[0], rows[r].type), base);
    xrefRaw.set(writeUintBE(w[1], rows[r].f2), base + w[0]);
    xrefRaw.set(writeUintBE(w[2], rows[r].f3), base + w[0] + w[1]);
  }
  const predicted = encodePngUp(xrefRaw, rowSize);
  const xrefDeflated = await deflateZlib(predicted);

  const xrefDict =
    `8 0 obj<< /Type /XRef /Index [0 ${rows.length}] /W [${w.join(' ')}] ` +
    `/Size ${rows.length} /Root 1 0 R /Info 6 0 R /Filter /FlateDecode ` +
    `/DecodeParms << /Predictor 12 /Columns ${rowSize} >> ` +
    `/Length ${xrefDeflated.byteLength} >>stream\n`;
  const xrefTail = '\nendstream\nendobj\n';
  const startxref1 = offset8;
  const eof1 = `startxref\n${startxref1}\n%%EOF\n`;

  const basePdf = new Uint8Array(
    beforeXref.byteLength +
      enc.encode(xrefDict).byteLength +
      xrefDeflated.byteLength +
      enc.encode(xrefTail).byteLength +
      enc.encode(eof1).byteLength
  );
  let o = 0;
  basePdf.set(beforeXref, o);
  o += beforeXref.byteLength;
  basePdf.set(enc.encode(xrefDict), o);
  o += enc.encode(xrefDict).byteLength;
  basePdf.set(xrefDeflated, o);
  o += xrefDeflated.byteLength;
  basePdf.set(enc.encode(xrefTail), o);
  o += enc.encode(xrefTail).byteLength;
  basePdf.set(enc.encode(eof1), o);

  // Incremental update: new Info with PHI + new XRef stream with /Prev.
  const infoBody =
    '<< /Author (Jane Q Public) /Title (ECG MRN 1234567) /Subject (Accession ACC999) /Creator (Hospital ECG Cart) >>';
  const prev = startxref1;
  const updateStart = basePdf.byteLength;
  const infoObjNum = 9;
  const xref2Num = 10;
  const infoObj = `${infoObjNum} 0 obj${infoBody}endobj\n`;
  const infoBytes = enc.encode(infoObj);
  const indexStart = 9;
  const indexCount = 2;
  const afterInfo = updateStart + infoBytes.byteLength;
  const updateRows: Row[] = [
    { type: 1, f2: updateStart, f3: 0 }, // 9 Info
    { type: 1, f2: afterInfo, f3: 0 }, // 10 XRef stream
  ];
  const rowSize2 = rowSize;
  const xref2Raw = new Uint8Array(indexCount * rowSize2);
  for (let r = 0; r < indexCount; r += 1) {
    const base = r * rowSize2;
    xref2Raw.set(writeUintBE(w[0], updateRows[r].type), base);
    xref2Raw.set(writeUintBE(w[1], updateRows[r].f2), base + w[0]);
    xref2Raw.set(writeUintBE(w[2], updateRows[r].f3), base + w[0] + w[1]);
  }
  const predicted2 = encodePngUp(xref2Raw, rowSize2);
  const xref2Deflated = await deflateZlib(predicted2);
  const xref2Dict =
    `${xref2Num} 0 obj<< /Type /XRef /Index [${indexStart} ${indexCount}] /W [${w.join(' ')}] ` +
    `/Size ${xref2Num + 1} /Root 1 0 R /Info ${infoObjNum} 0 R /Prev ${prev} ` +
    `/Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns ${rowSize2} >> ` +
    `/Length ${xref2Deflated.byteLength} >>stream\n`;
  const xref2Tail = '\nendstream\nendobj\n';
  const startxref2 = afterInfo;
  const eof2 = `startxref\n${startxref2}\n%%EOF\n`;

  const update = new Uint8Array(
    infoBytes.byteLength +
      enc.encode(xref2Dict).byteLength +
      xref2Deflated.byteLength +
      enc.encode(xref2Tail).byteLength +
      enc.encode(eof2).byteLength
  );
  let u = 0;
  update.set(infoBytes, u);
  u += infoBytes.byteLength;
  update.set(enc.encode(xref2Dict), u);
  u += enc.encode(xref2Dict).byteLength;
  update.set(xref2Deflated, u);
  u += xref2Deflated.byteLength;
  update.set(enc.encode(xref2Tail), u);
  u += enc.encode(xref2Tail).byteLength;
  update.set(enc.encode(eof2), u);

  const out = new Uint8Array(basePdf.byteLength + update.byteLength);
  out.set(basePdf, 0);
  out.set(update, basePdf.byteLength);
  return out;
}
