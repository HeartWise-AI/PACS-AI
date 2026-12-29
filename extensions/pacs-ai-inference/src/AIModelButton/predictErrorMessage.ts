import { VIEWER_RESULTS_ERROR_CODES } from '../viewerResults/viewerResultsRepository';

type Translate = (key: string) => string;

/** Refusals of a prediction that carry a code, worded in the user's language. */
const CODED_PREDICT_ERRORS: Record<string, string> = {
  [VIEWER_RESULTS_ERROR_CODES.studyStillBeingRetrieved]: 'ViewerStudyStillBeingRetrieved',
};

/**
 * What to show when a prediction is refused. A refusal with a known code is
 * worded by the viewer; the server's text (English) is used otherwise.
 */
export function predictErrorMessage(
  error: { errorCode?: string; message?: string } | null | undefined,
  t: Translate
): string {
  const key = CODED_PREDICT_ERRORS[error?.errorCode ?? ''];
  return key ? t(key) : (error?.message ?? '');
}
