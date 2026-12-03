import { viewerPathForStudy } from './viewerUrl';

/**
 * "Analyse with AI" after an upload (drop-to-analyse, as on harrison.ai): the
 * viewer opens on the uploaded study, runs every model that fits it, opens the
 * first result when it is ready and opens the chat. Two one-shot URL flags carry
 * that to the viewer; each is removed from the address bar once read, so a
 * reload does not start the runs again.
 */
export const AI_AUTORUN_PARAM = 'aiAutoRun';
export const AI_CHAT_PARAM = 'aiChat';

/** `/viewer?StudyInstanceUIDs=…&aiAutoRun=1&aiChat=1` */
export function aiAnalysisPath(studyInstanceUID: string): string {
  const params = new URLSearchParams({ [AI_AUTORUN_PARAM]: '1', [AI_CHAT_PARAM]: '1' });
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

/** The first StudyInstanceUIDs of the page's URL, or null. */
export function urlStudyInstanceUID(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const raw = new URLSearchParams(window.location.search).get('StudyInstanceUIDs') ?? '';
  return raw.split(',')[0]?.trim() || null;
}
