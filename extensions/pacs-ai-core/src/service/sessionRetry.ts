import { Error as ApiError } from '../api/dto';
import { SESSION_ENDED_ERROR_CODE } from './signOut';

export const SESSION_RETRY_BASE_MS = 1_000;
// The longest wait between two tries.
export const SESSION_RETRY_MAX_MS = 30_000;
// While someone waits for a sign-in to finish: about 7 seconds in all.
export const SIGN_IN_USER_RETRIES = 3;

const errorCodeOf = (error: unknown): string | undefined =>
  (error as { errorCode?: string } | null | undefined)?.errorCode;

/**
 * Whether the backend refused the session itself. An aborted request, a network
 * error or a 5xx says nothing about the session, so it must not end it.
 */
export const isSessionRefused = (error: unknown): boolean => {
  const errorCode = errorCodeOf(error);
  return errorCode === ApiError.UNAUTHORIZED_ACCESS || errorCode === ApiError.ACCOUNT_SUSPENDED;
};

/** Asking again cannot change these answers; the API client already acts on them. */
const isFinalAnswer = (error: unknown): boolean =>
  isSessionRefused(error) ||
  errorCodeOf(error) === ApiError.POLICY_ACCEPTANCE_REQUIRED ||
  errorCodeOf(error) === SESSION_ENDED_ERROR_CODE;

const wait = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
  });

/**
 * Runs `load` again, less and less often, while it fails for a reason that says
 * nothing about the session. Rejects with the last error on a final answer,
 * after `maxRetries`, or once `signal` is aborted.
 */
export async function retryWhileSessionUnknown<T>(
  load: () => Promise<T>,
  { signal, maxRetries = Infinity }: { signal?: AbortSignal; maxRetries?: number } = {}
): Promise<T> {
  for (let failures = 0; ; failures++) {
    try {
      return await load();
    } catch (error) {
      if (signal?.aborted || failures >= maxRetries || isFinalAnswer(error)) {
        throw error;
      }
      await wait(Math.min(SESSION_RETRY_BASE_MS * 2 ** failures, SESSION_RETRY_MAX_MS), signal);
      if (signal?.aborted) {
        throw error;
      }
    }
  }
}
