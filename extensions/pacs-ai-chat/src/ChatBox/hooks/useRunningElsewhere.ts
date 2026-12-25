import { useEffect, useState } from 'react';
import { chatStreamingEnabled } from '@pacs-ai/extension-core/src/api/chatStream';
import { readTurn } from '../utils/storedChat';
import { within } from '../utils/turnScope';

const LOOK_AGAIN_MS = 3000;

/**
 * Whether a question asked in another tab is being answered in this thread. Looked at when
 * the user comes back to this tab, then until it has ended. An idle tab asks for nothing.
 */
export function useRunningElsewhere(threadId: string | null, idle: boolean): boolean {
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!threadId || !idle || !chatStreamingEnabled()) {
      return undefined;
    }
    const abort = new AbortController();
    const { signal } = abort;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let looking = false;
    const look = async () => {
      if (looking || document.visibilityState === 'hidden') {
        return;
      }
      looking = true;
      clearTimeout(timer);
      const turn = await within(() => readTurn(threadId), null, { signal });
      looking = false;
      if (signal.aborted) {
        return;
      }
      setRunning(!!turn?.active);
      if (turn?.active) {
        timer = setTimeout(look, LOOK_AGAIN_MS);
      }
    };
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => {
      abort.abort();
      clearTimeout(timer);
      window.removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
      setRunning(false);
    };
  }, [threadId, idle]);

  return running;
}
