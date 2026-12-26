import { useEffect, useRef, useState } from 'react';
import { chatStreamingEnabled } from '@pacs-ai/extension-core/src/api/chatStream';
import { readStoredChat, readTurn } from '../utils/storedChat';
import type { RestoredChat } from '../utils/storedChat';
import { sleep, within } from '../utils/turnScope';
import { STORED_READ_DELAYS_MS } from './useChatTurn';

const LOOK_AGAIN_MS = 3000;

/**
 * Whether a question asked in another tab is being answered in this thread. Looked at when
 * the user comes back to this tab, then until it has ended; the stored chat, which has its
 * answer, then goes to `onEnd`. An idle tab asks for nothing.
 */
export function useRunningElsewhere(
  threadId: string | null,
  idle: boolean,
  onEnd?: (chat: RestoredChat) => void
): boolean {
  const [running, setRunning] = useState(false);
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  useEffect(() => {
    if (!threadId || !idle || !chatStreamingEnabled()) {
      return undefined;
    }
    const abort = new AbortController();
    const { signal } = abort;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let looking = false;
    let seen = false;
    const look = async () => {
      if (looking || document.visibilityState === 'hidden') {
        return;
      }
      looking = true;
      clearTimeout(timer);
      const turn = await within(() => readTurn(threadId), null, { signal });
      let chat: RestoredChat | null = null;
      if (turn && !turn.active && seen) {
        for (let attempt = 0; !chat && !signal.aborted; attempt++) {
          chat = await within(() => readStoredChat(threadId), null, { signal });
          if (chat || attempt >= STORED_READ_DELAYS_MS.length) {
            break;
          }
          await sleep(STORED_READ_DELAYS_MS[attempt], { signal });
        }
      }
      looking = false;
      if (signal.aborted) {
        return;
      }
      if (chat) {
        onEndRef.current?.(chat);
      }
      // A failed look tells nothing: the next one still shows what has ended.
      seen = turn ? turn.active : seen;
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
