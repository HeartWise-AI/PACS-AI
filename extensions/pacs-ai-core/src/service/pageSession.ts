import { dropSessionState, onAuthenticatedSessionCleared } from '../utils/authenticatedSession';
import {
  isStorageBlocked,
  storedExpiry,
  storedExpiryReturnTo,
  storedSuspension,
  storedTenantId,
  storedToken,
} from '../utils/sessionStore';
import { routerPathname } from '../utils/viewerUrl';
import { getPendingAccountSuspendedLoginURL } from './accountAccessSession';
import { leavePage, leaveTo, page } from './leavePage';
import {
  getPendingSessionExpiredLoginURL,
  getSessionExpiredLoginURL,
} from './sessionExpirySession';
import { isSigningOut } from './signOut';

/**
 * A document works with one session: the one stored when it was loaded, or the one it
 * stored itself since (storeSession). The stored one is shared by all tabs: when
 * another tab replaces it, this document is loaded again, whoever the new session
 * belongs to, and nothing is ever sent from here with the other tab's token.
 */

/** Pages that work without a session: without one, they stay open whatever is stored. */
const PUBLIC_PAGES =
  /^\/(login|register|reset-password|auth\/handoff(\/.*)?|tenantnotfound|notfoundstudy|notfoundserver)\/?$/;
const LINK_PAGE = '/auth/link';

/** The session of this document: null without one, undefined until the storage was readable. */
let pageToken = storedToken.read();
/** Whether this document has worked with another session before. */
let replacedSession = false;

onAuthenticatedSessionCleared(() => {
  pageToken = null;
});

export const getPageToken = (): string | null => pageToken ?? null;

/** What was loaded for the previous session is still in this document's memory. */
export const hasReplacedSession = (): boolean => replacedSession;

/** Whether this document may go on: its session is still the stored one. */
export function isPageSessionStored(): boolean {
  checkStoredSession();
  return !page.leaving && storedToken.read() === getPageToken();
}

/** Goes on with the stored session: this tab has just stored it itself. */
export function adoptStoredSession(): void {
  const stored = storedToken.read();
  if (stored !== undefined) {
    pageToken = stored;
  }
}

/**
 * Stores the session of a sign-in, and drops what a previous one left. Throws when it
 * cannot be stored: the sign-in has then failed.
 */
export function storeSession(token: string): void {
  // Kept, these would give a wrong reason when this session ends.
  storedExpiry.remove();
  storedExpiryReturnTo.remove();
  storedSuspension.remove();
  if (pageToken && pageToken !== token) {
    replacedSession = true;
    dropSessionState();
  }
  if (!storedToken.write(token)) {
    throw new Error('The session could not be stored.');
  }
  adoptStoredSession();
}

const getPagePath = (): string => routerPathname(window.location.pathname);

/** Where to go when another tab ended the session, for the reason it stored. */
function getLoginURL(): string {
  const tenantId = storedTenantId.read();
  const { search, hash } = window.location;
  const suspendedLoginURL = getPendingAccountSuspendedLoginURL();
  if (suspendedLoginURL) {
    return suspendedLoginURL;
  }
  if (getPendingSessionExpiredLoginURL()) {
    // The stored return path is the other tab's page: come back to this one.
    return getSessionExpiredLoginURL(tenantId, `${getPagePath()}${search}${hash}`);
  }
  const login = `/login?t=${encodeURIComponent(tenantId ?? '')}`;
  // The link code is kept, so linking goes on after the sign-in.
  return getPagePath() === LINK_PAGE ? `${login}&returnTo=${encodeURIComponent(LINK_PAGE)}` : login;
}

/** Leaves the page when the stored session is not the one of this document any more. */
export function checkStoredSession(): void {
  // While signing out, leaving would abort the call that ends the session on the
  // server; logoutUser looks at the stored session when that is done.
  const stored = storedToken.read();
  if (page.leaving || isSigningOut()) {
    return;
  }
  if (stored === undefined) {
    // Without a session here, a page that needs one has nothing to show; the login page
    // says that the storage is blocked. A page with a session stays.
    if (!pageToken && !PUBLIC_PAGES.test(getPagePath())) {
      leaveTo(getLoginURL());
    }
    return;
  }
  if (stored === pageToken) {
    return;
  }
  if (pageToken === undefined) {
    // Not another session, but the first one this document can see. Loaded again, it
    // might not be readable at the start again, and so on.
    pageToken = stored;
    return;
  }
  if (!PUBLIC_PAGES.test(getPagePath())) {
    leaveForStoredSession();
  } else if (pageToken) {
    // The same page again, with nothing of the session.
    leavePage(page.reload);
    dropSessionState();
  }
}

export function leaveForStoredSession(): void {
  if (storedToken.read()) {
    leavePage(page.reload);
  } else {
    leaveTo(getLoginURL());
  }
  dropSessionState();
}

/**
 * The token to send a request with: null without a session, undefined when
 * nothing may be sent: this document's session was replaced or ended, is being
 * ended, or cannot be compared with the stored one.
 */
export function getRequestToken(): string | null | undefined {
  // The event for another tab's change may not have arrived yet.
  checkStoredSession();
  if (page.leaving || isSigningOut()) {
    return undefined;
  }
  // A public page without a session goes on without one.
  if (!pageToken) {
    return null;
  }
  return storedToken.read() === pageToken ? pageToken : undefined;
}

let watching = false;

export function watchStoredSession(): void {
  if (watching) {
    return;
  }
  watching = true;
  if (isStorageBlocked()) {
    checkStoredSession();
  }
  window.addEventListener('storage', event => {
    // The key is null when the whole storage was cleared.
    if (event.key === storedToken.key || event.key === null) {
      checkStoredSession();
    }
  });
  window.addEventListener('pageshow', event => {
    if (page.leaving && event.persisted) {
      // Back to a document that was left: it must not go on.
      page.reload();
      return;
    }
    checkStoredSession();
  });
  // A frozen page may have missed the event.
  window.addEventListener('focus', checkStoredSession);
  document.addEventListener('visibilitychange', checkStoredSession);
}
