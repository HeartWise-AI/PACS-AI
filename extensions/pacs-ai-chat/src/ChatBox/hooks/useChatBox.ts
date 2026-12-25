import { useState, useCallback, useEffect, useRef } from 'react';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import type {
  ChatProgressResponse,
  ChatThreadSummary,
} from '@pacs-ai/extension-core/src/api/orchestratorDTO';
import type { ChatActivity, ChatCitation, Message, ModalityData } from '../types';
import type { ChatFeedbackEntry } from './useChatFeedback';
import { chatResponseLanguage } from '@pacs-ai/extension-core/src/service/appLanguage';
import { toCitations } from '../utils/citations';
import {
  answerTo,
  historyToFeedback,
  historyToMessages,
  storedQuestion,
} from '../utils/chatHistory';
import { errorStatus } from '../utils/chatErrors';
import type { ThreadError } from '../utils/chatErrors';
import { isInterrupted, lastQuestion, repliedElsewhere } from '../utils/questionCard';
import type { QuestionAnswer } from '../utils/questionCard';
import { openStudyMetadata } from '../utils/getOpenStudyContext';
import type { OpenStudyContext } from '../utils/getOpenStudyContext';

interface SendMessageResponse {
  message_id?: string;
  // Stored id of the answer in the chat backend (chat feedback targets it).
  assistant_message_id?: string;
  response_id?: string;
  content: string;
  role: string;
  thread_id?: string;
  created_at?: string;
  completed_at?: string;
  user_content?: string;
  metadata?: any;
  status?: string;
  error?: string;
  tool_results?: any[];
  activity?: ChatActivity;
  // What the "[n]" markers of the answer refer to; absent when it has none.
  citations?: ChatCitation[];
  // Answer language from the chat backend (message.metadata); absent with an older backend.
  response_language?: 'en' | 'fr';
  response_language_source?: string;
  // True when the chat moved on (New chat, another thread, the chat box closed
  // for good) while this answer was running: the answer stays stored in its own
  // thread and must not be shown in the current chat.
  superseded?: boolean;
  // Set when a reply was not sent, because its question already has one: the stored chat.
  storedChat?: RestoredChat;
}

// Creating a thread is retried with exponential backoff and jitter while the
// chat backend is down or restarting (5xx, 409, 429, network error): 1 s, 2 s,
// 4 s, 8 s ... capped at 30 s, at most THREAD_CREATE_MAX_ATTEMPTS requests.
// Then the chat shows "unavailable" with a Retry button. Before this, a failed
// creation was retried immediately and the viewer sent ~230 requests a minute
// to a restarting medical-agent.
export const THREAD_CREATE_MAX_ATTEMPTS = 5;
export const THREAD_RETRY_BASE_MS = 1000;
export const THREAD_RETRY_MAX_MS = 30000;

/** Delay before retry number `attempt` (0 = first retry): exponential, capped, 50-100 % jitter. */
export function threadRetryDelay(attempt: number, random: () => number = Math.random): number {
  const capped = Math.min(THREAD_RETRY_MAX_MS, THREAD_RETRY_BASE_MS * 2 ** Math.max(0, attempt));
  return Math.round(capped * (0.5 + 0.5 * random()));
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

/** The answer language the chat backend reports in message.metadata, if any. */
function toResponseLanguage(
  metadata: { response_language?: unknown; response_language_source?: unknown } | undefined
): Pick<SendMessageResponse, 'response_language' | 'response_language_source'> {
  const language = metadata?.response_language;
  if (language !== 'en' && language !== 'fr') {
    return {};
  }
  const source = metadata?.response_language_source;
  return {
    response_language: language,
    ...(typeof source === 'string' ? { response_language_source: source } : {}),
  };
}

// A restored thread: its messages and the signed-in user's votes on them.
export interface RestoredChat {
  messages: Message[];
  feedback: Record<string, ChatFeedbackEntry>;
  // The chat on screen was read again, not replaced by another one.
  reloaded?: boolean;
}

/** The chat backend's state of the thread's latest turn; null when it cannot tell. */
async function readTurn(threadId: string): Promise<ChatProgressResponse | null> {
  try {
    const { data } = await orchestratorRepository.GetChatProgress({ threadId });
    return data || null;
  } catch (_error) {
    return null;
  }
}

/** Whether the chat backend is writing an answer in the thread; null when it cannot tell. */
async function turnRunning(threadId: string): Promise<boolean | null> {
  const turn = await readTurn(threadId);
  return turn && !!turn.active;
}

/** The stored chat, or null when it cannot be read. */
async function readStoredChat(threadId: string): Promise<RestoredChat | null> {
  try {
    const { data } = await orchestratorRepository.GetChatThreadHistory({ threadId });
    return { messages: historyToMessages(data), feedback: historyToFeedback(data) };
  } catch (_error) {
    return null;
  }
}

interface Refusal {
  // The last question of the chat waits for a reply.
  questionWaiting: boolean;
  storedChat: RestoredChat | null;
  // No answer is being written and the question looks answered: the refusal was
  // for an answer that has just ended, or the turn of the reply failed.
  unexplained: boolean;
}

/** Why the backend refused a message: the gateway has one code for both reasons. */
async function explainRefusal(threadId: string): Promise<Refusal> {
  const running = await turnRunning(threadId);
  if (running) {
    return { questionWaiting: false, storedChat: null, unexplained: false };
  }
  const storedChat = await readStoredChat(threadId);
  const question = storedChat ? lastQuestion(storedChat.messages) : null;
  return {
    // The stored chat decides; when it cannot be read, the chat box uses the card it has.
    questionWaiting: storedChat ? !!question?.open : true,
    storedChat,
    unexplained: running === false && !!question && !question.open,
  };
}

type ChatRequest = Parameters<typeof orchestratorRepository.CreateMessage>[0];

/** Sends a message. A refusal (409) is thrown with its reason, see Refusal. */
async function postMessage(request: ChatRequest, current: () => boolean) {
  const attempt = () =>
    orchestratorRepository.CreateMessage(request).then(
      response => ({ response, refused: null }),
      failure => {
        if (failure?.errorCode === CHAT_TURN_IN_PROGRESS) {
          return { response: null, refused: failure };
        }
        throw failure;
      }
    );
  const first = await attempt();
  if (first.response || !current()) {
    return first.response;
  }
  const refusal = await explainRefusal(request.threadId);
  if (!refusal.unexplained || !current()) {
    throw { ...first.refused, ...refusal };
  }
  // Nothing was stored for a refused message, so it is sent once more. Refused
  // again with no answer being written: the backend still waits for the reply.
  const second = await attempt();
  if (second.response) {
    return second.response;
  }
  const running = await turnRunning(request.threadId);
  throw { ...second.refused, ...refusal, questionWaiting: running === false };
}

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

// A message whose POST got no HTTP answer: the stored chat is looked at every 4 s until the
// turn must be over (counted from the sending, with a margin for storing its last message).
export const LOST_ANSWER_POLL_MS = 4000;
export const LOST_ANSWER_MAX_MS = 480_000 + 15_000;
// While offline or while nothing can be read, the delay doubles up to this one.
export const LOST_ANSWER_RETRY_MAX_MS = 30_000;
// Looks in a row at which the backend says that it writes nothing and no answer is stored.
export const LOST_ANSWER_IDLE_LOOKS = 5;

/** The last question of a restored chat, or one just sent, without an answer. */
export interface UnansweredQuestion {
  threadId: string;
  question: Message;
  // waiting: followed until its answer is stored; checking: looked up once more before it is
  // sent again; expired: no answer came, "Try again" is offered.
  phase: 'waiting' | 'checking' | 'expired';
  // The stored chat could not be read: whether the answer came is not known.
  unreadable?: boolean;
  // The stored chat was read and does not have the question.
  notStored?: boolean;
  // Set for a question sent from this chat box: its id here is not the stored one.
  lost?: LostTurn;
  // An older question that was being followed; followed again once this one is settled.
  earlier?: UnansweredQuestion;
}

export interface LostTurn {
  // The messages shown before the question.
  before: Message[];
  // Set when the question was a reply to a question card.
  mark?: QuestionAnswer;
  // The connection was lost (not an error of the server).
  connection: boolean;
  // When the turn must be over.
  deadline: number;
}

/** The stored copy of an unanswered question; undefined when it is not stored. */
function findQuestion({ lost, question }: UnansweredQuestion, stored: Message[]) {
  return lost
    ? storedQuestion(stored, lost.before, question)
    : stored.find(message => message.id === question.id);
}

/** A lost question whose turn was cut short can be asked again, with its mark. */
function toShownAnswer({ lost, question }: UnansweredQuestion, answer: Message): Message {
  return lost && isInterrupted(answer.text)
    ? { ...answer, status: 'error', retryText: question.text, retryAnswer: lost.mark }
    : answer;
}

// Earlier threads listed for the open study.
export const CHAT_HISTORY_LIMIT = 20;

// Live progress is polled about once a second while a message is in flight.
export const PROGRESS_POLL_INTERVAL_MS = 1000;
// Consecutive failed polls after which polling stops for the current message.
const PROGRESS_MAX_FAILURES = 3;

/** A usable activity object, or undefined for anything else the server sent. */
function toActivity(value: any): ChatActivity | undefined {
  if (!value || !Array.isArray(value.steps)) {
    return undefined;
  }
  return {
    status: value.status,
    started_at: value.started_at,
    ended_at: value.ended_at,
    elapsed_ms: value.elapsed_ms,
    steps: value.steps.filter(
      (step: any) => step && typeof step.label === 'string' && typeof step.key === 'string'
    ),
  };
}

interface UseChatBoxReturn {
  threadId: string | null;
  isLoading: boolean;
  isProcessing: boolean;
  // Why no thread could be made; null otherwise.
  threadError: ThreadError | null;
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
    shown?: Message[]
  ) => Promise<SendMessageResponse>;
  uploadDicomPayload: (
    threadId: string,
    studyInstanceUID: string,
    seriesInstanceUIDs: string[],
    selectedModalities: Record<string, ModalityData>
  ) => Promise<any>;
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
  // Looks for the answer to a message whose connection was lost.
  followLost: (question: Message, before: Message[], mark?: QuestionAnswer) => void;
  // Same answer as retryUnanswered, for a message on which the server failed.
  retryFailed: (question: Message, before: Message[]) => Promise<boolean>;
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
    console.warn('Could not attach the open study to the chat thread:', error);
  }
}

export function useChatBox(
  isOpen: boolean,
  messagesLength: number,
  getOpenStudy?: () => OpenStudyContext | null,
  // Without it the chat box never restores a stored thread (always a new one).
  onRestore?: (restored: RestoredChat) => void,
  // The answer to an unanswered question of the restored chat has been stored.
  onAnswer?: (question: Message, answer: Message) => void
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
  const [threadError, setThreadError] = useState<ThreadError | null>(null);
  const [thinkingMessageId, setThinkingMessageId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ChatActivity | null>(null);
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
  // Bumped by every message sent and by every chat change (New chat, a thread
  // opened): the answer of an older message no longer updates the chat box.
  const turnSeq = useRef(0);

  // The message in flight (if any) no longer belongs to the chat on screen: it
  // finishes into its own thread, and the input is free for the new chat.
  const releaseTurn = useCallback(() => {
    turnSeq.current += 1;
    if (progressTimer.current !== null) {
      clearInterval(progressTimer.current);
      progressTimer.current = null;
    }
    setProgress(null);
    setIsProcessing(false);
    setIsLoading(false);
  }, []);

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

  // Stop polling when the chat unmounts.
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      stopProgressPolling();
      clearThreadRetry();
    };
  }, [stopProgressPolling, clearThreadRetry]);

  // Creates a new thread, without the pending guard (the initializer sets it first).
  // A creation superseded by a newer chat action (New chat, a thread opened) is dropped.
  const startThread = useCallback(async (token: number) => {
    const current = () => isMounted.current && token === chatSeq.current;
    // A failed creation: retried later (the pending flag stays set until the
    // retry is due, so the initializer does not fire again at once), or, once
    // the attempts are used up or for a non-retryable error, the chat is shown
    // as unavailable until the user presses Retry.
    const failThread = (
      message: string | undefined,
      retryable: boolean,
      status?: number
    ) => {
      threadAttempts.current += 1;
      clearThreadRetry();
      if (retryable && threadAttempts.current < THREAD_CREATE_MAX_ATTEMPTS) {
        const delay = threadRetryDelay(threadAttempts.current - 1);
        console.log(
          `Chat thread creation failed (attempt ${threadAttempts.current}/${THREAD_CREATE_MAX_ATTEMPTS}), retrying in ${delay} ms`
        );
        setThreadError(null);
        threadRetryTimer.current = setTimeout(() => {
          threadRetryTimer.current = null;
          if (current()) {
            setThreadCreationPending(false);
          }
        }, delay);
        return;
      }
      setThreadUnavailable(true);
      setThreadError({ message, status, unavailable: retryable });
      setThreadCreationPending(false);
    };
    try {
      setThreadCreationPending(true);
      setIsLoading(true);
      setThreadError(null);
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
          console.log('Thread created with ID:', newThreadId);
          await attachOpenStudy(newThreadId, openStudy);
          if (!current()) {
            return;
          }
          threadAttempts.current = 0;
          setThreadUnavailable(false);
          setThreadId(newThreadId);
          rememberLastThread(openStudy?.studyInstanceUID, newThreadId);
          setThreadError(null);
        } else {
          console.error('Thread ID not found in response:', response);
          failThread(undefined, false);
        }
      } else {
        console.error('Invalid response format:', response);
        failThread(response.message, false);
      }
    } catch (error: any) {
      console.error('Error creating thread:', error);
      if (!current()) {
        return;
      }

      const { data } = error?.response ?? {};
      failThread(
        error?.message || data?.message || data?.error,
        isRetryableThreadError(error),
        errorStatus(error)
      );
    } finally {
      // Keep the spinner while a retry is scheduled.
      if (current() && threadRetryTimer.current === null) {
        setIsLoading(false);
      }
    }
  }, [getOpenStudy, clearThreadRetry]);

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
      const response = await orchestratorRepository.ListChatThreads({
        studyInstanceUID,
        limit: CHAT_HISTORY_LIMIT,
      });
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
  const loadThread = useCallback(async (storedThreadId: string, token: number): Promise<boolean> => {
    if (!onRestoreRef.current) {
      return false;
    }
    setHistoryLoading(true);
    try {
      const response = await orchestratorRepository.GetChatThreadHistory({
        threadId: storedThreadId,
      });
      if (!response?.success || !response.data || !isMounted.current || token !== chatSeq.current) {
        return false;
      }
      const messages = historyToMessages(response.data);
      const reloaded = storedThreadId === threadIdRef.current;
      onRestoreRef.current?.({ messages, feedback: historyToFeedback(response.data), reloaded });
      const last = messages[messages.length - 1];
      const target = unansweredRef.current;
      if (reloaded && target?.lost && !findQuestion(target, messages)) {
        // Not stored (yet): the question stays on screen, and is looked for as before.
        setUnanswered({ ...target, lost: { ...target.lost, before: messages } });
      } else {
        setUnanswered(
          last?.sender === 'user'
            ? { threadId: storedThreadId, question: last, phase: 'waiting' }
            : null
        );
      }
      setThreadError(null);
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
  }, []);

  // Opens a stored thread picked in the history. If it cannot be opened while no
  // thread is active, thread creation starts again (the attempt superseded it).
  const openThread = useCallback(
    async (storedThreadId: string) => {
      const token = ++chatSeq.current;
      const opened = await loadThread(storedThreadId, token);
      if (opened) {
        releaseTurn();
        rememberLastThread(getOpenStudy?.()?.studyInstanceUID, storedThreadId);
      }
      if (!opened && isMounted.current && token === chatSeq.current && !threadIdRef.current) {
        setIsLoading(false);
        setThreadCreationPending(false);
      }
      return opened;
    },
    [loadThread, releaseTurn, getOpenStudy]
  );

  // Function to send a message to the backend
  const sendMessage = useCallback(
    async (
      currentThreadId: string,
      message: string,
      selectedSeries: string[],
      studyContext?: Record<string, string>,
      questionAnswer?: QuestionAnswer,
      shown: Message[] = []
    ): Promise<SendMessageResponse> => {
      const turn = ++turnSeq.current;
      // Still the chat on screen: not replaced by New chat or another thread, not unmounted.
      const current = () => isMounted.current && turn === turnSeq.current;
      rememberLastThread(getOpenStudy?.()?.studyInstanceUID, currentThreadId);
      try {
        setIsLoading(true);
        setIsProcessing(true);
        setProgress(null);
        startProgressPolling(currentThreadId);

        if (questionAnswer) {
          const storedChat = await readStoredChat(currentThreadId);
          if (!current()) {
            return { content: '', role: 'assistant', thread_id: currentThreadId, superseded: true };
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
        const response = await postMessage(request, current);

        if (!current()) {
          return { content: '', role: 'assistant', thread_id: currentThreadId, superseded: true };
        }
        if (response.success) {
          const responseData = response.data;
          const responseText = responseData.message?.content || responseData.response || '';

          return {
            message_id: responseData.message_id,
            assistant_message_id: responseData.assistant_message_id,
            response_id: responseData.response_id,
            content: responseText,
            role: responseData.message?.role || 'assistant',
            thread_id: responseData.thread_id,
            created_at: responseData.created_at,
            completed_at: responseData.completed_at,
            user_content: responseData.content,
            metadata: responseData.metadata,
            status: responseData.status,
            error: responseData.error,
            tool_results: responseData.message?.tool_results || [],
            activity: toActivity(responseData.activity),
            citations: toCitations(responseData.citations),
            ...toResponseLanguage(responseData.message?.metadata),
          };
        } else {
          throw new Error(response.message || 'Failed to send message');
        }
      } catch (error) {
        if (!current()) {
          return { content: '', role: 'assistant', thread_id: currentThreadId, superseded: true };
        }
        throw error;
      } finally {
        // An older message ending must not stop the polling or free the input of the current one.
        if (current()) {
          stopProgressPolling();
          setProgress(null);
          setIsLoading(false);
          setIsProcessing(false);
        }
      }
    },
    [getOpenStudy, startProgressPolling, stopProgressPolling]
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

        console.log('Uploading DICOM payload:', {
          studyInstanceUID,
          seriesInstanceUIDs,
          modality,
          hasPreviewImage: !!previewImageBase64,
        });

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
        console.error('Error uploading DICOM payload:', error);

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
        let restored =
          !!last && token === chatSeq.current ? await loadThread(last, token) : false;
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
  }, [isOpen, threadId, messagesLength, threadCreationPending, threadUnavailable, refreshThreads, loadThread, startThread, getOpenStudy]);

  threadIdRef.current = threadId;

  /** Shows the answer to an unanswered question if it is stored by now. */
  const showStoredAnswer = useCallback(
    async (
      target: UnansweredQuestion,
      current: () => boolean
    ): Promise<'shown' | 'missing' | 'notStored' | 'unreadable'> => {
      const storedChat = await readStoredChat(target.threadId);
      if (!storedChat) {
        return 'unreadable';
      }
      const question = findQuestion(target, storedChat.messages);
      const answer = question && answerTo(storedChat.messages, question.id);
      if (!answer || !current()) {
        return question ? 'missing' : 'notStored';
      }
      setUnanswered(target.earlier ?? null);
      onAnswerRef.current?.(target.question, toShownAnswer(target, answer));
      return 'shown';
    },
    []
  );

  // Follows the turn of the unanswered question until its answer is stored. Paused while
  // a new message is in flight or the chat is closed; ended by New chat or another thread.
  useEffect(() => {
    if (
      !isOpen ||
      isProcessing ||
      unanswered?.phase !== 'waiting' ||
      unanswered.lost ||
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
    const check = async () => {
      const turn = await readTurn(unanswered.threadId);
      if (!live) {
        return;
      }
      let delay: number | undefined;
      let unreadable = false;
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
  }, [isOpen, isProcessing, unanswered, threadId, showStoredAnswer]);

  // Looks for the answer to a message whose POST got no HTTP answer. One look at a time;
  // ended like the effect above.
  useEffect(() => {
    if (
      !isOpen ||
      isProcessing ||
      unanswered?.phase !== 'waiting' ||
      !unanswered.lost ||
      unanswered.threadId !== threadId
    ) {
      return undefined;
    }
    const { deadline } = unanswered.lost;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let idleLooks = 0;
    let failures = 0;
    const look = async () => {
      timer = undefined;
      const late = Date.now() >= deadline;
      const turn = await readTurn(unanswered.threadId);
      if (!live) {
        return;
      }
      let result: Awaited<ReturnType<typeof showStoredAnswer>> | undefined;
      if (turn?.active) {
        setProgress(toActivity(turn) || null);
      }
      if (!turn?.active || late) {
        result = await showStoredAnswer(unanswered, () => live);
        if (!live || result === 'shown') {
          return;
        }
      }
      const unreadable = result === 'unreadable';
      idleLooks = turn && !turn.active && !unreadable ? idleLooks + 1 : 0;
      failures = unreadable || navigator.onLine === false ? failures + 1 : 0;
      if (late || idleLooks >= LOST_ANSWER_IDLE_LOOKS) {
        setUnanswered({
          ...unanswered,
          phase: 'expired',
          unreadable,
          notStored: result === 'notStored',
        });
        return;
      }
      const delay = Math.min(
        LOST_ANSWER_POLL_MS * 2 ** Math.min(failures, 4),
        LOST_ANSWER_RETRY_MAX_MS
      );
      timer = setTimeout(look, Math.min(delay, Math.max(0, deadline - Date.now())));
    };
    // Back online: no need to wait for the next look.
    const onOnline = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        failures = 0;
        look();
      }
    };
    window.addEventListener('online', onOnline);
    look();
    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      setProgress(null);
    };
  }, [isOpen, isProcessing, unanswered, threadId, showStoredAnswer]);

  // An older question still followed in the same thread is not forgotten.
  const lostQuestion = useCallback(
    (question: Message, lost: Omit<LostTurn, 'deadline'>): UnansweredQuestion => {
      const earlier = unansweredRef.current;
      return {
        threadId: threadIdRef.current as string,
        question,
        phase: 'waiting',
        lost: { ...lost, deadline: question.timestamp.getTime() + LOST_ANSWER_MAX_MS },
        ...(earlier?.phase === 'waiting' && earlier.threadId === threadIdRef.current
          ? { earlier }
          : {}),
      };
    },
    []
  );

  const followLost = useCallback(
    (question: Message, before: Message[], mark?: QuestionAnswer) =>
      setUnanswered(lostQuestion(question, { before, mark, connection: true })),
    [lostQuestion]
  );

  const mustSendAgain = useCallback(
    async (target: UnansweredQuestion): Promise<boolean> => {
      const { lost } = target;
      const checking: UnansweredQuestion = { ...target, phase: 'checking' };
      setUnanswered(checking);
      const current = () => isMounted.current && unansweredRef.current === checking;
      const running = await turnRunning(target.threadId);
      if (!current()) {
        return false;
      }
      // At least one more look, also after the limit.
      const waiting: UnansweredQuestion = {
        ...target,
        phase: 'waiting',
        ...(lost
          ? {
              lost: {
                ...lost,
                deadline: Math.max(lost.deadline, Date.now() + LOST_ANSWER_POLL_MS),
              },
            }
          : {}),
      };
      if (running) {
        setUnanswered(waiting);
        return false;
      }
      const result = await showStoredAnswer(target, current);
      if (!current() || result === 'shown') {
        return false;
      }
      if (result === 'unreadable') {
        // The answer may be stored: asking again could answer twice.
        setUnanswered({ ...target, phase: 'expired', unreadable: true, notStored: false });
        return false;
      }
      if (lost && result === 'missing' && running === null && Date.now() < lost.deadline) {
        // Stored, and nothing says that its turn is over.
        setUnanswered(waiting);
        return false;
      }
      setUnanswered(target.earlier ?? null);
      return true;
    },
    [showStoredAnswer]
  );

  const retryUnanswered = useCallback(async () => {
    const target = unansweredRef.current;
    return target?.phase === 'expired' ? mustSendAgain(target) : false;
  }, [mustSendAgain]);

  const retryFailed = useCallback(
    async (question: Message, before: Message[]) =>
      mustSendAgain(lostQuestion(question, { before, connection: false })),
    [mustSendAgain, lostQuestion]
  );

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
    setThreadError(null);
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
    threadError,
    thinkingMessageId,
    progress,
    threadCreationPending,
    threadUnavailable,
    createThread,
    sendMessage,
    uploadDicomPayload,
    handleRetryThreadCreation,
    resetThread,
    threads,
    historyLoading,
    threadsLoading,
    refreshThreads,
    openThread,
    unanswered,
    retryUnanswered,
    followLost,
    retryFailed,
  };
}
