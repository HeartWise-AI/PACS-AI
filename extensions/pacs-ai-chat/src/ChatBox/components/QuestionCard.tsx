import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  answerMessage,
  isAnswered,
  optionKey,
  type CardQuestion,
  type QuestionAnswer,
  type QuestionCardData,
  type QuestionOption,
  type QuestionResponse,
} from '../utils/questionCard';

const NOTHING: QuestionResponse = { selected: [], other: null };
const MAX_OTHER_CHARS = 500;

/** A label longer than this does not fit a column: the choices of its question are rows. */
const MAX_COLUMN_CHARS = 20;

interface QuestionCardProps {
  card: QuestionCardData;
  /** No reply yet: choices, "Other" and Skip are shown. */
  open: boolean;
  /** Said under the title. */
  note?: string;
  /** Sends the reply; absent while the chat cannot send. */
  onReply?: (message: string, mark: QuestionAnswer) => void;
  /**
   * The questions of a report template: the answers go to this browser's report, not to
   * the chat, so they are given as chosen. Skip keeps the choices made and skips the rest.
   */
  onResponses?: (responses: Record<string, QuestionResponse>, skipRest: boolean) => void;
  /** Words of a report's card, in the language of the report. */
  labels?: { title: string; send: string; skip: string; other: string };
}

/** The questions of the chat to the clinician. Nothing is preselected. */
export function QuestionCard({
  card,
  open,
  note,
  onReply,
  onResponses,
  labels,
}: QuestionCardProps) {
  const { t } = useTranslation('ChatBox');
  const canReply = !!(onReply || onResponses);
  const title = labels?.title ?? t('QuestionTitle');
  const otherLabel = labels?.other ?? t('QuestionOther');
  const [responses, setResponses] = useState<Record<string, QuestionResponse>>({});

  const update = (id: string, change: (current: QuestionResponse) => QuestionResponse) =>
    setResponses(all => ({ ...all, [id]: change(all[id] ?? NOTHING) }));

  /** The choices that can stand beside another one. */
  const withoutExclusive = (question: CardQuestion, selected: string[]) =>
    selected.filter(key => !question.options.some(o => o.exclusive && optionKey(o) === key));

  const toggleOption = (question: CardQuestion, option: QuestionOption) =>
    update(question.id, ({ selected, other }) => {
      const key = optionKey(option);
      const on = selected.includes(key);
      if (question.multiSelect && !option.exclusive) {
        return {
          selected: on
            ? selected.filter(item => item !== key)
            : [...withoutExclusive(question, selected), key],
          other,
        };
      }
      return { selected: on ? [] : [key], other: null };
    });

  const toggleOther = (question: CardQuestion) =>
    update(question.id, ({ selected, other }) => ({
      selected: question.multiSelect ? withoutExclusive(question, selected) : [],
      other: other === null ? '' : null,
    }));

  const answered = card.questions.some(question => isAnswered(responses[question.id]));
  const reply = () => {
    if (onResponses) {
      onResponses(responses, false);
      return;
    }
    onReply?.(
      answerMessage(card, responses, {
        lead: t('QuestionAnswerLead'),
        other: value => t('QuestionOtherAnswer', { value, interpolation: { escapeValue: false } }),
      }),
      { question_id: card.id, skipped: false }
    );
  };
  const skip = () =>
    onResponses
      ? onResponses(responses, true)
      : onReply?.(t('QuestionSkipMessage'), { question_id: card.id, skipped: true });

  return (
    <section
      className="chat-summary-card chat-clinical-card chat-question-card"
      data-cy="chat-question-card"
      data-open={open}
      aria-label={title}
    >
      <div className="chat-summary-header">
        <span className="chat-summary-badge">{title}</span>
      </div>
      {note && (
        <div
          className="chat-dictation-footer"
          data-cy="chat-question-note"
        >
          {note}
        </div>
      )}
      {card.questions.map(question => {
        const response = responses[question.id] ?? NOTHING;
        return (
          <fieldset
            key={question.id}
            className="chat-question"
            disabled={!canReply}
          >
            <legend>{question.question}</legend>
            {open && (
              <div
                className="chat-question-options"
                // The choices of a report have one width in each question.
                data-layout={
                  !onResponses
                    ? undefined
                    : question.options.some(option => option.label.length > MAX_COLUMN_CHARS)
                      ? 'rows'
                      : 'columns'
                }
              >
                {question.options.map(option => (
                  <button
                    key={optionKey(option)}
                    type="button"
                    className="chat-question-option"
                    aria-pressed={response.selected.includes(optionKey(option))}
                    onClick={() => toggleOption(question, option)}
                  >
                    {option.label}
                    {option.description && <small>{option.description}</small>}
                  </button>
                ))}
                {question.allowOther && (
                  <button
                    type="button"
                    className="chat-question-option"
                    aria-pressed={response.other !== null}
                    onClick={() => toggleOther(question)}
                  >
                    {otherLabel}
                  </button>
                )}
              </div>
            )}
            {open && response.other !== null && (
              <input
                type="text"
                className="chat-question-text"
                value={response.other}
                maxLength={MAX_OTHER_CHARS}
                autoFocus
                aria-label={`${question.question} ${otherLabel}`}
                onChange={event => {
                  const { value } = event.target;
                  update(question.id, current => ({ ...current, other: value }));
                }}
              />
            )}
          </fieldset>
        );
      })}
      {open ? (
        <div className="chat-question-actions">
          <button
            type="button"
            className="chat-question-send"
            data-cy="chat-question-send"
            disabled={!canReply || !answered}
            onClick={reply}
          >
            {labels?.send ?? t('QuestionSend')}
          </button>
          <button
            type="button"
            className="chat-clinical-copy"
            data-cy="chat-question-skip"
            disabled={!canReply}
            onClick={skip}
          >
            {labels?.skip ?? t('QuestionSkip')}
          </button>
        </div>
      ) : (
        <div className="chat-dictation-footer">{t('QuestionClosed')}</div>
      )}
    </section>
  );
}
