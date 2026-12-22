import { Error as ApiError } from '../api/dto';
import { storedToken } from '../utils/sessionStore';
import { SESSION_ENDED_ERROR_CODE } from './requestSession';
import { isSigningOut } from './signOut';

/** The waits between the six tries, about a minute in all. */
export const CURRENT_USER_RETRY_WAITS_MS = [2_000, 4_000, 8_000, 16_000, 30_000];

interface UserAnswer {
  success?: boolean;
  data?: object | null;
}

export type CurrentUserLoad<T> =
  | { outcome: 'loaded'; answers: T }
  /** The session is over, or cannot be confirmed: sign out. */
  | { outcome: 'signed-out' }
  /** Unmounted, signing out, another session, or an unreadable one: change nothing. */
  | { outcome: 'stopped' };

const FINAL_ERROR_CODES: unknown[] = [
  ApiError.UNAUTHORIZED_ACCESS,
  ApiError.ACCOUNT_SUSPENDED,
  ApiError.POLICY_ACCEPTANCE_REQUIRED,
];

/**
 * Whether the failure says nothing about the session: no answer (the browser
 * aborted the request, network error; `status` is null) or a 5xx.
 */
const isPassingFailure = (error: unknown): boolean => {
  const { status, errorCode } = (error ?? {}) as { status?: number | null; errorCode?: string };
  return (
    !FINAL_ERROR_CODES.includes(errorCode) &&
    (status === null || (typeof status === 'number' && status >= 500))
  );
};

const isUserAnswer = (answer: UserAnswer | undefined): boolean =>
  answer?.success !== false && Object.keys(answer?.data ?? {}).length > 0;

const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

/**
 * Loads the current user (the first answer of `load`) for the session that is
 * stored now, and tries again after a passing failure. An answer or a retry
 * never counts for another session than that one.
 */
export async function loadCurrentUser<T extends readonly [UserAnswer, ...unknown[]]>(
  load: () => Promise<T>,
  signal: AbortSignal
): Promise<CurrentUserLoad<T>> {
  const token = storedToken.read();
  /** Set when the session `load` was started for is not the stored one any more. */
  const interrupted = (): CurrentUserLoad<T> | null => {
    if (signal.aborted || isSigningOut()) {
      return { outcome: 'stopped' };
    }
    const stored = storedToken.read();
    if (stored === null) {
      return { outcome: 'signed-out' };
    }
    // Unreadable: not known to be over, and nothing is sent.
    return stored && stored === token ? null : { outcome: 'stopped' };
  };

  for (let attempt = 0; ; attempt++) {
    try {
      const answers = await load();
      return (
        interrupted() ??
        (isUserAnswer(answers[0]) ? { outcome: 'loaded', answers } : { outcome: 'signed-out' })
      );
    } catch (error) {
      const end = interrupted();
      if (end) {
        return end;
      }
      if ((error as { errorCode?: unknown })?.errorCode === SESSION_ENDED_ERROR_CODE) {
        // Refused by the client: whoever ends or replaces the session does the rest.
        return { outcome: 'stopped' };
      }
      if (!isPassingFailure(error) || attempt >= CURRENT_USER_RETRY_WAITS_MS.length) {
        return { outcome: 'signed-out' };
      }
    }
    await wait(CURRENT_USER_RETRY_WAITS_MS[attempt], signal);
    const end = interrupted();
    if (end) {
      return end;
    }
  }
}
