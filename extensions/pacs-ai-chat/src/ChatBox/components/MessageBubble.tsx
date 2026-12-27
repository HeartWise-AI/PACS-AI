import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ChatActivity, ChatCitation, Message } from '../types';
import {
  CITATION_INDEX_ATTRIBUTE,
  CITATION_RUN_ATTRIBUTE,
  formatCitationDate,
  listLines,
  remarkCitationMarkers,
  remarkRunSources,
  safeLink,
} from '../utils/citations';
import { mergeSources } from '../utils/listedSources';
import { parseStructuredAnswer } from '../utils/structuredAnswer';
import { splitClinicalCards, withoutCardBlocks } from '../utils/clinicalCards';
import { isInterrupted, readQuestionCard, type QuestionAnswer } from '../utils/questionCard';
import { DictationCard, RecommendationCard } from './ClinicalCards';
import { QuestionCard } from './QuestionCard';
import { ThinkingIndicator } from './ThinkingIndicator';
import { ActivitySummary } from './ActivitySummary';
import { CitationChip } from './CitationChip';
import { ReferenceList } from './ReferenceList';
import { StructuredAnswerCards } from './StructuredAnswerCards';
import { FeedbackReasonForm } from './FeedbackReasonForm';
import type { ChatFeedbackEntry } from '../hooks/useChatFeedback';

interface MessageBubbleProps {
  message: Message;
  // Live steps while this message is the thinking placeholder.
  progress?: ChatActivity | null;
  // Shown in it instead of "Thinking".
  notice?: string;
  feedback?: ChatFeedbackEntry | null;
  onFeedback?: (message: Message, type: 'up' | 'down') => void;
  // Saves the reason and comment of a thumbs down.
  onFeedbackDetails?: (message: Message, category: string, comment: string) => void;
  onRetryMessage?: (question: string, mark?: QuestionAnswer) => void;
  // Id of the question card that still has no reply, if any.
  openQuestionId?: string;
  // Sends the reply to a question card; absent while the chat is busy.
  onQuestionReply?: (message: string, mark: QuestionAnswer) => void;
}

const NO_CITATIONS: ChatCitation[] = [];

function ScrollingTable(props: React.TableHTMLAttributes<HTMLTableElement>) {
  const { t } = useTranslation('ChatBox');
  return (
    <div
      className="markdown-table-wrapper"
      role="region"
      aria-label={t('TableScrolls')}
      tabIndex={0}
    >
      <table {...props} />
    </div>
  );
}

/** " (Completed Dec 25, 2026, 2:31 PM)" after the model of a result. */
function RunCompleted({ at }: { at?: string | null }) {
  const { t, i18n } = useTranslation('ChatBox');
  const date = formatCitationDate(at, i18n?.language);
  return (
    <span
      className="opacity-75"
      data-cy="chat-run-completed"
    >
      {` (${t('CitationCompletedAt', { date, defaultValue: `Completed ${date}` })})`}
    </span>
  );
}

/** The time of a message in the language of the viewer, or of the browser when that is not one. */
function messageTime(at: Date, locale?: string): string {
  const style = { hour: '2-digit', minute: '2-digit' } as const;
  try {
    return at.toLocaleTimeString(locale || [], style);
  } catch (_notALanguage) {
    return at.toLocaleTimeString([], style);
  }
}

// Built once per set of citations and answer: react-markdown mounts these as component
// types, so a new function on every render would remount the chips and close
// an open citation popover.
function useMarkdownRendering(citations: ChatCitation[], text: string) {
  return useMemo(() => {
    const byIndex = new Map(citations.map(citation => [citation.index, citation]));
    return {
      remarkPlugins: [
        remarkGfm,
        // The lines of the whole answer: each of its cards is a document of its own.
        [remarkRunSources, { citations, lines: listLines(text) }],
        [remarkCitationMarkers, { indexes: Array.from(byIndex.keys()) }],
      ] as React.ComponentProps<typeof ReactMarkdown>['remarkPlugins'],
      components: {
        a: ({ node: _node, href, children, ...props }) => {
          const link = safeLink(href);
          return link ? (
            <a
              {...props}
              href={link}
              target="_blank"
              rel="noopener noreferrer"
            >
              {children}
            </a>
          ) : (
            <span>{children}</span>
          );
        },
        img: ({ node: _node, alt }) => <span>{alt ? `[Image: ${alt}]` : '[Image omitted]'}</span>,
        table: ({ node: _node, ...props }) => <ScrollingTable {...props} />,
        // A "[n]" marker with a citation (see remarkCitationMarkers).
        sup: ({ node: _node, children, ...props }) => {
          const citation = byIndex.get(Number(props[CITATION_INDEX_ATTRIBUTE]));
          if (!citation) {
            return <sup {...props}>{children}</sup>;
          }
          // The line of a run begins with the name of its model.
          const isRun = !!props[CITATION_RUN_ATTRIBUTE];
          return (
            <>
              {isRun && citation.kind === 'model_result' && (
                <RunCompleted at={citation.completedAt} />
              )}
              <CitationChip
                citation={citation}
                numberOnly={isRun}
              />
            </>
          );
        },
      } as React.ComponentProps<typeof ReactMarkdown>['components'],
    };
  }, [citations, text]);
}

const ANSWER_LANGUAGE_SOURCE_KEYS: Record<string, string> = {
  message_request: 'AnswerLanguageSourceRequest',
  conversation_request: 'AnswerLanguageSourceRequest',
  message_language: 'AnswerLanguageSourceTyped',
  client: 'AnswerLanguageSourceClient',
  conversation: 'AnswerLanguageSourceConversation',
  default: 'AnswerLanguageSourceDefault',
};

/** Small FR / EN tag: the language the chat backend answered in, and why (tooltip). */
const AnswerLanguageBadge: React.FC<{ language: 'en' | 'fr'; source?: string }> = ({
  language,
  source,
}) => {
  const { t } = useTranslation('ChatBox');
  const sourceKey = source ? ANSWER_LANGUAGE_SOURCE_KEYS[source] : undefined;
  const languageName = t(language === 'fr' ? 'AnswerLanguageFr' : 'AnswerLanguageEn');
  // A reason the viewer does not know (a newer backend) is not shown as a raw code.
  const title = sourceKey
    ? t('AnswerLanguage', { language: languageName, source: t(sourceKey) })
    : t('AnswerLanguageNoReason', { language: languageName });
  return (
    <span
      className="rounded border border-current px-1 text-[10px] font-semibold uppercase leading-4"
      data-testid="answer-language"
      title={title}
      aria-label={title}
    >
      {language}
    </span>
  );
};

export const MessageBubble: React.FC<MessageBubbleProps> = ({
  message,
  progress = null,
  notice,
  feedback,
  onFeedback,
  onFeedbackDetails,
  onRetryMessage,
  openQuestionId,
  onQuestionReply,
}) => {
  const { t, i18n } = useTranslation('ChatBox');
  const vote = feedback?.vote ?? null;
  const isUser = message.sender === 'user';
  const isAssistant = message.sender === 'assistant';
  const citations = (isAssistant && message.citations) || NO_CITATIONS;
  // A stopped answer is only said to be stopped, whatever was written of it.
  const isAnswer = isAssistant && !message.isThinking && !message.stopped;
  const hasReferences = isAnswer && citations.length > 0;
  const otherSources = t('CitationOtherSources', { defaultValue: 'not in the references below' });
  // One list of sources: the references take the place of the one written in the answer.
  const merged = useMemo(
    () => (hasReferences ? mergeSources(message.text || '', citations, otherSources) : null),
    [hasReferences, message.text, citations, otherSources]
  );
  const text = merged ? merged.text : message.text || '';
  const markdown = useMarkdownRendering(citations, text);
  const clinical = useMemo(() => (isAnswer ? splitClinicalCards(text) : null), [isAnswer, text]);
  const structured = useMemo(
    () => (isAnswer && !clinical ? parseStructuredAnswer(withoutCardBlocks(text)) : null),
    [isAnswer, text, clinical]
  );
  const question = useMemo(
    () => (isAnswer ? readQuestionCard(message.text) : null),
    [isAnswer, message.text]
  );
  const wide = !!(structured || clinical || question);
  // A table needs the room: a line of a Markdown table made of bars and dashes only.
  const hasTable =
    isAnswer &&
    text.split('\n').some(line => {
      const row = line.trim();
      return row.startsWith('|') && row.includes('-') && [...row].every(c => '|-: \t'.includes(c));
    });

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`${wide || hasTable || hasReferences ? 'max-w-[94%]' : 'max-w-[80%]'} rounded-lg px-4 py-2 ${
          isUser
            ? 'bg-gradient-to-r from-[rgba(100,180,100,0.7)] to-[rgba(180,230,100,0.7)] text-white'
            : 'bg-[#333633] text-white'
        }`}
      >
        <div className={wide ? 'text-sm' : 'whitespace-pre-wrap text-sm'}>
          {message.isThinking ? (
            <ThinkingIndicator
              activity={progress}
              startedAt={message.timestamp}
              notice={notice}
            />
          ) : clinical ? (
            <div
              className="chat-structured-answer"
              data-cy="chat-clinical-answer"
            >
              {clinical.map((part, idx) => {
                if (part.kind === 'card') {
                  return part.card.type === 'management' ? (
                    <RecommendationCard
                      key={`card-${idx}`}
                      card={part.card}
                      markdownComponents={markdown.components}
                      remarkPlugins={markdown.remarkPlugins}
                    />
                  ) : (
                    <DictationCard
                      key={`card-${idx}`}
                      card={part.card}
                      markdownComponents={markdown.components}
                      remarkPlugins={markdown.remarkPlugins}
                    />
                  );
                }
                const partStructured = parseStructuredAnswer(part.text);
                return partStructured ? (
                  <StructuredAnswerCards
                    key={`part-${idx}`}
                    structured={partStructured}
                    citations={citations}
                    markdownComponents={markdown.components}
                    remarkPlugins={markdown.remarkPlugins}
                  />
                ) : (
                  <ReactMarkdown
                    key={`part-${idx}`}
                    className="markdown-content"
                    components={markdown.components}
                    remarkPlugins={markdown.remarkPlugins}
                  >
                    {part.text}
                  </ReactMarkdown>
                );
              })}
            </div>
          ) : structured ? (
            <StructuredAnswerCards
              structured={structured}
              citations={citations}
              markdownComponents={markdown.components}
              remarkPlugins={markdown.remarkPlugins}
            />
          ) : (
            <ReactMarkdown
              className="markdown-content"
              components={markdown.components}
              remarkPlugins={markdown.remarkPlugins}
            >
              {/* The server's own reason (a restart) is kept. */}
              {message.stopped && !isInterrupted(message.text)
                ? t('AnswerStopped')
                : isAssistant && message.status === 'error' && !message.text
                  ? t('ChatErrorService')
                  : withoutCardBlocks(text).trim()}
            </ReactMarkdown>
          )}
        </div>
        {question && (
          <div className="mt-2 text-sm">
            <QuestionCard
              card={question}
              open={question.id === openQuestionId}
              onReply={onQuestionReply}
            />
          </div>
        )}
        {hasReferences && (
          <ReferenceList
            citations={citations}
            merged={merged}
            markdown={markdown}
          />
        )}
        {isAssistant && !message.isThinking && message.activity && (
          <ActivitySummary activity={message.activity} />
        )}
        <div className="mt-1 flex items-center justify-between">
          <span className="flex items-center gap-2 text-xs opacity-70">
            {messageTime(message.timestamp, i18n?.language)}
            {isAssistant && message.responseLanguage && (
              <AnswerLanguageBadge
                language={message.responseLanguage}
                source={message.responseLanguageSource}
              />
            )}
          </span>
          {/* While a question waits, only a reply to it can be sent again; a typed message can after it. */}
          {isAssistant &&
            !message.isThinking &&
            message.retryText &&
            onRetryMessage &&
            (message.retryAnswer
              ? message.replyStored || message.retryAnswer.question_id === openQuestionId
              : !openQuestionId) && (
              <button
                type="button"
                data-cy="chat-retry-button"
                onClick={() =>
                  message.retryAnswer
                    ? onRetryMessage(message.retryText as string, message.retryAnswer)
                    : onRetryMessage(message.retryText as string)
                }
                className="rounded border border-white/30 px-2 py-0.5 text-xs text-gray-200 hover:bg-white/10"
              >
                {t('RetryQuestion')}
              </button>
            )}
          {/* A local error (nothing stored for it) cannot be voted on: it offers "Try again". */}
          {isAssistant &&
            !message.isThinking &&
            onFeedback &&
            !message.stopped &&
            !(message.status === 'error' && !message.backendMessageId) && (
              <div className="flex gap-2 text-gray-400">
                <button
                  type="button"
                  onClick={() => onFeedback(message, 'up')}
                  disabled={feedback?.status === 'saving'}
                  className={`transition-colors ${
                    vote === 'up' ? 'text-green-500' : 'hover:text-green-400'
                  }`}
                  aria-label={t('FeedbackThumbsUp')}
                  aria-pressed={vote === 'up'}
                  title={t('FeedbackThumbsUp')}
                >
                  <svg
                    className="h-4 w-4"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      d="M14 10h4.764a2 2 0 011.789 2.894l-3.5 7A2 2 0 0115.263 21h-4.017c-.163 0-.326-.02-.485-.06L7 20m7-10V5a2 2 0 00-2-2h-.095c-.5 0-.905.405-.905.905 0 .714-.211 1.412-.608 2.006L7 11v9m7-10h-2M7 20H5a2 2 0 01-2-2v-6a2 2 0 012-2h2.5"
                    />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={() => onFeedback(message, 'down')}
                  disabled={feedback?.status === 'saving'}
                  className={`transition-colors ${
                    vote === 'down' ? 'text-red-500' : 'hover:text-red-400'
                  }`}
                  aria-label={t('FeedbackThumbsDown')}
                  aria-pressed={vote === 'down'}
                  title={t('FeedbackThumbsDown')}
                >
                  <svg
                    className="h-4 w-4"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="2"
                      d="M10 14H5.236a2 2 0 01-1.789-2.894l3.5-7A2 2 0 018.737 3h4.017c.163 0 .326.02.485.06L17 4m-7 10v5a2 2 0 002 2h.095c.5 0 .905-.405.905-.905 0-.714.211-1.412.608-2.006L17 13V4m-7 10h2m5-10h2a2 2 0 012 2v6a2 2 0 01-2 2h-2.5"
                    />
                  </svg>
                </button>
              </div>
            )}
        </div>
        {isAssistant &&
          feedback?.status === 'error' &&
          !(vote === 'down' && message.backendMessageId) && (
            <p
              className="mt-1 text-xs text-red-300"
              role="alert"
            >
              {t('FeedbackSaveError')}
            </p>
          )}
        {isAssistant &&
          vote === 'down' &&
          message.backendMessageId &&
          onFeedbackDetails &&
          feedback && (
            <FeedbackReasonForm
              entry={feedback}
              onSave={(category, comment) => onFeedbackDetails(message, category, comment)}
            />
          )}
      </div>
    </div>
  );
};
