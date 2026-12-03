import { Permission, can, type UserAccess } from '@pacs-ai/extension-core/src/access/permissions';

/**
 * Per-user DICOM uploads. The gateway enforces everything (403 without
 * `studies.upload`, 409 for a study that already exists, private uploads,
 * 30-day deletion); the viewer only hides what the user cannot do and
 * explains the gateway's answers.
 */
export interface StudyUpload {
  studyInstanceUID: string;
  uploadedBy: { id: string; name: string };
  uploadedAt: string;
  expiresAt: string;
  instanceCount: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Keeps the well-formed entries of a `/v1/uploads` answer. */
export function normalizeUploads(raw: unknown): StudyUpload[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.flatMap(item => {
    const studyInstanceUID = text(item?.studyInstanceUID);
    const expiresAt = text(item?.expiresAt);
    if (!studyInstanceUID || !expiresAt || Number.isNaN(Date.parse(expiresAt))) {
      return [];
    }
    const count = Number(item?.instanceCount);
    return [
      {
        studyInstanceUID,
        uploadedBy: { id: text(item?.uploadedBy?.id), name: text(item?.uploadedBy?.name) },
        uploadedAt: text(item?.uploadedAt),
        expiresAt,
        instanceCount: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0,
      },
    ];
  });
}

/** Whole days left before the gateway deletes the upload (rounded up, never below 0). */
export function daysUntilDeletion(expiresAt: string, now: number = Date.now()): number {
  const expires = Date.parse(expiresAt);
  if (Number.isNaN(expires)) {
    return 0;
  }
  return Math.max(0, Math.ceil((expires - now) / DAY_MS));
}

/**
 * How an i18next `t` is called here. Callers pass their `t` as `unknown`:
 * TFunction is branded and fits no plain function type.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Translate = (key: string, options?: any) => any;

/** "Uploaded · <name> · deleted in N d" (FR "Téléversé · <name> · supprimé dans N j"). */
export function uploadChipLabel(
  translate: unknown,
  upload: StudyUpload,
  now: number = Date.now()
): string {
  const t = translate as Translate;
  return String(
    t('UploadChip', {
      name: upload.uploadedBy.name || t('UploadUnknownUser', { defaultValue: 'unknown user' }),
      days: daysUntilDeletion(upload.expiresAt, now),
      defaultValue: 'Uploaded · {{name}} · deleted in {{days}} d',
    })
  );
}

export function uploadsByStudyUID(uploads: StudyUpload[]): Map<string, StudyUpload> {
  return new Map(uploads.map(upload => [upload.studyInstanceUID, upload]));
}

/**
 * The caller's own uploads. Without `uploads.view_all` the gateway only
 * returns the caller's; with it, they are the ones uploaded by `userId`.
 */
export function ownUploads(
  uploads: StudyUpload[],
  options: { viewAll: boolean; userId: string | null }
): StudyUpload[] {
  if (!options.viewAll) {
    return uploads;
  }
  return options.userId ? uploads.filter(upload => upload.uploadedBy.id === options.userId) : [];
}

interface DataSourceConfig {
  sourceName?: string;
  configuration?: { dicomUploadEnabled?: unknown };
}

/** `dicomUploadEnabled` of the app's default data source (window.config). */
export function isDicomUploadEnabled(appConfig?: {
  defaultDataSourceName?: string;
  dataSources?: DataSourceConfig[];
}): boolean {
  const config =
    appConfig ?? (typeof window !== 'undefined' ? (window as { config?: unknown }).config : null);
  const dataSources = (config as { dataSources?: DataSourceConfig[] })?.dataSources;
  if (!Array.isArray(dataSources) || dataSources.length === 0) {
    return false;
  }
  const defaultName = (config as { defaultDataSourceName?: string }).defaultDataSourceName;
  const dataSource =
    dataSources.find(source => source?.sourceName === defaultName) ?? dataSources[0];
  return dataSource?.configuration?.dicomUploadEnabled === true;
}

/** The upload button shows only with `studies.upload` and a data source that accepts STOW. */
export function canUploadStudies(
  access: UserAccess | null | undefined,
  appConfig?: Parameters<typeof isDicomUploadEnabled>[0]
): boolean {
  return can(access, Permission.STUDIES_UPLOAD) && isDicomUploadEnabled(appConfig);
}

export type UploadFailure = 'forbidden' | 'conflict' | 'notDicom' | 'tooLarge' | 'failed';

/** Maps a failed STOW (axios error, or a status/message pair) to what the user is told. */
export function classifyUploadFailure(error: unknown): UploadFailure {
  const response = (error as { response?: { status?: number; data?: unknown } })?.response;
  const status = response?.status ?? (error as { status?: number })?.status;
  if (status === 403) {
    return 'forbidden';
  }
  if (status === 409) {
    return 'conflict';
  }
  if (status === 413) {
    return 'tooLarge';
  }
  return 'failed';
}

export const UPLOAD_FAILURE_MESSAGES: Record<UploadFailure, { key: string; defaultValue: string }> =
  {
    forbidden: {
      key: 'UploadErrorForbidden',
      defaultValue: 'You do not have permission to upload studies.',
    },
    conflict: {
      key: 'UploadErrorConflict',
      defaultValue: 'This study already exists in PACS-AI.',
    },
    notDicom: { key: 'UploadErrorNotDicom', defaultValue: 'Not a DICOM file.' },
    tooLarge: { key: 'UploadErrorTooLarge', defaultValue: 'This file is too large to upload.' },
    failed: { key: 'UploadErrorFailed', defaultValue: 'The upload failed. Try again.' },
  };

export function uploadFailureMessage(translate: unknown, failure: UploadFailure): string {
  const t = translate as Translate;
  const { key, defaultValue } = UPLOAD_FAILURE_MESSAGES[failure];
  return String(t(key, { defaultValue }));
}

/** DICOM Part 10 files carry "DICM" at byte 128. */
export function isDicomPart10(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 132) {
    return false;
  }
  const bytes = new Uint8Array(buffer, 128, 4);
  return String.fromCharCode(...bytes) === 'DICM';
}
