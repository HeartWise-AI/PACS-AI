import React, { useRef, useEffect, useMemo } from 'react';
import type { ChatActivity, Message } from '../types';
import type { ChatFeedbackEntry } from '../hooks/useChatFeedback';
import { lastQuestion, type QuestionAnswer } from '../utils/questionCard';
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

/** Whether the reader just sent the last question or phrase, or these are the messages of another chat. */
function isSentOrOtherChat(before: Message[], after: Message[]): boolean {
  const idsOf = ({ id, backendMessageId, stoppedQuestionId }: Message) => [
    id,
    backendMessageId,
    stoppedQuestionId,
  ];
  const known = new Set(before.flatMap(idsOf).filter(Boolean));
  const isKnown = (message?: Message) => !!message && idsOf(message).some(id => known.has(id));
  const last = after[after.length - 1];
  const asked = after[after.length - 2];
  return (
    !after.some(isKnown) ||
    (!!(last.isThinking || last.reportId) && asked?.sender === 'user' && !isKnown(asked))
  );
}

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
  renderReport,
}) => {
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const question = useMemo(() => lastQuestion(messages), [messages]);
  const last = messages.filter(message => !message.reportId).pop();

  const scrolledTo = useRef<Message[]>([]);
  // The end is followed until the reader scrolls up, and again once back at it.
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
      if (isSentOrOtherChat(before, messages)) {
        followsEnd.current = true;
      } else if (onlyCitationsCame(before, messages)) {
        return;
      }
    }
    if (!followsEnd.current) {
      return;
    }
    const end = messagesEndRef.current;
    const references = end?.previousElementSibling?.querySelector<HTMLElement>(
      '[data-cy="chat-references"]'
    );
    // A long list of references would push the answer out of sight: stop at its title.
    if (references && references.offsetHeight > (end?.parentElement?.clientHeight ?? 0) / 2) {
      references.firstElementChild?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    } else {
      end?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, progress?.steps.length]);

  return (
    <div
      className="flex-1 space-y-4 overflow-y-auto p-4 outline-none"
      // Focused by a click on a message: the arrow and page keys then scroll the messages.
      tabIndex={-1}
      onScroll={handleScroll}
      data-cy="chat-messages"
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
              openQuestionId={question?.open ? question.id : undefined}
              onQuestionReply={onQuestionReply}
            />
          )
        )
      )}
      <div ref={messagesEndRef} />
    </div>
  );
};
