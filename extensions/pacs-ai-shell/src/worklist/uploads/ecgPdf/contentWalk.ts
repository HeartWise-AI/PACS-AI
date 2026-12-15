/**
 * Content-stream walker: stroked polylines + shown text in display space.
 * Mirrors DeepECG `ecg_pdf._walk_page` closely enough for structural checks.
 */

import {
  MAX_FORM_DEPTH,
  MAX_PDF_CONTENT_BYTES,
  MAX_PDF_OPERATIONS,
  MAX_PDF_TEXT_BYTES,
  MAX_PDF_TEXT_OPERATIONS,
} from './constants';
import { EcgPdfError } from './errors';
import { FontDecoder, resolveFontDecoder } from './fontDecode';
import {
  asDict,
  asName,
  PdfDict,
  PdfName,
  PdfPage,
  PdfReader,
  PdfStream,
  PdfValue,
} from './pdfReader';

export interface Stroke {
  points: Array<[number, number]>;
  rgb: [number, number, number];
  width: number;
}

/**
 * text, x, y, text-object id, effective font size (display space).
 * Size is Tf size × |Tm × CTM| along the text x-axis (90° rotations preserve magnitude).
 */
export type TextRun = [string, number, number, number, number];

/** Effective glyph size in user/display space from Tf size + Tm + CTM. */
export function effectiveTextSize(fontSize: number, tm: number[], ctm: number[]): number {
  const sx = fontSize * tm[0];
  const sy = fontSize * tm[1];
  const ux = ctm[0] * sx + ctm[2] * sy;
  const uy = ctm[1] * sx + ctm[3] * sy;
  return Math.hypot(ux, uy);
}

interface Budget {
  operations: number;
  contentBytes: number;
  textOperations: number;
  textBytes: number;
}

function charge(budget: Budget, kind: keyof Budget, amount: number): void {
  budget[kind] -= amount;
  if (budget[kind] < 0) {
    const labels: Record<keyof Budget, string> = {
      operations: 'drawing operations and operands',
      contentBytes: 'bytes of drawing content',
      textOperations: 'text operations',
      textBytes: 'bytes of text',
    };
    const limits: Record<keyof Budget, number> = {
      operations: MAX_PDF_OPERATIONS,
      contentBytes: MAX_PDF_CONTENT_BYTES,
      textOperations: MAX_PDF_TEXT_OPERATIONS,
      textBytes: MAX_PDF_TEXT_BYTES,
    };
    throw new EcgPdfError(`PDF has more than ${limits[kind]} ${labels[kind]}`);
  }
}

function matMul(a: number[], b: number[]): number[] {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

function cmykToRgb(c: number, m: number, y: number, k: number): [number, number, number] {
  return [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
}

function color(vals: number[]): [number, number, number] {
  if (vals.length === 1) {
    return [vals[0], vals[0], vals[0]];
  }
  if (vals.length === 3) {
    return [vals[0], vals[1], vals[2]];
  }
  if (vals.length === 4) {
    return cmykToRgb(vals[0], vals[1], vals[2], vals[3]);
  }
  return [0, 0, 0];
}

function displayTransform(page: PdfPage): (x: number, y: number) => [number, number] {
  const [x0, y0, x1, y1] = page.cropbox;
  const rot = ((page.rotate % 360) + 360) % 360;
  if (rot % 90 !== 0) {
    throw new EcgPdfError('unsupported page rotation (not a multiple of 90 degrees)');
  }
  if (rot === 0) {
    return (x, y) => [x - x0, y - y0];
  }
  if (rot === 90) {
    return (x, y) => [y - y0, x1 - x];
  }
  if (rot === 180) {
    return (x, y) => [x1 - x, y1 - y];
  }
  return (x, y) => [y1 - y, x - x0];
}

/** Visible page size in display space (accounts for /Rotate). */
export function displayPageSize(page: PdfPage): [number, number] {
  const [x0, y0, x1, y1] = page.cropbox;
  const w = x1 - x0;
  const h = y1 - y0;
  const rot = ((page.rotate % 360) + 360) % 360;
  if (rot === 90 || rot === 270) {
    return [h, w];
  }
  return [w, h];
}

/** Tokenize a content stream into operands + operator pairs. */
export function parseOperations(
  content: string,
  onOp?: (opCost: number) => void
): Array<{ op: string; operands: PdfValue[] }> {
  const ops: Array<{ op: string; operands: PdfValue[] }> = [];
  const stack: PdfValue[] = [];
  let i = 0;
  const s = content;

  const skipWs = () => {
    while (i < s.length) {
      const c = s.charCodeAt(i);
      if (c === 37) {
        while (i < s.length && s.charCodeAt(i) !== 10 && s.charCodeAt(i) !== 13) {
          i += 1;
        }
        continue;
      }
      if (c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32) {
        i += 1;
        continue;
      }
      break;
    }
  };

  const readName = (): PdfName => {
    i += 1;
    let out = '';
    while (i < s.length && !/[/[\]()<>{}%\s]/.test(s[i])) {
      if (s[i] === '#' && i + 2 < s.length) {
        out += String.fromCharCode(parseInt(s.slice(i + 1, i + 3), 16));
        i += 3;
      } else {
        out += s[i];
        i += 1;
      }
    }
    return new PdfName(out);
  };

  const readString = (): string => {
    if (s[i] === '(') {
      i += 1;
      let out = '';
      let depth = 1;
      while (i < s.length && depth > 0) {
        const c = s[i];
        if (c === '\\' && i + 1 < s.length) {
          const n = s[i + 1];
          const map: Record<string, string> = {
            n: '\n',
            r: '\r',
            t: '\t',
            b: '\b',
            f: '\f',
            '(': '(',
            ')': ')',
            '\\': '\\',
          };
          if (map[n] !== undefined) {
            out += map[n];
            i += 2;
            continue;
          }
          if (/[0-7]/.test(n)) {
            let oct = n;
            i += 2;
            for (let k = 0; k < 2 && i < s.length && /[0-7]/.test(s[i]); k += 1) {
              oct += s[i];
              i += 1;
            }
            out += String.fromCharCode(parseInt(oct, 8));
            continue;
          }
          out += n;
          i += 2;
          continue;
        }
        if (c === '(') {
          depth += 1;
        }
        if (c === ')') {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        out += c;
        i += 1;
      }
      return out;
    }
    i += 1;
    let hex = '';
    while (i < s.length && s[i] !== '>') {
      if (!/\s/.test(s[i])) {
        hex += s[i];
      }
      i += 1;
    }
    i += 1;
    if (hex.length % 2) {
      hex += '0';
    }
    let out = '';
    for (let k = 0; k < hex.length; k += 2) {
      out += String.fromCharCode(parseInt(hex.slice(k, k + 2), 16));
    }
    return out;
  };

  const readArray = (): PdfValue[] => {
    i += 1;
    const arr: PdfValue[] = [];
    for (;;) {
      skipWs();
      if (s[i] === ']') {
        i += 1;
        return arr;
      }
      arr.push(readValue());
    }
  };

  const readValue = (): PdfValue => {
    skipWs();
    const c = s[i];
    if (c === '/') {
      return readName();
    }
    if (c === '(' || (c === '<' && s[i + 1] !== '<')) {
      return readString();
    }
    if (c === '[') {
      return readArray();
    }
    if (c === '<' && s[i + 1] === '<') {
      // Inline dict in content is rare; skip by reading until >>
      i += 2;
      const dict: PdfDict = {};
      for (;;) {
        skipWs();
        if (s.startsWith('>>', i)) {
          i += 2;
          return dict;
        }
        const key = readName();
        dict[key.value] = readValue();
      }
    }
    const m = /^[+-]?(?:\d+\.\d*|\d*\.\d+|\d+)/.exec(s.slice(i));
    if (m) {
      i += m[0].length;
      return parseFloat(m[0]);
    }
    throw new EcgPdfError('unsupported content stream token');
  };

  while (i < s.length) {
    skipWs();
    if (i >= s.length) {
      break;
    }
    // Operator: letters / * ' "
    if (/[A-Za-z*'"]/.test(s[i])) {
      const start = i;
      i += 1;
      while (i < s.length && /[A-Za-z*]/.test(s[i])) {
        i += 1;
      }
      // ' and " are single-char ops
      if (s[start] === "'" || s[start] === '"') {
        i = start + 1;
      }
      const op = s.slice(start, i);
      const operands = stack.splice(0, stack.length);
      onOp?.(1 + operands.length);
      ops.push({ op, operands });
      continue;
    }
    stack.push(readValue());
  }
  return ops;
}

function numbers(operands: PdfValue[], n: number): number[] | null {
  if (operands.length < n) {
    return null;
  }
  const vals: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (typeof operands[i] !== 'number' || !Number.isFinite(operands[i] as number)) {
      return null;
    }
    vals.push(operands[i] as number);
  }
  return vals;
}

const CURVE_SAMPLES = 12;

/** Sample a cubic Bézier so anonymize can rebuild as polylines without flattening to endpoints. */
function sampleCubic(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number]
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 1; i <= CURVE_SAMPLES; i += 1) {
    const t = i / CURVE_SAMPLES;
    const u = 1 - t;
    const uu = u * u;
    const tt = t * t;
    const x = uu * u * p0[0] + 3 * uu * t * p1[0] + 3 * u * tt * p2[0] + tt * t * p3[0];
    const y = uu * u * p0[1] + 3 * uu * t * p1[1] + 3 * u * tt * p2[1] + tt * t * p3[1];
    out.push([x, y]);
  }
  return out;
}

export async function walkPage(
  reader: PdfReader,
  page: PdfPage,
  budget: Budget = {
    operations: MAX_PDF_OPERATIONS,
    contentBytes: MAX_PDF_CONTENT_BYTES,
    textOperations: MAX_PDF_TEXT_OPERATIONS,
    textBytes: MAX_PDF_TEXT_BYTES,
  }
): Promise<{ strokes: Stroke[]; texts: TextRun[] }> {
  const toDisplay = displayTransform(page);
  const strokes: Stroke[] = [];
  const texts: TextRun[] = [];
  let textObject = 0;
  const fontCache = new WeakMap<object, FontDecoder>();
  const fontBudget = {
    chargeContentBytes: (n: number) => charge(budget, 'contentBytes', n),
  };

  const run = async (
    streams: PdfStream[],
    resources: PdfDict | null,
    ctm: number[],
    depth: number,
    strokeRgb: [number, number, number] = [0, 0, 0],
    width = 1
  ) => {
    if (depth > MAX_FORM_DEPTH) {
      throw new EcgPdfError('Form XObjects nested too deeply');
    }
    let content = '';
    for (const stream of streams) {
      const data = await reader.getStreamData(stream);
      charge(budget, 'contentBytes', data.byteLength);
      content += new TextDecoder('latin1').decode(data);
    }
    if (!content) {
      return;
    }

    const operations = parseOperations(content, cost => charge(budget, 'operations', cost));

    const gstack: Array<{
      ctm: number[];
      strokeRgb: [number, number, number];
      width: number;
      font: FontDecoder | null;
      fontSize: number;
      leading: number;
    }> = [];
    let subpaths: Array<Array<[number, number]>> = [];
    let cur: Array<[number, number]> = [];
    let tm = [1, 0, 0, 1, 0, 0];
    let tlm = [1, 0, 0, 1, 0, 0];
    let leading = 0;
    let font: FontDecoder | null = null;
    let fontSize = 1;
    let positioned = true;
    textObject += 1;
    let currentTextObject = textObject;

    const user = (x: number, y: number): [number, number] => [
      ctm[0] * x + ctm[2] * y + ctm[4],
      ctm[1] * x + ctm[3] * y + ctm[5],
    ];

    const show = (values: PdfValue[]) => {
      const parts: string[] = [];
      for (const v of values) {
        if (typeof v === 'string') {
          charge(budget, 'textBytes', v.length);
          parts.push(font ? font.decode(v) : '');
        } else if (typeof v === 'number' && v <= -250) {
          parts.push(' ');
        }
      }
      const [ux, uy] = user(tm[4], tm[5]);
      const [dx, dy] = toDisplay(ux, uy);
      const piece = parts.join('');
      const size = effectiveTextSize(fontSize, tm, ctm);
      if (positioned || texts.length === 0) {
        texts.push([piece, dx, dy, currentTextObject, size]);
      } else {
        texts[texts.length - 1][0] += piece;
      }
      positioned = false;
    };

    const moveLine = (tx: number, ty: number) => {
      tlm = matMul([1, 0, 0, 1, tx, ty], tlm);
      tm = tlm.slice();
      positioned = true;
    };

    for (const { op, operands } of operations) {
      if (op === 'Tj' || op === 'TJ' || op === "'" || op === '"') {
        charge(budget, 'textOperations', 1);
        if (!operands.length) {
          continue;
        }
        if (op === "'" || op === '"') {
          moveLine(0, -leading);
        }
        if (op === 'TJ' && Array.isArray(operands[0])) {
          show(operands[0]);
        } else {
          show([operands[operands.length - 1]]);
        }
      } else if (op === 'BT') {
        tm = [1, 0, 0, 1, 0, 0];
        tlm = [1, 0, 0, 1, 0, 0];
        positioned = true;
        textObject += 1;
        currentTextObject = textObject;
      } else if (op === 'Tm') {
        const values = numbers(operands, 6);
        if (values) {
          tm = values.slice();
          tlm = values.slice();
          positioned = true;
        }
      } else if (op === 'Td' || op === 'TD') {
        const values = numbers(operands, 2);
        if (values) {
          if (op === 'TD') {
            leading = -values[1];
          }
          moveLine(values[0], values[1]);
        }
      } else if (op === 'T*') {
        moveLine(0, -leading);
      } else if (op === 'TL') {
        const values = numbers(operands, 1);
        if (values) {
          leading = values[0];
        }
      } else if (op === 'Tf') {
        if (operands[0] instanceof PdfName) {
          font = await resolveFontDecoder(
            reader,
            resources,
            operands[0].value,
            fontBudget,
            fontCache
          );
        }
        if (typeof operands[1] === 'number' && Number.isFinite(operands[1])) {
          fontSize = operands[1];
        }
      } else if (op === 'q') {
        gstack.push({
          ctm: ctm.slice(),
          strokeRgb: [...strokeRgb] as [number, number, number],
          width,
          font,
          fontSize,
          leading,
        });
      } else if (op === 'Q') {
        const top = gstack.pop();
        if (top) {
          ctm = top.ctm;
          strokeRgb = top.strokeRgb;
          width = top.width;
          font = top.font;
          fontSize = top.fontSize;
          leading = top.leading;
        }
      } else if (op === 'cm') {
        const values = numbers(operands, 6);
        if (values) {
          ctm = matMul(values, ctm);
        }
      } else if (op === 'RG' || op === 'G' || op === 'K') {
        const nums = operands.filter(v => typeof v === 'number') as number[];
        strokeRgb = color(nums);
      } else if (op === 'SC' || op === 'SCN') {
        const nums = operands.filter(v => typeof v === 'number') as number[];
        if (nums.length) {
          strokeRgb = color(nums);
        }
      } else if (op === 'w') {
        if (typeof operands[0] === 'number') {
          width = operands[0];
        }
      } else if (op === 'm') {
        const values = numbers(operands, 2);
        if (values) {
          if (cur.length > 1) {
            subpaths.push(cur);
          }
          cur = [user(values[0], values[1])];
        }
      } else if (op === 'l') {
        const values = numbers(operands, 2);
        if (values && cur.length) {
          cur.push(user(values[0], values[1]));
        }
      } else if (op === 'c' || op === 'v' || op === 'y') {
        const values = numbers(operands, op === 'c' ? 6 : 4);
        if (values && cur.length) {
          const p0 = cur[cur.length - 1];
          let p1: [number, number];
          let p2: [number, number];
          let p3: [number, number];
          if (op === 'c') {
            p1 = user(values[0], values[1]);
            p2 = user(values[2], values[3]);
            p3 = user(values[4], values[5]);
          } else if (op === 'v') {
            p1 = p0;
            p2 = user(values[0], values[1]);
            p3 = user(values[2], values[3]);
          } else {
            p1 = user(values[0], values[1]);
            p3 = user(values[2], values[3]);
            p2 = p3;
          }
          cur.push(...sampleCubic(p0, p1, p2, p3));
        }
      } else if (op === 'h') {
        if (cur.length > 1) {
          cur.push(cur[0]);
        }
      } else if (op === 're') {
        const values = numbers(operands, 4);
        if (values) {
          const [x, y, w, h] = values;
          if (cur.length > 1) {
            subpaths.push(cur);
          }
          subpaths.push([
            user(x, y),
            user(x + w, y),
            user(x + w, y + h),
            user(x, y + h),
            user(x, y),
          ]);
          cur = [];
        }
      } else if (
        op === 'S' ||
        op === 's' ||
        op === 'B' ||
        op === 'B*' ||
        op === 'b' ||
        op === 'b*'
      ) {
        if ((op === 's' || op === 'b' || op === 'b*') && cur.length > 1) {
          cur.push(cur[0]);
        }
        if (cur.length > 1) {
          subpaths.push(cur);
        }
        const scale = Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]));
        for (const sp of subpaths) {
          const pts = sp.map(([x, y]) => toDisplay(x, y));
          strokes.push({
            points: pts,
            rgb: [
              Math.round(strokeRgb[0] * 1000) / 1000,
              Math.round(strokeRgb[1] * 1000) / 1000,
              Math.round(strokeRgb[2] * 1000) / 1000,
            ],
            width: width * scale,
          });
        }
        subpaths = [];
        cur = [];
      } else if (op === 'f' || op === 'F' || op === 'f*' || op === 'n') {
        subpaths = [];
        cur = [];
      } else if (op === 'Do') {
        const name = operands[0] instanceof PdfName ? operands[0].value : null;
        if (!name) {
          continue;
        }
        const xobj = reader.getXObject(resources, name);
        if (!xobj) {
          continue;
        }
        const dict = (xobj as PdfStream).dict ?? (xobj as PdfDict);
        const subtype = asName(dict.Subtype);
        if (subtype !== 'Form' && subtype !== 'Image') {
          throw new EcgPdfError('unsupported XObject type (only forms and images)');
        }
        if (subtype === 'Form') {
          const matrixVal = dict.Matrix;
          const matrix =
            Array.isArray(matrixVal) &&
            matrixVal.length === 6 &&
            matrixVal.every(v => typeof v === 'number')
              ? (matrixVal as number[])
              : [1, 0, 0, 1, 0, 0];
          const formRes = asDict(reader.deref(dict.Resources) as PdfValue) ?? resources;
          const formStream = xobj as PdfStream;
          await run([formStream], formRes, matMul(matrix, ctm), depth + 1, strokeRgb, width);
        }
      }
    }
  };

  await run(page.contents, page.resources, [1, 0, 0, 1, 0, 0], 0);
  return { strokes, texts };
}
