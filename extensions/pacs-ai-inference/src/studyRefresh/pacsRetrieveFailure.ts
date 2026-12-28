// Why fetching an exam from the hospital PACS failed, and the one set of
// sentences that says so: the work list, the /open-study page, the viewer's
// "Refresh study from PACS", the "On PACS" exams of the study browser and the
// AI menu, and the AI Predictions page all go through here.
//
// The reason comes from what /v1/orthanc/jobs answers for each retrieval job
// (state, errorDescription, errorDetails). No identifier is ever shown: the
// technical detail keeps the error name, the DICOM operation and its status
// code only.

export type PacsRetrieveFailureReason =
  // The PACS answered the transfer with a failure status (DIMSE, e.g. 0xC000)
  // and no series arrived: the PACS said no.
  | 'pacsRefused'
  // The connection to the PACS could not be opened: it does not answer.
  | 'pacsUnreachable'
  | 'timedOut'
  // Some series arrived, the PACS refused others.
  | 'partial'
  // The request was rejected, the progress could not be read, or a job failed
  // for a cause the server does not name.
  | 'unknown';

export interface PacsRetrieveFailure {
  reason: PacsRetrieveFailureReason;
  // Series (retrieval jobs) that arrived, of the total asked for.
  arrived: number;
  total: number;
  // "Error in the network protocol — C-MOVE DIMSE 0xC000", or null.
  detail: string | null;
}

/** A retrieval job as /v1/orthanc/jobs returns it (the fields read here). */
export interface PacsRetrieveJob {
  progress?: number;
  state?: string;
  errorDescription?: unknown;
  errorDetails?: unknown;
}

const DIMSE_STATUS = /\bDIMSE status (0x[0-9A-Fa-f]{1,4})\b/;
// The association with the PACS could not be opened.
const CONNECTION_PHRASES = ['Connection refused', 'No route to host', 'TCP Initialization Error'];
const CONNECTION_FAILURE =
  /DicomAssociation - connecting|TCP Initialization|Connection refused|No route to host|connecting\b.*\btime(?:d out|out)|\btime(?:d out|out)\b.*\bconnecting/i;

const detailsOf = (job: PacsRetrieveJob) =>
  typeof job.errorDetails === 'string' ? job.errorDetails : '';
const wasRefused = (job: PacsRetrieveJob) => DIMSE_STATUS.test(detailsOf(job));
const wasUnreachable = (job: PacsRetrieveJob) => CONNECTION_FAILURE.test(detailsOf(job));

const hasFailed = (job: PacsRetrieveJob) => job.state === 'Failure';
// As isRetrieveJobComplete (retrieveJobs.ts), which imports this file.
const hasArrived = (job: PacsRetrieveJob) =>
  job.progress === 100 && (!job.state || job.state === 'Success');

/**
 * What the server says of a failed job, without anything that could name a
 * patient, an exam or a machine: the error name when it is plain words, the
 * DICOM operation and the status code.
 */
export function pacsRetrieveTechnicalDetail(job: PacsRetrieveJob): string | null {
  const description = typeof job.errorDescription === 'string' ? job.errorDescription.trim() : '';
  const details = detailsOf(job);
  const plain = /^[A-Za-z][A-Za-z ,'-]{2,79}$/.test(description) ? description : '';
  const operation = /\bC-(?:MOVE|GET|STORE|FIND)\b/.exec(details)?.[0] ?? '';
  const status = DIMSE_STATUS.exec(details)?.[1] ?? '';
  const dimse = [operation, status ? `DIMSE ${status}` : ''].filter(Boolean).join(' ');
  let connection = '';
  if (!status && wasUnreachable(job)) {
    const lower = details.toLowerCase();
    connection =
      CONNECTION_PHRASES.find(phrase => lower.includes(phrase.toLowerCase())) ??
      (/time(?:d out|out)/i.test(details) ? 'Timeout' : '');
  }
  return [plain, dimse, connection].filter(Boolean).join(' — ') || null;
}

export interface ClassifyPacsRetrieveFailureInput {
  // The retrieval jobs as last read; none when the request itself was rejected.
  jobs?: readonly PacsRetrieveJob[] | null;
  timedOut?: boolean;
}

export function classifyPacsRetrieveFailure({
  jobs,
  timedOut = false,
}: ClassifyPacsRetrieveFailureInput = {}): PacsRetrieveFailure {
  const list = Array.isArray(jobs) ? jobs : [];
  const failed = list.filter(hasFailed);
  const counts = { arrived: list.filter(hasArrived).length, total: list.length };
  if (failed.length) {
    // A failure status of the PACS first, then a connection that did not open;
    // a failed job that names neither is not called a refusal.
    let reason: PacsRetrieveFailureReason = 'unknown';
    if (counts.arrived > 0) {
      reason = 'partial';
    } else if (failed.some(wasRefused)) {
      reason = 'pacsRefused';
    } else if (failed.some(wasUnreachable)) {
      reason = 'pacsUnreachable';
    }
    return {
      reason,
      ...counts,
      detail: failed.map(pacsRetrieveTechnicalDetail).find(Boolean) ?? null,
    };
  }
  if (timedOut) {
    return { reason: 'timedOut', ...counts, detail: null };
  }
  return { reason: 'unknown', ...counts, detail: null };
}

/**
 * The failure a thrown error carries (RetrieveJobsError, ExamRetrievalError),
 * 'unknown' for anything else: a rejected request, an unreadable progress.
 */
export function pacsRetrieveFailureOfError(error: unknown, timedOut = false): PacsRetrieveFailure {
  const failure = (error as { failure?: PacsRetrieveFailure } | null)?.failure;
  return failure && typeof failure.reason === 'string'
    ? failure
    : classifyPacsRetrieveFailure({ timedOut });
}

/** The failure of an outcome that names its reason and may carry the jobs' failure. */
export function pacsRetrieveFailureOf(
  failure: PacsRetrieveFailure | null | undefined,
  timedOut = false
): PacsRetrieveFailure {
  return failure ?? classifyPacsRetrieveFailure({ timedOut });
}

// --- the sentences -----------------------------------------------------------

export type PacsRetrieveTranslate = (key: string, options?: Record<string, unknown>) => string;

// Where the message is read: the exam is not in the local store (default), or
// it is open in the viewer and only its refresh failed.
export type PacsRetrieveFailureContext = 'notStored' | 'viewer';

export interface PacsRetrieveFailureText {
  // The first sentence, for a place with room for one line.
  headline: string;
  // The whole message: what happened, what it means, what to do.
  message: string;
  // "Technical detail: …", for a tooltip or a small second line; null when none.
  detail: string | null;
  // The message and the detail, for a title attribute.
  title: string;
}

const LEAD: Record<PacsRetrieveFailureReason, { key: string; defaultValue: string }> = {
  pacsRefused: {
    key: 'Common:PacsRetrieveRefused',
    defaultValue: 'The PACS refused the transfer.',
  },
  pacsUnreachable: {
    key: 'Common:PacsRetrieveUnreachable',
    defaultValue: 'The PACS is not responding.',
  },
  partial: {
    key: 'Common:PacsRetrievePartial',
    defaultValue:
      'The PACS transferred only {{arrived}} of {{total}} series and refused the others.',
  },
  timedOut: {
    key: 'Common:PacsRetrieveTimedOut',
    defaultValue: 'The transfer from the PACS is taking too long.',
  },
  unknown: {
    key: 'Common:PacsRetrieveUnknown',
    defaultValue: 'The exam could not be retrieved from the PACS.',
  },
};

function fill(text: string, values: Record<string, unknown>): string {
  return text.replace(/{{(\w+)}}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  );
}

export function pacsRetrieveFailureText(
  failure: PacsRetrieveFailure,
  t: PacsRetrieveTranslate,
  { context = 'notStored' }: { context?: PacsRetrieveFailureContext } = {}
): PacsRetrieveFailureText {
  const say = (key: string, defaultValue: string, values: Record<string, unknown> = {}) =>
    fill(t(key, { ...values, defaultValue }), values);
  const lead = LEAD[failure.reason] ?? LEAD.unknown;
  const headline = say(lead.key, lead.defaultValue, {
    arrived: failure.arrived,
    total: failure.total,
  });
  let consequence: string;
  if (context === 'viewer') {
    consequence = say('Common:PacsRetrieveViewerUnchanged', 'The exam on screen was not updated.');
  } else if (failure.reason === 'pacsRefused' || failure.reason === 'pacsUnreachable') {
    consequence = say(
      'Common:PacsRetrieveNotStored',
      "This exam's images are not on the local server; AI results already computed remain available."
    );
  } else {
    consequence = say(
      'Common:PacsRetrieveResultsKept',
      'AI results already computed remain available.'
    );
  }
  const advice = say(
    'Common:PacsRetrieveAdvice',
    'Try again later. If it persists, contact the PACS team.'
  );
  const message = [headline, consequence, advice].join(' ');
  const detail = failure.detail
    ? say('Common:PacsRetrieveDetail', 'Technical detail: {{detail}}', { detail: failure.detail })
    : null;
  return { headline, message, detail, title: detail ? `${message}\n${detail}` : message };
}
