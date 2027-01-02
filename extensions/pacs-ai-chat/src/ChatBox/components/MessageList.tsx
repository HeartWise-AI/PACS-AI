import React, { useRef, useEffect, useMemo } from 'react';
import type { ChatActivity, Message } from '../types';
import type { ChatFeedbackEntry } from '../hooks/useChatFeedback';
import { useQuestionAtTop } from '../hooks/useQuestionAtTop';
import { chatQuestions, isHeld, type QuestionAnswer } from '../utils/questionCard';
import { questionSubject, relation, type Subject } from '../utils/turnSubject';
import { MessageBubble } from './MessageBubble';
import { EmptyState } from './EmptyState';

interface MessageListProps {
  messages: Message[];
  isLoading: boolean;
  errorDetails: string;
  // Live steps of the message in flight, shown in the thinking bubble.
  progress?: ChatActivity | null;
  // Shown in the thinking bubble instead of "Thinking".
  notice?: string;
  onRetry: () => void;
  messageFeedback: Record<string, ChatFeedbackEntry>;
  onFeedback: (message: Message, type: 'up' | 'down') => void;
  onFeedbackDetails?: (message: Message, category: string, comment: string) => void;
  // Sends the question of a failed answer again; absent while the chat is busy.
  onRetryMessage?: (question: string, mark: QuestionAnswer | undefined, failedId: string) => void;
  // Sends the reply to a question card; absent while the chat is busy.
  onQuestionReply?: (message: string, mark: QuestionAnswer) => void;
  // The exam the next message is about: a question asked for another patient says so.
  subject?: Subject | null;
  // The report of a message made from a dot phrase.
  renderReport?: (reportId: string) => React.ReactNode;
}

/** Whether the only news is what the numbers of an answer refer to: its reader stays in place. */
function onlyCitationsCame(before: Message[], after: Message[]): boolean {
  let came = false;
  const isSame =
    before.length === after.length &&
    after.every((message, idx) => {
      const old = before[idx];
      if (message === old) {
        return true;
      }
      came = came || message.citations !== old.citations;
      return (
        message.id === old.id && message.text === old.text && message.isThinking === old.isThinking
      );
    });
  return isSame && came;
}

// This near the end, the reader is at the end.
const AT_END_PX = 48;

const idsOf = ({ id, backendMessageId, stoppedQuestionId }: Message) => [
  id,
  backendMessageId,
  stoppedQuestionId,
];

const lastAskedAt = (messages: Message[]) =>
  messages.map(({ sender }) => sender === 'user').lastIndexOf(true);

/**
 * Whether the chat now has a new last question (sent here or in another tab, or moved down by
 * messages that came before it), or is another chat.
 */
function whatCame(before: Message[], after: Message[]): 'question' | 'other chat' | null {
  const known = new Set(before.flatMap(idsOf).filter(Boolean));
  const isKnown = (message?: Message) => !!message && idsOf(message).some(id => known.has(id));
  const last = after[after.length - 1];
  const at = lastAskedAt(after);
  const isAnswered = at < after.length - 1 && !last.isThinking && !last.reportId;
  if (!after.some(isKnown)) {
    return at < 0 || isAnswered ? 'other chat' : 'question';
  }
  if (at < 0) {
    return null;
  }
  if (!isKnown(after[at])) {
    // A question stored since has another id, but its answer is known.
    return isKnown(after[at + 1]) ? null : 'question';
  }
  const askedAt = lastAskedAt(before);
  return at > askedAt && before[askedAt]?.id === after[at].id ? 'question' : null;
}

// The card of a message: a report above may have its own questions.
export const OPEN_CARD =
  '[data-sender="assistant"] [data-cy="chat-question-card"][data-open="true"]';

export const MessageList: React.FC<MessageListProps> = ({
  messages,
  isLoading,
  errorDetails,
  progress = null,
  notice,
  onRetry,
  messageFeedback,
  onFeedback,
  onFeedbackDetails,
  onRetryMessage,
  onQuestionReply,
  subject = null,
  renderReport,
}) => {
  const roomRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const floorRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const questionAtTop = useQuestionAtTop(roomRef, contentRef, floorRef);

  const questions = useMemo(() => chatQuestions(messages), [messages]);
  const question = questions[questions.length - 1];
  const openQuestionIds = questions.filter(({ open }) => open).map(({ id }) => id);
  const otherPatientQuestionIds = questions
    .filter(({ id }) => relation(questionSubject(id), subject) === 'other')
    .map(({ id }) => id);
  const held = isHeld(messages, subject);
  const last = messages.filter(message => !message.reportId).pop();

  const scrolledTo = useRef<Message[]>([]);
  // The end of an opened chat is followed until the reader scrolls up, and again once back at it.
  // Once a question is sent, the reader stays at the question.
  const followsEnd = useRef(true);
  const scrollTop = useRef(0);
  const handleScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const room = event.currentTarget;
    if (event.target !== room) {
      return; // a wide table
    }
    if (room.scrollHeight - room.scrollTop - room.clientHeight < AT_END_PX) {
      followsEnd.current = true;
    } else if (room.scrollTop < scrollTop.current) {
      // Down but not at the end: a smooth scroll on its way there.
      followsEnd.current = false;
    }
    scrollTop.current = room.scrollTop;
  };

  useEffect(() => {
    const before = scrolledTo.current;
    scrolledTo.current = messages;
    if (before !== messages) {
      const came = whatCame(before, messages);
      if (came === 'question') {
        questionAtTop.show();
        return;
      }
      if (came === 'other chat') {
        questionAtTop.release();
        followsEnd.current = true;
      } else if (onlyCitationsCame(before, messages)) {
        return;
      }
    }
    if (questionAtTop.isOn.current || !followsEnd.current) {
      return;
    }
    const end = messagesEndRef.current;
    const references = end?.previousElementSibling?.querySelector<HTMLElement>(
      '[data-cy="chat-references"]'
    );
    // A long list of references would push the answer out of sight: stop at its title.
    if (references && references.offsetHeight > (roomRef.current?.clientHeight ?? 0) / 2) {
      references.firstElementChild?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    } else {
      end?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, progress?.steps.length, questionAtTop]);

  // A card that waits for a choice is never left out of sight.
  const openCard = question?.open ? question.id : undefined;
  useEffect(() => {
    if (openCard && questionAtTop.isOn.current) {
      const cards = contentRef.current?.querySelectorAll(OPEN_CARD);
      cards?.[cards.length - 1]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [openCard, questionAtTop]);

  return (
    <div
      ref={roomRef}
      className="flex-1 scroll-py-4 overflow-y-auto p-4 outline-none"
      // Focused by a click on a message: the arrow and page keys then scroll the messages.
      tabIndex={-1}
      onScroll={handleScroll}
      data-cy="chat-messages"
    >
      <div className="relative h-0">
        <div
          ref={floorRef}
          className="pointer-events-none absolute h-px w-px"
          aria-hidden="true"
          data-cy="chat-floor"
          hidden
        />
      </div>
      <div
        ref={contentRef}
        className={messages.length === 0 ? 'h-full' : 'space-y-4'}
      >
        {messages.length === 0 ? (
          <EmptyState
            isLoading={isLoading}
            errorDetails={errorDetails}
            onRetry={onRetry}
          />
        ) : (
          messages.map(message =>
            message.reportId && message.sender === 'assistant' ? (
              <React.Fragment key={message.id}>{renderReport?.(message.reportId)}</React.Fragment>
            ) : (
              <MessageBubble
                key={message.id}
                message={message}
                progress={message.isThinking ? progress : null}
                notice={message.isThinking ? notice : undefined}
                feedback={messageFeedback[message.id]}
                onFeedback={onFeedback}
                onFeedbackDetails={onFeedbackDetails}
                onRetryMessage={
                  onRetryMessage &&
                  // Once the chat went on, its place is gone.
                  (!message.retryTurnId || message === last)
                    ? (question, mark) => onRetryMessage(question, mark, message.id)
                    : undefined
                }
                openQuestionIds={openQuestionIds}
                otherPatientQuestionIds={otherPatientQuestionIds}
                held={held}
                onQuestionReply={onQuestionReply}
              />
            )
          )
        )}
        <div ref={messagesEndRef} />
      </div>
    </div>
  );
};
