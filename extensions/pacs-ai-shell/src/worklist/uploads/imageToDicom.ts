/**
 * Turns a plain image (PNG, JPEG, WebP) into a DICOM Secondary Capture file so it
 * can be uploaded like any study (drop-to-analyse, as on harrison.ai's demo).
 *
 * The file carries no patient identifiers: the patient is "ANONYMOUS^UPLOAD" with a
 * random ID, and every UID is a random 2.25 UID. Images dropped together share one
 * study and one series. Grey images (R = G = B everywhere) are stored as
 * MONOCHROME2 so X-ray models read them as they read a real radiograph.
 */

export const SECONDARY_CAPTURE_SOP_CLASS = '1.2.840.10008.5.1.4.1.1.7';
export const EXPLICIT_VR_LITTLE_ENDIAN = '1.2.840.10008.1.2.1';
const IMPLEMENTATION_CLASS_UID = '2.25.92173865319404527718011524634728812001';
const IMPLEMENTATION_VERSION = 'PACSAI_UPLOAD';

export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const IMAGE_EXTENSIONS = /\.(png|jpe?g|webp)$/i;

/** Exam types offered for dropped images; the models are matched on the modality. */
export const IMAGE_MODALITIES = ['DX', 'CR', 'US', 'XA', 'OT'] as const;
export type ImageModality = (typeof IMAGE_MODALITIES)[number];

export function isPlainImage(file: { name: string; type?: string }): boolean {
  return IMAGE_MIME_TYPES.includes(file.type ?? '') || IMAGE_EXTENSIONS.test(file.name);
}

/** A random UID under the 2.25 root (UUID-derived, ISO/IEC 9834-8). */
export function randomUid(random: (bytes: Uint8Array) => Uint8Array = fillRandom): string {
  const bytes = random(new Uint8Array(16));
  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte);
  }
  return `2.25.${value.toString()}`;
}

function fillRandom(bytes: Uint8Array): Uint8Array {
  return globalThis.crypto.getRandomValues(bytes);
}

export interface UploadStudyIds {
  studyInstanceUID: string;
  seriesInstanceUID: string;
  patientID: string;
  studyID: string;
  date: Date;
}

/** One new anonymous study for a batch of dropped images. */
export function newUploadStudy(now: Date = new Date()): UploadStudyIds {
  const hex = Array.from(fillRandom(new Uint8Array(6)), b => b.toString(16).padStart(2, '0'));
  return {
    studyInstanceUID: randomUid(),
    seriesInstanceUID: randomUid(),
    patientID: `UPLOAD-${hex.join('').toUpperCase()}`,
    studyID: hex.slice(0, 4).join('').toUpperCase(),
    date: now,
  };
}

export interface DecodedImage {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel (canvas ImageData layout). */
  rgba: Uint8ClampedArray | Uint8Array;
}

export interface SecondaryCaptureOptions {
  study: UploadStudyIds;
  instanceNumber: number;
  /** DICOM Modality (DX/CR/US/XA/DOC/OT); DOC when the user forced that exam type. */
  modality: string;
  /** Kept as the series description; not a patient identifier. */
  description?: string;
  sopInstanceUID?: string;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
export const dicomDate = (d: Date) =>
  `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
export const dicomTime = (d: Date) =>
  `${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;

export function isGrey(rgba: ArrayLike<number>): boolean {
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] !== rgba[i + 1] || rgba[i] !== rgba[i + 2]) {
      return false;
    }
  }
  return true;
}

/** Pixel Data bytes: 1 sample (grey) or 3 interleaved samples (RGB); alpha dropped. */
export function pixelBytes(image: DecodedImage, grey: boolean): Uint8Array {
  const count = image.width * image.height;
  const out = new Uint8Array(grey ? count : count * 3);
  for (let p = 0; p < count; p++) {
    if (grey) {
      out[p] = image.rgba[p * 4];
    } else {
      out[p * 3] = image.rgba[p * 4];
      out[p * 3 + 1] = image.rgba[p * 4 + 1];
      out[p * 3 + 2] = image.rgba[p * 4 + 2];
    }
  }
  return out;
}

type Element = { group: number; element: number; vr: string; value: Uint8Array };

const LONG_VRS = new Set(['OB', 'OW', 'OF', 'SQ', 'UT', 'UN', 'UC', 'UR']);

/** ASCII bytes (the default character set); anything else becomes '?'. */
function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    out[i] = code >= 0x20 && code < 0x7f ? code : 0x3f;
  }
  return out;
}

function stringValue(vr: string, text: string): Uint8Array {
  const bytes = asciiBytes(text);
  if (bytes.length % 2 === 0) {
    return bytes;
  }
  const padded = new Uint8Array(bytes.length + 1);
  padded.set(bytes);
  padded[bytes.length] = vr === 'UI' ? 0 : 0x20;
  return padded;
}

function uint16(value: number): Uint8Array {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, value, true);
  return out;
}

function uint32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}

const str = (group: number, element: number, vr: string, text: string): Element => ({
  group,
  element,
  vr,
  value: stringValue(vr, text),
});

function encodeElements(elements: Element[]): Uint8Array {
  const sorted = [...elements].sort((a, b) => a.group - b.group || a.element - b.element);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (const el of sorted) {
    let value = el.value;
    if (value.length % 2 === 1) {
      const padded = new Uint8Array(value.length + 1);
      padded.set(value);
      value = padded;
    }
    const long = LONG_VRS.has(el.vr);
    const header = new Uint8Array(long ? 12 : 8);
    const view = new DataView(header.buffer);
    view.setUint16(0, el.group, true);
    view.setUint16(2, el.element, true);
    header[4] = el.vr.charCodeAt(0);
    header[5] = el.vr.charCodeAt(1);
    if (long) {
      view.setUint32(8, value.length, true);
    } else {
      view.setUint16(6, value.length, true);
    }
    parts.push(header, value);
    size += header.length + value.length;
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** A complete DICOM Part 10 Secondary Capture file for one decoded image. */
export function secondaryCaptureFile(
  image: DecodedImage,
  options: SecondaryCaptureOptions
): ArrayBuffer {
  if (image.width <= 0 || image.height <= 0 || image.width > 0xffff || image.height > 0xffff) {
    throw new Error('Unsupported image size');
  }
  const { study } = options;
  const sopInstanceUID = options.sopInstanceUID ?? randomUid();
  const grey = isGrey(image.rgba);
  const date = dicomDate(study.date);
  const time = dicomTime(study.date);

  const meta = encodeElements([
    { group: 0x0002, element: 0x0001, vr: 'OB', value: new Uint8Array([0, 1]) },
    str(0x0002, 0x0002, 'UI', SECONDARY_CAPTURE_SOP_CLASS),
    str(0x0002, 0x0003, 'UI', sopInstanceUID),
    str(0x0002, 0x0010, 'UI', EXPLICIT_VR_LITTLE_ENDIAN),
    str(0x0002, 0x0012, 'UI', IMPLEMENTATION_CLASS_UID),
    str(0x0002, 0x0013, 'SH', IMPLEMENTATION_VERSION),
  ]);
  const groupLength = encodeElements([
    { group: 0x0002, element: 0x0000, vr: 'UL', value: uint32(meta.length) },
  ]);

  const dataset = encodeElements([
    str(0x0008, 0x0016, 'UI', SECONDARY_CAPTURE_SOP_CLASS),
    str(0x0008, 0x0018, 'UI', sopInstanceUID),
    str(0x0008, 0x0020, 'DA', date),
    str(0x0008, 0x0023, 'DA', date),
    str(0x0008, 0x0030, 'TM', time),
    str(0x0008, 0x0033, 'TM', time),
    str(0x0008, 0x0050, 'SH', ''),
    str(0x0008, 0x0060, 'CS', options.modality),
    str(0x0008, 0x0064, 'CS', 'WSD'),
    str(0x0008, 0x0090, 'PN', ''),
    str(0x0008, 0x1030, 'LO', 'Uploaded image'),
    str(0x0008, 0x103e, 'LO', (options.description ?? 'Uploaded image').slice(0, 64)),
    str(0x0010, 0x0010, 'PN', 'ANONYMOUS^UPLOAD'),
    str(0x0010, 0x0020, 'LO', study.patientID),
    str(0x0010, 0x0030, 'DA', ''),
    str(0x0010, 0x0040, 'CS', ''),
    str(0x0020, 0x000d, 'UI', study.studyInstanceUID),
    str(0x0020, 0x000e, 'UI', study.seriesInstanceUID),
    str(0x0020, 0x0010, 'SH', study.studyID),
    str(0x0020, 0x0011, 'IS', '1'),
    str(0x0020, 0x0013, 'IS', String(options.instanceNumber)),
    str(0x0020, 0x0020, 'CS', ''),
    { group: 0x0028, element: 0x0002, vr: 'US', value: uint16(grey ? 1 : 3) },
    str(0x0028, 0x0004, 'CS', grey ? 'MONOCHROME2' : 'RGB'),
    ...(grey ? [] : [{ group: 0x0028, element: 0x0006, vr: 'US', value: uint16(0) }]),
    { group: 0x0028, element: 0x0010, vr: 'US', value: uint16(image.height) },
    { group: 0x0028, element: 0x0011, vr: 'US', value: uint16(image.width) },
    { group: 0x0028, element: 0x0100, vr: 'US', value: uint16(8) },
    { group: 0x0028, element: 0x0101, vr: 'US', value: uint16(8) },
    { group: 0x0028, element: 0x0102, vr: 'US', value: uint16(7) },
    { group: 0x0028, element: 0x0103, vr: 'US', value: uint16(0) },
    { group: 0x7fe0, element: 0x0010, vr: 'OB', value: pixelBytes(image, grey) },
  ]);

  const out = new Uint8Array(128 + 4 + groupLength.length + meta.length + dataset.length);
  out.set(asciiBytes('DICM'), 128);
  out.set(groupLength, 132);
  out.set(meta, 132 + groupLength.length);
  out.set(dataset, 132 + groupLength.length + meta.length);
  return out.buffer;
}

/** Decodes an image file in the browser (createImageBitmap + canvas). */
export async function decodeImageFile(file: Blob): Promise<DecodedImage> {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Cannot read the image');
    }
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width: bitmap.width, height: bitmap.height, rgba: data };
  } finally {
    bitmap.close?.();
  }
}

// File-name words that say what the image is (checked before the pixels).
const NAME_HINTS: [RegExp, ImageModality][] = [
  [/^(echo|echocardio\w*|tte|tee|us|ultrasound|ultrason\w*|doppler|eto|ett)$/i, 'US'],
  [/^(angio\w*|xa|cath|coro\w*|coronarograph\w*|cine)$/i, 'XA'],
  [/^(cxr|xray|x|ray|rx|radio\w*|chest|thorax|pa|ap|lat|lateral|dx|cr|poumon\w*)$/i, 'DX'],
];

/** Share of pixels with visible colour (Doppler, overlays) above which a picture is a photo. */
const PHOTO_COLOUR_SHARE = 0.15;

/**
 * The exam type of a dropped image, so nobody has to pick it: a hint in the file
 * name wins (echo_4ch.png → US, angio-lad.jpg → XA, cxr.png → DX); otherwise a
 * grey image is an X-ray (DX), a grey image with a little colour (Doppler) is an
 * ultrasound (US), and anything else is "other" (OT).
 */
export function detectImageModality(name: string, image: DecodedImage): ImageModality {
  const words = name
    .replace(/\.[^.]+$/, '')
    .split(/[^a-z0-9]+/i)
    .filter(Boolean);
  for (const [pattern, modality] of NAME_HINTS) {
    if (words.some(word => pattern.test(word))) {
      return modality;
    }
  }
  const count = image.width * image.height;
  if (!count) {
    return 'OT';
  }
  let coloured = 0;
  for (let p = 0; p < count; p++) {
    const r = image.rgba[p * 4];
    const g = image.rgba[p * 4 + 1];
    const b = image.rgba[p * 4 + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 24) {
      coloured += 1;
    }
  }
  if (coloured === 0) {
    return 'DX';
  }
  return coloured / count < PHOTO_COLOUR_SHARE ? 'US' : 'OT';
}
