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
import locales from '@pacs-ai/extension-core/src/locales';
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

// The words of a reply made on a card (answerMessage, Skip), in each language of the viewer.
const LOCALES = Object.values(locales).flatMap(({ ChatBox }: any) => (ChatBox ? [ChatBox] : []));
const ANSWER_LEADS: string[] = LOCALES.map(words => words.QuestionAnswerLead).filter(Boolean);
const SKIP_MESSAGES: string[] = LOCALES.map(words => words.QuestionSkipMessage).filter(Boolean);

// What the chat backend says of a reply that it kept for nobody (open_patient.py, NOT_KEPT):
// the question can still be replied to, on its own exam.
const NOT_KEPT = /^(Réponse non retenue|Answer not kept)\s?:/;

const label = (question: CardQuestion): string => question.header || question.question;

/** Whether the text of a message is a reply made on this card, as far as its words tell. */
function readsAsReplyTo(card: QuestionCardData, message: string): boolean {
  const said = message.trim();
  return (
    SKIP_MESSAGES.includes(said) ||
    (ANSWER_LEADS.some(lead => said.startsWith(lead)) &&
      card.questions.some(question => said.includes(`\n- ${label(question)}: `)))
  );
}

export interface ChatQuestion {
  id: string;
  /** No reply to it is known. */
  open: boolean;
  /** False when a message of unknown purpose came after it: the backend may not wait any more. */
  sure: boolean;
}

/**
 * The questions asked in a chat, and whether they can still be replied to. Only a reply made on
 * its own card closes one, as in the chat backend: a typed message never does, whoever it is
 * about, nor does a newer question. What is not known leaves a card open: the backend decides.
 * A reply that failed (not sent, or its turn ended in an error) leaves it open, and a message
 * the backend refused because of a question opens the last one again.
 */
export function chatQuestions(all: Message[]): ChatQuestion[] {
  // A report is made in this browser: its dot phrase replies to no question.
  const messages = all.filter(message => !message.reportId);
  const asked: (ChatQuestion & { card: QuestionCardData })[] = [];
  messages.forEach((message, i) => {
    if (message.sender === 'assistant') {
      if (message.questionWaiting && asked.length) {
        // The backend waits for the last question only.
        Object.assign(asked[asked.length - 1], { open: true, sure: true });
      }
      // The card of an answer that was stopped was never asked.
      const card = message.stopped ? null : readQuestionCard(message.text);
      if (card) {
        asked.push({ id: card.id, open: true, sure: true, card });
      }
      return;
    }
    const answer = messages[i + 1];
    if (failed(answer)) {
      return;
    }
    const turn = turnOf(message, answer);
    if (turn && !turn.repliesTo) {
      return; // typed here
    }
    const waiting = asked.filter(({ open }) => open);
    const repliedTo = waiting.filter(({ id, card }) =>
      turn ? turn.repliesTo === id : readsAsReplyTo(card, message.text)
    );
    if (repliedTo.length === 1 && !NOT_KEPT.test(answer?.text ?? '')) {
      repliedTo[0].open = false;
    } else if (!turn || repliedTo.length) {
      (repliedTo.length ? repliedTo : waiting).forEach(question => {
        question.sure = false;
      });
    }
  });
  return asked.map(({ id, open, sure }) => ({ id, open, sure }));
}

/** The last question of a chat. */
export const lastQuestion = (messages: Message[]): ChatQuestion | null =>
  chatQuestions(messages).pop() ?? null;

/**
 * Whether a typed message has to wait for the reply to the last question: only when that one
 * was asked for the patient open now. When it is not known, the chat backend decides.
 */
export function isHeld(messages: Message[], now: Subject | null): boolean {
  const last = lastQuestion(messages);
  return !!last?.open && last.sure && relation(questionSubject(last.id), now) === 'same';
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

/** How many replies to a question the chat backend is known to have stored. */
function storedReplies(all: Message[], questionId: string): number {
  const messages = all.filter(message => !message.reportId);
  const cards = messages.map(message => readQuestionCard(message.text));
  const at = cards.map(card => card?.id).lastIndexOf(questionId);
  const card = cards[at];
  return messages.slice(at + 1).filter((message, i, later) => {
    const answer = later[i + 1];
    const said = answer?.text ?? '';
    const notStored = !!answer?.stopped || (answer?.status === 'error' && !answer.backendMessageId);
    if (message.sender !== 'user' || notStored || INTERRUPTED.test(said) || NOT_KEPT.test(said)) {
      return false;
    }
    const turn = turnOf(message, answer);
    return turn ? turn.repliesTo === questionId : !!card && readsAsReplyTo(card, message.text);
  }).length;
}

/**
 * Whether a question was replied to without this chat box knowing it: in another tab, or
 * by its own reply whose answer was lost (gateway timeout). The backend would take one
 * more reply as a new one. A stored reply already shown here does not count: its turn
 * failed, or the backend has since refused a message because of the question.
 */
export function repliedElsewhere(shown: Message[], stored: Message[], questionId: string): boolean {
  // A reply stopped here is stored too, sometimes without a word that it was cut short.
  const stopped = new Set(shown.map(message => message.stoppedQuestionId));
  const replies = stored.filter(message => !stopped.has(message.id));
  return storedReplies(replies, questionId) > storedReplies(shown, questionId);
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
      return `- ${label(question)}: ${parts.join('; ')}`;
    });
  return [labels.lead, ...lines].join('\n');
}
