/** PDF is not a vector ECG this frontend can accept (parity with EcgPdfError). */
export class EcgPdfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EcgPdfError';
  }
}

/** User-facing short reason codes for the upload dialog. */
export type EcgPdfRejectReason =
  | 'notPdf'
  | 'tooLarge'
  | 'encrypted'
  | 'unsupportedStructure'
  | 'notEcgLayout'
  | 'anonymizeUnsafe';

export function rejectReasonFromError(error: unknown): EcgPdfRejectReason {
  if (!(error instanceof EcgPdfError)) {
    return 'notEcgLayout';
  }
  const m = error.message.toLowerCase();
  if (m.includes('not a pdf') || m.includes('header')) {
    return 'notPdf';
  }
  if (m.includes('bytes') && m.includes('>')) {
    return 'tooLarge';
  }
  if (m.includes('encrypted')) {
    return 'encrypted';
  }
  if (
    m.includes('xref') ||
    m.includes('object stream') ||
    m.includes('unsupported pdf') ||
    m.includes('cross-reference')
  ) {
    return 'unsupportedStructure';
  }
  if (m.includes('image') || m.includes('anonym')) {
    return 'anonymizeUnsafe';
  }
  return 'notEcgLayout';
}
