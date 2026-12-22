import axios from 'axios';
import { isReplacedSessionError, type SessionExpiredAPIError } from './sessionExpirySession';

export const SIGN_OUT_TIMEOUT_MS = 2500;
const ATTEMPTS = 2;

/** What a request of a session that is over or replaced is refused with. */
export const SESSION_ENDED_ERROR_CODE = 'SESSION_ENDED';

let inFlight: Promise<void> | null = null;
let endedToken: string | null = null;

/** From the click until the token is dropped. */
export const isSigningOut = (): boolean => inFlight !== null;

/**
 * Whether a 401 answers a request of the session the user signed out of here,
 * during the sign-out or after it, or of one replaced by a sign-in in any tab.
 * That session is over, not expired: the error gets its own code, so no caller
 * signs out (now or a few seconds later, when a new session may have started)
 * because of it.
 */
export function markEndedSessionError(error: SessionExpiredAPIError | null | undefined): boolean {
  if (error?.response?.status !== 401) {
    return false;
  }
  const signedOutHere =
    endedToken !== null && error.config?.headers?.Authorization === `Bearer ${endedToken}`;
  if (!signedOutHere && !isReplacedSessionError(error)) {
    return false;
  }
  error.response.data = { ...error.response.data, errorCode: SESSION_ENDED_ERROR_CODE };
  return true;
}

/** The status of the answer; null when there was none (network error, timeout). */
async function postLogout(token: string): Promise<number | null> {
  try {
    // Not through pacsAPIAxios: its interceptors would report a 401 as an expired session.
    // The base URL is joined as pacsAPIAxios does, so both reach the same backend.
    const response = await axios.post('/v1/iam/logout', undefined, {
      baseURL: process.env.APP_PUBLIC_API_URL,
      headers: { Authorization: `Bearer ${token}` },
      timeout: SIGN_OUT_TIMEOUT_MS,
    });
    return response.status;
  } catch (error) {
    return (error as { response?: { status?: number } })?.response?.status ?? null;
  }
}

async function endSession(token: string): Promise<void> {
  let status: number | null = null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    status = await postLogout(token);
    // 401: the session was already gone. 404: a backend without this route.
    if ((status !== null && status >= 200 && status < 300) || status === 401 || status === 404) {
      return;
    }
    if (status !== null && status !== 503) {
      break;
    }
  }
  console.warn(
    `Sign-out: the server did not confirm the end of the session (${status ?? 'no answer'}); it may stay valid until it expires.`
  );
}

/**
 * Ends the session on the server, then calls `leave`, whatever the answer:
 * `leave` drops the token. A second call while one runs shares it.
 */
export function signOut(token: string, leave: () => void): Promise<void> {
  if (!inFlight) {
    endedToken = token;
    inFlight = endSession(token)
      .then(leave)
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}
