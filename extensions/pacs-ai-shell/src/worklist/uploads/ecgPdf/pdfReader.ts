/**
 * Minimal PDF reader for ECG template checks and anonymized rebuilds.
 * Supports classic xref tables, cross-reference streams (/Type /XRef, /Prev
 * chains, /W, /Index, PNG predictors), object streams (/ObjStm), and
 * FlateDecode. Encrypted PDFs are refused.
 */

import { EcgPdfError } from './errors';
import { inflateZlib } from './inflate';
import { applyPredictor } from './predictors';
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
  // Incremental updates append another startxref/%%EOF; use the last one.
  const tail = ascii(bytes, Math.max(0, bytes.length - 4096));
  let match: RegExpExecArray | null = null;
  const re = /startxref\s+(\d+)\s*%%EOF/gi;
  for (;;) {
    const m = re.exec(tail);
    if (!m) {
      break;
    }
    match = m;
  }
  if (!match) {
    throw new EcgPdfError('unsupported PDF structure (no startxref)');
  }
  return parseInt(match[1], 10);
}

/** Free, uncompressed (offset), or compressed (object-stream) xref entry. */
type XRefEntry =
  | { kind: 'free'; gen: number }
  | { kind: 'uncompressed'; offset: number; gen: number }
  | { kind: 'compressed'; objStm: number; index: number };

function readUintBE(data: Uint8Array, offset: number, width: number): number {
  let v = 0;
  for (let i = 0; i < width; i += 1) {
    v = (v << 8) | data[offset + i];
  }
  return v;
}

function parseXrefTableAt(
  text: string,
  start: number
): { entries: Map<number, XRefEntry>; trailer: PdfDict; prev: number | null } {
  let i = skipWs(text, start);
  if (!text.startsWith('xref', i)) {
    throw new EcgPdfError('unsupported PDF structure (xref)');
  }
  i += 4;
  const entries = new Map<number, XRefEntry>();
  for (;;) {
    i = skipWs(text, i);
    if (text.startsWith('trailer', i)) {
      const [trailerVal] = parseValue(text, skipWs(text, i + 7));
      const trailer = asDict(trailerVal);
      if (!trailer) {
        throw new EcgPdfError('unsupported PDF structure (trailer)');
      }
      const prev = asNumber(trailer.Prev);
      return { entries, trailer, prev };
    }
    const header = /^(\d+)\s+(\d+)/.exec(text.slice(i));
    if (!header) {
      throw new EcgPdfError('unsupported PDF structure (xref)');
    }
    const startObj = parseInt(header[1], 10);
    const count = parseInt(header[2], 10);
    i += header[0].length;
    i = skipWs(text, i);
    for (let n = 0; n < count; n += 1) {
      const line = /^(\d{10})\s+(\d{5})\s+([nf])/.exec(text.slice(i));
      if (!line) {
        throw new EcgPdfError('unsupported PDF structure (xref entry)');
      }
      const gen = parseInt(line[2], 10);
      if (line[3] === 'f') {
        entries.set(startObj + n, { kind: 'free', gen });
      } else {
        entries.set(startObj + n, {
          kind: 'uncompressed',
          offset: parseInt(line[1], 10),
          gen,
        });
      }
      i += line[0].length;
      i = skipWs(text, i);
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

function optionalBox(dict: PdfDict, key: string): [number, number, number, number] | undefined {
  const arr = asArray(dict[key]);
  if (arr && arr.length === 4 && arr.every(x => typeof x === 'number')) {
    return arr as [number, number, number, number];
  }
  return undefined;
}

type InheritedPageAttrs = {
  mediabox?: [number, number, number, number];
  cropbox?: [number, number, number, number];
  rotate?: number;
  resources?: PdfDict | null;
};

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
    const { entries, trailer } = await loadXRefChain(bytes, text, xrefPos);
    if (trailer.Encrypt) {
      throw new EcgPdfError('PDF is encrypted and could not be opened');
    }
    const reader = new PdfReader(bytes, entries, trailer);
    await reader.materializeObjectStreams();
    return reader;
  }

  /**
   * Expand every compressed xref entry by decoding its /ObjStm so later
   * resolve() stays synchronous for page walks.
   */
  private async materializeObjectStreams(): Promise<void> {
    const byStm = new Map<number, Array<{ objNum: number; index: number }>>();
    for (const [objNum, entry] of this.entries) {
      if (entry.kind !== 'compressed') {
        continue;
      }
      const list = byStm.get(entry.objStm) ?? [];
      list.push({ objNum, index: entry.index });
      byStm.set(entry.objStm, list);
    }
    for (const [stmNum, members] of byStm) {
      const stmEntry = this.entries.get(stmNum);
      if (!stmEntry || stmEntry.kind !== 'uncompressed') {
        throw new EcgPdfError(`object stream ${stmNum} is missing`);
      }
      const stmObj = this.parseObjectAt(stmEntry.offset, false);
      if (!(stmObj as PdfStream).data) {
        throw new EcgPdfError(`object stream ${stmNum} is not a stream`);
      }
      const stream = stmObj as PdfStream;
      if (asName(stream.dict.Type) !== 'ObjStm') {
        throw new EcgPdfError(`object ${stmNum} is not an ObjStm`);
      }
      const n = asNumber(stream.dict.N);
      const first = asNumber(stream.dict.First);
      if (n === null || first === null || n < 1 || first < 0) {
        throw new EcgPdfError('object stream lacks /N or /First');
      }
      const raw = await this.decodeStreamBytes(stream);
      const headerText = ascii(raw, 0, first);
      const pairs: Array<{ num: number; offset: number }> = [];
      let hi = 0;
      for (let k = 0; k < n; k += 1) {
        hi = skipWs(headerText, hi);
        const m = /^(\d+)\s+(\d+)/.exec(headerText.slice(hi));
        if (!m) {
          throw new EcgPdfError('object stream header is truncated');
        }
        pairs.push({ num: parseInt(m[1], 10), offset: parseInt(m[2], 10) });
        hi += m[0].length;
      }
      for (const { objNum, index } of members) {
        if (index < 0 || index >= pairs.length) {
          throw new EcgPdfError(`object stream index out of range for ${objNum}`);
        }
        const pair = pairs[index];
        if (pair.num !== objNum) {
          // Still accept by index; vendors sometimes reorder — prefer index.
        }
        const start = first + pair.offset;
        const end = index + 1 < pairs.length ? first + pairs[index + 1].offset : raw.length;
        const slice = ascii(raw, start, end);
        const [value] = parseValue(slice, skipWs(slice, 0));
        this.cache.set(`${objNum}.0`, value);
      }
    }
  }

  resolve(ref: PdfRef): PdfValue | PdfStream {
    const key = `${ref.num}.${ref.gen}`;
    if (this.cache.has(key)) {
      return this.cache.get(key)!;
    }
    // Compressed objects are cached as gen 0.
    if (ref.gen === 0 && this.cache.has(`${ref.num}.0`)) {
      return this.cache.get(`${ref.num}.0`)!;
    }
    const entry = this.entries.get(ref.num);
    if (!entry || entry.kind === 'free') {
      throw new EcgPdfError(`missing object ${ref.num}`);
    }
    if (entry.kind === 'compressed') {
      throw new EcgPdfError(`object stream entry ${ref.num} was not materialised`);
    }
    const obj = this.parseObjectAt(entry.offset, true);
    this.cache.set(key, obj);
    return obj;
  }

  /**
   * @param resolveLength when false, /Length must be a direct number (xref/ObjStm
   * bootstrap before the table is usable for Length refs).
   */
  private parseObjectAt(offset: number, resolveLength: boolean): PdfValue | PdfStream {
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
        if (!resolveLength) {
          throw new EcgPdfError('stream length must be direct');
        }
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

  private async decodeStreamBytes(stream: PdfStream): Promise<Uint8Array> {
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
    const parms =
      asDict(stream.dict.DecodeParms) ??
      asDict(stream.dict.DP) ??
      (Array.isArray(stream.dict.DecodeParms)
        ? asDict(stream.dict.DecodeParms[stream.dict.DecodeParms.length - 1])
        : null);
    if (parms) {
      const predictor = asNumber(parms.Predictor) ?? 1;
      const columns = asNumber(parms.Columns) ?? 1;
      data = applyPredictor(data, predictor, columns);
    }
    return data;
  }

  async getStreamData(stream: PdfStream): Promise<Uint8Array> {
    return this.decodeStreamBytes(stream);
  }

  deref(value: PdfValue | undefined): PdfValue | PdfStream | undefined {
    if (value instanceof PdfRef) {
      return this.resolve(value);
    }
    return value;
  }

  private async collectPages(
    node: PdfValue,
    out: PdfPage[],
    inherited: InheritedPageAttrs = {},
    visited: Set<string> = new Set()
  ): Promise<void> {
    if (out.length > MAX_PDF_PAGES) {
      throw new EcgPdfError(`PDF has more than ${MAX_PDF_PAGES} pages`);
    }
    const refKey = node instanceof PdfRef ? `${node.num} ${node.gen}` : null;
    if (refKey) {
      if (visited.has(refKey)) {
        throw new EcgPdfError('unsupported PDF structure (page tree cycle)');
      }
      visited.add(refKey);
    }
    const resolved = node instanceof PdfRef ? this.resolve(node) : node;
    const dict = asDict(resolved as PdfValue);
    if (!dict) {
      return;
    }
    const type = asName(dict.Type);
    const resourcesHere = asDict(this.deref(dict.Resources) as PdfValue);
    const nextInherited: InheritedPageAttrs = {
      mediabox: optionalBox(dict, 'MediaBox') ?? inherited.mediabox,
      cropbox: optionalBox(dict, 'CropBox') ?? inherited.cropbox,
      rotate: asNumber(dict.Rotate) ?? inherited.rotate,
      resources: resourcesHere ?? inherited.resources,
    };
    if (type === 'Pages') {
      const kids = asArray(dict.Kids) ?? [];
      for (const kid of kids) {
        await this.collectPages(kid, out, nextInherited, visited);
      }
      return;
    }
    if (type === 'Page' || dict.Contents !== undefined || dict.MediaBox !== undefined) {
      const mediabox =
        optionalBox(dict, 'MediaBox') ?? inherited.mediabox ?? ([0, 0, 612, 792] as const);
      const cropbox =
        optionalBox(dict, 'CropBox') ??
        inherited.cropbox ??
        (mediabox as [number, number, number, number]);
      const rotate = asNumber(dict.Rotate) ?? inherited.rotate ?? 0;
      const resources = resourcesHere ?? inherited.resources ?? null;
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
      out.push({
        dict,
        mediabox: mediabox as [number, number, number, number],
        cropbox,
        rotate,
        resources,
        contents,
      });
      if (out.length > MAX_PDF_PAGES) {
        throw new EcgPdfError(`PDF has more than ${MAX_PDF_PAGES} pages`);
      }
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

  private async pageHasImage(
    resources: PdfDict | null,
    visited: Set<string> = new Set()
  ): Promise<boolean> {
    if (!resources) {
      return false;
    }
    const xobjects = asDict(this.deref(resources.XObject) as PdfValue);
    if (!xobjects) {
      return false;
    }
    for (const key of Object.keys(xobjects)) {
      const raw = xobjects[key];
      const refKey = raw instanceof PdfRef ? `${raw.num} ${raw.gen}` : `direct:${key}`;
      if (visited.has(refKey)) {
        continue;
      }
      visited.add(refKey);
      const obj = this.deref(raw);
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
        if (await this.pageHasImage(formRes, visited)) {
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

/**
 * Walk startxref → xref table or xref stream, then /Prev (and hybrid /XRefStm),
 * merging entries so newer revisions win.
 */
async function loadXRefChain(
  bytes: Uint8Array,
  text: string,
  start: number
): Promise<{ entries: Map<number, XRefEntry>; trailer: PdfDict }> {
  const sections: Array<{ entries: Map<number, XRefEntry>; trailer: PdfDict }> = [];
  let pos: number | null = start;
  const seen = new Set<number>();
  while (pos !== null) {
    if (seen.has(pos)) {
      throw new EcgPdfError('unsupported PDF structure (xref Prev loop)');
    }
    seen.add(pos);
    const section = await readXRefSection(bytes, text, pos);
    sections.push(section);
    const xrefStm = asNumber(section.trailer.XRefStm);
    if (xrefStm !== null && !seen.has(xrefStm)) {
      // Hybrid file: classic table also points at an xref stream.
      const hybrid = await readXRefSection(bytes, text, xrefStm);
      sections.push(hybrid);
      seen.add(xrefStm);
    }
    pos = asNumber(section.trailer.Prev);
  }
  // Oldest first so later sections overwrite.
  const entries = new Map<number, XRefEntry>();
  for (let i = sections.length - 1; i >= 0; i -= 1) {
    for (const [num, entry] of sections[i].entries) {
      entries.set(num, entry);
    }
  }
  return { entries, trailer: sections[0].trailer };
}

async function readXRefSection(
  bytes: Uint8Array,
  text: string,
  pos: number
): Promise<{ entries: Map<number, XRefEntry>; trailer: PdfDict }> {
  const i = skipWs(text, pos);
  if (text.startsWith('xref', i)) {
    return parseXrefTableAt(text, i);
  }
  return parseXrefStreamAt(bytes, text, pos);
}

async function parseXrefStreamAt(
  bytes: Uint8Array,
  text: string,
  offset: number
): Promise<{ entries: Map<number, XRefEntry>; trailer: PdfDict }> {
  // Bootstrap: parse the stream object without resolving Length refs.
  let i = skipWs(text, offset);
  const header = /^(\d+)\s+(\d+)\s+obj/.exec(text.slice(i));
  if (!header) {
    throw new EcgPdfError('unsupported PDF structure (xref stream obj)');
  }
  i += header[0].length;
  const [value, after] = parseValue(text, i);
  i = skipWs(text, after);
  if (!text.startsWith('stream', i)) {
    throw new EcgPdfError('unsupported PDF structure (xref stream)');
  }
  i += 6;
  if (text[i] === '\r') {
    i += 1;
  }
  if (text[i] === '\n') {
    i += 1;
  }
  const dict = asDict(value);
  if (!dict || asName(dict.Type) !== 'XRef') {
    throw new EcgPdfError('unsupported PDF structure (not an XRef stream)');
  }
  const length = asNumber(dict.Length);
  if (length === null || length < 0) {
    throw new EcgPdfError('xref stream length missing');
  }
  const rawStream = { dict, data: bytes.subarray(i, i + length) };
  let data = rawStream.data;
  const filter = dict.Filter;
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
  for (const f of filters) {
    if (f === 'FlateDecode' || f === 'Fl') {
      data = await inflateZlib(data);
    } else {
      throw new EcgPdfError(`unsupported PDF filter /${f}`);
    }
  }
  const wArr = asArray(dict.W);
  if (!wArr || wArr.length !== 3 || !wArr.every(v => typeof v === 'number')) {
    throw new EcgPdfError('xref stream lacks /W');
  }
  const w = wArr as number[];
  const rowSize = w[0] + w[1] + w[2];
  if (rowSize < 1) {
    throw new EcgPdfError('xref stream /W is empty');
  }
  const parms = asDict(dict.DecodeParms) ?? asDict(dict.DP);
  if (parms) {
    const predictor = asNumber(parms.Predictor) ?? 1;
    const columns = asNumber(parms.Columns) ?? rowSize;
    data = applyPredictor(data, predictor, columns);
  }
  const size = asNumber(dict.Size) ?? 0;
  const indexArr = asArray(dict.Index);
  const ranges: Array<[number, number]> = [];
  if (indexArr && indexArr.length >= 2) {
    for (let k = 0; k + 1 < indexArr.length; k += 2) {
      const start = indexArr[k];
      const count = indexArr[k + 1];
      if (typeof start !== 'number' || typeof count !== 'number') {
        throw new EcgPdfError('xref stream /Index is invalid');
      }
      ranges.push([start, count]);
    }
  } else {
    ranges.push([0, size]);
  }
  const entries = new Map<number, XRefEntry>();
  let row = 0;
  for (const [startObj, count] of ranges) {
    for (let n = 0; n < count; n += 1) {
      const base = row * rowSize;
      if (base + rowSize > data.length) {
        throw new EcgPdfError('xref stream data is truncated');
      }
      const type = w[0] === 0 ? 1 : readUintBE(data, base, w[0]);
      const field2 = w[1] === 0 ? 0 : readUintBE(data, base + w[0], w[1]);
      const field3 = w[2] === 0 ? 0 : readUintBE(data, base + w[0] + w[1], w[2]);
      const objNum = startObj + n;
      if (type === 0) {
        entries.set(objNum, { kind: 'free', gen: field3 });
      } else if (type === 1) {
        entries.set(objNum, { kind: 'uncompressed', offset: field2, gen: field3 });
      } else if (type === 2) {
        entries.set(objNum, { kind: 'compressed', objStm: field2, index: field3 });
      } else {
        throw new EcgPdfError(`unsupported xref stream entry type ${type}`);
      }
      row += 1;
    }
  }
  return { entries, trailer: dict };
}

export { asDict, asName, asNumber, asArray, asRef };
