/**
 * Upload-path helper: validate ECG layout, optionally anonymize, return PDF bytes
 * ready for Encapsulated PDF conversion — or a reject reason for the dialog.
 */

import { anonymizeAcceptedEcgPdf } from './anonymize';
import { EcgPdfError, rejectReasonFromError, type EcgPdfRejectReason } from './errors';
import { acceptEcgPdf } from './validate';

export type PreparePdfResult =
  | { ok: true; pdf: Uint8Array; anonymized: boolean }
  | { ok: false; reason: EcgPdfRejectReason; message: string };

/**
 * Structural ECG check, then optional anonymized rebuild.
 * Always rejects non-ECG PDFs before upload.
 */
export async function prepareEcgPdfForUpload(
  buffer: ArrayBuffer | Uint8Array,
  anonymize: boolean
): Promise<PreparePdfResult> {
  try {
    const accepted = await acceptEcgPdf(buffer);
    if (!anonymize) {
      const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
      return { ok: true, pdf: bytes, anonymized: false };
    }
    const cleaned = anonymizeAcceptedEcgPdf(accepted);
    // Re-validate the rebuilt page so we never ship a broken ECG.
    await acceptEcgPdf(cleaned);
    return { ok: true, pdf: cleaned, anonymized: true };
  } catch (error) {
    const reason = rejectReasonFromError(error);
    const message =
      error instanceof EcgPdfError ? error.message : 'This PDF is not a supported vector ECG.';
    return { ok: false, reason, message };
  }
}
