/**
 * Why a run gave no result, in words that are safe to show. The texts are keys of the AiPredictions
 * locale; the AI Predictions page and the viewer's notice translate them.
 */

// What the errors of api-pacs, study-service and the model containers say to a reader; the first
// that matches counts. An error can hold paths, addresses, identifiers or a stack trace, so its own
// text is never shown: any other error says only that the run failed.
const KNOWN_ERRORS: readonly [RegExp, string][] = [
  [/^cancelled by user\.?$/i, 'It was cancelled'],
  [/\bout of memory\b/i, 'The model ran out of memory'],
  [/\bPAYLOAD_TOO_LARGE\b/, 'The exam is too large for the model'],
  [
    /\bNO_VALID_DICOM\b|\bno valid DICOM files\b|\bunreadable video\b|\bno multi-frame XA videos\b|\bno video could be extracted\b/i,
    'The exam has no video or image that the model can read',
  ],
  [/\bdoes not support modality\b/i, 'The model does not support this input'],
  [/\bDICOM fetch failed\b/i, 'The images of the exam could not be read'],
  [
    /\bstudy was not sent to the model\b|\bstudy-service dispatch failed\b/i,
    'The exam was not sent to the model',
  ],
  [
    /\bMODEL_RESTARTING\b|\bMODELS_NOT_INITIALIZED\b|\bMODEL_LOAD_ERROR\b|\bmodels not initialized\b|\bmodel could not be loaded\b|\binference process is restarting\b|\badmission timed out\b|\b(?:container|gateway) returned HTTP 50[234]\b|\bmodel '[^']*' is not configured\b|\bnever picked up by a worker\b|\bretry never started\b/i,
    'The model was not available',
  ],
  [
    /\bexceeded the configured soft time limit\b|\bwithin the time limit\b|\btimed out\b/i,
    'It took too long',
  ],
];

/** The text for a stored error, or null for one that is not on the list. */
export function knownErrorKey(message: string | null | undefined): string | null {
  const text = message?.trim();
  return (text && KNOWN_ERRORS.find(([pattern]) => pattern.test(text))?.[1]) || null;
}

const SKIP_REASONS = new Map([
  ['NO_USABLE_DICOM', 'No usable images in the exam'],
  ['UNSUPPORTED_MODALITY', 'The exam modality is not supported by this model'],
  ['REQUIRED_SERIES_MISSING', 'The images this model needs are missing'],
  ['MODEL_NOT_APPLICABLE', 'The model does not apply to this exam'],
  ['PREREQUISITE_NOT_MET', 'A prerequisite of this model was not met'],
  ['MODEL_DISABLED', 'The model is disabled'],
  ['EXPIRED_NEVER_RAN', 'Closed automatically because it did not complete in time'],
  ['INPUT_QC_FAILED', 'The image quality is not sufficient for this model'],
]);

// study-service picks the diagnostic left and right coronary videos for this model only
// (diagnostic_coronary.py): any "no usable images" of it means that it found none.
const DIAGNOSTIC_VIDEO_MODEL = 'DeepCORO-JEPA';

/**
 * The text for a skip code of a model, or null for an unknown one. The stored skip message can hold
 * counts and names: it is neither shown nor read.
 */
export function skipReasonKey(
  code: string | null | undefined,
  modelName?: string | null
): string | null {
  const known = code?.trim().toUpperCase() ?? '';
  if (known === 'NO_USABLE_DICOM' && modelName?.trim() === DIAGNOSTIC_VIDEO_MODEL) {
    return 'No diagnostic left or right coronary contrast video was identified';
  }
  return SKIP_REASONS.get(known) ?? null;
}
