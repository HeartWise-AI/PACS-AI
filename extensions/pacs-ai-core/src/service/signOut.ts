import axios from 'axios';

export const SIGN_OUT_TIMEOUT_MS = 2500;
const ATTEMPTS = 2;

let inFlight: Promise<void> | null = null;

/** While true, a 401 on another request is the sign-out itself, not an expired session. */
export const isSigningOut = (): boolean => inFlight !== null;

/** The status of the answer; null when there was none (network error, timeout). */
async function postLogout(token: string): Promise<number | null> {
  try {
    // Not through pacsAPIAxios: its interceptors would report a 401 as an expired session.
    const response = await axios.post(
      `${process.env.APP_PUBLIC_API_URL}/v1/iam/logout`,
      undefined,
      { headers: { Authorization: `Bearer ${token}` }, timeout: SIGN_OUT_TIMEOUT_MS }
    );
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
 * Ends the session on the server. Never rejects: whatever the answer, the
 * caller then drops the token. A second call while one runs shares it.
 */
export function endServerSession(token: string): Promise<void> {
  inFlight ??= endSession(token).finally(() => {
    inFlight = null;
  });
  return inFlight;
}
