import uploadsRepository from '@pacs-ai/extension-core/src/api/uploadsRepository';
import { isDicomPart10 } from './uploadsModel';
import {
  decodeImageFile,
  detectImageModality,
  isPlainImage,
  newUploadStudy,
  randomUid,
  secondaryCaptureFile,
  type ImageModality,
} from './imageToDicom';
import { encapsulatedPdfFile, isPdfBuffer, isPdfFile } from './pdfToDicom';
import { anonymizeDicom, newAnonymizationSession } from './anonymizeDicom';
import { prepareEcgPdfForUpload } from './ecgPdf';

export interface ReuploadResult {
  stored: number;
  failed: number;
  /** First PDF rejection detail when a file failed ECG validation / anonymize. */
  detail?: string;
}

export interface ReuploadOptions {
  /** Overall progress, 0–100. */
  onProgress?: (percent: number) => void;
  /** Stores one DICOM file (tests); defaults to STOW-RS through the gateway. */
  store?: (file: ArrayBuffer) => Promise<void>;
}

function readFile(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

async function imagesModality(files: File[]): Promise<ImageModality | null> {
  const first = files.find(isPlainImage);
  if (!first) {
    return null;
  }
  try {
    return detectImageModality(first.name, await decodeImageFile(first));
  } catch (error) {
    return 'DX';
  }
}

/**
 * Uploads the original files of one of the user's uploads whose images were
 * deleted back INTO the same study: DICOM files are de-identified as on the
 * first upload but keep the study's UID, plain images become Secondary
 * Captures of that study, and supported vector ECG PDFs become Encapsulated
 * ECG PDF of that study (validated, page-text scrubbed, and encapsulated with modality ECG). Other PDFs are
 * rejected. The gateway accepts it as the continuation of the user's own
 * upload, so the study's AI results open with images again.
 */
export async function reuploadIntoStudy(
  studyInstanceUID: string,
  fileList: File[],
  options: ReuploadOptions = {}
): Promise<ReuploadResult> {
  const store = options.store ?? (file => uploadsRepository.StoreDicomFile(file));
  const files = fileList.filter(file => file.name.toUpperCase() !== 'DICOMDIR');
  const modality = await imagesModality(files.filter(file => !isPdfFile(file)));
  // One patient/study identity for the whole re-upload; each kind gets its own series.
  const base = { ...newUploadStudy(), studyInstanceUID };
  const imageStudy = modality ? { ...base, seriesInstanceUID: randomUid() } : null;
  const pdfStudy = { ...base, seriesInstanceUID: randomUid() };
  const session = newAnonymizationSession();
  let stored = 0;
  let failed = 0;
  let detail: string | undefined;
  let imageNumber = 0;
  let pdfNumber = 0;
  const storeOne = async (file: File): Promise<boolean> => {
    let buffer: ArrayBuffer;
    const raw = await readFile(file);
    if (isPdfBuffer(raw) || isPdfFile(file)) {
      if (!isPdfBuffer(raw)) {
        return false;
      }
      const prepared = await prepareEcgPdfForUpload(raw, true);
      if (!prepared.ok) {
        if (!detail) {
          detail = prepared.message;
        }
        return false;
      }
      buffer = encapsulatedPdfFile(prepared.pdf, {
        study: pdfStudy,
        instanceNumber: ++pdfNumber,
      });
    } else if (imageStudy && modality && isPlainImage(file)) {
      buffer = secondaryCaptureFile(await decodeImageFile(file), {
        study: imageStudy,
        instanceNumber: ++imageNumber,
        modality,
        description: file.name,
      });
    } else if (!isDicomPart10(raw)) {
      return false;
    } else {
      buffer = anonymizeDicom(raw, session, {
        studyInstanceUID,
        patientID: base.patientID,
      });
    }
    await store(buffer);
    return true;
  };
  for (let index = 0; index < files.length; index += 1) {
    const ok = await storeOne(files[index]).catch(() => false);
    if (ok) {
      stored += 1;
    } else {
      failed += 1;
    }
    options.onProgress?.(Math.round((100 * (index + 1)) / files.length));
  }
  return { stored, failed, detail };
}
