import userRepository from '../api/userRepository';
import { loadCurrentUser } from './currentUserLoad';
import { page } from './leavePage';
import { getPageToken } from './pageSession';

const CHECK_INTERVAL_MS = 10_000;

let running = false;
let askedAgain = false;

/**
 * After a 401 outside the API client (images, streams): asks the API whether the
 * session is over, which then ends it as for any request (pacsAPIAxios). A passing
 * failure is tried again. Many refusals make one check at a time.
 */
export function checkSessionOnServer(): void {
  if (running) {
    askedAgain = true;
    return;
  }
  if (page.leaving || !getPageToken()) {
    return;
  }
  running = true;
  askedAgain = false;
  void loadCurrentUser(
    () => Promise.all([userRepository.GetCurrentUser()]),
    new AbortController().signal
  )
    .catch(error => console.warn('The session could not be checked.', error))
    .finally(() => {
      setTimeout(() => {
        running = false;
        if (askedAgain) {
          checkSessionOnServer();
        }
      }, CHECK_INTERVAL_MS);
    });
}

type HTTPErrorHandler = (error?: { status?: number }) => void;

/** OHIF calls this for refused DICOMweb and image requests; a configured handler stays. */
export function watchImageRequests(appConfig: { httpErrorHandler?: HTTPErrorHandler }): void {
  const configured = appConfig.httpErrorHandler;
  appConfig.httpErrorHandler = error => {
    if (error?.status === 401) {
      checkSessionOnServer();
    }
    configured?.(error);
  };
}
