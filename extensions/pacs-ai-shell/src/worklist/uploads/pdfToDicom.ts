/**
 * Turns a validated ECG PDF into a DICOM Encapsulated PDF Storage file (modality ECG) so it
 * can be uploaded like any study. Attributes mirror study-service
 * `pdf_to_dicom()` (cardio-agent): SOP Class Encapsulated PDF, MIME
 * application/pdf, ConversionType WSD, BurnedInAnnotation YES. The patient is
 * "ANONYMOUS^UPLOAD" with a random ID; every UID is a random 2.25 UID. PDFs
 * dropped together share one study and one series.
 *
 * DICOM patient tags are anonymous. Identifying text inside the PDF is handled
 * separately by `ecgPdf` (validate + optional anonymized rebuild) before this
 * encapsulation runs.
 */

import {
  dicomDate,
  dicomTime,
  EXPLICIT_VR_LITTLE_ENDIAN,
  randomUid,
  type UploadStudyIds,
} from './imageToDicom';

export const ENCAPSULATED_PDF_SOP_CLASS = '1.2.840.10008.5.1.4.1.1.104.1';
export const PDF_MODALITY = 'ECG' as const;

const IMPLEMENTATION_CLASS_UID = '2.25.92173865319404527718011524634728812001';
const IMPLEMENTATION_VERSION = 'PACSAI_UPLOAD';

export const PDF_MIME_TYPES = ['application/pdf'];
const PDF_EXTENSIONS = /\.pdf$/i;

function startsWithPdf(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  );
}

const PDF_HEADER_WINDOW = 1024;

/** %PDF- within the first 1024 bytes (matches the ECG PDF reader / PDF spec). */
export function isPdfBuffer(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer, 0, Math.min(PDF_HEADER_WINDOW, buffer.byteLength));
  for (let i = 0; i + 4 < bytes.length; i += 1) {
    if (
      bytes[i] === 0x25 &&
      bytes[i + 1] === 0x50 &&
      bytes[i + 2] === 0x44 &&
      bytes[i + 3] === 0x46 &&
      bytes[i + 4] === 0x2d
    ) {
      return true;
    }
  }
  return false;
}

/** Fast path for the file picker / drop list (type or .pdf name). */
export function isPdfFile(file: { name: string; type?: string }): boolean {
  return PDF_MIME_TYPES.includes(file.type ?? '') || PDF_EXTENSIONS.test(file.name);
}

export interface EncapsulatedPdfOptions {
  study: UploadStudyIds;
  instanceNumber: number;
  /** Kept as the series description; not a patient identifier. */
  description?: string;
  sopInstanceUID?: string;
}

type Element = { group: number; element: number; vr: string; value: Uint8Array };

const LONG_VRS = new Set(['OB', 'OW', 'OF', 'SQ', 'UT', 'UN', 'UC', 'UR']);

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

/** Even-length OB payload; original PDF length is recorded separately. */
function encapsulatedDocumentBytes(pdf: Uint8Array): Uint8Array {
  if (pdf.length % 2 === 0) {
    return pdf;
  }
  const padded = new Uint8Array(pdf.length + 1);
  padded.set(pdf);
  return padded;
}

/** A complete DICOM Part 10 Encapsulated PDF file for one PDF. */
export function encapsulatedPdfFile(
  pdf: ArrayBuffer | Uint8Array,
  options: EncapsulatedPdfOptions
): ArrayBuffer {
  const raw = pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf);
  if (!startsWithPdf(raw)) {
    throw new Error('Not a PDF file');
  }
  const { study } = options;
  const sopInstanceUID = options.sopInstanceUID ?? randomUid();
  const date = dicomDate(study.date);
  const time = dicomTime(study.date);
  const document = encapsulatedDocumentBytes(raw);

  const meta = encodeElements([
    { group: 0x0002, element: 0x0001, vr: 'OB', value: new Uint8Array([0, 1]) },
    str(0x0002, 0x0002, 'UI', ENCAPSULATED_PDF_SOP_CLASS),
    str(0x0002, 0x0003, 'UI', sopInstanceUID),
    str(0x0002, 0x0010, 'UI', EXPLICIT_VR_LITTLE_ENDIAN),
    str(0x0002, 0x0012, 'UI', IMPLEMENTATION_CLASS_UID),
    str(0x0002, 0x0013, 'SH', IMPLEMENTATION_VERSION),
  ]);
  const groupLength = encodeElements([
    { group: 0x0002, element: 0x0000, vr: 'UL', value: uint32(meta.length) },
  ]);

  const dataset = encodeElements([
    str(0x0008, 0x0016, 'UI', ENCAPSULATED_PDF_SOP_CLASS),
    str(0x0008, 0x0018, 'UI', sopInstanceUID),
    str(0x0008, 0x0020, 'DA', date),
    str(0x0008, 0x0021, 'DA', date),
    str(0x0008, 0x0023, 'DA', date),
    str(0x0008, 0x0030, 'TM', time),
    str(0x0008, 0x0031, 'TM', time),
    str(0x0008, 0x0033, 'TM', time),
    str(0x0008, 0x0050, 'SH', ''),
    str(0x0008, 0x0060, 'CS', PDF_MODALITY),
    str(0x0008, 0x0064, 'CS', 'WSD'),
    str(0x0008, 0x0090, 'PN', ''),
    str(0x0008, 0x1030, 'LO', 'Uploaded PDF'),
    str(0x0008, 0x103e, 'LO', (options.description ?? 'Uploaded PDF').slice(0, 64)),
    str(0x0010, 0x0010, 'PN', 'ANONYMOUS^UPLOAD'),
    str(0x0010, 0x0020, 'LO', study.patientID),
    str(0x0010, 0x0030, 'DA', ''),
    str(0x0010, 0x0040, 'CS', ''),
    str(0x0020, 0x000d, 'UI', study.studyInstanceUID),
    str(0x0020, 0x000e, 'UI', study.seriesInstanceUID),
    str(0x0020, 0x0010, 'SH', study.studyID),
    str(0x0020, 0x0011, 'IS', '1'),
    str(0x0020, 0x0013, 'IS', String(options.instanceNumber)),
    str(0x0028, 0x0301, 'CS', 'YES'),
    str(0x0042, 0x0010, 'ST', ''),
    { group: 0x0042, element: 0x0011, vr: 'OB', value: document },
    str(0x0042, 0x0012, 'LO', 'application/pdf'),
    { group: 0x0042, element: 0x0015, vr: 'UL', value: uint32(raw.length) },
  ]);

  const out = new Uint8Array(128 + 4 + groupLength.length + meta.length + dataset.length);
  out.set(asciiBytes('DICM'), 128);
  out.set(groupLength, 132);
  out.set(meta, 132 + groupLength.length);
  out.set(dataset, 132 + groupLength.length + meta.length);
  return out.buffer;
}
