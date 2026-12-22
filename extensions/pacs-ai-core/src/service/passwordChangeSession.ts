import { Error as ApiError } from '../api/dto';
import { clearSessionIfStored } from '../utils/authenticatedSession';
import { storedTenantId, storedToken } from '../utils/sessionStore';
import { leaveTo } from './leavePage';
import {
  adoptStoredSession,
  checkStoredSession,
  getPageToken,
  isPageSessionStored,
} from './pageSession';
import { markSessionEnded, type RefusedRequest } from './requestSession';
import { handleSessionExpiredError, isPublicAuthRequest } from './sessionExpirySession';
import { isSigningOut } from './signOut';

/**
 * A password change ends every session of the user; its answer brings this tab's
 * new one. Between the two, other requests of this tab are refused with a 401 that
 * must not sign out: the new session would be lost.
 */

const PASSWORD_CHANGED_REASON = 'password_changed';

let changes = 0;
/** The session a request was refused for while a change ran. */
let refusedToken: string | null = null;

/** Keeps a 401 for this tab's session until the running password change is done. */
export function holdSessionEnd(error: RefusedRequest | null | undefined): boolean {
  const token = error?.config?.sentToken;
  if (
    !changes ||
    error?.response?.status !== 401 ||
    (error.response.data as { errorCode?: unknown } | undefined)?.errorCode !==
      ApiError.UNAUTHORIZED_ACCESS ||
    isPublicAuthRequest(error.config?.url) ||
    !token ||
    token !== getPageToken()
  ) {
    return false;
  }
  refusedToken = token;
  // No caller may sign out because of it either.
  markSessionEnded(error);
  return true;
}

/** Runs a password change. A session refused meanwhile ends after it, unless replaced. */
export async function duringPasswordChange<T>(change: () => Promise<T>): Promise<T> {
  changes += 1;
  try {
    return await change();
  } finally {
    changes -= 1;
    if (!changes) {
      const token = refusedToken;
      refusedToken = null;
      // A sign-out that runs ends the session itself. Another tab's session is not
      // ended, and nothing is while the storage cannot be read: the next refusal does it.
      if (token && token === getPageToken() && !isSigningOut() && isPageSessionStored()) {
        handleSessionExpiredError({
          config: { sentToken: token },
          response: { status: 401, data: { errorCode: ApiError.UNAUTHORIZED_ACCESS } },
        });
      }
    }
  }
}

/**
 * Goes on with the session a password change brought. False when this tab is not on
 * it; the page is then left, as the session it worked with is over.
 */
export function continueWithChangedSession(sentToken: string, newToken?: string): boolean {
  const stored = storedToken.read();
  if (isSigningOut() || (stored !== undefined && stored !== sentToken)) {
    // Not over a sign-out, or a sign-in in another tab, made meanwhile.
    checkStoredSession();
    return false;
  }
  if (newToken) {
    // Not over a session that cannot be seen.
    if (stored && storedToken.write(newToken)) {
      adoptStoredSession();
      return true;
    }
    console.warn('The new session could not be stored.');
  }
  leaveAfterPasswordChange(sentToken);
  return false;
}

/** The password is changed but there is no session: the user signs in again. */
export function leaveAfterPasswordChange(sentToken: string): void {
  const search = new URLSearchParams();
  const tenantId = storedTenantId.read();
  if (tenantId) {
    search.set('t', tenantId);
  }
  // Blocked, it stays: the login page finds out that the session is over.
  clearSessionIfStored(sentToken);
  search.set('reason', PASSWORD_CHANGED_REASON);
  leaveTo(`/login?${search.toString()}`);
}

/** The login page's search without the reason, null when it is not this one. */
export function consumePasswordChangedRedirect(currentSearch: string): string | null {
  const search = new URLSearchParams(currentSearch);
  if (search.get('reason') !== PASSWORD_CHANGED_REASON) {
    return null;
  }
  search.delete('reason');
  const nextSearch = search.toString();
  return nextSearch ? `?${nextSearch}` : '';
}
