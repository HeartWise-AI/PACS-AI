import { VIEWER_RESULTS_ERROR_CODES } from '../viewerResults/viewerResultsRepository';

type Translate = (key: string) => string;

/**
 * The codes of a run or prediction refused because of its exam, each with its
 * wording key (namespace AIModelButton). One sentence per cause: a retrieval
 * from the PACS is said only when one is moving the exam.
 */
export const RUN_REFUSAL_KEYS: ReadonlyArray<readonly [code: string, key: string]> = [
  [VIEWER_RESULTS_ERROR_CODES.studyNotAvailableLocally, 'ViewerStudyNotAvailableLocally'],
  [VIEWER_RESULTS_ERROR_CODES.studyStillBeingRetrieved, 'ViewerStudyStillBeingRetrieved'],
  [VIEWER_RESULTS_ERROR_CODES.studyStillBeingUploaded, 'ViewerStudyStillBeingUploaded'],
  [VIEWER_RESULTS_ERROR_CODES.studyNotCompleteLocally, 'ViewerStudyNotCompleteLocally'],
  [VIEWER_RESULTS_ERROR_CODES.studyCannotBeVerified, 'ViewerStudyCannotBeVerified'],
];

/**
 * The wording key (namespace AIModelButton) of a refused run or prediction whose
 * code the viewer knows; null for any other code. Compared entry by entry, not
 * looked up in an object: a code such as "toString" must not find a property
 * of every object.
 */
export function runRefusalKey(errorCode: unknown): string | null {
  for (const [code, key] of RUN_REFUSAL_KEYS) {
    if (errorCode === code) {
      return key;
    }
  }
  return null;
}

/**
 * What to show when a prediction is refused or fails. A refusal with a known
 * code is worded by the viewer; the server's text (English) is used otherwise,
 * when it is text. Anything else thrown (no answer from the server, an error
 * page, a message that is not text) is said as a run that could not be
 * started: never nothing, and never an object handed to the alert.
 */
export function predictErrorMessage(error: unknown, t: Translate): string {
  const { errorCode, message } = (error !== null && typeof error === 'object' ? error : {}) as {
    errorCode?: unknown;
    message?: unknown;
  };
  const key = runRefusalKey(errorCode);
  if (key) {
    return t(key);
  }
  return typeof message === 'string' && message.trim() !== '' ? message : t('ViewerRunFailed');
}
