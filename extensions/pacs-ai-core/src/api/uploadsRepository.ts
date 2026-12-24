import Api from '../pacsAPIAxios';

/** One uploaded study (`GET /v1/uploads`); times are RFC 3339. */
export interface StudyUploadResponse {
  readonly studyInstanceUID: string;
  readonly uploadedBy: { readonly id: string; readonly name: string };
  readonly uploadedAt: string;
  readonly expiresAt: string;
  readonly instanceCount: number;
}

/** Path of the gateway's DICOMweb proxy; STOW-RS goes to `<path>/studies`. */
export const DICOMWEB_PROXY_PATH = '/proxy/orthanc/dicom-web';

const uploadsRepository = {
  /**
   * Uploads the caller may see: their own, or the whole tenant's with
   * `uploads.view_all`. Accepts a bare array or the usual `{ data }` envelope.
   * Rejects on any HTTP error (404 on gateways without uploads).
   */
  async GetUploads(): Promise<unknown> {
    const response = await Api().get('/v1/uploads');
    const body = response?.data;
    if (Array.isArray(body)) {
      return body;
    }
    if (body && Array.isArray(body.data)) {
      return body.data;
    }
    throw new Error('unexpected /v1/uploads response');
  },

  /**
   * Study UIDs of the uploads the caller may see; none on a gateway without
   * uploads. Rejects when the gateway cannot tell.
   */
  async GetUploadedStudyUIDs(): Promise<Set<string>> {
    let uploads: unknown;
    try {
      uploads = await uploadsRepository.GetUploads();
    } catch (error: unknown) {
      if ((error as { response?: { status?: number } } | null)?.response?.status === 404) {
        return new Set();
      }
      throw error;
    }
    return new Set(
      (uploads as Array<{ studyInstanceUID?: unknown } | null>)
        .map(upload => upload?.studyInstanceUID)
        .filter((uid): uid is string => typeof uid === 'string')
    );
  },

  /**
   * Sets the exam type (Modality) of an uploaded study: the caller's own, or
   * any of the workspace's with `uploads.view_all`. The study keeps its UID.
   * Rejects with the axios error (404 not the caller's upload, 409 the study
   * holds more than the upload).
   */
  async ChangeUploadModality(studyInstanceUID: string, modality: string): Promise<void> {
    await Api().put(`/v1/uploads/${encodeURIComponent(studyInstanceUID)}/modality`, { modality });
  },

  /**
   * Stores one DICOM file with STOW-RS through the gateway's DICOMweb proxy.
   * Rejects with the axios error so callers can read the HTTP status.
   */
  async StoreDicomFile(
    file: ArrayBuffer,
    options?: { onProgress?: (percent: number) => void; signal?: AbortSignal }
  ): Promise<void> {
    const boundary = `pacs-ai-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    const header = `--${boundary}\r\nContent-Type: application/dicom\r\n\r\n`;
    const footer = `\r\n--${boundary}--\r\n`;
    const body = new Blob([header, file, footer]);
    await Api().post(`${DICOMWEB_PROXY_PATH}/studies`, body, {
      headers: {
        'Content-Type': `multipart/related; type="application/dicom"; boundary=${boundary}`,
        Accept: 'application/dicom+json',
      },
      signal: options?.signal,
      onUploadProgress: event => {
        if (options?.onProgress && event.total) {
          options.onProgress(Math.round((100 * event.loaded) / event.total));
        }
      },
    });
  },
};

export default uploadsRepository;
