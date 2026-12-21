import { useSyncExternalStore } from 'react';
import { onAuthenticatedSessionCleared } from '@pacs-ai/extension-core/src/utils/authenticatedSession';

// Studies whose upload was cancelled before all its files were sent, so the
// work list can say so. Kept in memory for the signed-in session: the server
// does not know how many files a study should have, and a page reload forgets.

// The number of files of the cancelled batch, by study instance UID.
export type IncompleteUploads = ReadonlyMap<string, number>;

let current: IncompleteUploads = new Map();
const listeners = new Set<() => void>();

function publish(next: IncompleteUploads): void {
  current = next;
  listeners.forEach(listener => listener());
}

export function markUploadsIncomplete(studyInstanceUIDs: string[], fileCount: number): void {
  // After a sign-out there is nobody left to tell.
  if (studyInstanceUIDs.length === 0 || !localStorage.getItem('sessionToken')) {
    return;
  }
  const next = new Map(current);
  studyInstanceUIDs.forEach(uid => next.set(uid, Math.max(fileCount, next.get(uid) ?? 0)));
  publish(next);
}

/**
 * A later batch stored all its files. It clears the mark only when it is at
 * least as large as the cancelled one: a few more files do not make a study whole.
 */
export function markUploadsComplete(studyInstanceUIDs: string[], fileCount: number): void {
  const whole = studyInstanceUIDs.filter(uid => fileCount >= (current.get(uid) ?? Infinity));
  if (whole.length > 0) {
    publish(new Map([...current].filter(([uid]) => !whole.includes(uid))));
  }
}

onAuthenticatedSessionCleared(() => {
  if (current.size > 0) {
    publish(new Map());
  }
});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useIncompleteUploads(): IncompleteUploads {
  return useSyncExternalStore(subscribe, () => current);
}
