import {
  encapsulatedPdfFile,
  ENCAPSULATED_PDF_SOP_CLASS,
  isPdfBuffer,
  isPdfFile,
  PDF_MODALITY,
} from './pdfToDicom';
import { newUploadStudy } from './imageToDicom';
import { isDicomPart10 } from './uploadsModel';

const toBuffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

const minimalPdf = (): Uint8Array => {
  // Minimal %PDF bytes (not a valid renderable PDF; enough for encapsulation).
  const text = '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n';
  return new TextEncoder().encode(text);
};

const ascii = (buffer: ArrayBuffer) => Buffer.from(buffer).toString('latin1');

describe('pdfToDicom detection', () => {
  it('recognises PDFs by type or extension', () => {
    expect(isPdfFile({ name: 'ecg.PDF' })).toBe(true);
    expect(isPdfFile({ name: 'x', type: 'application/pdf' })).toBe(true);
    expect(isPdfFile({ name: 'chest.png', type: 'image/png' })).toBe(false);
    expect(isPdfFile({ name: 'IM0001', type: '' })).toBe(false);
  });

  it('recognises the %PDF signature in the buffer', () => {
    expect(isPdfBuffer(toBuffer(minimalPdf()))).toBe(true);
    expect(isPdfBuffer(toBuffer(new TextEncoder().encode('%PDF-')))).toBe(true);
    expect(isPdfBuffer(toBuffer(new TextEncoder().encode('%PDF')))).toBe(false); // needs '-'
    const withPreamble = new Uint8Array(20);
    withPreamble.set(new TextEncoder().encode('%PDF-1.4'), 8);
    expect(isPdfBuffer(toBuffer(withPreamble))).toBe(true);
    expect(isPdfBuffer(toBuffer(new TextEncoder().encode('DICM')))).toBe(false);
    expect(isPdfBuffer(new ArrayBuffer(0))).toBe(false);
  });
});

describe('encapsulatedPdfFile', () => {
  it('writes a Part 10 Encapsulated ECG PDF with modality ECG and no patient identifiers', () => {
    const study = newUploadStudy(new Date(2026, 11, 2, 9, 5, 7));
    const pdf = minimalPdf();
    const file = encapsulatedPdfFile(pdf, {
      study,
      instanceNumber: 1,
      description: 'ecg_report.pdf',
    });
    expect(isDicomPart10(file)).toBe(true);
    const text = ascii(file);
    expect(text).toContain(ENCAPSULATED_PDF_SOP_CLASS);
    expect(PDF_MODALITY).toBe('ECG');
    expect(text).toContain(study.studyInstanceUID);
    expect(text).toContain('ANONYMOUS^UPLOAD');
    expect(text).toContain(PDF_MODALITY);
    expect(text).toContain('application/pdf');
    expect(text).toContain('WSD');
    expect(text).toContain('YES'); // BurnedInAnnotation
    expect(text).toContain('20261202');
    expect(text).toContain('%PDF-1.4');
    expect(file.byteLength % 2).toBe(0);
  });

  it('refuses a buffer that is not a PDF', () => {
    expect(() =>
      encapsulatedPdfFile(new TextEncoder().encode('hello'), {
        study: newUploadStudy(),
        instanceNumber: 1,
      })
    ).toThrow(/Not a PDF/);
  });

  it('pads an odd-length PDF in Encapsulated Document while keeping the original length', () => {
    const five = new Uint8Array(5);
    five.set(new TextEncoder().encode('%PDF'));
    five[4] = 0x2d; // '-'
    const file = encapsulatedPdfFile(five, {
      study: newUploadStudy(),
      instanceNumber: 1,
    });
    expect(file.byteLength % 2).toBe(0);
    expect(ascii(file)).toContain('%PDF-');
  });
});
