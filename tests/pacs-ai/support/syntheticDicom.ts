import crypto from 'node:crypto';

/**
 * A fake XA run built in memory: curved dark lines on noise, no patient data
 * (SYNTHETIC^TEST, random UIDs). Explicit VR little endian, 8-bit
 * MONOCHROME2, uncompressed. Used by specs that must upload something.
 */

export const SYNTHETIC_STUDY_DESCRIPTION = 'Synthetic coronary angiography test (PACS-AI e2e)';

const XA_SOP_CLASS = '1.2.840.10008.5.1.4.1.1.12.1';
const EXPLICIT_VR_LITTLE_ENDIAN = '1.2.840.10008.1.2.1';
const LONG_LENGTH_VRS = new Set(['OB', 'OW', 'OF', 'SQ', 'UT', 'UN']);

export function randomUid(): string {
  return `2.25.${BigInt('0x' + crypto.randomBytes(16).toString('hex')).toString()}`;
}

type Element = [group: number, element: number, vr: string, value: string | number | Buffer];

function encodeValue(vr: string, value: string | number | Buffer): Buffer {
  let bytes: Buffer;
  if (Buffer.isBuffer(value)) {
    bytes = value;
  } else if (vr === 'US') {
    bytes = Buffer.alloc(2);
    bytes.writeUInt16LE(Number(value));
  } else if (vr === 'UL') {
    bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(Number(value));
  } else {
    bytes = Buffer.from(String(value), 'latin1');
  }
  if (bytes.length % 2) {
    bytes = Buffer.concat([bytes, Buffer.from([vr === 'UI' || vr === 'OB' ? 0 : 0x20])]);
  }
  return bytes;
}

function encodeElement([group, element, vr, value]: Element): Buffer {
  const body = encodeValue(vr, value);
  const long = LONG_LENGTH_VRS.has(vr);
  const header = Buffer.alloc(long ? 12 : 8);
  header.writeUInt16LE(group, 0);
  header.writeUInt16LE(element, 2);
  header.write(vr, 4, 'latin1');
  if (long) {
    header.writeUInt32LE(body.length, 8);
  } else {
    header.writeUInt16LE(body.length, 6);
  }
  return Buffer.concat([header, body]);
}

function pixels(frames: number, size: number): Buffer {
  const data = Buffer.alloc(frames * size * size);
  const vessels = [
    [0.016, 30, 2.5],
    [0.01, 65, 2.0],
    [-0.012, 95, 1.5],
  ];
  for (let f = 0; f < frames; f++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let value = 180 + (Math.random() - 0.5) * 16;
        for (const [a, b, w] of vessels) {
          const centre = a * (x - size / 2) ** 2 + b + 2 * Math.sin(x / 10 + f / 2);
          value -= 90 * Math.exp(-((y - centre) ** 2) / (2 * w * w));
        }
        data[f * size * size + y * size + x] = Math.max(0, Math.min(255, Math.round(value)));
      }
    }
  }
  return data;
}

/** One multi-frame XA instance as a Part 10 file. */
export function syntheticXA(options: { frames?: number; size?: number } = {}): Buffer {
  const frames = options.frames ?? 8;
  const size = options.size ?? 128;
  const sopInstanceUID = randomUid();

  const dataset: Element[] = [
    [0x0008, 0x0016, 'UI', XA_SOP_CLASS],
    [0x0008, 0x0018, 'UI', sopInstanceUID],
    [0x0008, 0x0020, 'DA', '20261208'],
    [0x0008, 0x0021, 'DA', '20261208'],
    [0x0008, 0x0030, 'TM', '120000'],
    [0x0008, 0x0060, 'CS', 'XA'],
    [0x0008, 0x1030, 'LO', SYNTHETIC_STUDY_DESCRIPTION],
    [0x0008, 0x2144, 'IS', '15'],
    [0x0010, 0x0010, 'PN', 'SYNTHETIC^TEST'],
    [0x0010, 0x0020, 'LO', 'SYN-0001'],
    [0x0018, 0x0040, 'IS', '15'],
    [0x0018, 0x1063, 'DS', '66.67'],
    [0x0018, 0x1510, 'DS', '-30'],
    [0x0018, 0x1511, 'DS', '0'],
    [0x0020, 0x000d, 'UI', randomUid()],
    [0x0020, 0x000e, 'UI', randomUid()],
    [0x0020, 0x0011, 'IS', '1'],
    [0x0020, 0x0013, 'IS', '1'],
    [0x0028, 0x0002, 'US', 1],
    [0x0028, 0x0004, 'CS', 'MONOCHROME2'],
    [0x0028, 0x0008, 'IS', String(frames)],
    [0x0028, 0x0010, 'US', size],
    [0x0028, 0x0011, 'US', size],
    [0x0028, 0x0100, 'US', 8],
    [0x0028, 0x0101, 'US', 8],
    [0x0028, 0x0102, 'US', 7],
    [0x0028, 0x0103, 'US', 0],
    [0x7fe0, 0x0010, 'OB', pixels(frames, size)],
  ];

  const meta = Buffer.concat(
    (
      [
        [0x0002, 0x0001, 'OB', Buffer.from([0, 1])],
        [0x0002, 0x0002, 'UI', XA_SOP_CLASS],
        [0x0002, 0x0003, 'UI', sopInstanceUID],
        [0x0002, 0x0010, 'UI', EXPLICIT_VR_LITTLE_ENDIAN],
        [0x0002, 0x0012, 'UI', '2.25.92173865319404527718011524634728812001'],
      ] as Element[]
    ).map(encodeElement)
  );
  return Buffer.concat([
    Buffer.alloc(128),
    Buffer.from('DICM', 'latin1'),
    encodeElement([0x0002, 0x0000, 'UL', meta.length]),
    meta,
    ...dataset.map(encodeElement),
  ]);
}
