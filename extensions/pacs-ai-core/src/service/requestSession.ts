import { Error as ApiError } from '../api/dto';
import { storedToken } from '../utils/sessionStore';
import { isPublicAuthRequest } from './sessionExpirySession';

/** What a request of a session that is not the current one is refused with. */
export const SESSION_ENDED_ERROR_CODE = 'SESSION_ENDED';

/** Refusals that say something about the session the request was sent with. */
const SESSION_ERROR_CODES: unknown[] = [
  ApiError.UNAUTHORIZED_ACCESS,
  ApiError.ACCOUNT_SUSPENDED,
  ApiError.POLICY_ACCEPTANCE_REQUIRED,
];

export interface RefusedRequest {
  config?: {
    url?: string;
    /** The session token the request was sent with, null without one (pacsAPIAxios). */
    sentToken?: string | null;
  };
  response?: { status?: number; data?: unknown };
}

export const isSessionError = (error?: RefusedRequest | null): boolean =>
  SESSION_ERROR_CODES.includes(
    (error?.response?.data as { errorCode?: unknown } | undefined)?.errorCode
  );

/**
 * Whether the refusal is about another session than the stored one. A request
 * whose token is unknown counts as one of the stored session, so a real expiry is
 * never taken for an old answer; while the storage cannot be read, nothing is known.
 */
export function isOtherSessionError(error?: RefusedRequest | null): boolean {
  const sent = error?.config?.sentToken;
  const stored = storedToken.read();
  return (
    isSessionError(error) &&
    !isPublicAuthRequest(error?.config?.url) &&
    sent !== undefined &&
    stored !== undefined &&
    sent !== stored
  );
}

/** Gives the error its own code, so no caller signs out because of it. */
export function markSessionEnded(error: RefusedRequest): void {
  error.response.data = {
    ...(error.response.data as object | null | undefined),
    errorCode: SESSION_ENDED_ERROR_CODE,
  };
}
