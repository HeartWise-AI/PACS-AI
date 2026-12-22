import { dropSessionState, onAuthenticatedSessionCleared } from '../utils/authenticatedSession';
import {
  ACCOUNT_SUSPENDED_REDIRECT_PENDING_KEY,
  getPendingAccountSuspendedLoginURL,
} from './accountAccessSession';
import { leavePage, leaveTo, page } from './leavePage';
import {
  SESSION_EXPIRED_REDIRECT_PENDING_KEY,
  SESSION_EXPIRED_RETURN_TO_KEY,
  getPendingSessionExpiredLoginURL,
  getSessionExpiredLoginURL,
} from './sessionExpirySession';
import { isSigningOut } from './signOut';

/**
 * A document works with one session. The stored one is shared by all tabs: when
 * another tab replaces it, this document is loaded again, whoever the new session
 * belongs to, and nothing is ever sent from here with the other tab's token.
 */

/** Pages that work without a session: they stay open when it ends or changes. */
const PUBLIC_PAGES =
  /^\/(login|register|reset-password|auth\/handoff(\/.*)?|tenantnotfound|notfoundstudy|notfoundserver)\/?$/;
const LINK_PAGE = '/auth/link';

function readStoredToken(): string | null {
  try {
    return localStorage.getItem('sessionToken') || null;
  } catch (error) {
    void error;
    return null;
  }
}

/** The session of this document, null until there is one. */
let pageToken = readStoredToken();

onAuthenticatedSessionCleared(() => {
  pageToken = null;
});

export const getPageToken = (): string | null => pageToken;

/** Goes on with the stored session: this tab has just stored it itself. */
export function adoptStoredSession(): void {
  pageToken = readStoredToken();
}

/** Stores the session of a sign-in, and drops what a previous one left. */
export function storeSession(token: string): void {
  // Kept, these would give a wrong reason when this session ends.
  localStorage.removeItem(SESSION_EXPIRED_REDIRECT_PENDING_KEY);
  localStorage.removeItem(SESSION_EXPIRED_RETURN_TO_KEY);
  localStorage.removeItem(ACCOUNT_SUSPENDED_REDIRECT_PENDING_KEY);
  if (pageToken && pageToken !== token) {
    dropSessionState();
  }
  localStorage.setItem('sessionToken', token);
  adoptStoredSession();
}

function getPagePath(): string {
  const basename = (
    (window as { config?: { routerBasename?: string } }).config?.routerBasename || ''
  ).replace(/\/$/, '');
  const { pathname } = window.location;
  return basename && pathname.startsWith(`${basename}/`)
    ? pathname.slice(basename.length)
    : pathname;
}

/** Where to go when another tab ended the session, for the reason it stored. */
function getLoginURL(): string {
  const tenantId = localStorage.getItem('tenantId');
  const { pathname, search, hash } = window.location;
  const suspendedLoginURL = getPendingAccountSuspendedLoginURL();
  if (suspendedLoginURL) {
    return suspendedLoginURL;
  }
  if (getPendingSessionExpiredLoginURL()) {
    // The stored return path is the other tab's page: come back to this one.
    return getSessionExpiredLoginURL(tenantId, `${pathname}${search}${hash}`);
  }
  const login = `/login?t=${encodeURIComponent(tenantId ?? '')}`;
  // The link code is kept, so linking goes on after the sign-in.
  return getPagePath() === LINK_PAGE ? `${login}&returnTo=${encodeURIComponent(LINK_PAGE)}` : login;
}

/** Leaves the page when the stored session is not the one of this document any more. */
export function checkStoredSession(): void {
  const stored = readStoredToken();
  if (page.leaving || stored === pageToken) {
    return;
  }
  if (!pageToken || PUBLIC_PAGES.test(getPagePath())) {
    // Nothing of a session is shown here.
    if (pageToken) {
      dropSessionState();
    }
    pageToken = stored;
    return;
  }
  if (isSigningOut()) {
    // Leaving now would abort the call that ends the session on the server;
    // logoutUser looks at the stored session when that is done.
    return;
  }
  leaveForStoredSession();
}

export function leaveForStoredSession(): void {
  if (readStoredToken()) {
    leavePage(page.reload);
  } else {
    leaveTo(getLoginURL());
  }
  dropSessionState();
}

/**
 * The token to send a request with: null without a session, undefined when
 * nothing may be sent because this document's session was replaced or ended.
 */
export function getRequestToken(): string | null | undefined {
  // The event for another tab's change may not have arrived yet.
  checkStoredSession();
  return page.leaving || readStoredToken() !== pageToken ? undefined : pageToken;
}

let watching = false;

export function watchStoredSession(): void {
  if (watching) {
    return;
  }
  watching = true;
  window.addEventListener('storage', event => {
    // The key is null when the whole storage was cleared.
    if (event.key === 'sessionToken' || event.key === null) {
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
