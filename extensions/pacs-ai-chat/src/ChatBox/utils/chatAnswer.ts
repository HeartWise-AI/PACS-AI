import type { MessageResponse } from '@pacs-ai/extension-core/src/api/orchestratorDTO';
import type { ChatActivity, ChatCitation } from '../types';
import { toCitations } from './citations';
import type { RestoredChat } from './storedChat';

/** Why a question sent as a turn has no answer to show. */
export interface UnansweredTurn {
  // Its text, a key of the ChatBox translations.
  text: string;
  // Stopped by the user: not an error.
  stopped?: boolean;
  // The turn is over without an answer, whoever stopped it: its question is not answered.
  cut?: boolean;
  // The conversation cannot be used: sending again is pointless.
  final?: boolean;
  // The server did not say that the turn ended: only this id may be sent again.
  turnId?: string;
  // The server may have the question.
  mayBeStored?: boolean;
  // Id of the stored question, when it is known.
  questionId?: string;
}

export interface SendMessageResponse {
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
  // Set when a question sent as a turn has no answer to show.
  noAnswer?: UnansweredTurn;
}

/** The answer language the chat backend reports with an answer, if any. */
export function toResponseLanguage(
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

/** A usable activity object, or undefined for anything else the server sent. */
export function toActivity(value: any): ChatActivity | undefined {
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

/** The answer to a question, as the chat box uses it. */
export function toSendMessageResponse(
  data: MessageResponse & Record<string, any>
): SendMessageResponse {
  return {
    message_id: data.message_id,
    assistant_message_id: data.assistant_message_id,
    response_id: data.response_id,
    content: data.message?.content || data.response || '',
    role: data.message?.role || 'assistant',
    thread_id: data.thread_id,
    created_at: data.created_at,
    completed_at: data.completed_at,
    user_content: data.content,
    metadata: data.metadata,
    status: data.status,
    error: data.error,
    tool_results: data.message?.tool_results || [],
    activity: toActivity(data.activity),
    citations: toCitations(data.citations),
    ...toResponseLanguage(data.message?.metadata),
  };
}
