import { useCallback, useEffect, useRef, useState } from 'react';
import { chatStreamingEnabled } from '@pacs-ai/extension-core/src/api/chatStream';
import { readStoredChat, readTurn } from '../utils/storedChat';
import type { RestoredChat } from '../utils/storedChat';
import { sleep, TURN_DEADLINE_MS, within } from '../utils/turnScope';
import { STORED_READ_DELAYS_MS } from './useChatTurn';

const LOOK_AGAIN_MS = 3000;

/**
 * Whether a question asked in another tab is being answered in this thread. Looked at when
 * the user comes back to this tab, then until it has ended; the stored chat, which has its
 * answer, then goes to `onEnd`. An idle tab asks for nothing.
 *
 * `leave` is called when the chat on screen changes or a question is sent: nothing of the
 * thread looked at arrives after it, even before React has drawn the change.
 */
export function useRunningElsewhere(
  threadId: string | null,
  idle: boolean,
  onEnd?: (chat: RestoredChat) => void
): { running: boolean; leave: () => void } {
  const [running, setRunning] = useState(false);
  const current = useRef<AbortController | null>(null);
  const leave = useCallback(() => current.current?.abort(), []);
  // The thread whose running question was seen here, until its end has been shown.
  const seenIn = useRef<string | null>(null);
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  useEffect(() => {
    if (!threadId || !idle || !chatStreamingEnabled()) {
      return undefined;
    }
    const abort = new AbortController();
    const { signal } = abort;
    current.current = abort;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let looking = false;
    let deadline = 0;
    const look = async () => {
      if (looking || signal.aborted || document.visibilityState === 'hidden') {
        return;
      }
      looking = true;
      clearTimeout(timer);
      const turn = await within(() => readTurn(threadId), null, { signal });
      let chat: RestoredChat | null = null;
      if (turn && !turn.active && seenIn.current === threadId) {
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
      if (turn?.active) {
        seenIn.current = threadId;
      } else if (chat) {
        seenIn.current = null;
      }
      // A failed look tells nothing: the next one still shows what has ended.
      const again = seenIn.current === threadId && Date.now() < deadline;
      setRunning(again);
      if (again) {
        timer = setTimeout(look, LOOK_AGAIN_MS);
      }
      if (chat) {
        onEndRef.current?.(chat);
      }
    };
    const comeBack = () => {
      deadline = Date.now() + TURN_DEADLINE_MS;
      look();
    };
    if (seenIn.current === threadId) {
      comeBack(); // the look was left before the end was shown
    }
    window.addEventListener('focus', comeBack);
    document.addEventListener('visibilitychange', comeBack);
    return () => {
      abort.abort();
      clearTimeout(timer);
      window.removeEventListener('focus', comeBack);
      document.removeEventListener('visibilitychange', comeBack);
      setRunning(false);
    };
  }, [threadId, idle]);

  return { running, leave };
}
