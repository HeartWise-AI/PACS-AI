import type { ExamCoverage } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import type { QuestionAnswer } from './utils/questionCard';
import type { Turn } from './utils/turnSubject';
import type { ViewportGrid } from '@pacs-ai/extension-core/src/hooks/useGridOnScreen';

// Interface to track series information
export interface SeriesInfo {
  SeriesInstanceUID: string;
  info: string;
  imageSrc?: string;
  seriesDescription?: string;
  seriesNumber?: string;
  modality?: string;
}

// One tool call or delegation the assistant made for a request. `label` is the
// backend's English label; `key` (+ `model`) selects a translated template.
export interface ChatActivityStep {
  id: number;
  key: string;
  kind?: string;
  label: string;
  model?: string | null;
  status: 'running' | 'done' | 'failed' | string;
  started_at?: string;
  ended_at?: string | null;
  duration_ms?: number | null;
}

// What the assistant used for one request: live while thinking, final on the answer.
export interface ChatActivity {
  status?: string;
  started_at?: string | null;
  ended_at?: string | null;
  elapsed_ms?: number;
  steps: ChatActivityStep[];
}

// What a numeric marker "[index]" of an answer refers to (chat backend
// contract, "Citations"): a stored AI model result...
export interface ChatModelResultCitation {
  index: number;
  kind: 'model_result';
  modelName: string;
  modelVersion?: string | null;
  // Which run it is when it is not the default one of its model ("run 1 of 3").
  runNumber?: number | null;
  completedAt?: string | null;
  studyInstanceUID?: string | null;
  // The study-service job that produced the result.
  studyServiceJobId?: string | null;
  title?: string | null;
  // One line of what the result contributed to the answer.
  summary?: string | null;
  outputMode?: string | null;
  // The stored read (`output_id`) the result was taken from.
  outputId?: string | null;
  // Date of the study the result belongs to.
  studyDate?: string | null;
  // What the result was read on, when the chat says it (see examCoverage.ts).
  examCoverage?: ExamCoverage;
}

// ...or a published source. Every field but index and kind may be missing.
export interface ChatWebSourceCitation {
  index: number;
  kind: 'web_source';
  title?: string | null;
  url?: string | null;
  authors?: string[] | null;
  // The journal, or the organisation that published it.
  publisher?: string | null;
  siteName?: string | null;
  year?: string | number | null;
  // Free text: "02/23/2013", "2024-03-01".
  publishedDate?: string | null;
  doi?: string | null;
  pmid?: string | null;
  // rct, meta_analysis, guideline… (CITATION_TYPES in utils/citations.ts).
  docType?: string | null;
  excerpt?: string | null;
  // "read", "listed" or "not_retrieved".
  verification?: string | null;
}

export type ChatCitation = ChatModelResultCitation | ChatWebSourceCitation;

// Chat message type
export interface Message {
  id: string;
  text: string;
  sender: 'user' | 'assistant';
  timestamp: Date;
  isThinking?: boolean;
  status?: 'sending' | 'sent' | 'error';
  // Completed steps of the request that produced this assistant message.
  activity?: ChatActivity;
  // What the "[n]" markers of this assistant message refer to. Not stored with
  // the conversation: a reloaded message has none and shows plain markers.
  citations?: ChatCitation[];
  // Stored id of this answer in the chat backend; thumbs are saved against it.
  // Absent with an older backend: the thumbs then stay local.
  backendMessageId?: string;
  // Thread (chat-backend conversation) the answer belongs to; kept with the
  // answer so a vote still reaches it after the chat box is remounted.
  backendThreadId?: string;
  // Language the chat backend answered in and why (message_request,
  // conversation_request, message_language, client, conversation or default).
  responseLanguage?: 'en' | 'fr';
  responseLanguageSource?: string;
  // The question to send again from a failed answer ("Try again").
  retryText?: string;
  // Set when that message was a reply to the chat's questions: sent again with the same mark.
  retryAnswer?: QuestionAnswer;
  // Of a message sent from this chat box: the exam it was about, and the question it replies to.
  turn?: Turn;
  // The chat backend refused a message because the last question of the chat waits for a reply.
  questionWaiting?: boolean;
  // A report made in this browser from a dot phrase (hooks/useReports.ts), or the phrase
  // typed for it. The chat backend never sees it.
  reportId?: string;
  // The reply above is stored in the chat backend, which is still writing its answer.
  replyStored?: boolean;
  // The turn of the question above was stopped: by the user, or by the server, whose text says why.
  stopped?: boolean;
  // Id in the chat backend of the question above, whose turn was stopped here or elsewhere.
  stoppedQuestionId?: string;
  // The server did not say that the turn of the question above ended: "Try again" sends the
  // same turn, which never runs twice.
  retryTurnId?: string;
}

// Interface for the initial series selection prop for the modal
export interface InitialSeriesSelection {
  selectedSeries: string[];
  studyInstanceUID: string;
}

export interface ChatBoxProps {
  servicesManager: any;
  /** The viewport grid on screen, which the grid service has a moment later. */
  getViewportGrid?: () => ViewportGrid;
  isOpen: boolean;
  onClose: () => void;
  messages: Message[];
  onMessagesChange: (messages: Message[]) => void;
  onClearChat: () => void;
}

// Display set type for series formatting
export interface DisplaySet {
  StudyInstanceUID?: string;
  studyInstanceUID?: string;
  SeriesInstanceUID?: string;
  seriesInstanceUID?: string;
  SeriesDescription?: string;
  seriesDescription?: string;
  description?: string;
  SeriesNumber?: number | string;
  seriesNumber?: number | string;
  Modality?: string;
  modality?: string;
  numImageFrames?: number;
  numInstances?: number;
  images?: any[];
  StudyDate?: string;
  studyDate?: string;
  AccessionNumber?: string;
  accessionNumber?: string;
  thumbnailSrc?: string;
  imageSrc?: string;
}

// Modality data structure
export interface ModalityData {
  displaySets?: DisplaySet[];
  modality?: string;
}
