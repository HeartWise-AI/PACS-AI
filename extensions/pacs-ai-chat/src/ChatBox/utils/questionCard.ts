/**
 * Questions the chat asks the clinician at the end of a patient work-up: a
 * ```cardio-card block of type "question" inside the stored answer.
 *
 * While a question waits, the chat backend refuses every message that does not
 * carry the card's id, and takes any message that does as the reply. So the id goes
 * only with a reply made on the card (answers or Skip), never with a typed message.
 * It is sent in `metadata.question_answer`, because the gateway (api-pacs) forwards
 * a message's text and metadata only.
 */
import type { Message } from '../types';
import { questionSubject, relation, turnOf, type Subject } from './turnSubject';

export interface QuestionOption {
  /** Of a report template: names the choice, since two labels can read the same. */
  id?: string;
  label: string;
  /** Chosen alone: it clears the other choices, and they clear it. */
  exclusive?: boolean;
  description?: string;
}

export interface CardQuestion {
  id: string;
  header: string;
  question: string;
  multiSelect: boolean;
  allowOther: boolean;
  options: QuestionOption[];
}

export interface QuestionCardData {
  id: string;
  questions: CardQuestion[];
}

/** The mark of a reply, stored with the user's message: these two fields only. */
export interface QuestionAnswer {
  question_id: string;
  skipped: boolean;
}

/** What names a choice among those of its question. */
export const optionKey = (option: QuestionOption): string => option.id ?? option.label;

/** What the clinician chose for one question, by `optionKey`; `other` is null while "Other" is off. */
export interface QuestionResponse {
  selected: string[];
  other: string | null;
}

const CARD_FENCE = '```cardio-card';

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function toQuestion(value: any, index: number): CardQuestion | null {
  const question = text(value?.question);
  const options: QuestionOption[] = (Array.isArray(value?.options) ? value.options : [])
    .map((option: any) => ({
      label: text(option?.label),
      description: text(option?.description) || undefined,
    }))
    .filter((option: QuestionOption) => option.label);
  const allowOther = value?.allow_other !== false;
  if (!question || (options.length === 0 && !allowOther)) {
    return null;
  }
  return {
    id: text(value.id) || `q${index + 1}`,
    header: text(value.header),
    question,
    multiSelect: value.multi_select === true,
    allowOther,
    options,
  };
}

/**
 * The last question card of an answer. A card with an id is always returned, even
 * when none of its questions can be read: the backend waits for that id anyway,
 * so the card must still offer Skip.
 */
export function readQuestionCard(answer: string | null | undefined): QuestionCardData | null {
  let found: QuestionCardData | null = null;
  // Cut on the fences: each piece after the first starts with a card's JSON.
  for (const piece of (answer ?? '').split(CARD_FENCE).slice(1)) {
    let card: any;
    try {
      card = JSON.parse(piece.split('\n```', 1)[0]);
    } catch {
      continue;
    }
    if (card?.type === 'question' && text(card.id)) {
      found = {
        id: text(card.id),
        questions: (Array.isArray(card.questions) ? card.questions : [])
          .map(toQuestion)
          .filter((question: CardQuestion | null): question is CardQuestion => !!question),
      };
    }
  }
  return found;
}

const failed = (answer?: Message) =>
  !!answer?.stopped || (answer?.status === 'error' && !answer.replyStored);

/** Whether a message, sent and answered, leaves nothing to reply to a question asked before it. */
function closes(questionId: string, message: Message, answer?: Message): boolean {
  const turn = turnOf(message, answer);
  if (turn?.repliesTo) {
    return turn.repliesTo === questionId;
  }
  // The question of another patient goes on waiting for its reply.
  return relation(turn?.subject, questionSubject(questionId)) !== 'other';
}

/**
 * The questions asked in a chat, and whether they can still be replied to.
 * A reply that failed (not sent, or its turn ended in an error) leaves one open, and a
 * message the backend refused because of a question opens the last one again.
 */
export function chatQuestions(all: Message[]): { id: string; open: boolean }[] {
  // A report is made in this browser: its dot phrase replies to no question.
  const messages = all.filter(message => !message.reportId);
  const asked = messages.flatMap((message, at) => {
    // The card of an answer that was stopped was never asked.
    const card =
      message.sender === 'assistant' && !message.stopped ? readQuestionCard(message.text) : null;
    return card ? [{ id: card.id, at }] : [];
  });
  return asked.map(({ id, at }, i) => {
    let open = true;
    messages.slice(at + 1).forEach((message, j, later) => {
      if (message.questionWaiting) {
        // The backend waits for the last question only.
        open = open || i === asked.length - 1;
      } else if (
        message.sender === 'user' &&
        !failed(later[j + 1]) &&
        closes(id, message, later[j + 1])
      ) {
        open = false;
      }
    });
    return { id, open };
  });
}

/** The last question of a chat. */
export const lastQuestion = (messages: Message[]): { id: string; open: boolean } | null =>
  chatQuestions(messages).pop() ?? null;

/**
 * Whether a typed message has to wait for the reply to the last question: only when that one
 * was asked for the patient open now. When it is not known, the chat backend decides.
 */
export function isHeld(messages: Message[], now: Subject | null): boolean {
  const last = lastQuestion(messages);
  return !!last?.open && relation(questionSubject(last.id), now) === 'same';
}

// The answer the chat backend stores for a turn whose client went away (chats.py,
// cancelled_message), as after a gateway timeout: its question still waits. The stored
// chat has no other sign of it. Not recognised, the turn counts as answered.
const INTERRUPTED = /^(This answer was interrupted before|Cette réponse a été interrompue avant)/;

// What it stores for a turn stopped by the user, word for word.
const STOPPED = new Set(["Réponse arrêtée par l'utilisateur.", 'Answer stopped by the user.']);

/** Whether a stored answer is that of a turn that was stopped. `status` is missing for an old one. */
export const isStopped = (answer: string, status?: string | null): boolean =>
  status ? status === 'cancelled' : STOPPED.has(answer.trim());

/** Whether a stored answer only says that its turn was cut short. */
export const isInterrupted = (answer: string): boolean => INTERRUPTED.test(answer);

/** How many replies made after a question the chat backend is known to have stored. */
function storedReplies(all: Message[], questionId: string): number {
  const messages = all.filter(message => !message.reportId);
  const asked = messages.map(message => readQuestionCard(message.text)?.id).lastIndexOf(questionId);
  return messages.slice(asked + 1).filter((message, i, later) => {
    const answer = later[i + 1];
    const notStored = !!answer?.stopped || (answer?.status === 'error' && !answer.backendMessageId);
    return message.sender === 'user' && !notStored && !INTERRUPTED.test(answer?.text ?? '');
  }).length;
}

/**
 * Whether a question was replied to without this chat box knowing it: in another tab, or
 * by its own reply whose answer was lost (gateway timeout). The backend would take one
 * more reply as an ordinary message. A stored reply already shown here does not count:
 * its turn failed, or the backend has since refused a message because of the question.
 * An older question, of another patient, can be replied to after a newer one.
 */
export function repliedElsewhere(shown: Message[], stored: Message[], questionId: string): boolean {
  // A reply stopped here is stored too, sometimes without a word that it was cut short.
  const stopped = new Set(shown.map(message => message.stoppedQuestionId));
  const replies = stored.filter(message => !stopped.has(message.id));
  const last = lastQuestion(stored);
  return (
    !!last &&
    (last.id !== lastQuestion(shown)?.id ||
      storedReplies(replies, questionId) > storedReplies(shown, questionId))
  );
}

export const isAnswered = (response?: QuestionResponse): boolean =>
  !!response && (response.selected.length > 0 || !!response.other?.trim());

/** The reply as an ordinary message, one line per answered question. */
export function answerMessage(
  card: QuestionCardData,
  responses: Record<string, QuestionResponse>,
  labels: { lead: string; other: (value: string) => string }
): string {
  const lines = card.questions
    .filter(question => isAnswered(responses[question.id]))
    .map(question => {
      const { selected, other } = responses[question.id];
      const free = (other ?? '').replace(/\s+/g, ' ').trim();
      const chosen = question.options
        .filter(option => selected.includes(optionKey(option)))
        .map(option => option.label);
      const parts = [...chosen, ...(free ? [labels.other(free)] : [])];
      return `- ${question.header || question.question}: ${parts.join('; ')}`;
    });
  return [labels.lead, ...lines].join('\n');
}
