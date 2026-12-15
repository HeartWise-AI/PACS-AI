/** Exam types an uploaded study can be given (upload dialog, AI menu). */
export const UPLOAD_MODALITIES = ['DX', 'CR', 'US', 'XA', 'DOC', 'OT'] as const;

export type UploadModality = (typeof UPLOAD_MODALITIES)[number];

/** i18n key and English default of each exam type. */
export const UPLOAD_MODALITY_LABELS: Record<UploadModality, { key: string; defaultValue: string }> =
  {
    DX: { key: 'UploadModalityDX', defaultValue: 'X-ray (DX)' },
    CR: { key: 'UploadModalityCR', defaultValue: 'X-ray (CR)' },
    US: { key: 'UploadModalityUS', defaultValue: 'Ultrasound / echo (US)' },
    XA: { key: 'UploadModalityXA', defaultValue: 'Angiography (XA)' },
    DOC: { key: 'UploadModalityDOC', defaultValue: 'Document / ECG PDF (DOC)' },
    OT: { key: 'UploadModalityOT', defaultValue: 'Other (OT)' },
  };

export function isUploadModality(value: unknown): value is UploadModality {
  return typeof value === 'string' && (UPLOAD_MODALITIES as readonly string[]).includes(value);
}
