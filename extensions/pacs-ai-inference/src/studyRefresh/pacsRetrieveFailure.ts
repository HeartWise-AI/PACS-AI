// Why fetching an exam from the hospital PACS failed, and the one set of
// sentences that says so: the work list, the /open-study page, the viewer's
// "Refresh study from PACS", the "On PACS" exams of the study browser and the
// AI menu, and the AI Predictions page all go through here.
//
// The reason comes from what /v1/orthanc/jobs answers for each retrieval job
// (state, errorDetails). Nothing the server wrote is ever shown or logged:
// every sentence, the technical line included, is the viewer's own, and the
// only value taken from the error text is the DIMSE status code.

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
  // What the technical line says, from a closed list; null for none. Never
  // text of the server.
  detail: PacsRetrieveTechnicalDetail | null;
  // The DIMSE status code of the refusal ("0xC000"), with detail 'dimseStatus'.
  status: string | null;
}

// The technical line is one of the viewer's own sentences, chosen by what
// the failed job matched. The error text of the server (which can name an AE
// title, a host or a patient) is only matched against, never shown or logged.
export type PacsRetrieveTechnicalDetail =
  // The PACS answered the transfer with a failure status.
  | 'dimseStatus'
  // The PACS rejected the DICOM association.
  | 'associationRejected'
  // No network connection to the PACS.
  | 'noConnection';

/** A retrieval job as /v1/orthanc/jobs returns it (the fields read here). */
export interface PacsRetrieveJob {
  progress?: number;
  state?: string;
  errorDetails?: unknown;
}

// The only piece of the server's text that is kept: four hexadecimal digits.
const DIMSE_STATUS = /\bDIMSE status (0x[0-9A-F]{4})(?![0-9A-Za-z])/;
// The PACS answered, and said no to the association itself.
const ASSOCIATION_REJECTED = /Association Rejected|No Acceptable Presentation Context/i;
// The connection to the PACS could not be opened (transport errors only:
// every association error of Orthanc starts with "DicomAssociation - connecting").
const CONNECTION_FAILURE =
  /TCP Initialization|Connection refused|No route to host|Network is unreachable|Host is unreachable|Name or service not known|connecting\b.*\btime(?:d out|out)|\btime(?:d out|out)\b.*\bconnecting/i;

const detailsOf = (job: PacsRetrieveJob) =>
  typeof job.errorDetails === 'string' ? job.errorDetails : '';
const dimseStatusOf = (job: PacsRetrieveJob) => DIMSE_STATUS.exec(detailsOf(job))?.[1] ?? null;
const wasRejected = (job: PacsRetrieveJob) => ASSOCIATION_REJECTED.test(detailsOf(job));
const wasRefused = (job: PacsRetrieveJob) => dimseStatusOf(job) !== null || wasRejected(job);
const wasUnreachable = (job: PacsRetrieveJob) =>
  !wasRefused(job) && CONNECTION_FAILURE.test(detailsOf(job));

const hasFailed = (job: PacsRetrieveJob) => job.state === 'Failure';
// As isRetrieveJobComplete (retrieveJobs.ts), which imports this file.
const hasArrived = (job: PacsRetrieveJob) =>
  job.progress === 100 && (!job.state || job.state === 'Success');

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
  const none = { detail: null, status: null };
  if (failed.length) {
    // A refusal of the PACS first, then a connection that did not open; a
    // failed job that names neither is not called a refusal.
    const refused = failed.filter(wasRefused);
    let reason: PacsRetrieveFailureReason = 'unknown';
    let technical: Pick<PacsRetrieveFailure, 'detail' | 'status'> = none;
    if (refused.length) {
      reason = 'pacsRefused';
      const status = refused.map(dimseStatusOf).find(Boolean) ?? null;
      technical = { detail: status ? 'dimseStatus' : 'associationRejected', status };
    } else if (failed.some(wasUnreachable)) {
      reason = 'pacsUnreachable';
      technical = { detail: 'noConnection', status: null };
    }
    // Some series arrived: the message gives the counts, the line the cause.
    return { reason: counts.arrived > 0 ? 'partial' : reason, ...counts, ...technical };
  }
  if (timedOut) {
    return { reason: 'timedOut', ...counts, ...none };
  }
  return { reason: 'unknown', ...counts, ...none };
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
  // The technical line, for a tooltip or a small second line; null when none.
  detail: string | null;
  // "Try again later. …", for a place that words the rest itself.
  advice: string;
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
    defaultValue: 'Only {{arrived}} of {{total}} series were retrieved from the PACS.',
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

const DETAIL: Record<PacsRetrieveTechnicalDetail, { key: string; defaultValue: string }> = {
  dimseStatus: {
    key: 'Common:PacsRetrieveDetailStatus',
    defaultValue: 'Technical detail: the PACS answered with DICOM status {{status}}.',
  },
  associationRejected: {
    key: 'Common:PacsRetrieveDetailAssociation',
    defaultValue: 'Technical detail: the PACS rejected the DICOM association.',
  },
  noConnection: {
    key: 'Common:PacsRetrieveDetailConnection',
    defaultValue: 'Technical detail: no network connection to the PACS.',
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
  const line = failure.detail ? DETAIL[failure.detail] : null;
  // The status is shown only in the strict form it was extracted in.
  const status = /^0x[0-9A-F]{4}$/.test(failure.status ?? '') ? failure.status : null;
  const detail =
    line && (failure.detail !== 'dimseStatus' || status)
      ? say(line.key, line.defaultValue, status ? { status } : {})
      : null;
  return { headline, message, detail, advice, title: detail ? `${message}\n${detail}` : message };
}
