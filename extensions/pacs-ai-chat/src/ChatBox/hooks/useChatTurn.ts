import { useCallback, useRef, useState } from 'react';
import type { StartChatTurnRequest } from '@pacs-ai/extension-core/src/api/orchestratorDTO';
import type { ChatActivity } from '../types';
import { toActivity, toSendMessageResponse } from '../utils/chatAnswer';
import type { SendMessageResponse, UnansweredTurn } from '../utils/chatAnswer';
import { answerTo } from '../utils/chatHistory';
import { forgetTurn, rememberTurn } from '../utils/pendingTurn';
import { isInterrupted } from '../utils/questionCard';
import { runTurn } from '../utils/runTurn';
import type { RunningTurn, TurnEnd, TurnView } from '../utils/runTurn';
import { readStoredChat, readTurn } from '../utils/storedChat';
import type { RestoredChat } from '../utils/storedChat';
import { sleep, within } from '../utils/turnScope';
import type { TurnScope } from '../utils/turnScope';

// The answer is stored when its turn ends; reads that fail are tried again.
export const STORED_READ_DELAYS_MS = [1000, 2000, 4000];
export const BUSY_POLL_MS = 3000;
// Looks at a conversation where nothing seems to be written, before the wait ends.
export const BUSY_IDLE_LOOKS = 3;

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
    case 409:
      return 'ChatErrorCaseEnded';
    case 429:
      return 'ChatErrorTooMany';
    case 503:
      return 'AnswerNotReceived';
    default:
      return 'ChatErrorService';
  }
}

export interface AskOptions {
  request?: Omit<StartChatTurnRequest, 'turnId'>;
  patient?: boolean;
  onQuestion?: (id?: string) => void;
}

/** Shows the turn of the chat on screen (utils/runTurn.ts) and what it ends with. */
export function useChatTurn(
  setProgress: (progress: ChatActivity | null) => void,
  startPolling: (threadId: string) => void,
  stopPolling: () => void
) {
  // What the thinking indicator says instead of "Thinking" (ChatBox translation key).
  const [notice, setNotice] = useState<string | null>(null);
  // The turn runs and can be stopped.
  const [canStop, setCanStop] = useState(false);
  const running = useRef<(RunningTurn & { scope: TurnScope; stopping: boolean }) | null>(null);

  /** The chat box shows no turn any more. */
  const clear = useCallback(() => {
    running.current = null;
    setNotice(null);
    setCanStop(false);
  }, []);

  /** Sends a question, or finds the turn of one sent before, and follows it to its end. */
  const follow = useCallback(
    async (scope: TurnScope, { request, patient, onQuestion }: AskOptions): Promise<TurnEnd> => {
      const { threadId, turnId } = scope;
      const whileCurrent =
        <A extends unknown[]>(action: (...args: A) => void) =>
        (...args: A) => {
          if (scope.current()) {
            action(...args);
          }
        };
      if (request) {
        rememberTurn(threadId, { turnId });
      }
      const turn = runTurn({
        scope,
        request,
        patient,
        onAccepted: whileCurrent((questionId?: string) => {
          rememberTurn(threadId, { turnId, questionId });
          onQuestion?.(questionId);
        }),
        onActivity: whileCurrent((activity: ChatActivity) => {
          stopPolling();
          setProgress(toActivity(activity) ?? null);
        }),
        onView: whileCurrent(({ state, accepted, lost }: TurnView) => {
          if (state === 'socket') {
            stopPolling();
          }
          setNotice(lost ? (accepted ? 'ConnectionLost' : 'ConnectionChecking') : null);
          setCanStop(accepted && !running.current?.stopping);
        }),
        onNoSteps: whileCurrent(() => startPolling(threadId)),
      });
      running.current = { ...turn, scope, stopping: false };
      const end = await turn.end;
      if (scope.current()) {
        clear();
        stopPolling();
      }
      return end;
    },
    [setProgress, startPolling, stopPolling, clear]
  );

  /** What the chat box shows for the end of a turn: its answer, or why there is none. */
  const outcome = useCallback(
    async (scope: TurnScope, end: TurnEnd): Promise<SendMessageResponse> => {
      const { threadId, turnId } = scope;
      const none = (noAnswer: UnansweredTurn): SendMessageResponse => ({
        content: '',
        role: 'assistant',
        thread_id: threadId,
        noAnswer: { ...noAnswer, questionId: end.questionId },
      });
      const stopped = end.state === 'stopped';
      if (end.state === 'left') {
        return none({ text: 'AnswerUnknown' });
      }
      if (end.state === 'failed' || end.state === 'unavailable') {
        const { text, again, open } = end.shown ?? { again: 'same' };
        if (!open) {
          forgetTurn(threadId, turnId);
        }
        return none({
          text: text ?? turnErrorText(end.error?.status),
          final: again === 'none',
          ...(again === 'same' && { turnId }),
          mayBeStored: open,
        });
      }
      if (end.response) {
        forgetTurn(threadId, turnId);
        // Here `message_id` is the stored answer; the gateway calls it `assistant_message_id`.
        const answer = toSendMessageResponse({
          ...end.response,
          assistant_message_id: end.response.assistant_message_id ?? end.response.message_id,
        });
        return answer.content.trim() ? answer : none({ text: 'ChatErrorService' });
      }
      // The answer is in the stored conversation. A stopped turn may have none there, or
      // one that was complete before the stop.
      const cut = stopped && (end.cancelled || !end.messageId);
      for (let attempt = 0; !cut && scope.current(); attempt++) {
        const chat = await within(readStoredChat(threadId), null, scope);
        const answer = chat
          ? (chat.messages.find(message => message.id === end.messageId) ??
            answerTo(chat.messages, end.questionId))
          : undefined;
        if (answer && !end.cancelled && !isInterrupted(answer.text)) {
          forgetTurn(threadId, turnId);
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
        if (answer || (chat && stopped)) {
          break;
        }
        if (attempt >= STORED_READ_DELAYS_MS.length) {
          if (stopped) {
            break;
          }
          return none({ text: 'AnswerUnknown', turnId, mayBeStored: true });
        }
        await sleep(STORED_READ_DELAYS_MS[attempt], scope);
      }
      forgetTurn(threadId, turnId);
      // Cut short: by Stop here, or by another tab or a restart of the server.
      return none(stopped ? { text: 'AnswerStopped', stopped } : { text: 'AnswerNotReceived' });
    },
    []
  );

  /**
   * Waits for the end of the question that is being answered instead of this one, and gives
   * the stored chat, where it is in its real place. This one was not stored.
   */
  const waitForOther = useCallback(
    async (scope: TurnScope, runningTurnId?: string): Promise<SendMessageResponse> => {
      const { threadId, turnId } = scope;
      const notSent = (noAnswer: UnansweredTurn, chat?: RestoredChat | null) => ({
        content: '',
        role: 'assistant',
        thread_id: threadId,
        ...(chat ? { storedChat: chat } : {}),
        noAnswer,
      });
      forgetTurn(threadId, turnId);
      stopPolling();
      setNotice('OtherQuestionRunning');
      if (runningTurnId) {
        const end = await runTurn({
          scope,
          turnId: runningTurnId,
          accepted: true,
          onActivity: activity => setProgress(toActivity(activity) ?? null),
          onView: ({ lost }) => setNotice(lost ? 'ConnectionLost' : 'OtherQuestionRunning'),
          onNoSteps: () => startPolling(threadId),
        }).end;
        if (!scope.current()) {
          return notSent({ text: 'MessageNotSentBusy' });
        }
        stopPolling();
        const { shown } = end;
        if (end.state === 'unavailable' || shown?.open) {
          // It says as much about this conversation. This question was not stored.
          const unknown = !shown?.text || shown.text === 'AnswerUnknown';
          return notSent({
            text: unknown ? 'MessageNotSentBusy' : shown.text,
            final: shown?.again === 'none',
            ...(shown?.again === 'same' && { turnId }),
          });
        }
      }
      let chat: RestoredChat | null = null;
      for (let idle = 0; scope.current() && idle < BUSY_IDLE_LOOKS; ) {
        const turn = await within(readTurn(threadId), null, scope);
        if (!scope.current() || Date.now() > scope.deadline) {
          break;
        }
        if (turn?.active) {
          idle = 0;
          setProgress(toActivity(turn) ?? null);
        } else {
          chat = (await within(readStoredChat(threadId), null, scope)) || chat;
          if (chat && chat.messages[chat.messages.length - 1]?.sender !== 'user') {
            break;
          }
          idle += 1; // not stored yet, or never answered
        }
        await sleep(BUSY_POLL_MS, scope);
      }
      return notSent({ text: 'MessageNotSentBusy', turnId }, chat);
    },
    [setProgress, startPolling, stopPolling]
  );

  const stopTurn = useCallback(async () => {
    const turn = running.current;
    if (!turn || turn.stopping) {
      return;
    }
    turn.stopping = true;
    setCanStop(false);
    try {
      await turn.stop();
    } catch (_failure) {
      if (running.current === turn) {
        turn.stopping = false;
        setCanStop(true);
        setNotice('StopFailed');
      }
    }
  }, []);

  return { follow, outcome, waitForOther, clear, notice, canStop, stopTurn };
}
