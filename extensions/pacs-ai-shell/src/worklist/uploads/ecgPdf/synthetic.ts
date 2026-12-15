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

function escapePdfString(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildContent(options: SyntheticEcgOptions): string {
  if (options.textOnly) {
    return [
      'BT /F1 12 Tf 72 720 Td (Not an electrocardiogram) Tj ET',
      'BT /F1 12 Tf 72 700 Td (Just a report page) Tj ET',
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
      lines.push(`${x.toFixed(3)} ${gridBottom.toFixed(3)} m`);
      lines.push(`${x.toFixed(3)} ${gridTop.toFixed(3)} l S`);
    }
    // A few horizontal pink lines so the page still looks like a grid visually.
    for (let mm = 0; mm <= Math.ceil((gridTop - gridBottom) / PT_PER_MM); mm += 5) {
      const y = gridBottom + mm * PT_PER_MM;
      lines.push('0.5 w');
      lines.push(`${gridLeft.toFixed(3)} ${y.toFixed(3)} m`);
      lines.push(`${gridRight.toFixed(3)} ${y.toFixed(3)} l S`);
    }
  }

  if (!options.omitTraces) {
    lines.push('0 0 0 RG');
    // Calibration pulses (1 mV step = GAIN mm tall, ~4 mm wide).
    for (let r = 0; r < 4; r += 1) {
      const y0 = baselines[r];
      const y1 = y0 + GAIN * PT_PER_MM;
      const x0 = originX - 8;
      const x1 = originX - 2;
      lines.push('1 w');
      lines.push(`${x0.toFixed(3)} ${y0.toFixed(3)} m`);
      lines.push(`${x0.toFixed(3)} ${y1.toFixed(3)} l`);
      lines.push(`${x1.toFixed(3)} ${y1.toFixed(3)} l`);
      lines.push(`${x1.toFixed(3)} ${y0.toFixed(3)} l S`);
    }

    const step = options.sparseTraces ? 0.05 * PT_PER_S : 0.01 * PT_PER_S;

    const wave = (t0: number, t1: number, baseline: number, phase: number) => {
      const pts: string[] = [];
      let first = true;
      for (let x = originX + t0 * PT_PER_S; x <= originX + t1 * PT_PER_S + 1e-6; x += step) {
        const t = (x - originX) / PT_PER_S;
        const y = baseline + Math.sin(2 * Math.PI * (t + phase) * 1.2) * 3;
        pts.push(`${x.toFixed(3)} ${y.toFixed(3)} ${first ? 'm' : 'l'}`);
        first = false;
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

  // Lead labels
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
      lines.push(`1 0 0 1 ${x.toFixed(3)} ${y.toFixed(3)} Tm`);
      lines.push(`(${labelRows[r][c]}) Tj ET`);
    }
  }
  lines.push('BT /F1 9 Tf');
  lines.push(`1 0 0 1 ${(originX + 2).toFixed(3)} ${(baselines[3] + 8).toFixed(3)} Tm`);
  lines.push('(II) Tj ET');

  // Scale line
  lines.push('BT /F1 9 Tf');
  lines.push(`1 0 0 1 40 24 Tm`);
  lines.push(`(${SPEED} mm/s  ${GAIN} mm/mV) Tj ET`);

  for (const extra of options.extraText ?? []) {
    lines.push('BT /F1 10 Tf');
    lines.push(`1 0 0 1 ${extra.x.toFixed(3)} ${extra.y.toFixed(3)} Tm`);
    lines.push(`(${escapePdfString(extra.text)}) Tj ET`);
  }

  return lines.join('\n');
}

function wrapPdf(content: string, options: SyntheticEcgOptions): Uint8Array {
  const pages: string[] = [content];
  if (options.secondEcgPage) {
    pages.push(buildContent({ ...options, secondEcgPage: false, extraText: undefined }));
  }

  const objs: string[] = [];
  objs.push('1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n');

  const pageRefs = pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ');
  objs.push(`2 0 obj<< /Type /Pages /Kids [${pageRefs}] /Count ${pages.length} >>endobj\n`);

  let next = 3;
  const contentObjNums: number[] = [];
  for (let p = 0; p < pages.length; p += 1) {
    const pageObj = next;
    const contentObj = next + 1;
    contentObjNums.push(contentObj);
    objs.push(
      `${pageObj} 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] /Contents ${contentObj} 0 R /Resources << /Font << /F1 ${3 + pages.length * 2} 0 R >> >> >>endobj\n`
    );
    const bytes = new TextEncoder().encode(pages[p]);
    objs.push(
      `${contentObj} 0 obj<< /Length ${bytes.byteLength} >>stream\n${pages[p]}\nendstream\nendobj\n`
    );
    next += 2;
  }

  const fontObj = next;
  objs.push(`${fontObj} 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n`);
  next += 1;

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
