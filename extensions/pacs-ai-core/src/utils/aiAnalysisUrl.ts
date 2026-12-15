import { viewerPathForStudy } from './viewerUrl';

/**
 * "Analyse with AI" after an upload (drop-to-analyse, as on harrison.ai): the
 * viewer opens on the uploaded study, runs every model that fits it, opens the
 * first result when it is ready and opens the chat. Two one-shot URL flags carry
 * that to the viewer; each is removed from the address bar once read, so a
 * reload does not start the runs again.
 *
 * Model runs start only for the tab that armed them: `aiAutoRun` carries a
 * nonce that must match the one stored for that study in sessionStorage, so a
 * link built elsewhere cannot start runs in the user's session.
 */
export const AI_AUTORUN_PARAM = 'aiAutoRun';
export const AI_CHAT_PARAM = 'aiChat';
export const AI_AUTORUN_NONCE_STORAGE_KEY = 'pacsai.aiAutoRunNonce';

type AiAutoRunGrant = { studyInstanceUID: string; nonce: string };

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/** `/viewer?StudyInstanceUIDs=…&aiAutoRun=<nonce>&aiChat=1`; arms the nonce for this study. */
export function aiAnalysisPath(studyInstanceUID: string): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  const nonce = toBase64Url(bytes);
  const grant: AiAutoRunGrant = { studyInstanceUID, nonce };
  window.sessionStorage.setItem(AI_AUTORUN_NONCE_STORAGE_KEY, JSON.stringify(grant));
  const params = new URLSearchParams({ [AI_AUTORUN_PARAM]: nonce, [AI_CHAT_PARAM]: '1' });
  return `${viewerPathForStudy(studyInstanceUID)}&${params.toString()}`;
}

/** True when the page was opened with `name=1`; takes the flag out of the URL. */
export function consumeViewerFlag(name: string): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get(name) !== '1') {
      return false;
    }
    url.searchParams.delete(name);
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * The study the page's `aiAutoRun` nonce was armed for, or null. Takes the
 * flag out of the URL; a matching grant is spent, so the nonce works once.
 */
export function consumeAiAutoRunGrant(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const url = new URL(window.location.href);
    const presented = url.searchParams.get(AI_AUTORUN_PARAM);
    if (presented === null) {
      return null;
    }
    url.searchParams.delete(AI_AUTORUN_PARAM);
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`
    );
    const raw = window.sessionStorage.getItem(AI_AUTORUN_NONCE_STORAGE_KEY);
    const grant = raw ? (JSON.parse(raw) as Partial<AiAutoRunGrant>) : null;
    if (
      !grant?.nonce ||
      grant.nonce !== presented ||
      grant.studyInstanceUID !== urlStudyInstanceUID()
    ) {
      return null;
    }
    window.sessionStorage.removeItem(AI_AUTORUN_NONCE_STORAGE_KEY);
    return grant.studyInstanceUID;
  } catch {
    return null;
  }
}

/** The first StudyInstanceUIDs of the page's URL, or null. */
export function urlStudyInstanceUID(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const raw = new URLSearchParams(window.location.search).get('StudyInstanceUIDs') ?? '';
  return raw.split(',')[0]?.trim() || null;
}
