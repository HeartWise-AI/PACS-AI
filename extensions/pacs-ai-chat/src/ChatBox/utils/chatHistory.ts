import type {
  ChatThreadHistory,
  ChatThreadSummary,
} from '@pacs-ai/extension-core/src/api/orchestratorDTO';
import type { ChatFeedbackEntry } from '../hooks/useChatFeedback';
import type { Message } from '../types';
import { toActivity, toResponseLanguage } from './chatAnswer';
import { toCitations } from './citations';
import { isInterrupted, isStopped } from './questionCard';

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
    .map((message, i, all) => {
      const isAssistant = message.role === 'assistant';
      if (isAssistant && isStopped(message.content, message.turn_status)) {
        const question = all[i - 1];
        const text = message.content.trim();
        return {
          id: message.message_id,
          // Only why it was cut short: what was written of it is not an answer.
          text: isInterrupted(text) ? text : '',
          sender: 'assistant',
          timestamp: parseServerTime(message.created_at),
          backendMessageId: message.message_id,
          backendThreadId: threadId,
          stopped: true,
          stoppedQuestionId: question?.role === 'user' ? question.message_id : undefined,
        } as Message;
      }
      const citations = isAssistant ? toCitations(message.citations) : undefined;
      const activity = isAssistant ? toActivity(message.activity) : undefined;
      const language = isAssistant ? toResponseLanguage(message as Record<string, any>) : {};
      const text = isAssistant ? message.content.trim() : message.content;
      const failed =
        isAssistant &&
        (!text || message.turn_status === 'timeout' || message.turn_status === 'error');
      const question = all[i - 1];
      return {
        id: message.message_id,
        text,
        sender: isAssistant ? 'assistant' : 'user',
        timestamp: parseServerTime(message.created_at),
        status: failed ? 'error' : 'sent',
        // Once the chat went on, the question was asked again or left.
        ...(failed && i === all.length - 1 && question?.role === 'user'
          ? { retryText: question.content }
          : {}),
        ...(isAssistant ? { backendMessageId: message.message_id, backendThreadId: threadId } : {}),
        ...(citations?.length ? { citations } : {}),
        ...(activity?.steps.length ? { activity } : {}),
        ...(language.response_language
          ? {
              responseLanguage: language.response_language,
              responseLanguageSource: language.response_language_source,
            }
          : {}),
      } as Message;
    });
}

/** The answer stored right after a question, if any. */
export function answerTo(stored: Message[], questionId?: string): Message | undefined {
  const at = stored.findIndex(message => message.id === questionId);
  const next = at < 0 ? undefined : stored[at + 1];
  return next?.sender === 'assistant' ? next : undefined;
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
