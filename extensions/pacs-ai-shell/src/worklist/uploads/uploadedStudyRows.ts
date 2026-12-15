import Api from '@pacs-ai/extension-core/src/pacsAPIAxios';
import { DICOMWEB_PROXY_PATH } from '@pacs-ai/extension-core/src/api/uploadsRepository';
import type { StudyUpload } from './uploadsModel';

/** A work list row for an uploaded study, read from PACS-AI's own store (QIDO-RS). */
export interface UploadedStudyRow {
  studyInstanceUID: string;
  patientName: string;
  patientId: string;
  studyDate: string;
  studyDescription: string;
  modalitiesInStudy: string;
  accessionNumber: string;
  numberOfStudyRelatedSeries: string;
  /** Already stored in PACS-AI: open it without a retrieve from the hospital PACS. */
  isLocalUpload: true;
}

type DicomJson = Record<string, { Value?: unknown[] } | undefined>;

const first = (study: DicomJson, tag: string): unknown => study?.[tag]?.Value?.[0];

const str = (value: unknown): string => {
  if (value && typeof value === 'object' && 'Alphabetic' in value) {
    return String((value as { Alphabetic?: unknown }).Alphabetic ?? '');
  }
  return value == null ? '' : String(value);
};

export function uploadedStudyRow(study: DicomJson, upload: StudyUpload): UploadedStudyRow {
  const modalities = (study?.['00080061']?.Value ?? []).map(str).filter(Boolean);
  const seriesCount = first(study, '00201206');
  return {
    studyInstanceUID: upload.studyInstanceUID,
    patientName: str(first(study, '00100010')),
    patientId: str(first(study, '00100020')),
    studyDate: str(first(study, '00080020')),
    studyDescription: str(first(study, '00081030')),
    modalitiesInStudy: modalities.join('\\'),
    accessionNumber: str(first(study, '00080050')),
    numberOfStudyRelatedSeries: seriesCount == null ? '' : String(seriesCount),
    isLocalUpload: true,
  };
}

/**
 * Looks each upload up in PACS-AI's DICOMweb store. Uploads that are gone
 * (deleted, or not visible to this user) are left out.
 */
export async function fetchUploadedStudyRows(
  uploads: StudyUpload[],
  get: (url: string, config: object) => Promise<{ data?: unknown }> = (url, config) =>
    Api().get(url, config)
): Promise<UploadedStudyRow[]> {
  const rows = await Promise.all(
    uploads.map(async upload => {
      try {
        const response = await get(`${DICOMWEB_PROXY_PATH}/studies`, {
          headers: { Accept: 'application/dicom+json' },
          params: { StudyInstanceUID: upload.studyInstanceUID },
        });
        const study = Array.isArray(response?.data) ? (response.data[0] as DicomJson) : null;
        return study ? uploadedStudyRow(study, upload) : null;
      } catch (error) {
        void error;
        return null;
      }
    })
  );
  return rows.filter((row): row is UploadedStudyRow => row !== null);
}
