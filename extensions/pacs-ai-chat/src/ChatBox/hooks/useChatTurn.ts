import { useCallback, useEffect, useRef, useState } from 'react';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import type {
  ChatTurnFailure,
  ChatTurnState,
  MessageResponse,
  StartChatTurnRequest,
} from '@pacs-ai/extension-core/src/api/orchestratorDTO';
import type { ChatActivity } from '../types';
import { toActivity, toSendMessageResponse } from '../utils/chatAnswer';
import type { SendMessageResponse, UnansweredTurn } from '../utils/chatAnswer';
import { answerTo } from '../utils/chatHistory';
import { followTurn } from '../utils/followTurn';
import type { TurnEnd } from '../utils/followTurn';
import { forgetTurn, rememberTurn } from '../utils/pendingTurn';
import { isInterrupted } from '../utils/questionCard';
import { readStoredChat, readTurn } from '../utils/storedChat';
import type { RestoredChat } from '../utils/storedChat';

/** The turn this chat box follows. */
export interface OwnTurn {
  threadId: string;
  turnId: string;
  signal: AbortSignal;
}

/** What came of sending a question as a turn. */
export type SentTurn =
  // Received: it runs, or has ended. False: no answer of the server, which may have it.
  | { received: boolean }
  // An older server answered the question itself.
  | { answer: MessageResponse }
  // Refused, another question of the conversation is being answered (null: sent without an id).
  | { busyWith: string | null };

// A question normally gets its 202 at once. Later, an older server is writing the answer
// itself (its steps are polled), or the request hangs (the turn is looked up).
export const SLOW_START_MS = 3000;
export const START_PROBE_MS = 20_000;
// The answer is stored when its turn ends; reads that fail are tried again.
export const STORED_READ_DELAYS_MS = [1000, 2000, 4000];
export const BUSY_POLL_MS = 3000;
// Longer than a turn can last.
export const BUSY_WAIT_MAX_MS = 9 * 60 * 1000;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>(resolve => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const over = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', over);
      resolve();
    };
    const timer = setTimeout(over, ms);
    signal.addEventListener('abort', over);
  });

/** Without a status, or with one of these, the server may have received the question. */
const mayBeReceived = (status?: number) => status === undefined || status === 408 || status >= 500;

const isTurnState = (data: unknown): data is ChatTurnState =>
  !!(data as ChatTurnState | undefined)?.turn_id;

/** Text for a question the server refused, or whose turn failed. */
export function turnErrorText(status?: number): string {
  switch (status) {
    case 400:
    case 413:
    case 422:
      return 'ChatErrorInvalid';
    case 401:
      return 'ChatErrorSignedOut';
    case 403:
    case 404:
      return 'ChatErrorConversation';
    case 429:
      return 'ChatErrorTooMany';
    case 503:
      return 'AnswerNotReceived';
    default:
      return 'ChatErrorService';
  }
}

function storedAnswer(chat: RestoredChat | null, end: { messageId?: string; questionId?: string }) {
  const messages = chat?.messages ?? [];
  return (
    messages.find(message => message.id === end.messageId) ?? answerTo(messages, end.questionId)
  );
}

export function useChatTurn(
  setProgress: (progress: ChatActivity | null) => void,
  startPolling: (threadId: string) => void,
  stopPolling: () => void
) {
  // What the thinking indicator says instead of "Thinking" (ChatBox translation key).
  const [notice, setNotice] = useState<string | null>(null);
  // The turn runs and can be stopped.
  const [canStop, setCanStop] = useState(false);
  const active = useRef<{ own: OwnTurn; abort: AbortController; stopped: boolean } | null>(null);

  /** Stops following. The turn goes on in the server. */
  const leave = useCallback(() => {
    if (active.current) {
      active.current.abort.abort();
      active.current = null;
      setNotice(null);
      setCanStop(false);
    }
  }, []);
  useEffect(() => leave, [leave]);

  const begin = useCallback(
    (threadId: string, turnId: string): OwnTurn => {
      leave();
      const abort = new AbortController();
      const own = { threadId, turnId, signal: abort.signal };
      active.current = { own, abort, stopped: false };
      return own;
    },
    [leave]
  );

  const send = useCallback(
    (own: OwnTurn, request: Omit<StartChatTurnRequest, 'turnId'>): Promise<SentTurn> =>
      new Promise((resolve, reject) => {
        const { threadId, turnId, signal } = own;
        rememberTurn(threadId, { turnId });
        const over = () => {
          clearTimeout(slow);
          clearInterval(probe);
          signal.removeEventListener('abort', left);
        };
        const finish = (sent: SentTurn) => {
          over();
          resolve(sent);
        };
        const left = () => finish({ received: false });
        const slow = setTimeout(() => startPolling(threadId), SLOW_START_MS);
        const probe = setInterval(() => {
          orchestratorRepository.GetChatTurn({ threadId, turnId }).then(
            ({ data }) => {
              if (data?.status && data.status !== 'unknown') {
                finish({ received: true });
              }
            },
            () => undefined
          );
        }, START_PROBE_MS);
        signal.addEventListener('abort', left);
        orchestratorRepository.StartChatTurn({ ...request, turnId }).then(
          ({ success, data }) => {
            if (isTurnState(data)) {
              if (!signal.aborted) {
                rememberTurn(threadId, { turnId, questionId: data.user_message_id });
              }
              finish({ received: true });
            } else {
              finish(success && data ? { answer: data } : { received: false });
            }
          },
          (failure: ChatTurnFailure) => {
            if (failure?.code === 'turn_running') {
              finish({ busyWith: failure.runningTurnId ?? null });
            } else if (mayBeReceived(failure?.status)) {
              finish({ received: false });
            } else {
              over();
              reject(failure);
            }
          }
        );
      }),
    [startPolling]
  );

  /** Follows the turn of a question of this chat box to its end. */
  const follow = useCallback(
    (
      own: OwnTurn,
      options: { received: boolean; patient?: boolean; onQuestion?: (id?: string) => void }
    ): Promise<TurnEnd> => {
      let known = options.received;
      stopPolling();
      setNotice(known || options.patient ? null : 'ConnectionChecking');
      setCanStop(known);
      return followTurn({
        threadId: own.threadId,
        turnId: own.turnId,
        signal: own.signal,
        accepted: known,
        patient: options.patient,
        onAccepted: questionId => {
          known = true;
          setCanStop(true);
          setNotice(null);
          rememberTurn(own.threadId, { turnId: own.turnId, questionId });
          options.onQuestion?.(questionId);
        },
        onActivity: activity => setProgress(toActivity(activity) ?? null),
        onConnection: lost =>
          setNotice(lost ? (known ? 'ConnectionLost' : 'ConnectionChecking') : null),
        onPolling: () => startPolling(own.threadId),
      });
    },
    [setProgress, startPolling, stopPolling]
  );

  /** What the chat box shows for the end of a turn: its answer, or why there is none. */
  const outcome = useCallback(async (own: OwnTurn, end: TurnEnd): Promise<SendMessageResponse> => {
    const { threadId, turnId, signal } = own;
    const none = (noAnswer: UnansweredTurn): SendMessageResponse => ({
      content: '',
      role: 'assistant',
      thread_id: threadId,
      noAnswer,
    });
    switch (end.kind) {
      case 'answer': {
        forgetTurn(threadId, turnId);
        // Here `message_id` is the stored answer; the gateway calls it `assistant_message_id`.
        const answer = toSendMessageResponse({
          ...end.response,
          assistant_message_id: end.response.assistant_message_id ?? end.response.message_id,
        });
        return answer.content.trim() ? answer : none({ text: 'ChatErrorService' });
      }
      case 'stored': {
        const stopped = active.current?.own === own && active.current.stopped;
        if (stopped && end.cancelled) {
          forgetTurn(threadId, turnId);
          return none({ text: 'AnswerStopped', stopped });
        }
        for (let attempt = 0; !signal.aborted; attempt++) {
          const answer = storedAnswer(await readStoredChat(threadId), end);
          if (answer && !signal.aborted) {
            forgetTurn(threadId, turnId);
            if (end.cancelled || isInterrupted(answer.text)) {
              // Cut short: by Stop here, or by another tab or a restart of the server.
              return none(
                stopped ? { text: 'AnswerStopped', stopped } : { text: 'AnswerNotReceived' }
              );
            }
            return {
              content: answer.text,
              role: 'assistant',
              thread_id: threadId,
              response_id: answer.id,
              assistant_message_id: answer.id,
              completed_at: answer.timestamp.toISOString(),
              citations: answer.citations,
            };
          }
          if (attempt >= STORED_READ_DELAYS_MS.length) {
            break;
          }
          await sleep(STORED_READ_DELAYS_MS[attempt], signal);
        }
        return none({ text: 'AnswerUnknown', turnId, mayBeStored: true });
      }
      case 'error':
        forgetTurn(threadId, turnId);
        return none({ text: turnErrorText(end.error.status) });
      case 'unknown':
        forgetTurn(threadId, turnId);
        return none({ text: 'MessageNotStored', turnId });
      case 'unavailable':
        forgetTurn(threadId, turnId);
        return none({
          text: end.caseEnded ? 'ChatErrorCaseEnded' : 'ChatErrorConversation',
          final: true,
        });
      case 'signedOut':
        return none({ text: 'ChatErrorSignedOut', turnId, mayBeStored: true });
      default:
        return none({ text: 'AnswerUnknown', turnId, mayBeStored: true });
    }
  }, []);

  /**
   * Waits for the end of the question that is being answered instead of this one, and gives
   * the stored chat, where it is in its real place. This one was not stored.
   */
  const waitForOther = useCallback(
    async (own: OwnTurn, runningTurnId: string | null): Promise<RestoredChat | null> => {
      const { threadId, turnId, signal } = own;
      forgetTurn(threadId, turnId);
      stopPolling();
      setNotice('OtherQuestionRunning');
      if (runningTurnId) {
        await followTurn({
          threadId,
          turnId: runningTurnId,
          signal,
          accepted: true,
          onActivity: activity => setProgress(toActivity(activity) ?? null),
          onConnection: lost => setNotice(lost ? 'ConnectionLost' : 'OtherQuestionRunning'),
          onPolling: () => startPolling(threadId),
        });
        stopPolling();
      }
      let chat: RestoredChat | null = null;
      let idle = 0;
      const since = Date.now();
      while (!signal.aborted && idle < 3 && Date.now() - since < BUSY_WAIT_MAX_MS) {
        const turn = await readTurn(threadId);
        if (signal.aborted) {
          break;
        }
        if (turn?.active) {
          idle = 0;
          setProgress(toActivity(turn) ?? null);
        } else {
          chat = (await readStoredChat(threadId)) || chat;
          if (chat && chat.messages[chat.messages.length - 1]?.sender !== 'user') {
            break;
          }
          // Not stored yet, or never answered; without the state of the turn, it may still run.
          idle += turn ? 1 : 0;
        }
        await sleep(BUSY_POLL_MS, signal);
      }
      return chat;
    },
    [setProgress, startPolling, stopPolling]
  );

  /** The turn is over for this chat box. */
  const finish = useCallback(
    (own: OwnTurn) => {
      if (active.current?.own === own) {
        leave();
        stopPolling();
        setProgress(null);
      }
    },
    [leave, setProgress, stopPolling]
  );

  const stopTurn = useCallback(async () => {
    const turn = active.current;
    if (!turn) {
      return;
    }
    const { threadId, turnId } = turn.own;
    turn.stopped = true;
    setCanStop(false);
    try {
      // Its end comes like any other.
      await orchestratorRepository.CancelChatTurn({ threadId, turnId });
    } catch (_failure) {
      if (active.current === turn) {
        turn.stopped = false;
        setCanStop(true);
        setNotice('StopFailed');
      }
    }
  }, []);

  return { begin, send, follow, outcome, waitForOther, finish, leave, notice, canStop, stopTurn };
}
