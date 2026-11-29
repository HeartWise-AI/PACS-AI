/**
 * A minimal MP4 (ISO BMFF) writer for one H.264 video track with a constant
 * frame duration: ftyp + moov + mdat, samples in one chunk. Input samples are
 * the AVC ("length-prefixed NAL units") chunks of a WebCodecs VideoEncoder
 * configured with `avc: { format: 'avc' }`; `avcC` is its decoderConfig
 * description. Kept dependency-free on purpose (no new npm package).
 */

export type Mp4Sample = { data: Uint8Array; key: boolean };

export type Mp4Input = {
  width: number;
  height: number;
  /** Media timescale (ticks per second). */
  timescale: number;
  /** Duration of every sample, in timescale ticks. */
  sampleDuration: number;
  /** AVCDecoderConfigurationRecord (decoderConfig.description). */
  avcC: Uint8Array;
  samples: Mp4Sample[];
};

const u8 = (...values: number[]) => new Uint8Array(values);

function u16(value: number): Uint8Array {
  return u8((value >>> 8) & 0xff, value & 0xff);
}

function u32(value: number): Uint8Array {
  return u8((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, c => c.charCodeAt(0));
}

function concat(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(payload);
  return concat([u32(body.length + 8), ascii(type), body]);
}

function fullBox(type: string, version: number, flags: number, ...payload: Uint8Array[]): Uint8Array {
  return box(type, u8(version, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff), ...payload);
}

const zeros = (n: number) => new Uint8Array(n);

/** Unity transformation matrix (16.16 / 2.30 fixed point). */
const MATRIX = concat([
  u32(0x00010000), u32(0), u32(0),
  u32(0), u32(0x00010000), u32(0),
  u32(0), u32(0), u32(0x40000000),
]);

function moov(input: Mp4Input, chunkOffset: number): Uint8Array {
  const { width, height, timescale, sampleDuration, avcC, samples } = input;
  const count = samples.length;
  const mediaDuration = count * sampleDuration;
  const movieTimescale = 1000;
  const movieDuration = Math.round((mediaDuration * movieTimescale) / timescale);

  const mvhd = fullBox(
    'mvhd', 0, 0,
    u32(0), u32(0), u32(movieTimescale), u32(movieDuration),
    u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(2)
  );
  const tkhd = fullBox(
    'tkhd', 0, 3,
    u32(0), u32(0), u32(1), u32(0), u32(movieDuration),
    zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX,
    u32(width << 16), u32(height << 16)
  );
  const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(mediaDuration), u16(0x55c4), u16(0));
  const hdlr = fullBox('hdlr', 0, 0, u32(0), ascii('vide'), zeros(12), ascii('VideoHandler'), u8(0));
  const vmhd = fullBox('vmhd', 0, 1, u16(0), zeros(6));
  const dinf = box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1)));
  const compressor = zeros(32);
  const avc1 = box(
    'avc1',
    zeros(6), u16(1),
    u16(0), u16(0), zeros(12),
    u16(width), u16(height),
    u32(0x00480000), u32(0x00480000), u32(0), u16(1),
    compressor, u16(0x0018), u16(0xffff),
    box('avcC', avcC)
  );
  const stsd = fullBox('stsd', 0, 0, u32(1), avc1);
  const stts = fullBox('stts', 0, 0, u32(1), u32(count), u32(sampleDuration));
  const keyNumbers = samples.flatMap((sample, i) => (sample.key ? [i + 1] : []));
  const stss = fullBox('stss', 0, 0, u32(keyNumbers.length), ...keyNumbers.map(u32));
  const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(count), u32(1));
  const stsz = fullBox('stsz', 0, 0, u32(0), u32(count), ...samples.map(s => u32(s.data.length)));
  const stco = fullBox('stco', 0, 0, u32(1), u32(chunkOffset));
  const stbl = box('stbl', stsd, stts, stss, stsc, stsz, stco);
  const minf = box('minf', vmhd, dinf, stbl);
  const mdia = box('mdia', mdhd, hdlr, minf);
  const trak = box('trak', tkhd, mdia);
  return box('moov', mvhd, trak);
}

/** The whole MP4 file. Throws on an empty sample list. */
export function muxH264(input: Mp4Input): Uint8Array {
  if (!input.samples.length) {
    throw new Error('No video frames to write');
  }
  const ftyp = box('ftyp', ascii('isom'), u32(0x200), ascii('isom'), ascii('iso2'), ascii('avc1'), ascii('mp41'));
  const moovSize = moov(input, 0).length; // size does not depend on the offset value
  const dataOffset = ftyp.length + moovSize + 8;
  const payload = concat(input.samples.map(s => s.data));
  const mdat = concat([u32(payload.length + 8), ascii('mdat'), payload]);
  return concat([ftyp, moov(input, dataOffset), mdat]);
}
