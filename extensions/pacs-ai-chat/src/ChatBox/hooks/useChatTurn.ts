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

/**
 * The steps of a turn that has just ended, whose answer was read in the stored chat. For a
 * few seconds the server still has them all; it does not say of which turn, so they must
 * begin like the ones seen here. Otherwise those are shown if they had all ended.
 */
async function stepsOf(
  scope: TurnScope,
  seen: ChatActivity | null
): Promise<ChatActivity | undefined> {
  const first = seen?.steps[0];
  if (!first) {
    return undefined;
  }
  const last = await within(() => readTurn(scope.threadId), null, scope);
  const all = last && !last.active ? toActivity(last) : undefined;
  const [step] = all?.steps ?? [];
  if (first.started_at && step?.key === first.key && step.started_at === first.started_at) {
    return all;
  }
  return seen.steps.some(step => step.status === 'running') ? undefined : seen;
}

/** Shows the turn of the chat on screen (utils/runTurn.ts) and what it ends with. */
export function useChatTurn(
  // The steps on screen.
  shownSteps: React.MutableRefObject<ChatActivity | null>,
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
      setProgress(null); // those of another turn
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
      const seen = shownSteps.current;
      const none = (noAnswer: UnansweredTurn): SendMessageResponse => ({
        content: '',
        role: 'assistant',
        thread_id: threadId,
        noAnswer: { ...noAnswer, questionId: end.questionId },
      });
      // The turn is over and has no answer: by Stop here, or cut short elsewhere.
      const cut = (text = 'AnswerNotReceived') => {
        forgetTurn(threadId, turnId);
        return none({ text, cut: true, stopped: text === 'AnswerStopped' });
      };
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
      const stopped = end.state === 'stopped';
      const answerIn = (chat: RestoredChat | null) =>
        chat?.messages.find(message => message.id === end.messageId) ??
        answerTo(chat?.messages ?? [], end.questionId);
      if (end.elsewhere) {
        // A restart of the server is no stop: the question can be asked again.
        // While it restarts, the chat cannot be read either.
        let chat: RestoredChat | null = null;
        for (let attempt = 0; scope.current(); attempt++) {
          chat = await within(() => readStoredChat(threadId), null, scope);
          if (chat || attempt >= STORED_READ_DELAYS_MS.length) {
            break;
          }
          await sleep(STORED_READ_DELAYS_MS[attempt], scope);
        }
        const stopKnown = !!chat && !isInterrupted(answerIn(chat)?.text ?? '');
        return cut(stopKnown ? end.shown?.text : 'AnswerNotReceived');
      }
      if (end.cancelled || (stopped && !end.messageId)) {
        return cut(end.shown?.text);
      }
      if (end.response) {
        forgetTurn(threadId, turnId);
        // Here `message_id` is the stored answer; the gateway calls it `assistant_message_id`.
        const { assistant_message_id: id, message_id: storedId } = end.response;
        const answer = toSendMessageResponse({
          ...end.response,
          assistant_message_id: id ?? storedId ?? end.messageId,
        });
        return answer.content.trim() ? answer : none({ text: 'ChatErrorService' });
      }
      // The answer is in the stored conversation. A stopped turn may have none there, or
      // one that was complete before the stop.
      let chat: RestoredChat | null = null;
      for (let attempt = 0; scope.current(); attempt++) {
        chat = await within(() => readStoredChat(threadId), null, scope);
        const answer = answerIn(chat);
        if (answer?.stopped && !isInterrupted(answer.text)) {
          return cut('AnswerStopped');
        }
        if (answer && !isInterrupted(answer.text)) {
          forgetTurn(threadId, turnId);
          if (!answer.text) {
            return none({ text: 'ChatErrorService' });
          }
          return {
            ...(answer.status === 'error' ? { status: 'error' } : {}),
            content: answer.text,
            role: 'assistant',
            thread_id: threadId,
            response_id: answer.id,
            assistant_message_id: answer.id,
            completed_at: answer.timestamp.toISOString(),
            citations: answer.citations,
            activity: answer.activity || (await stepsOf(scope, seen)),
            response_language: answer.responseLanguage,
            response_language_source: answer.responseLanguageSource,
          };
        }
        if (answer || (chat && stopped) || attempt >= STORED_READ_DELAYS_MS.length) {
          break;
        }
        await sleep(STORED_READ_DELAYS_MS[attempt], scope);
      }
      if (!scope.current() || (!chat && !stopped)) {
        // Found again when the chat is opened.
        return none({ text: 'AnswerUnknown', turnId, mayBeStored: true });
      }
      return cut(end.shown?.text);
    },
    [shownSteps]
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
      for (let idle = 0; scope.current(); ) {
        const turn = await within(() => readTurn(threadId), null, scope);
        if (!scope.current() || Date.now() > scope.deadline) {
          break;
        }
        if (turn?.active) {
          idle = 0;
          setProgress(toActivity(turn) ?? null);
        } else {
          chat = (await within(() => readStoredChat(threadId), null, scope)) || chat;
          if (chat && chat.messages[chat.messages.length - 1]?.sender !== 'user') {
            break;
          }
          idle += 1; // not stored yet, or never answered
          if (idle === BUSY_IDLE_LOOKS) {
            break;
          }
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
