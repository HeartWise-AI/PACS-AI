import { VIEWER_RESULTS_ERROR_CODES } from '../viewerResults/viewerResultsRepository';

type Translate = (key: string) => string;

/**
 * The wording key (namespace AIModelButton) of a refused run or prediction whose
 * code the viewer knows; null for any other code. A switch, not an object lookup:
 * a code such as "toString" must not find a property of every object.
 */
export function runRefusalKey(errorCode: unknown): string | null {
  switch (errorCode) {
    case VIEWER_RESULTS_ERROR_CODES.studyStillBeingRetrieved:
      return 'ViewerStudyStillBeingRetrieved';
    case VIEWER_RESULTS_ERROR_CODES.studyNotAvailableLocally:
      return 'ViewerStudyNotAvailableLocally';
    default:
      return null;
  }
}

/**
 * What to show when a prediction is refused. A refusal with a known code is
 * worded by the viewer; the server's text (English) is used otherwise.
 */
export function predictErrorMessage(
  error: { errorCode?: string; message?: string } | null | undefined,
  t: Translate
): string {
  const key = runRefusalKey(error?.errorCode);
  return key ? t(key) : (error?.message ?? '');
}
