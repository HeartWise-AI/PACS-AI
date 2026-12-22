import { clearSessionIfStored } from '../utils/authenticatedSession';
import { leaveTo } from './leavePage';
import { isPublicAuthRequest } from './sessionExpirySession';

export const ACCOUNT_SUSPENDED_ERROR_CODE = 'ACCOUNT_SUSPENDED';
export const ACCOUNT_SUSPENDED_REDIRECT_REASON = 'account_suspended';
export const ACCOUNT_SUSPENDED_REDIRECT_PENDING_KEY = 'accountSuspendedRedirectPending';

type AccountAccessStorage = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>;

export interface AccountSuspendedAPIError {
  config?: {
    url?: string;
  };
  response?: {
    data?: {
      errorCode?: string;
    };
  };
}

export interface AccountSuspendedRedirectOptions {
  storage?: AccountAccessStorage;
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

export const getPendingAccountSuspendedLoginURL = (
  storage: Pick<Storage, 'getItem'> = window.localStorage
): string | null => {
  if (storage.getItem(ACCOUNT_SUSPENDED_REDIRECT_PENDING_KEY) !== 'true') {
    return null;
  }

  return getSuspendedAccountLoginURL(storage.getItem('tenantId'));
};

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

  const storage = options.storage ?? window.localStorage;
  const redirect = options.redirect ?? leaveTo;
  const tenantId = storage.getItem('tenantId');

  const token = storage.getItem('sessionToken');
  if (!token) {
    return storage.getItem(ACCOUNT_SUSPENDED_REDIRECT_PENDING_KEY) === 'true';
  }
  try {
    // Before the token goes: the other tabs then read why it went.
    storage.setItem(ACCOUNT_SUSPENDED_REDIRECT_PENDING_KEY, 'true');
  } catch (storageError) {
    // A full storage must not keep the session.
    void storageError;
  }
  if (options.storage) {
    storage.removeItem('sessionToken');
  } else {
    clearSessionIfStored(token);
  }
  redirect(getSuspendedAccountLoginURL(tenantId));
  return true;
};
