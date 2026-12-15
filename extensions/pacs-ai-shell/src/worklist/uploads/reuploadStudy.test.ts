/**
 * @jest-environment node
 */
import { reuploadIntoStudy } from './reuploadStudy';
import { readStudyInstanceUID } from './dicomStudyUid';
import { anonymizeDicom, newAnonymizationSession } from './anonymizeDicom';
import { syntheticValidEcgPdf } from './ecgPdf';
import fs from 'fs';
import path from 'path';

jest.mock('@pacs-ai/extension-core/src/api/uploadsRepository', () => ({
  __esModule: true,
  default: { StoreDicomFile: jest.fn() },
}));

const TARGET = '2.25.222222222222222222222222222222222222';

function syntheticDicom(): ArrayBuffer {
  // A synthetic file of the anonymizer tests, already de-identified.
  const source = fs.readFileSync(path.join(__dirname, 'anonymizeDicom.test.ts'), 'utf8');
  const b64 = /const FAKE_PHI =\s*'([^']+)'/.exec(source)?.[1] ?? '';
  const bytes = Buffer.from(b64, 'base64');
  const raw = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return anonymizeDicom(raw, newAnonymizationSession());
}

function fileOf(name: string, buffer: ArrayBuffer): File {
  return { name, type: '', arrayBuffer: async () => buffer } as unknown as File;
}

describe('reuploadIntoStudy', () => {
  it('stores DICOM files into the given study and skips what is not DICOM', async () => {
    const stored: ArrayBuffer[] = [];
    const progress: number[] = [];
    const result = await reuploadIntoStudy(
      TARGET,
      [
        fileOf('a.dcm', syntheticDicom()),
        fileOf('notes.txt', new ArrayBuffer(10)),
        fileOf('DICOMDIR', new ArrayBuffer(200)),
      ],
      { store: async file => void stored.push(file), onProgress: percent => progress.push(percent) }
    );
    expect(result).toEqual({ stored: 1, failed: 1 });
    expect(stored.map(readStudyInstanceUID)).toEqual([TARGET]);
    expect(progress[progress.length - 1]).toBe(100);
  });

  it('counts a refused upload as failed', async () => {
    const result = await reuploadIntoStudy(TARGET, [fileOf('a.dcm', syntheticDicom())], {
      store: async () => {
        throw new Error('409');
      },
    });
    expect(result).toEqual({ stored: 0, failed: 1 });
  });

  it('stores a vector ECG PDF as Encapsulated PDF into the given study', async () => {
    const stored: ArrayBuffer[] = [];
    const pdf = syntheticValidEcgPdf();
    const buffer = pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength);
    const result = await reuploadIntoStudy(TARGET, [fileOf('ecg.pdf', buffer)], {
      store: async file => void stored.push(file),
    });
    expect(result).toEqual({ stored: 1, failed: 0 });
    expect(stored.map(readStudyInstanceUID)).toEqual([TARGET]);
    const text = Buffer.from(stored[0]).toString('latin1');
    expect(text).toContain('ECG');
    expect(text).toContain('%PDF-1.4');
    expect(text).not.toContain('ecg.pdf');
  });
});
