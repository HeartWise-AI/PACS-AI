import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import type { ChatProgressResponse } from '@pacs-ai/extension-core/src/api/orchestratorDTO';
import type { ChatFeedbackEntry } from '../hooks/useChatFeedback';
import type { Message } from '../types';
import { historyToFeedback, historyToMessages } from './chatHistory';

// A restored thread: its messages and the signed-in user's votes on them.
export interface RestoredChat {
  messages: Message[];
  feedback: Record<string, ChatFeedbackEntry>;
}

/** The chat backend's state of the thread's latest turn; null when it cannot tell. */
export async function readTurn(threadId: string): Promise<ChatProgressResponse | null> {
  try {
    const { data } = await orchestratorRepository.GetChatProgress({ threadId });
    return data || null;
  } catch (_error) {
    return null;
  }
}

/** The stored chat, or null when it cannot be read. */
export async function readStoredChat(threadId: string): Promise<RestoredChat | null> {
  try {
    const { data } = await orchestratorRepository.GetChatThreadHistory({ threadId });
    return { messages: historyToMessages(data), feedback: historyToFeedback(data) };
  } catch (_error) {
    return null;
  }
}
