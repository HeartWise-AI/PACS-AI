import { useState, useCallback, useEffect, useRef } from 'react';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import { chatStreamingEnabled } from '@pacs-ai/extension-core/src/api/chatStream';
import type { ChatThreadSummary } from '@pacs-ai/extension-core/src/api/orchestratorDTO';
import type { ChatActivity, Message, ModalityData } from '../types';
import { chatResponseLanguage } from '@pacs-ai/extension-core/src/service/appLanguage';
import { toActivity, toSendMessageResponse } from '../utils/chatAnswer';
import type { SendMessageResponse } from '../utils/chatAnswer';
import { answerTo, historyToFeedback, historyToMessages } from '../utils/chatHistory';
import { lastQuestion, repliedElsewhere } from '../utils/questionCard';
import { questionSubject, relation, type Subject } from '../utils/turnSubject';
import type { QuestionAnswer } from '../utils/questionCard';
import { openStudyMetadata } from '../utils/getOpenStudyContext';
import type { OpenStudyContext } from '../utils/getOpenStudyContext';
import { forgetTurn, newTurnId, pendingTurn, rememberTurn } from '../utils/pendingTurn';
import { readStoredChat, readTurn } from '../utils/storedChat';
import type { RestoredChat } from '../utils/storedChat';
import { STORED_READ_DELAYS_MS, useChatTurn } from './useChatTurn';
import { useRunningElsewhere } from './useRunningElsewhere';
import { newTurnScope, sleep, within, withinTime } from '../utils/turnScope';
import type { TurnScope } from '../utils/turnScope';

export type { RestoredChat } from '../utils/storedChat';

// Creating a thread is retried with exponential backoff and jitter while the
// chat backend is down or restarting (5xx, 409, 429, network error): 1 s, 2 s,
// 4 s, 8 s ... capped at 30 s, at most THREAD_CREATE_MAX_ATTEMPTS requests.
// Then the chat shows "unavailable" with a Retry button. Before this, a failed
// creation was retried immediately and the viewer sent ~230 requests a minute
// to a restarting medical-agent.
export const THREAD_CREATE_MAX_ATTEMPTS = 5;
export const THREAD_RETRY_BASE_MS = 1000;
export const THREAD_RETRY_MAX_MS = 30000;
export const CHAT_UNAVAILABLE_MESSAGE = 'The chat is unavailable right now. Please retry.';

/** Delay before retry number `attempt` (0 = first retry): exponential, capped, 50-100 % jitter. */
export function threadRetryDelay(attempt: number, random: () => number = Math.random): number {
  const capped = Math.min(THREAD_RETRY_MAX_MS, THREAD_RETRY_BASE_MS * 2 ** Math.max(0, attempt));
  return Math.round(capped * (0.5 + 0.5 * random()));
}

function errorStatus(error: any): number | undefined {
  const status = error?.status ?? error?.response?.status;
  return typeof status === 'number' ? status : undefined;
}

/** Server errors, conflicts, rate limits and network errors are retried; other 4xx are not. */
export function isRetryableThreadError(error: any): boolean {
  const status = errorStatus(error);
  if (status === undefined) {
    return true; // no HTTP answer: network error, proxy restarting
  }
  return status >= 500 || status === 409 || status === 429;
}

/** Error code of the gateway when the thread is still writing its previous answer. */
export const CHAT_TURN_IN_PROGRESS = 'chat_turn_in_progress';

// The thread the user last created, opened or wrote in, per study: restored
// first when the chat box opens again, even when it has no message yet.
const LAST_THREAD_KEY = 'pacsAiChat.lastThread.';

export function rememberLastThread(studyInstanceUID: string | undefined, threadId: string) {
  if (!studyInstanceUID) {
    return;
  }
  try {
    window.localStorage.setItem(LAST_THREAD_KEY + studyInstanceUID, threadId);
  } catch {
    // Storage blocked: the latest thread of the study is restored instead.
  }
}

export function lastThreadOf(studyInstanceUID: string | undefined): string | null {
  if (!studyInstanceUID) {
    return null;
  }
  try {
    return window.localStorage.getItem(LAST_THREAD_KEY + studyInstanceUID);
  } catch {
    return null;
  }
}

/** Whether the chat backend is writing an answer in the thread; null when it cannot tell. */
async function turnRunning(threadId: string, scope: TurnScope): Promise<boolean | null> {
  const turn = await within(() => readTurn(threadId), null, scope);
  return turn && !!turn.active;
}

interface Refusal {
  // The last question of the chat waits for a reply.
  questionWaiting: boolean;
  storedChat: RestoredChat | null;
  // No answer is being written and the question looks answered, or may be another patient's: the
  // refusal was for an answer that has just ended, or the turn of the reply failed.
  unexplained: boolean;
  // The backend said that the question waits, or refused the message twice.
  confirmed?: boolean;
}

/** Why the backend refused a message: the gateway has one code for both reasons. */
async function explainRefusal(
  threadId: string,
  scope: TurnScope,
  about: Subject | null
): Promise<Refusal> {
  const running = await turnRunning(threadId, scope);
  if (running) {
    return { questionWaiting: false, storedChat: null, unexplained: false };
  }
  const storedChat = await within(() => readStoredChat(threadId), null, scope);
  const question = storedChat ? lastQuestion(storedChat.messages) : null;
  // Only the question of the message's own patient holds it back. When it is not known whose
  // the question is, a second refusal tells.
  const whose = question && relation(questionSubject(question.id), about);
  return {
    // The stored chat decides; when it cannot be read, the chat box uses the card it has.
    questionWaiting: storedChat ? !!question?.open && whose !== 'other' : true,
    storedChat,
    unexplained:
      running === false && !!question && !(question.open && question.sure && whose === 'same'),
  };
}

/** The reason of a refusal: of a turn, in the body of the gateway, or in that of the chat service. */
const refusalCode = (failure: any): string | undefined =>
  failure?.code ?? failure?.data?.code ?? failure?.detail?.code;

/** Sends a message. A refusal (409) is thrown with its reason, see Refusal. */
async function postMessage<T>(
  threadId: string,
  send: () => Promise<T>,
  scope: TurnScope,
  about: Subject | null
) {
  const { current } = scope;
  const attempt = () =>
    send().then(
      response => ({ response, refused: null }),
      failure => {
        const code = refusalCode(failure);
        if (failure?.errorCode === CHAT_TURN_IN_PROGRESS || code === 'question_pending') {
          return {
            response: null,
            refused: { ...failure, errorCode: CHAT_TURN_IN_PROGRESS, code },
          };
        }
        throw failure;
      }
    );
  const first = await attempt();
  if (!first.refused || !current()) {
    return first.response;
  }
  const refusal = await explainRefusal(threadId, scope, about);
  if (first.refused.code === 'question_pending') {
    throw { ...first.refused, ...refusal, questionWaiting: true, confirmed: true };
  }
  if (!refusal.unexplained || !current()) {
    const questionWaiting = refusal.questionWaiting && !first.refused.code;
    throw { ...first.refused, ...refusal, questionWaiting };
  }
  // Nothing was stored for a refused message, so it is sent once more. Refused
  // again with no answer being written: the backend still waits for the reply.
  const second = await attempt();
  if (!second.refused) {
    return second.response;
  }
  const { code } = second.refused;
  const waiting = code
    ? code === 'question_pending'
    : (await turnRunning(threadId, scope)) === false;
  throw { ...second.refused, ...refusal, questionWaiting: waiting, confirmed: waiting };
}

/** For a message whose chat was left: its answer is in its own thread. */
const superseded = (threadId: string): SendMessageResponse => ({
  content: '',
  role: 'assistant',
  thread_id: threadId,
  superseded: true,
});

// A restored chat whose last message has no answer: its turn may still run in the chat
// backend (page reloaded meanwhile). GET .../chat/progress tells, and says "done" for 15 s
// after the turn, which ends shortly before its answer is stored: the stored chat is then
// read a few times.
export const ANSWER_READ_DELAYS_MS = [1000, 2000, 3000, 4000, 5000];
// "idle" from the start: no turn ran lately (an old question, or the backend restarted).
export const ANSWER_IDLE_DELAYS_MS = [2000];
// Without a turn state, or while the stored chat cannot be read: tried again, the last
// delay repeated, for as long as a turn may last (cardio-agent CHAT_TURN_TIMEOUT_SECONDS,
// 480 s) and a minute more.
export const ANSWER_BLIND_DELAYS_MS = [3000, 6000, 12000, 24000, 45000];
export const ANSWER_BLIND_MAX_MS = 9 * 60 * 1000;
// The chat backend forgets a turn 15 minutes after it started.
export const ANSWER_WAIT_MAX_MS = 15 * 60 * 1000;

/** Delay between two looks at a running turn: every second at first, then less often. */
export function turnPollDelay(waitedMs: number): number {
  if (waitedMs < 30_000) {
    return PROGRESS_POLL_INTERVAL_MS;
  }
  return waitedMs < 120_000 ? 2000 : 5000;
}

/** The last question of a restored chat, stored without an answer. */
export interface UnansweredQuestion {
  threadId: string;
  question: Message;
  // waiting: followed until its answer is stored; checking: looked up once more before it is
  // sent again; expired: no answer came, "Try again" is offered.
  phase: 'waiting' | 'checking' | 'expired';
  // The stored chat could not be read: whether the answer came is not known.
  unreadable?: boolean;
}

/** A turn of this tab found again when its thread was restored. */
interface ResumedTurn {
  threadId: string;
  turnId: string;
  // Not known when the page was reloaded before the server had the question.
  questionId?: string;
  messages: Message[];
}

// Earlier threads listed for the open study.
export const CHAT_HISTORY_LIMIT = 20;

// Live progress is polled about once a second while a message is in flight.
export const PROGRESS_POLL_INTERVAL_MS = 1000;
// Consecutive failed polls after which polling stops for the current message.
const PROGRESS_MAX_FAILURES = 3;

interface UseChatBoxReturn {
  threadId: string | null;
  isLoading: boolean;
  isProcessing: boolean;
  errorDetails: string;
  thinkingMessageId: string | null;
  // Steps so far of the message in flight; null when none is known (no request,
  // older backend, or the progress endpoint failing): show the plain indicator.
  progress: ChatActivity | null;
  threadCreationPending: boolean;
  // Thread creation failed for good (retries exhausted or a non-retryable
  // error): the chat shows the error with a Retry button and sends nothing.
  threadUnavailable: boolean;
  createThread: () => Promise<void>;
  sendMessage: (
    threadId: string,
    message: string,
    selectedSeries: string[],
    studyContext?: Record<string, string>,
    // Only for a reply made on a question card, with the messages shown in the chat box.
    questionAnswer?: QuestionAnswer,
    shown?: Message[],
    // Only for a question sent again whose turn the server may have.
    turnId?: string,
    // The exam the message is about, to tell why it was refused.
    about?: Subject | null
  ) => Promise<SendMessageResponse>;
  uploadDicomPayload: (
    threadId: string,
    studyInstanceUID: string,
    seriesInstanceUIDs: string[],
    selectedModalities: Record<string, ModalityData>
  ) => Promise<any>;
  setErrorDetails: (error: string) => void;
  handleRetryThreadCreation: () => void;
  resetThread: () => void;
  // The signed-in user's earlier threads about the open study, latest first.
  threads: ChatThreadSummary[];
  // True while a stored thread is being opened.
  historyLoading: boolean;
  // True while the list of earlier threads is being loaded.
  threadsLoading: boolean;
  // Reload the list of earlier threads.
  refreshThreads: () => Promise<ChatThreadSummary[] | null>;
  // Open a stored thread and continue it; resolves false when it could not be loaded.
  openThread: (threadId: string) => Promise<boolean>;
  // The question of the restored chat that has no answer yet, null when there is none.
  unanswered: UnansweredQuestion | null;
  // "Try again" on that question: true when it must be sent again, false when its
  // answer has come meanwhile, is still being written, or cannot be looked up.
  retryUnanswered: () => Promise<boolean>;
  // A question sent before a reload, or before another chat was opened, is being followed.
  resuming: boolean;
  // The message in flight, null when there is none. Set as soon as it is sent.
  turnInFlight: () => TurnScope | null;
  // Questions sent as turns (chat.streaming), see useChatTurn.
  turnNotice: string | null;
  // A question of another tab is being answered in this chat.
  runningElsewhere: boolean;
  canStop: boolean;
  stopTurn: () => void;
}

/**
 * Attach the viewer's open study to a new thread: its StudyInstanceUID goes in the
 * thread metadata, and a DICOM payload is uploaded so agents that only read
 * /dicom payloads also see it. Best effort: a failed upload never blocks chat.
 */
async function attachOpenStudy(threadId: string, openStudy: OpenStudyContext | null) {
  if (!openStudy || openStudy.seriesInstanceUIDs.length === 0) {
    return;
  }
  try {
    await orchestratorRepository.UploadDicomPayload({
      threadId,
      studyInstanceUID: openStudy.studyInstanceUID,
      seriesInstanceUIDs: openStudy.seriesInstanceUIDs,
      additionalMetadata: {
        modality: openStudy.modality || undefined,
        seriesCount: openStudy.seriesInstanceUIDs.length,
        source: 'viewer-open-study',
      },
    });
  } catch (error) {
    console.warn('Could not attach the open study to the chat thread:', (error as any)?.status);
  }
}

export function useChatBox(
  isOpen: boolean,
  messagesLength: number,
  getOpenStudy?: () => OpenStudyContext | null,
  // Without it the chat box never restores a stored thread (always a new one).
  onRestore?: (restored: RestoredChat) => void,
  // The answer to an unanswered question of the restored chat has been stored.
  onAnswer?: (question: Message, answer: Message) => void,
  // The turn of an earlier question has ended. The question is null when it is not stored.
  // `chat` is then the stored chat, when it has to be shown first.
  onTurnEnd?: (
    question: Message | null,
    end: SendMessageResponse,
    threadId: string,
    chat?: RestoredChat | null
  ) => void,
  // A question asked in another tab has been answered: the stored chat.
  onOtherTab?: (chat: RestoredChat) => void
): UseChatBoxReturn {
  const [threadId, setThreadId] = useState<string | null>(null);
  const [threadCreationPending, setThreadCreationPending] = useState(false);
  const [threadUnavailable, setThreadUnavailable] = useState(false);
  // Failed thread creations in a row, and the timer of the next retry.
  const threadAttempts = useRef(0);
  const threadRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearThreadRetry = useCallback(() => {
    if (threadRetryTimer.current !== null) {
      clearTimeout(threadRetryTimer.current);
      threadRetryTimer.current = null;
    }
  }, []);
  const [isLoading, setIsLoading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorDetails, setErrorDetails] = useState<string>('');
  const [thinkingMessageId, setThinkingMessageId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ChatActivity | null>(null);
  const progressRef = useRef(progress);
  progressRef.current = progress;
  const progressTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  // Set once the backend answers that it has no progress endpoint.
  const progressUnsupported = useRef(false);
  const isMounted = useRef(true);
  const [threads, setThreads] = useState<ChatThreadSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  // The latest stored thread is restored once per mount; "New chat" then starts fresh.
  const restoreTried = useRef(false);
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;
  // Bumped by every chat action (restore, open, New chat): late results of older ones are ignored.
  const chatSeq = useRef(0);
  const listSeq = useRef(0);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const threadIdRef = useRef<string | null>(null);
  const [unanswered, setUnanswered] = useState<UnansweredQuestion | null>(null);
  const unansweredRef = useRef(unanswered);
  unansweredRef.current = unanswered;
  const onAnswerRef = useRef(onAnswer);
  onAnswerRef.current = onAnswer;
  const onTurnEndRef = useRef(onTurnEnd);
  onTurnEndRef.current = onTurnEnd;
  const [resumed, setResumed] = useState<ResumedTurn | null>(null);
  // The latest message sent or followed. Replaced by the next one and cancelled by every chat
  // change (New chat, a thread opened): from then on its answer updates nothing here.
  const latestTurn = useRef<{ scope: TurnScope; cancel: () => void; over: boolean } | null>(null);

  const stopProgressPolling = useCallback(() => {
    if (progressTimer.current !== null) {
      clearInterval(progressTimer.current);
      progressTimer.current = null;
    }
  }, []);

  const startProgressPolling = useCallback(
    (currentThreadId: string) => {
      stopProgressPolling();
      if (
        progressUnsupported.current ||
        typeof orchestratorRepository.GetChatProgress !== 'function'
      ) {
        return;
      }
      let failures = 0;
      let pollInFlight = false;
      const timer = setInterval(async () => {
        if (pollInFlight) {
          return;
        }
        pollInFlight = true;
        try {
          const response = await orchestratorRepository.GetChatProgress({
            threadId: currentThreadId,
          });
          if (progressTimer.current !== timer || !isMounted.current) {
            return; // the message completed (or the chat closed) meanwhile
          }
          failures = 0;
          const activity =
            response?.success && response.data?.active ? toActivity(response.data) : undefined;
          if (activity) {
            setProgress(activity);
          }
        } catch (error: any) {
          if (progressTimer.current !== timer) {
            return;
          }
          failures += 1;
          const unsupported =
            error?.status === 404 ||
            error?.status === 405 ||
            error?.errorCode === 'chat_progress_unsupported';
          if (unsupported) {
            progressUnsupported.current = true;
          }
          if (unsupported || failures >= PROGRESS_MAX_FAILURES) {
            // Fall back silently to the plain thinking indicator.
            stopProgressPolling();
            if (isMounted.current) {
              setProgress(null);
            }
          }
        } finally {
          pollInFlight = false;
        }
      }, PROGRESS_POLL_INTERVAL_MS);
      progressTimer.current = timer;
    },
    [stopProgressPolling]
  );

  const turns = useChatTurn(progressRef, setProgress, startProgressPolling, stopProgressPolling);
  const { running: runningElsewhere, leave: leaveElsewhere } = useRunningElsewhere(
    threadId,
    isOpen && !isProcessing && !resumed && !unanswered && !historyLoading,
    chat => {
      onOtherTab?.(chat);
      const last = chat.messages[chat.messages.length - 1];
      if (threadId && last?.sender === 'user') {
        // Its answer is stored shortly after the turn, or never was.
        setUnanswered({ threadId, question: last, phase: 'waiting' });
      }
    }
  );
  const { follow: followTurn, outcome: turnOutcome, waitForOther, clear: clearTurn } = turns;

  const enterTurn = useCallback(
    (turnThreadId: string, turnId: string): TurnScope => {
      leaveElsewhere();
      latestTurn.current?.cancel();
      const { scope, cancel } = newTurnScope(turnThreadId, turnId);
      latestTurn.current = { scope, cancel, over: false };
      return scope;
    },
    [leaveElsewhere]
  );

  /** The message is over; the chat box is free for the next one. */
  const endTurn = useCallback(
    (scope: TurnScope) => {
      if (latestTurn.current?.scope === scope && scope.current()) {
        latestTurn.current.over = true;
        clearTurn();
        stopProgressPolling();
        setProgress(null);
      }
    },
    [clearTurn, stopProgressPolling]
  );

  // The message in flight (if any) no longer belongs to the chat on screen: it
  // finishes into its own thread, and the input is free for the new chat.
  const releaseTurn = useCallback(() => {
    leaveElsewhere();
    latestTurn.current?.cancel();
    latestTurn.current = null;
    clearTurn();
    stopProgressPolling();
    setProgress(null);
    setIsProcessing(false);
    setIsLoading(false);
  }, [clearTurn, stopProgressPolling, leaveElsewhere]);

  // Stop polling when the chat unmounts.
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      latestTurn.current?.cancel();
      stopProgressPolling();
      clearThreadRetry();
    };
  }, [stopProgressPolling, clearThreadRetry]);

  // Creates a new thread, without the pending guard (the initializer sets it first).
  // A creation superseded by a newer chat action (New chat, a thread opened) is dropped.
  const startThread = useCallback(
    async (token: number) => {
      const current = () => isMounted.current && token === chatSeq.current;
      // A failed creation: retried later (the pending flag stays set until the
      // retry is due, so the initializer does not fire again at once), or, once
      // the attempts are used up or for a non-retryable error, the chat is shown
      // as unavailable until the user presses Retry.
      const failThread = (message: string, retryable: boolean) => {
        threadAttempts.current += 1;
        clearThreadRetry();
        if (retryable && threadAttempts.current < THREAD_CREATE_MAX_ATTEMPTS) {
          const delay = threadRetryDelay(threadAttempts.current - 1);
          console.log(
            `Chat thread creation failed (attempt ${threadAttempts.current}/${THREAD_CREATE_MAX_ATTEMPTS}), retrying in ${delay} ms`
          );
          setErrorDetails('');
          threadRetryTimer.current = setTimeout(() => {
            threadRetryTimer.current = null;
            if (current()) {
              setThreadCreationPending(false);
            }
          }, delay);
          return;
        }
        setThreadUnavailable(true);
        setErrorDetails(retryable ? `${CHAT_UNAVAILABLE_MESSAGE} (${message})` : message);
        setThreadCreationPending(false);
      };
      try {
        setThreadCreationPending(true);
        setIsLoading(true);
        setErrorDetails('');
        console.log('Creating thread...');

        const openStudy = getOpenStudy?.() ?? null;
        const metadata = openStudyMetadata(openStudy);
        const response = await orchestratorRepository.CreateThread(metadata ? { metadata } : {});

        if (!current()) {
          return;
        }
        if (response.success && response.data) {
          const newThreadId = response.data.thread_id;

          if (newThreadId) {
            console.log('Thread created');
            await attachOpenStudy(newThreadId, openStudy);
            if (!current()) {
              return;
            }
            threadAttempts.current = 0;
            setThreadUnavailable(false);
            setThreadId(newThreadId);
            rememberLastThread(openStudy?.studyInstanceUID, newThreadId);
            setErrorDetails('');
          } else {
            console.error('Thread ID not found in response');
            failThread('Thread ID not found in server response', false);
          }
        } else {
          console.error('Invalid response format');
          failThread(response.message || 'Invalid response format from server', false);
        }
      } catch (error: any) {
        console.error('Error creating thread:', (error as any)?.status);
        if (!current()) {
          return;
        }

        let errorMessage = 'Unknown error occurred while creating thread';
        if (error?.message) {
          errorMessage = error.message;
        } else if (error?.response?.data?.message) {
          errorMessage = error.response.data.message;
        } else if (error?.response?.data?.error) {
          errorMessage = error.response.data.error;
        } else if (error?.response?.statusText) {
          errorMessage = `HTTP Error: ${error.response.statusText}`;
        } else if (errorStatus(error) !== undefined) {
          errorMessage = `HTTP ${errorStatus(error)}`;
        }

        failThread(errorMessage, isRetryableThreadError(error));
      } finally {
        // Keep the spinner while a retry is scheduled.
        if (current() && threadRetryTimer.current === null) {
          setIsLoading(false);
        }
      }
    },
    [getOpenStudy, clearThreadRetry]
  );

  // Function to create a new thread
  const createThread = useCallback(async () => {
    if (threadCreationPending) return;
    await startThread(++chatSeq.current);
  }, [threadCreationPending, startThread]);

  // The signed-in user's earlier threads about the open study (none without a study).
  // Only the latest of overlapping refreshes updates the list.
  const refreshThreads = useCallback(async (): Promise<ChatThreadSummary[] | null> => {
    const studyInstanceUID = getOpenStudy?.()?.studyInstanceUID;
    if (!studyInstanceUID || typeof orchestratorRepository.ListChatThreads !== 'function') {
      return null;
    }
    const token = ++listSeq.current;
    setThreadsLoading(true);
    try {
      const response = await withinTime(() =>
        orchestratorRepository.ListChatThreads({ studyInstanceUID, limit: CHAT_HISTORY_LIMIT })
      );
      const list =
        response?.success && Array.isArray(response.data?.threads) ? response.data.threads : [];
      if (isMounted.current && token === listSeq.current) {
        setThreads(list);
      }
      return list;
    } catch (error) {
      // An older gateway or chat service: no history, chat works as before.
      console.warn('Could not load the earlier chats of this study.');
      return null;
    } finally {
      if (isMounted.current && token === listSeq.current) {
        setThreadsLoading(false);
      }
    }
  }, [getOpenStudy]);

  // Loads a stored thread and, unless a newer chat action (New chat, another
  // thread) superseded it meanwhile, replaces the chat box content with it.
  const loadThread = useCallback(
    async (storedThreadId: string, token: number): Promise<boolean> => {
      if (!onRestoreRef.current) {
        return false;
      }
      leaveElsewhere();
      setHistoryLoading(true);
      try {
        const response = await withinTime(() =>
          orchestratorRepository.GetChatThreadHistory({ threadId: storedThreadId })
        );
        if (
          !response?.success ||
          !response.data ||
          !isMounted.current ||
          token !== chatSeq.current
        ) {
          return false;
        }
        const messages = historyToMessages(response.data);
        const pending = chatStreamingEnabled() ? pendingTurn(storedThreadId) : null;
        const answered = !!pending?.questionId && !!answerTo(messages, pending.questionId);
        if (pending && answered) {
          forgetTurn(storedThreadId, pending.turnId);
        }
        // In one step: a message of the chat left behind must not find it half replaced.
        releaseTurn();
        setResumed(
          pending && !answered ? { threadId: storedThreadId, ...pending, messages } : null
        );
        onRestoreRef.current?.({ messages, feedback: historyToFeedback(response.data) });
        const last = messages[messages.length - 1];
        setUnanswered(
          // An older question is not the one that is followed.
          last?.sender === 'user' && (!pending || answered || last.id === pending.questionId)
            ? {
                threadId: storedThreadId,
                question: last,
                phase: 'waiting',
              }
            : null
        );
        setErrorDetails('');
        setIsLoading(false);
        setThreadId(storedThreadId);
        return true;
      } catch (error) {
        console.warn('Could not open the earlier chat.');
        return false;
      } finally {
        if (isMounted.current && token === chatSeq.current) {
          setHistoryLoading(false);
        }
      }
    },
    [releaseTurn, leaveElsewhere]
  );

  // Opens a stored thread picked in the history. If it cannot be opened while no
  // thread is active, thread creation starts again (the attempt superseded it).
  const openThread = useCallback(
    async (storedThreadId: string) => {
      const token = ++chatSeq.current;
      const opened = await loadThread(storedThreadId, token);
      if (opened) {
        rememberLastThread(getOpenStudy?.()?.studyInstanceUID, storedThreadId);
      }
      if (!opened && isMounted.current && token === chatSeq.current && !threadIdRef.current) {
        setIsLoading(false);
        setThreadCreationPending(false);
      }
      return opened;
    },
    [loadThread, getOpenStudy]
  );

  // A question sent as a turn: it goes on in the server whatever happens to the connection.
  const askAsTurn = useCallback(
    async (
      scope: TurnScope,
      request: Parameters<typeof orchestratorRepository.CreateMessage>[0],
      about: Subject | null
    ): Promise<SendMessageResponse> => {
      const { threadId: turnThreadId, turnId } = scope;
      const end = await postMessage(
        turnThreadId,
        async () => {
          const sent = await followTurn(scope, { request });
          if (sent.refusal && sent.refusal.code !== 'turn_running') {
            throw sent.refusal;
          }
          return sent;
        },
        scope,
        about
      ).catch(refusal => {
        forgetTurn(turnThreadId, turnId);
        throw { ...refusal, turnId };
      });
      if (!end || !scope.current()) {
        return superseded(turnThreadId);
      }
      return end.refusal ? waitForOther(scope, end.refusal.runningTurnId) : turnOutcome(scope, end);
    },
    [followTurn, waitForOther, turnOutcome]
  );

  // Function to send a message to the backend
  const sendMessage = useCallback(
    async (
      currentThreadId: string,
      message: string,
      selectedSeries: string[],
      studyContext?: Record<string, string>,
      questionAnswer?: QuestionAnswer,
      shown: Message[] = [],
      turnId?: string,
      about: Subject | null = null
    ): Promise<SendMessageResponse> => {
      const scope = enterTurn(currentThreadId, turnId ?? newTurnId());
      // Still the chat on screen: not replaced by New chat or another thread, not unmounted.
      const { current } = scope;
      rememberLastThread(getOpenStudy?.()?.studyInstanceUID, currentThreadId);
      try {
        setIsLoading(true);
        setIsProcessing(true);
        setProgress(null);
        const streaming = chatStreamingEnabled();
        if (!streaming) {
          startProgressPolling(currentThreadId);
        }

        // The same turn sent again needs no look: it never runs twice.
        if (questionAnswer && !turnId) {
          const storedChat = await within(() => readStoredChat(currentThreadId), null, scope);
          if (!current()) {
            return superseded(currentThreadId);
          }
          if (
            storedChat &&
            repliedElsewhere(shown, storedChat.messages, questionAnswer.question_id)
          ) {
            return { content: '', role: 'assistant', thread_id: currentThreadId, storedChat };
          }
        }

        // The app language (top bar) is the default for an unmarked question; the
        // backend still answers a question in the language it is written in.
        const responseLanguage = chatResponseLanguage();
        const request = {
          threadId: currentThreadId,
          message,
          metadata: {
            selectedSeries: selectedSeries,
            ...(studyContext || openStudyMetadata(getOpenStudy?.() ?? null) || {}),
            ...(responseLanguage ? { response_language: responseLanguage } : {}),
            ...(questionAnswer ? { question_answer: questionAnswer } : {}),
          },
        };
        if (streaming) {
          const result = await askAsTurn(scope, request, about);
          return current() ? result : superseded(currentThreadId);
        }
        const response = await postMessage(
          currentThreadId,
          () => orchestratorRepository.CreateMessage(request),
          scope,
          about
        );

        if (!current()) {
          return superseded(currentThreadId);
        }
        if (response?.success) {
          return toSendMessageResponse(response.data);
        } else {
          throw new Error(response?.message || 'Failed to send message');
        }
      } catch (error) {
        if (!current()) {
          return superseded(currentThreadId);
        }
        throw error;
      } finally {
        // An older message ending must not stop the polling or free the input of the current one.
        if (current()) {
          endTurn(scope);
          setIsLoading(false);
          setIsProcessing(false);
        }
      }
    },
    [getOpenStudy, askAsTurn, enterTurn, endTurn, startProgressPolling]
  );

  // Function to upload DICOM payload
  const uploadDicomPayload = useCallback(
    async (
      currentThreadId: string,
      studyInstanceUID: string,
      seriesInstanceUIDs: string[],
      selectedModalities: Record<string, ModalityData>
    ) => {
      try {
        let modality = '';
        let previewImageBase64 = '';
        const modalities = new Set<string>();

        for (const modalityData of Object.values(selectedModalities)) {
          if (modalityData.displaySets) {
            const matchingSeries = modalityData.displaySets.filter(series =>
              seriesInstanceUIDs.includes(series.SeriesInstanceUID || '')
            );

            matchingSeries.forEach(series => {
              const seriesModality =
                series.Modality || series.modality || modalityData.modality || '';
              if (seriesModality) {
                modalities.add(seriesModality);
              }

              if (!previewImageBase64) {
                const imageSource = series.thumbnailSrc || series.imageSrc;
                if (imageSource && imageSource.startsWith('data:image/')) {
                  const base64Match = imageSource.match(/^data:image\/[^;]+;base64,(.+)$/);
                  if (base64Match) {
                    previewImageBase64 = base64Match[1];
                  }
                }
              }
            });
          }
        }

        modality = Array.from(modalities).join(', ') || '';

        const response = await orchestratorRepository.UploadDicomPayload({
          threadId: currentThreadId,
          studyInstanceUID,
          seriesInstanceUIDs,
          additionalMetadata: {
            modality,
            previewImageBase64: previewImageBase64 || undefined,
            seriesCount: seriesInstanceUIDs.length,
            timestamp: new Date().toISOString(),
          },
        });

        if (response.success && response.data) {
          const responseData = response.data;

          if (responseData.status === 'success' || responseData.success) {
            return {
              thread_id: responseData.thread_id,
              status: responseData.status,
              message: responseData.message,
              success: responseData.success,
            };
          } else {
            const errorMsg = responseData.message || 'DICOM payload upload failed';
            throw new Error(errorMsg);
          }
        } else {
          const errorMsg = response.message || 'Failed to upload DICOM payload';
          throw new Error(errorMsg);
        }
      } catch (error: any) {
        console.error('Error uploading DICOM payload:', (error as any)?.status);

        let errorMessage = 'Failed to upload DICOM payload';
        if (error.message) {
          errorMessage = error.message;
        } else if (error.response?.data?.message) {
          errorMessage = error.response.data.message;
        } else if (error.response?.data?.error) {
          errorMessage = error.response.data.error;
        }

        throw new Error(errorMessage);
      }
    },
    []
  );

  // Initialize the thread when the chat opens or is reset: once per mount, the
  // user's latest thread about the open study is restored; otherwise (none, no
  // study, an older backend, or after "New chat") a new thread is created.
  useEffect(() => {
    if (!isOpen || threadId || threadCreationPending || threadUnavailable) {
      return;
    }
    const restore = !restoreTried.current && !!onRestoreRef.current;
    if (!restore && messagesLength > 0) {
      return;
    }
    restoreTried.current = true;
    setThreadCreationPending(true);
    const token = ++chatSeq.current;
    (async () => {
      if (restore) {
        setIsLoading(true);
        const list = await refreshThreads();
        // The thread the user last created, opened or wrote in (kept even with no
        // message yet, e.g. right after New chat); else the latest one with messages.
        const last = lastThreadOf(getOpenStudy?.()?.studyInstanceUID);
        let restored = !!last && token === chatSeq.current ? await loadThread(last, token) : false;
        if (!restored && token === chatSeq.current && list && list.length > 0) {
          restored = await loadThread(list[0].thread_id, token);
        }
        if (isMounted.current) {
          setIsLoading(false);
        }
        // Restored, unmounted, or superseded (New chat / another thread picked meanwhile).
        if (restored || !isMounted.current || token !== chatSeq.current) {
          return;
        }
        if (messagesLength > 0) {
          // Messages kept from before a remount belong to a thread that could not be
          // restored: clear them so the new thread does not look like their continuation.
          onRestoreRef.current?.({ messages: [], feedback: {} });
        }
      }
      await startThread(token);
    })();
  }, [
    isOpen,
    threadId,
    messagesLength,
    threadCreationPending,
    threadUnavailable,
    refreshThreads,
    loadThread,
    startThread,
    getOpenStudy,
  ]);

  threadIdRef.current = threadId;

  /** Shows the answer to an unanswered question if it is stored by now. */
  const showStoredAnswer = useCallback(
    async (
      target: UnansweredQuestion,
      current: () => boolean
    ): Promise<'shown' | 'missing' | 'unreadable'> => {
      const storedChat = await readStoredChat(target.threadId);
      if (!storedChat) {
        return 'unreadable';
      }
      const answer = answerTo(storedChat.messages, target.question.id);
      if (!answer || !current()) {
        return 'missing';
      }
      setUnanswered(null);
      onAnswerRef.current?.(target.question, answer);
      return 'shown';
    },
    []
  );

  // Goes on with the turn of this tab found in a restored chat, by its id.
  useEffect(() => {
    if (!resumed) {
      return undefined;
    }
    const { threadId: turnThreadId, turnId, messages } = resumed;
    const scope = enterTurn(turnThreadId, turnId);
    let { questionId } = resumed;
    const read = () => within(() => readStoredChat(turnThreadId), null, scope);
    const find = (id: string | undefined, among: Message[]) =>
      id ? among.find(message => message.id === id) : undefined;
    let question = find(questionId, messages) ?? null;
    // Only by the id the server gives. The chat may have been read before it was stored.
    const findQuestion = async () => {
      if (question || !questionId) {
        return;
      }
      let found = find(questionId, messages);
      if (!found) {
        const chat = await read();
        found = find(questionId, chat?.messages ?? []);
        if (!scope.current() || !found) {
          return;
        }
        onRestoreRef.current?.(chat!);
      }
      question = found;
      setUnanswered({ threadId: turnThreadId, question, phase: 'waiting' });
    };
    (async () => {
      let looking = Promise.resolve();
      const end = await followTurn(scope, {
        patient: true,
        onQuestion: id => {
          questionId = id ?? questionId;
          looking = looking.then(findQuestion);
        },
      });
      await looking;
      let result = await turnOutcome(scope, end);
      questionId = questionId ?? end.questionId;
      // Its question is not on screen: the stored chat is shown, with the question found by
      // its id or the answer by its own. An answer is never shown under another question.
      let chat: RestoredChat | null = null;
      let answered = false;
      for (let attempt = 0; scope.current() && !question; attempt++) {
        chat = (await read()) || chat;
        const stored = chat?.messages ?? [];
        question = find(questionId, stored) ?? null;
        answered = !!find(result.assistant_message_id, stored);
        if (question || answered || result.noAnswer) {
          break;
        }
        if (attempt >= STORED_READ_DELAYS_MS.length) {
          rememberTurn(turnThreadId, { turnId, questionId }); // for the next opening
          result = { ...result, content: '', noAnswer: { text: 'AnswerUnknown' } };
          break;
        }
        await sleep(STORED_READ_DELAYS_MS[attempt], scope);
      }
      if (!scope.current()) {
        return;
      }
      endTurn(scope);
      setUnanswered(null);
      setResumed(null);
      onTurnEndRef.current?.(question, result, turnThreadId, chat);
    })();
    return () => {
      if (latestTurn.current?.scope === scope) {
        latestTurn.current.cancel();
      }
    };
  }, [resumed, enterTurn, endTurn, followTurn, turnOutcome]);

  // Follows the turn of the unanswered question until its answer is stored. Paused while
  // a new message is in flight or the chat is closed; ended by New chat or another thread.
  useEffect(() => {
    if (
      !isOpen ||
      isProcessing ||
      resumed ||
      unanswered?.phase !== 'waiting' ||
      unanswered.threadId !== threadId
    ) {
      return undefined;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const since = Date.now();
    let turnSeen = false;
    let idleReads = 0;
    let blindReads = 0;
    let blindSince = 0;
    let turnStart: string | null | undefined;
    const check = async () => {
      const turn = await readTurn(unanswered.threadId);
      if (!live) {
        return;
      }
      let delay: number | undefined;
      let unreadable = false;
      // Another tab may have asked the next question: the answer to this one is then stored.
      const nextTurn = !!turn?.active && turnSeen && turn.started_at !== turnStart;
      if (turn?.active) {
        turnStart = turn.started_at;
      } else if (!turn) {
        setProgress(null); // the steps last read may be over
      }
      if (nextTurn && (await showStoredAnswer(unanswered, () => live)) === 'shown') {
        return;
      }
      if (!live) {
        return;
      }
      if (turn?.active) {
        turnSeen = true;
        idleReads = 0;
        blindReads = 0;
        setProgress(toActivity(turn) || null);
        delay = turnPollDelay(Date.now() - since);
      } else {
        const result = await showStoredAnswer(unanswered, () => live);
        if (!live || result === 'shown') {
          return;
        }
        unreadable = result === 'unreadable';
        if (turn && turn.status !== 'idle') {
          turnSeen = true;
        }
        if (turn && !unreadable) {
          blindReads = 0;
          delay = (turnSeen ? ANSWER_READ_DELAYS_MS : ANSWER_IDLE_DELAYS_MS)[idleReads++];
        } else {
          if (blindReads === 0) {
            blindSince = Date.now();
          }
          if (Date.now() - blindSince < ANSWER_BLIND_MAX_MS) {
            const step = Math.min(blindReads++, ANSWER_BLIND_DELAYS_MS.length - 1);
            delay = ANSWER_BLIND_DELAYS_MS[step];
          }
        }
      }
      if (delay === undefined || Date.now() - since > ANSWER_WAIT_MAX_MS) {
        setUnanswered({ ...unanswered, phase: 'expired', unreadable });
        return;
      }
      timer = setTimeout(check, delay);
    };
    check();
    return () => {
      live = false;
      clearTimeout(timer);
      // The steps shown were those of this turn.
      setProgress(null);
    };
  }, [isOpen, isProcessing, resumed, unanswered, threadId, showStoredAnswer]);

  const turnInFlight = useCallback(
    () => (latestTurn.current?.over === false ? latestTurn.current.scope : null),
    []
  );

  const retryUnanswered = useCallback(async () => {
    const target = unansweredRef.current;
    if (target?.phase !== 'expired') {
      return false;
    }
    const checking: UnansweredQuestion = { ...target, phase: 'checking' };
    setUnanswered(checking);
    const current = () => isMounted.current && unansweredRef.current === checking;
    const turn = await readTurn(target.threadId);
    if (!current()) {
      return false;
    }
    if (turn?.active) {
      setUnanswered({ ...target, phase: 'waiting' });
      return false;
    }
    const result = await showStoredAnswer(target, current);
    if (!current() || result === 'shown') {
      return false;
    }
    if (result === 'unreadable') {
      // The answer may be stored: asking again could answer twice.
      setUnanswered({ ...target, unreadable: true });
      return false;
    }
    if (turn?.status === 'done') {
      // The turn has just ended: its answer is about to be stored.
      setUnanswered({ ...target, phase: 'waiting' });
      return false;
    }
    setUnanswered(null);
    return true;
  }, [showStoredAnswer]);

  // Reset thread creation pending when threadId is set
  useEffect(() => {
    if (threadId) {
      setThreadCreationPending(false);
    }
  }, [threadId]);

  // Retry button: a fresh series of attempts.
  const handleRetryThreadCreation = useCallback(() => {
    clearThreadRetry();
    threadAttempts.current = 0;
    setThreadUnavailable(false);
    setErrorDetails('');
    setThreadCreationPending(false);
    setThreadId(null);
    createThread();
  }, [createThread, clearThreadRetry]);

  // New chat: supersedes a restore or an open still in flight, then a new thread is created.
  // A message still running stays in its own thread (stored there, listed in the
  // history); its answer is not shown in the new chat and does not block its input.
  const resetThread = useCallback(() => {
    chatSeq.current += 1;
    releaseTurn();
    setUnanswered(null);
    setResumed(null);
    clearThreadRetry();
    threadAttempts.current = 0;
    setThreadUnavailable(false);
    restoreTried.current = true;
    setHistoryLoading(false);
    setThreadId(null);
    setThreadCreationPending(false);
  }, [releaseTurn, clearThreadRetry]);

  return {
    threadId,
    isLoading,
    isProcessing,
    errorDetails,
    thinkingMessageId,
    progress,
    threadCreationPending,
    threadUnavailable,
    createThread,
    sendMessage,
    uploadDicomPayload,
    setErrorDetails,
    handleRetryThreadCreation,
    resetThread,
    threads,
    historyLoading,
    threadsLoading,
    refreshThreads,
    openThread,
    unanswered,
    retryUnanswered,
    resuming: !!resumed,
    turnInFlight,
    turnNotice: turns.notice,
    runningElsewhere,
    canStop: turns.canStop,
    stopTurn: turns.stopTurn,
  };
}
