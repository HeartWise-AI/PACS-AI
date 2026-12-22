import { clearSessionIfStored } from '../utils/authenticatedSession';
import { storedSuspension, storedTenantId, storedToken } from '../utils/sessionStore';
import { leaveTo } from './leavePage';
import { isPublicAuthRequest, isRefusedSession, isStuckOnLoginPage } from './sessionExpirySession';

export const ACCOUNT_SUSPENDED_ERROR_CODE = 'ACCOUNT_SUSPENDED';
export const ACCOUNT_SUSPENDED_REDIRECT_REASON = 'account_suspended';

export interface AccountSuspendedAPIError {
  config?: {
    url?: string;
    sentToken?: string | null;
  };
  response?: {
    data?: {
      errorCode?: string;
    };
  };
}

export interface AccountSuspendedRedirectOptions {
  redirect?: (url: string) => void;
}

export interface AccountSuspendedRedirectState {
  suspended: boolean;
  nextSearch: string;
}

export const getSuspendedAccountLoginURL = (tenantId?: string | null): string => {
  const search = new URLSearchParams();
  if (tenantId) {
    search.set('t', tenantId);
  }
  search.set('reason', ACCOUNT_SUSPENDED_REDIRECT_REASON);
  return `/login?${search.toString()}`;
};

export const consumeAccountSuspendedRedirect = (
  currentSearch: string
): AccountSuspendedRedirectState => {
  const search = new URLSearchParams(currentSearch);
  const suspended = search.get('reason') === ACCOUNT_SUSPENDED_REDIRECT_REASON;
  if (suspended) {
    search.delete('reason');
  }
  const nextSearch = search.toString();
  return { suspended, nextSearch: nextSearch ? `?${nextSearch}` : '' };
};

export const getPendingAccountSuspendedLoginURL = (): string | null =>
  storedSuspension.read() === 'true' ? getSuspendedAccountLoginURL(storedTenantId.read()) : null;

export const handleAccountSuspendedError = (
  error: AccountSuspendedAPIError,
  options: AccountSuspendedRedirectOptions = {}
): boolean => {
  if (
    error?.response?.data?.errorCode !== ACCOUNT_SUSPENDED_ERROR_CODE ||
    // The login page says itself why it refuses; a stored session is another tab's.
    isPublicAuthRequest(error.config?.url)
  ) {
    return false;
  }

  const redirect = options.redirect ?? leaveTo;
  const tenantId = storedTenantId.read();

  const token = storedToken.read();
  if (token === null) {
    return storedSuspension.read() === 'true';
  }
  if (!isRefusedSession(error, token)) {
    return false;
  }
  // Before the token goes: the other tabs then read why it went. A full storage must
  // not keep the session.
  storedSuspension.write('true');
  clearSessionIfStored(token);
  if (isStuckOnLoginPage(token)) {
    return true;
  }
  redirect(getSuspendedAccountLoginURL(tenantId));
  return true;
};
