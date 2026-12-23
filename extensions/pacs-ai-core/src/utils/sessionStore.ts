/**
 * The only access to what the browser stores about the session, shared by all tabs.
 * Nothing here throws: a browser can refuse the storage at any time.
 *
 * `read` has three answers: the value, null when there is none, and undefined when the
 * storage cannot be read. The last one says nothing about the session: nothing is sent
 * then (getRequestToken) and nothing signs out by itself (clearSessionIfStored,
 * logoutUser). Compare with null to know that there is no session. A sign-out the user
 * asked for goes on to the login page whatever the storage does.
 */
const entry = (key: string) => ({
  key,
  read(): string | null | undefined {
    try {
      return window.localStorage.getItem(key) || null;
    } catch (error) {
      void error;
      return undefined;
    }
  },
  /** False when it is not stored (blocked, full, or silently ignored). */
  write(value: string): boolean {
    try {
      window.localStorage.setItem(key, value);
      return window.localStorage.getItem(key) === value;
    } catch (error) {
      void error;
      return false;
    }
  },
  remove(): void {
    try {
      window.localStorage.removeItem(key);
    } catch (error) {
      void error;
    }
  },
});

export const storedToken = entry('sessionToken');
export const storedTenantId = entry('tenantId');
/** Why the last session ended, for the other tabs. */
export const storedExpiry = entry('sessionExpiredRedirectPending');
export const storedExpiryReturnTo = entry('sessionExpiredReturnTo');
export const storedSuspension = entry('accountSuspendedRedirectPending');

/** Whether the browser refuses to read the storage: nobody can sign in here then. */
export const isStorageBlocked = (): boolean => storedToken.read() === undefined;

/** Shown (namespace Onboarding) when isStorageBlocked. */
export const STORAGE_BLOCKED_MESSAGE =
  'Your browser blocks storage for this site, so signing in is not possible. Allow cookies and site data for this site, then reload the page.';
