import { Error } from '../api/dto';
import { clearSessionIfStored } from '../utils/authenticatedSession';
import {
  storedExpiry,
  storedExpiryReturnTo,
  storedTenantId,
  storedToken,
} from '../utils/sessionStore';
import { routerPathname } from '../utils/viewerUrl';
import { leaveTo } from './leavePage';
import { isSafeReturnPath } from './policyAcceptanceSession';

export const SESSION_EXPIRED_REDIRECT_REASON = 'session_expired';

const PUBLIC_AUTH_PATHS = new Set([
  '/v1/iam/login',
  '/v1/iam/forgot-password',
  '/v1/iam/verify-email',
  '/v1/iam/handoff/exchange',
  '/v1/user/register',
  '/v1/user/specialties',
  '/v1/user/policies/registration',
  '/v1/tenant/public',
]);

interface SessionExpiryLocation {
  pathname: string;
  search: string;
  hash: string;
}

export interface SessionExpiredAPIError {
  config?: {
    url?: string;
    sentToken?: string | null;
  };
  response?: {
    status?: number;
    data?: {
      errorCode?: string;
    };
  };
}

export interface SessionExpiredRedirectOptions {
  location?: SessionExpiryLocation;
  redirect?: (url: string) => void;
}

export interface SessionExpiredRedirectState {
  expired: boolean;
  nextSearch: string;
  returnTo: string;
}

const requestPath = (url?: string): string => {
  if (!url) {
    return '';
  }
  try {
    return new URL(url, window.location.origin).pathname;
  } catch {
    return url.split(/[?#]/, 1)[0];
  }
};

export const isPublicAuthRequest = (url?: string): boolean =>
  PUBLIC_AUTH_PATHS.has(requestPath(url));

export const getSessionExpiredReturnPath = (search: string): string => {
  const returnTo = new URLSearchParams(search).get('returnTo');
  if (!isSafeReturnPath(returnTo) || returnTo.startsWith('/login')) {
    return '/';
  }
  return returnTo;
};

export const getSessionExpiredLoginURL = (tenantId?: string | null, returnTo = '/'): string => {
  const search = new URLSearchParams();
  if (tenantId) {
    search.set('t', tenantId);
  }
  search.set('reason', SESSION_EXPIRED_REDIRECT_REASON);
  if (isSafeReturnPath(returnTo) && !returnTo.startsWith('/login')) {
    search.set('returnTo', returnTo);
  }
  return `/login?${search.toString()}`;
};

/**
 * The stored reason stays until the next sign-in (storeSession): a tab that was
 * frozen when the session ended still reads it.
 */
export const consumeSessionExpiredRedirect = (
  currentSearch: string
): SessionExpiredRedirectState => {
  const search = new URLSearchParams(currentSearch);
  const expired = search.get('reason') === SESSION_EXPIRED_REDIRECT_REASON;
  const returnTo = getSessionExpiredReturnPath(currentSearch);
  if (expired) {
    search.delete('reason');
  }
  const nextSearch = search.toString();
  return { expired, nextSearch: nextSearch ? `?${nextSearch}` : '', returnTo };
};

export const getPendingSessionExpiredLoginURL = (): string | null =>
  storedExpiry.read() === 'true'
    ? getSessionExpiredLoginURL(storedTenantId.read(), storedExpiryReturnTo.read() ?? '/')
    : null;

/**
 * Whether the refusal is about the stored session. Not known (false) while the storage
 * cannot be read; a request without a recorded token counts as one of that session.
 */
export const isRefusedSession = (
  error: { config?: { sentToken?: string | null } },
  stored: string | null | undefined
): boolean => {
  const sent = error.config?.sentToken;
  return !!stored && (sent === undefined || sent === stored);
};

/**
 * Whether this is the login page and the refused session is still stored: the browser
 * does not let it be cleared. Loaded again, the page would find it again, and so on, so
 * it stays, without a session.
 */
export const isStuckOnLoginPage = (token: string): boolean =>
  /^\/login\/?$/.test(routerPathname(window.location.pathname)) && storedToken.read() === token;

export const handleSessionExpiredError = (
  error: SessionExpiredAPIError,
  options: SessionExpiredRedirectOptions = {}
): boolean => {
  if (
    error?.response?.status !== 401 ||
    error.response.data?.errorCode !== Error.UNAUTHORIZED_ACCESS ||
    isPublicAuthRequest(error.config?.url)
  ) {
    return false;
  }

  const token = storedToken.read();
  if (token === null) {
    // Nothing left to end. With a session stored, a pending redirect is a leftover
    // of an earlier one and must not hide the end of this one.
    return storedExpiry.read() === 'true';
  }
  if (!isRefusedSession(error, token)) {
    return false;
  }

  const location = options.location ?? window.location;
  const currentPath = `${routerPathname(location.pathname)}${location.search}${location.hash}`;
  const returnTo =
    isSafeReturnPath(currentPath) && !currentPath.startsWith('/login') ? currentPath : '/';
  const tenantId = storedTenantId.read();

  // Before the token goes: the other tabs then read why it went. A full storage must
  // not keep the session.
  storedExpiry.write('true');
  storedExpiryReturnTo.write(returnTo);
  clearSessionIfStored(token);
  if (isStuckOnLoginPage(token)) {
    return true;
  }

  const redirect = options.redirect ?? leaveTo;
  redirect(getSessionExpiredLoginURL(tenantId, returnTo));
  return true;
};
