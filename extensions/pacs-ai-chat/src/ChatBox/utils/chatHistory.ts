import type {
  ChatThreadHistory,
  ChatThreadSummary,
} from '@pacs-ai/extension-core/src/api/orchestratorDTO';
import type { ChatFeedbackEntry } from '../hooks/useChatFeedback';
import type { Message } from '../types';
import { toCitations } from './citations';

/**
 * A chat-service time as a Date. The service stores naive local times (no
 * zone), which the browser reads as its own local time; a time with a zone
 * is kept as is. Unparsable or missing values give the epoch, never "now".
 */
export function parseServerTime(value?: string | null): Date {
  if (!value) {
    return new Date(0);
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

/** The stored messages of a thread, as the chat box shows them. */
export function historyToMessages(history: ChatThreadHistory): Message[] {
  const threadId = history.thread_id;
  return (history.messages || [])
    .filter(message => message && typeof message.content === 'string' && message.message_id)
    .map(message => {
      const isAssistant = message.role === 'assistant';
      const citations = isAssistant ? toCitations(message.citations) : undefined;
      return {
        id: message.message_id,
        text: isAssistant ? message.content.trim() : message.content,
        sender: isAssistant ? 'assistant' : 'user',
        timestamp: parseServerTime(message.created_at),
        status: 'sent',
        ...(isAssistant ? { backendMessageId: message.message_id, backendThreadId: threadId } : {}),
        ...(citations?.length ? { citations } : {}),
      } as Message;
    });
}

/** The answer stored right after a question, if any. */
export function answerTo(stored: Message[], questionId: string): Message | undefined {
  const next = stored[stored.findIndex(message => message.id === questionId) + 1];
  return next?.sender === 'assistant' ? next : undefined;
}

// What the chat backend stores instead of a secret (sensitive_data.py).
const REDACTED = '[REDACTED]';

function sameText(stored: string, sent: string): boolean {
  if (stored.trim() === sent.trim()) {
    return true;
  }
  const pieces = stored.trim().split(REDACTED);
  const pattern = pieces.map(piece => piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^]+');
  return pieces.length > 1 && new RegExp(`^${pattern}$`).test(sent.trim());
}

/**
 * The stored copy of a question sent from this chat box, whose own id the chat backend
 * does not know: the last one with its text, after every message of `before` (shown
 * when it was sent) known to be stored. Undefined when it is not stored.
 */
export function storedQuestion(
  stored: Message[],
  before: Message[],
  question: Message
): Message | undefined {
  const ids = stored.map(message => message.id);
  const known = before.map(message => ids.indexOf(message.backendMessageId ?? message.id));
  const lastKnown = Math.max(-1, ...known);
  const asked = (message: Message) =>
    message.sender === 'user' && sameText(message.text, question.text);
  // Older backends give no id for an answer: the same question answered before still counts.
  const answered = before
    .slice(known.lastIndexOf(lastKnown) + (lastKnown < 0 ? 0 : 1))
    .filter(asked)
    .filter(message => {
      const answer = before[before.indexOf(message) + 1];
      return answer?.sender === 'assistant' && answer.status !== 'error';
    }).length;
  const matches = stored.slice(lastKnown + 1).filter(asked);
  return matches.length > answered ? matches[matches.length - 1] : undefined;
}

/**
 * The end of the chat shown that the stored chat does not have: a question without an
 * answer that never reached the server, with its error message if any.
 */
export function unsentEnd(shown: Message[], stored: Message[]): Message[] {
  const messages = shown.filter(message => !message.reportId);
  const at = messages.map(message => message.sender).lastIndexOf('user');
  if (at < 0) {
    return [];
  }
  const answered = messages
    .slice(at + 1)
    .some(message => message.status !== 'error' || message.backendMessageId);
  const isStored =
    stored.some(message => message.id === messages[at].id) ||
    !!storedQuestion(stored, messages.slice(0, at), messages[at]);
  return answered || isStored ? [] : messages.slice(at);
}

/**
 * The signed-in user's votes on a thread, keyed like the chat box keys them
 * (a restored answer's id is its stored id). A restored vote never asks for
 * its reason again: a reason "other" without comment cannot be told apart
 * from no reason, and toggling the thumb asks again when wanted.
 */
export function historyToFeedback(history: ChatThreadHistory): Record<string, ChatFeedbackEntry> {
  const entries: Record<string, ChatFeedbackEntry> = {};
  for (const vote of history.feedback || []) {
    if (!vote || !vote.message_id || (vote.vote !== 'up' && vote.vote !== 'down')) {
      continue;
    }
    entries[vote.message_id] = {
      vote: vote.vote,
      category: vote.category,
      status: 'saved',
      detailsSaved: true,
    };
  }
  return entries;
}

/** When a thread was last active, for the history list. */
export function threadTime(thread: ChatThreadSummary): Date {
  return parseServerTime(thread.last_message_at || thread.updated_at || thread.created_at);
}
