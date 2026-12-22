import { storedToken } from './sessionStore';
import { clearSubmittedWorklistSearch } from './worklistSearchSession';

const sessionClearedListeners = new Set<() => void>();

/**
 * Runs `listener` whenever the authenticated session is cleared (logout,
 * session expiry). Returns a function that removes it.
 */
export function onAuthenticatedSessionCleared(listener: () => void): () => void {
  sessionClearedListeners.add(listener);
  return () => sessionClearedListeners.delete(listener);
}

/** Drops what this document keeps of a session, not the stored token. */
export function dropSessionState(): void {
  clearSubmittedWorklistSearch();
  sessionClearedListeners.forEach(listener => listener());
}

export function clearAuthenticatedSession(): void {
  storedToken.remove();
  dropSessionState();
}

/** Clears the session only while it is the stored one: another tab may have a new one. */
export function clearSessionIfStored(token: string | null): boolean {
  if (!token || storedToken.read() !== token) {
    return false;
  }
  clearAuthenticatedSession();
  return true;
}
