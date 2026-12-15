/**
 * Font string decoding for lead labels / scale text.
 * Mirrors DeepECG `ecg_pdf.py` `_Font`, `_glyph_char`, `_parse_to_unicode`.
 */

import { MAX_FONT_MAP_BYTES, MAX_FONT_MAP_ENTRIES } from './constants';
import { EcgPdfError } from './errors';
import { asDict, asName, PdfDict, PdfName, PdfReader, PdfStream, PdfValue } from './pdfReader';

const GLYPH_NAMES: Record<string, string> = {
  space: ' ',
  period: '.',
  comma: ',',
  slash: '/',
  hyphen: '-',
  minus: '-',
  colon: ':',
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
};

const GLYPH_HEX = /^(?:uni([0-9A-Fa-f]{4})|u([0-9A-Fa-f]{4,6}))$/;

/** Adobe Glyph List names we need for ECG labels/scale (beyond single-letter AGL). */
function glyphChar(name: string): string {
  const bare = name.replace(/^\//, '').split('.')[0];
  if (bare.length === 1 && /^[A-Za-z0-9]$/.test(bare)) {
    return bare;
  }
  if (GLYPH_NAMES[bare] !== undefined) {
    return GLYPH_NAMES[bare];
  }
  const m = GLYPH_HEX.exec(bare);
  if (m) {
    const code = parseInt(m[1] || m[2], 16);
    if (code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) {
      return String.fromCodePoint(code);
    }
  }
  return '?';
}

function utf16FromHex(hexdigits: string): string {
  const hex = hexdigits.replace(/\s/g, '');
  if (!hex.length || hex.length % 2) {
    return '?';
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  const text = new TextDecoder('utf-16be').decode(bytes);
  return text.length <= 4 ? text : '?';
}

/** bfrange: last character of first mapping + k. */
function shiftedLast(text: string, k: number): string {
  if (!text || text === '?') {
    return '?';
  }
  const cps = [...text];
  const last = cps[cps.length - 1].codePointAt(0)!;
  if (last + k > 0x10ffff) {
    return '?';
  }
  return cps.slice(0, -1).join('') + String.fromCodePoint(last + k);
}

/**
 * Parse a ToUnicode CMap (bfchar / bfrange) into code → text.
 */
export function parseToUnicode(data: Uint8Array): Map<number, string> {
  const out = new Map<number, string>();
  let written = 0;
  const text = new TextDecoder('latin1').decode(data);
  const tokenRe = /<([0-9A-Fa-f\s]*)>|(\[)|(\])|(beginbfchar|endbfchar|beginbfrange|endbfrange)/g;
  let mode: 'char' | 'range' | null = null;
  let args: Array<string | string[]> = [];
  let array: string[] | null = null;

  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(text)) !== null) {
    const hexdigits = m[1];
    const open = m[2];
    const close = m[3];
    const keyword = m[4];

    if (keyword) {
      mode = keyword === 'beginbfchar' ? 'char' : keyword === 'beginbfrange' ? 'range' : null;
      args = [];
      array = null;
      continue;
    }
    if (mode === null) {
      continue;
    }
    if (open) {
      array = [];
      continue;
    }
    if (close) {
      if (array !== null) {
        args.push(array);
      }
      array = null;
    } else if (array !== null) {
      array.push(hexdigits.replace(/\s/g, ''));
      continue;
    } else {
      args.push(hexdigits.replace(/\s/g, ''));
    }

    if (mode === 'char' && args.length === 2) {
      const [src, dest] = args;
      if (typeof src === 'string' && typeof dest === 'string') {
        out.set(parseInt(src || '0', 16), utf16FromHex(dest));
        written += 1;
      }
      args = [];
    } else if (mode === 'range' && args.length === 3) {
      const [loRaw, hiRaw, dest] = args;
      if (typeof loRaw === 'string' && typeof hiRaw === 'string') {
        const lo = parseInt(loRaw || '0', 16);
        const hi = parseInt(hiRaw || '0', 16);
        const n = Math.max(0, Math.min(hi - lo + 1, MAX_FONT_MAP_ENTRIES + 1 - written));
        written += n;
        if (Array.isArray(dest)) {
          for (let k = 0; k < n; k += 1) {
            out.set(lo + k, utf16FromHex(dest[k] ?? ''));
          }
        } else if (typeof dest === 'string') {
          const first = utf16FromHex(dest);
          for (let k = 0; k < n; k += 1) {
            out.set(lo + k, shiftedLast(first, k));
          }
        }
      }
      args = [];
    }
    if (written > MAX_FONT_MAP_ENTRIES) {
      throw new EcgPdfError("a font's ToUnicode map is too large");
    }
  }
  return out;
}

/** Minimal WinAnsi / Standard / MacRoman overlap for ASCII we need (labels + scale). */
function baseEncodingMap(name: string | null): Map<number, string> {
  const map = new Map<number, string>();
  if (!name) {
    return map;
  }
  // Identity for printable ASCII — enough for cart labels; Differences override.
  if (
    name === 'WinAnsiEncoding' ||
    name === 'MacRomanEncoding' ||
    name === 'StandardEncoding' ||
    name === 'PDFDocEncoding'
  ) {
    for (let c = 32; c < 127; c += 1) {
      map.set(c, String.fromCharCode(c));
    }
  }
  return map;
}

export class FontDecoder {
  private readonly twoByte: boolean;
  private readonly map: Map<number, string>;

  constructor(twoByte: boolean, map: Map<number, string>) {
    this.twoByte = twoByte;
    this.map = map;
  }

  decode(data: string): string {
    const bytes: number[] = [];
    for (let i = 0; i < data.length; i += 1) {
      bytes.push(data.charCodeAt(i) & 0xff);
    }
    if (this.twoByte) {
      let out = '';
      for (let i = 0; i + 1 < bytes.length; i += 2) {
        const code = (bytes[i] << 8) | bytes[i + 1];
        out += this.map.get(code) ?? '';
      }
      return out;
    }
    let out = '';
    for (const b of bytes) {
      const mapped = this.map.get(b);
      if (mapped !== undefined) {
        out += mapped;
      } else {
        // cp1252-ish: latin1 for the codes ECG labels use
        out += String.fromCharCode(b);
      }
    }
    return out;
  }
}

export type FontBudget = {
  chargeContentBytes: (n: number) => void;
};

/**
 * Build a decoder for one font dict: ToUnicode preferred, else /Encoding + /Differences.
 */
export async function buildFontDecoder(
  reader: PdfReader,
  font: PdfDict,
  budget: FontBudget
): Promise<FontDecoder> {
  const subtype = asName(font.Subtype);
  const twoByte = subtype === 'Type0';
  const map = new Map<number, string>();

  const toUnicodeVal = reader.deref(font.ToUnicode);
  if (toUnicodeVal && (toUnicodeVal as PdfStream).data) {
    const stream = toUnicodeVal as PdfStream;
    const data = await reader.getStreamData(stream);
    if (data.byteLength > MAX_FONT_MAP_BYTES) {
      throw new EcgPdfError("a font's ToUnicode map is too large");
    }
    budget.chargeContentBytes(data.byteLength);
    return new FontDecoder(twoByte, parseToUnicode(data));
  }

  if (!twoByte) {
    let encodingName: string | null = null;
    let encodingDict: PdfDict | null = null;
    const enc = reader.deref(font.Encoding);
    if (enc instanceof PdfName) {
      encodingName = enc.value;
    } else {
      encodingDict = asDict(enc as PdfValue);
      if (encodingDict) {
        encodingName = asName(encodingDict.BaseEncoding);
      }
    }
    for (const [code, ch] of baseEncodingMap(encodingName)) {
      map.set(code, ch);
    }
    const differences = encodingDict ? encodingDict.Differences : null;
    if (Array.isArray(differences)) {
      if (differences.length > 512) {
        throw new EcgPdfError("a font's /Differences array is too large");
      }
      let code = 0;
      for (const item of differences) {
        if (typeof item === 'number') {
          code = item | 0;
        } else if (item instanceof PdfName) {
          if (code >= 0 && code <= 255) {
            map.set(code, glyphChar(item.value));
          }
          code += 1;
        }
      }
    }
  }

  return new FontDecoder(twoByte, map);
}

/** Resolve /Font name in resources; cache by font dictionary object. */
export async function resolveFontDecoder(
  reader: PdfReader,
  resources: PdfDict | null,
  name: string,
  budget: FontBudget,
  cache: WeakMap<object, FontDecoder>
): Promise<FontDecoder | null> {
  const font = reader.getFontDict(resources, name);
  if (!font) {
    return null;
  }
  const cached = cache.get(font);
  if (cached) {
    return cached;
  }
  const decoder = await buildFontDecoder(reader, font, budget);
  cache.set(font, decoder);
  return decoder;
}
