/**
 * Minimal PDF reader for ECG template checks and anonymized rebuilds.
 * Supports classic xref tables and FlateDecode content streams (no encryption,
 * no object streams / xref streams — those are refused with a clear error).
 */

import { EcgPdfError } from './errors';
import { inflateZlib } from './inflate';
import { MAX_PDF_BYTES, MAX_PDF_PAGES, PDF_HEADER_WINDOW } from './constants';

export type PdfValue = null | boolean | number | string | PdfName | PdfRef | PdfValue[] | PdfDict;

export class PdfName {
  constructor(public readonly value: string) {}
  toString() {
    return `/${this.value}`;
  }
}

export class PdfRef {
  constructor(
    public readonly num: number,
    public readonly gen: number
  ) {}
}

export type PdfDict = { [key: string]: PdfValue };

export interface PdfStream {
  dict: PdfDict;
  data: Uint8Array;
}

export interface PdfPage {
  dict: PdfDict;
  mediabox: [number, number, number, number];
  cropbox: [number, number, number, number];
  rotate: number;
  resources: PdfDict | null;
  contents: PdfStream[];
}

export interface PdfDocument {
  bytes: Uint8Array;
  trailer: PdfDict;
  pages: PdfPage[];
  info: PdfDict | null;
  hasEncrypt: boolean;
  hasMetadata: boolean;
  hasImageXObject: boolean;
}

const decoder = new TextDecoder('latin1');

function ascii(bytes: Uint8Array, start = 0, end = bytes.length): string {
  return decoder.decode(bytes.subarray(start, end));
}

function findHeader(bytes: Uint8Array): number {
  const window = Math.min(PDF_HEADER_WINDOW, bytes.length);
  const head = ascii(bytes, 0, window);
  const idx = head.indexOf('%PDF-');
  if (idx < 0) {
    throw new EcgPdfError('not a PDF file');
  }
  return idx;
}

function skipWs(s: string, i: number): number {
  while (i < s.length) {
    const c = s.charCodeAt(i);
    if (c === 37) {
      // % comment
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
  return i;
}

function parseName(s: string, i: number): [PdfName, number] {
  i += 1; // /
  let out = '';
  while (i < s.length) {
    const c = s[i];
    if (
      c === '/' ||
      c === '[' ||
      c === ']' ||
      c === '(' ||
      c === '<' ||
      c === '>' ||
      c === '{' ||
      c === '}' ||
      c === '%' ||
      /\s/.test(c)
    ) {
      break;
    }
    if (c === '#' && i + 2 < s.length) {
      out += String.fromCharCode(parseInt(s.slice(i + 1, i + 3), 16));
      i += 3;
      continue;
    }
    out += c;
    i += 1;
  }
  return [new PdfName(out), i];
}

function parseString(s: string, i: number): [string, number] {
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
    return [out, i];
  }
  // hex string
  i += 1; // <
  let hex = '';
  while (i < s.length && s[i] !== '>') {
    if (!/\s/.test(s[i])) {
      hex += s[i];
    }
    i += 1;
  }
  i += 1; // >
  if (hex.length % 2) {
    hex += '0';
  }
  let out = '';
  for (let k = 0; k < hex.length; k += 2) {
    out += String.fromCharCode(parseInt(hex.slice(k, k + 2), 16));
  }
  return [out, i];
}

function parseNumberOrRef(s: string, i: number): [PdfValue, number] {
  const m = /^[+-]?(?:\d+\.\d*|\d*\.\d+|\d+)/.exec(s.slice(i));
  if (!m) {
    throw new EcgPdfError('unsupported PDF structure (number)');
  }
  const first = m[0];
  i += first.length;
  const j = skipWs(s, i);
  const m2 = /^\d+/.exec(s.slice(j));
  if (m2) {
    const k = skipWs(s, j + m2[0].length);
    if (s[k] === 'R') {
      return [new PdfRef(parseInt(first, 10), parseInt(m2[0], 10)), k + 1];
    }
  }
  return [parseFloat(first), i];
}

function parseValue(s: string, i: number): [PdfValue, number] {
  i = skipWs(s, i);
  if (i >= s.length) {
    throw new EcgPdfError('unsupported PDF structure (truncated)');
  }
  if (s.startsWith('null', i) && !/\w/.test(s[i + 4] ?? '')) {
    return [null, i + 4];
  }
  if (s.startsWith('true', i) && !/\w/.test(s[i + 4] ?? '')) {
    return [true, i + 4];
  }
  if (s.startsWith('false', i) && !/\w/.test(s[i + 5] ?? '')) {
    return [false, i + 5];
  }
  const c = s[i];
  if (c === '/') {
    return parseName(s, i);
  }
  if (c === '(' || (c === '<' && s[i + 1] !== '<')) {
    return parseString(s, i);
  }
  if (c === '[') {
    i += 1;
    const arr: PdfValue[] = [];
    for (;;) {
      i = skipWs(s, i);
      if (s[i] === ']') {
        return [arr, i + 1];
      }
      const [v, ni] = parseValue(s, i);
      arr.push(v);
      i = ni;
    }
  }
  if (c === '<' && s[i + 1] === '<') {
    i += 2;
    const dict: PdfDict = {};
    for (;;) {
      i = skipWs(s, i);
      if (s.startsWith('>>', i)) {
        return [dict, i + 2];
      }
      const [key, afterKey] = parseName(s, i);
      const [val, afterVal] = parseValue(s, afterKey);
      dict[key.value] = val;
      i = afterVal;
    }
  }
  if (c === '+' || c === '-' || c === '.' || (c >= '0' && c <= '9')) {
    return parseNumberOrRef(s, i);
  }
  throw new EcgPdfError('unsupported PDF structure (token)');
}

function findStartXref(bytes: Uint8Array): number {
  // Search backwards for startxref
  const tail = ascii(bytes, Math.max(0, bytes.length - 2048));
  const m = /startxref\s+(\d+)\s*%%EOF/i.exec(tail);
  if (!m) {
    throw new EcgPdfError('unsupported PDF structure (no startxref)');
  }
  return parseInt(m[1], 10);
}

type XRefEntry = { offset: number; gen: number; free: boolean };

function parseXrefTable(
  s: string,
  start: number
): { entries: Map<number, XRefEntry>; trailerAt: number } {
  let i = skipWs(s, start);
  if (!s.startsWith('xref', i)) {
    throw new EcgPdfError('unsupported PDF structure (cross-reference stream)');
  }
  i += 4;
  const entries = new Map<number, XRefEntry>();
  for (;;) {
    i = skipWs(s, i);
    if (s.startsWith('trailer', i)) {
      return { entries, trailerAt: i };
    }
    const header = /^(\d+)\s+(\d+)/.exec(s.slice(i));
    if (!header) {
      throw new EcgPdfError('unsupported PDF structure (xref)');
    }
    const startObj = parseInt(header[1], 10);
    const count = parseInt(header[2], 10);
    i += header[0].length;
    i = skipWs(s, i);
    for (let n = 0; n < count; n += 1) {
      const line = /^(\d{10})\s+(\d{5})\s+([nf])/.exec(s.slice(i));
      if (!line) {
        throw new EcgPdfError('unsupported PDF structure (xref entry)');
      }
      entries.set(startObj + n, {
        offset: parseInt(line[1], 10),
        gen: parseInt(line[2], 10),
        free: line[3] === 'f',
      });
      i += line[0].length;
      i = skipWs(s, i);
    }
  }
}

function asDict(v: PdfValue | undefined): PdfDict | null {
  if (
    v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    !(v instanceof PdfName) &&
    !(v instanceof PdfRef)
  ) {
    return v as PdfDict;
  }
  return null;
}

function asName(v: PdfValue | undefined): string | null {
  return v instanceof PdfName ? v.value : null;
}

function asNumber(v: PdfValue | undefined): number | null {
  return typeof v === 'number' ? v : null;
}

function asArray(v: PdfValue | undefined): PdfValue[] | null {
  return Array.isArray(v) ? v : null;
}

function asRef(v: PdfValue | undefined): PdfRef | null {
  return v instanceof PdfRef ? v : null;
}

function boxOf(
  dict: PdfDict,
  key: string,
  fallback?: [number, number, number, number]
): [number, number, number, number] {
  const arr = asArray(dict[key]);
  if (arr && arr.length === 4 && arr.every(x => typeof x === 'number')) {
    return arr as [number, number, number, number];
  }
  if (fallback) {
    return fallback;
  }
  throw new EcgPdfError('page lacks a MediaBox');
}

export class PdfReader {
  private entries: Map<number, XRefEntry>;
  private cache = new Map<string, PdfValue | PdfStream>();
  trailer: PdfDict;
  bytes: Uint8Array;
  private text: string;

  private constructor(bytes: Uint8Array, entries: Map<number, XRefEntry>, trailer: PdfDict) {
    this.bytes = bytes;
    this.entries = entries;
    this.trailer = trailer;
    this.text = ascii(bytes);
  }

  static async open(buffer: ArrayBuffer | Uint8Array): Promise<PdfReader> {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.byteLength > MAX_PDF_BYTES) {
      throw new EcgPdfError(`PDF is ${bytes.byteLength} bytes (> ${MAX_PDF_BYTES})`);
    }
    findHeader(bytes);
    const text = ascii(bytes);
    const xrefPos = findStartXref(bytes);
    const { entries, trailerAt } = parseXrefTable(text, xrefPos);
    const [trailerVal] = parseValue(text, skipWs(text, trailerAt + 7));
    const trailer = asDict(trailerVal);
    if (!trailer) {
      throw new EcgPdfError('unsupported PDF structure (trailer)');
    }
    if (trailer.Encrypt) {
      // Match ecg_pdf.py intent: password-protected files are refused. Empty-password
      // owner-only decrypt is not implemented in the browser (no PDF crypto).
      throw new EcgPdfError('PDF is encrypted and could not be opened');
    }
    if (trailer.XRefStm) {
      throw new EcgPdfError('unsupported PDF structure (cross-reference stream)');
    }
    return new PdfReader(bytes, entries, trailer);
  }

  resolve(ref: PdfRef): PdfValue | PdfStream {
    const key = `${ref.num}.${ref.gen}`;
    if (this.cache.has(key)) {
      return this.cache.get(key)!;
    }
    const entry = this.entries.get(ref.num);
    if (!entry || entry.free) {
      throw new EcgPdfError(`missing object ${ref.num}`);
    }
    const obj = this.parseObjectAt(entry.offset);
    this.cache.set(key, obj);
    return obj;
  }

  private parseObjectAt(offset: number): PdfValue | PdfStream {
    let i = skipWs(this.text, offset);
    const header = /^(\d+)\s+(\d+)\s+obj/.exec(this.text.slice(i));
    if (!header) {
      throw new EcgPdfError('unsupported PDF structure (obj)');
    }
    i += header[0].length;
    const [value, after] = parseValue(this.text, i);
    i = skipWs(this.text, after);
    if (this.text.startsWith('stream', i)) {
      i += 6;
      if (this.text[i] === '\r') {
        i += 1;
      }
      if (this.text[i] === '\n') {
        i += 1;
      }
      const dict = asDict(value);
      if (!dict) {
        throw new EcgPdfError('stream without dictionary');
      }
      const lengthVal = dict.Length;
      let length = asNumber(lengthVal);
      if (length === null && lengthVal instanceof PdfRef) {
        const resolved = this.resolve(lengthVal);
        length = asNumber(resolved as PdfValue);
      }
      if (length === null || length < 0) {
        throw new EcgPdfError('stream length missing');
      }
      const data = this.bytes.subarray(i, i + length);
      return { dict, data };
    }
    return value;
  }

  async getStreamData(stream: PdfStream): Promise<Uint8Array> {
    const filter = stream.dict.Filter;
    const filters: string[] = [];
    if (filter instanceof PdfName) {
      filters.push(filter.value);
    } else if (Array.isArray(filter)) {
      for (const f of filter) {
        if (f instanceof PdfName) {
          filters.push(f.value);
        }
      }
    }
    let data = stream.data;
    for (const f of filters) {
      if (f === 'FlateDecode' || f === 'Fl') {
        data = await inflateZlib(data);
      } else {
        throw new EcgPdfError(`unsupported PDF filter /${f}`);
      }
    }
    return data;
  }

  deref(value: PdfValue | undefined): PdfValue | PdfStream | undefined {
    if (value instanceof PdfRef) {
      return this.resolve(value);
    }
    return value;
  }

  private async collectPages(node: PdfValue, out: PdfPage[]): Promise<void> {
    const resolved = node instanceof PdfRef ? this.resolve(node) : node;
    const dict = asDict(resolved as PdfValue);
    if (!dict) {
      return;
    }
    const type = asName(dict.Type);
    if (type === 'Pages') {
      const kids = asArray(dict.Kids) ?? [];
      for (const kid of kids) {
        await this.collectPages(kid, out);
      }
      return;
    }
    if (type === 'Page' || dict.Contents !== undefined || dict.MediaBox !== undefined) {
      const mediabox = boxOf(dict, 'MediaBox', [0, 0, 612, 792]);
      const cropbox = boxOf(dict, 'CropBox', mediabox);
      const rotate = asNumber(dict.Rotate) ?? 0;
      const resourcesRaw = this.deref(dict.Resources);
      const resources = asDict(resourcesRaw as PdfValue) ?? null;
      const contents: PdfStream[] = [];
      const rawContents = this.deref(dict.Contents);
      if (rawContents) {
        if (Array.isArray(rawContents)) {
          for (const c of rawContents) {
            const stream = (c instanceof PdfRef ? this.resolve(c) : c) as PdfStream;
            if (stream && (stream as PdfStream).data) {
              contents.push(stream as PdfStream);
            }
          }
        } else if ((rawContents as PdfStream).data) {
          contents.push(rawContents as PdfStream);
        }
      }
      out.push({ dict, mediabox, cropbox, rotate, resources, contents });
    }
  }

  async loadDocument(): Promise<PdfDocument> {
    const root = this.deref(this.trailer.Root);
    const rootDict = asDict(root as PdfValue);
    if (!rootDict) {
      throw new EcgPdfError('PDF has no catalog');
    }
    const pagesNode = rootDict.Pages;
    if (!pagesNode) {
      throw new EcgPdfError('PDF has no pages');
    }
    const pages: PdfPage[] = [];
    await this.collectPages(pagesNode, pages);
    if (pages.length < 1) {
      throw new EcgPdfError('PDF has no pages');
    }
    if (pages.length > MAX_PDF_PAGES) {
      throw new EcgPdfError(`PDF has ${pages.length} pages (> ${MAX_PDF_PAGES})`);
    }
    const infoRaw = this.trailer.Info ? this.deref(this.trailer.Info) : null;
    const info = asDict(infoRaw as PdfValue);
    const hasMetadata = !!rootDict.Metadata;
    let hasImageXObject = false;
    for (const page of pages) {
      if (await this.pageHasImage(page.resources)) {
        hasImageXObject = true;
        break;
      }
    }
    return {
      bytes: this.bytes,
      trailer: this.trailer,
      pages,
      info,
      hasEncrypt: false,
      hasMetadata,
      hasImageXObject,
    };
  }

  private async pageHasImage(resources: PdfDict | null): Promise<boolean> {
    if (!resources) {
      return false;
    }
    const xobjects = asDict(this.deref(resources.XObject) as PdfValue);
    if (!xobjects) {
      return false;
    }
    for (const key of Object.keys(xobjects)) {
      const obj = this.deref(xobjects[key]);
      const dict = asDict(obj as PdfValue) ?? (obj as PdfStream)?.dict;
      if (!dict) {
        continue;
      }
      const subtype = asName(dict.Subtype);
      if (subtype === 'Image') {
        return true;
      }
      if (subtype === 'Form') {
        const formRes = asDict(this.deref(dict.Resources) as PdfValue);
        if (await this.pageHasImage(formRes)) {
          return true;
        }
      }
    }
    return false;
  }

  getXObject(resources: PdfDict | null, name: string): PdfStream | PdfDict | null {
    if (!resources) {
      return null;
    }
    const xobjects = asDict(this.deref(resources.XObject) as PdfValue);
    if (!xobjects || !(name in xobjects)) {
      return null;
    }
    const obj = this.deref(xobjects[name]);
    if (!obj) {
      return null;
    }
    if ((obj as PdfStream).data) {
      return obj as PdfStream;
    }
    return asDict(obj as PdfValue);
  }

  getFontDict(resources: PdfDict | null, name: string): PdfDict | null {
    if (!resources) {
      return null;
    }
    const fonts = asDict(this.deref(resources.Font) as PdfValue);
    if (!fonts || !(name in fonts)) {
      return null;
    }
    return asDict(this.deref(fonts[name]) as PdfValue);
  }
}

export { asDict, asName, asNumber, asArray, asRef };
