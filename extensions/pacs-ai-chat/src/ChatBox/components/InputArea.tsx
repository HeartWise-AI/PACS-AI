import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReportTemplate } from '@pacs-ai/extension-core/src/reportTemplates/types';
import { isolateChatKeyEvent } from '../utils/keyboardIsolation';
import { useDotPhrases } from '../hooks/useDotPhrases';

interface InputAreaProps {
  onSubmit: (message: string) => void;
  /** Sending is blocked (answer in flight, history loading, no thread yet). */
  disabled: boolean;
  placeholder?: string;
  isProcessing?: boolean;
  threadId: string | null;
  threadCreationPending?: boolean;
  /**
   * The chat waits for a reply to its question card: a typed message is not sent. The
   * text stays in the field and this hint is shown; `onHeld` lets the chat show the card.
   */
  heldHint?: string;
  onHeld?: () => void;
  /**
   * Starts a report from a dot phrase. It is not a message and needs no chat thread. Absent
   * while the feature is off, an answer is on its way or a question of the chat holds the messages.
   */
  onDotPhrase?: (template: ReportTemplate) => void;
  /** Stops the answer in flight. Present while it can be stopped, in place of the send button. */
  onStop?: () => void;
}

const MAX_INPUT_HEIGHT_PX = 120;

/**
 * The chat input. It stays enabled while an answer is in flight: a disabled
 * field loses keyboard focus, and the next keystrokes then went to the viewer's
 * hotkeys (tool switches, W/L presets, invert, cine). Only sending is blocked;
 * the user can already type the next question.
 *
 * Enter sends, Shift+Enter inserts a newline.
 */
export const InputArea: React.FC<InputAreaProps> = ({
  onSubmit,
  disabled,
  placeholder,
  isProcessing = false,
  threadId,
  threadCreationPending = false,
  heldHint,
  onHeld,
  onDotPhrase,
  onStop,
}) => {
  const { t } = useTranslation('ChatBox');
  const [inputValue, setInputValue] = useState('');
  const [held, setHeld] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const phrases = useDotPhrases(inputValue, !!onDotPhrase);
  const listId = useId();
  const optionId = (index: number) => `${listId}-${index}`;
  const choose = (template: ReportTemplate) => {
    setInputValue('');
    setHeld(false);
    textareaRef.current?.focus();
    onDotPhrase?.(template);
  };

  // Grow with the text, up to a few lines.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT_HEIGHT_PX)}px`;
  }, [inputValue]);

  const canSend =
    !!phrases.exact ||
    (inputValue.trim() !== '' && !disabled && !phrases.waiting && !phrases.unreadable);

  const submit = () => {
    if (phrases.exact) {
      choose(phrases.exact);
      return;
    }
    if (phrases.unreadable) {
      phrases.retry();
      return;
    }
    if (!canSend) {
      return;
    }
    setHeld(!!heldHint);
    if (heldHint) {
      onHeld?.();
      return;
    }
    onSubmit(inputValue.trim());
    setInputValue('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submit();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    isolateChatKeyEvent(e);
    if (phrases.matches.length > 0 && !e.nativeEvent.isComposing) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        phrases.move(e.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey)) {
        e.preventDefault();
        choose(phrases.matches[phrases.active]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        phrases.close();
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const getPlaceholder = () => {
    if (isProcessing) {
      return t('ChatInputBusy');
    }
    if (!threadId) {
      return threadCreationPending ? t('ChatStarting') : t('ChatStartFailedRetry');
    }
    return placeholder || t('ChatInput');
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-b-lg border-t border-white border-opacity-10 p-3"
    >
      {held && heldHint && (
        <p
          className="mb-2 text-xs text-[#C8F469]"
          role="alert"
          data-cy="chat-question-hint"
        >
          {heldHint}
        </p>
      )}
      {phrases.unreadable && (
        <p
          className="mb-2 text-xs text-white"
          role="alert"
          data-cy="chat-phrase-error"
        >
          {phrases.words('ErrorList')}
        </p>
      )}
      <div className="relative">
        {phrases.matches.length > 0 && (
          <ul
            id={listId}
            role="listbox"
            aria-label={phrases.words('DotPhrases')}
            className="chat-phrase-list"
            data-cy="chat-dot-phrases"
          >
            {phrases.matches.map((template, index) => (
              <li
                key={template.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === phrases.active}
                // keep the keyboard focus in the text field
                onMouseDown={e => e.preventDefault()}
                onClick={() => choose(template)}
              >
                <span>{template.dotPhrase}</span>
                <span>{phrases.name(template)}</span>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={textareaRef}
          rows={1}
          value={inputValue}
          onChange={e => setInputValue(e.target.value)}
          onKeyDown={handleKeyDown}
          onKeyUp={isolateChatKeyEvent}
          onKeyPress={isolateChatKeyEvent}
          aria-disabled={disabled || undefined}
          {...(phrases.matches.length > 0
            ? {
                'aria-autocomplete': 'list' as const,
                'aria-controls': listId,
                'aria-activedescendant': optionId(phrases.active),
              }
            : {})}
          aria-label={t('ChatInput')}
          data-cy="chat-input"
          placeholder={getPlaceholder()}
          className="block w-full resize-none overflow-y-auto rounded-2xl bg-[#333633] py-2 px-4 pr-10 text-sm leading-5 text-white focus:outline-none"
          style={{ maxHeight: MAX_INPUT_HEIGHT_PX }}
          autoFocus={threadId !== null}
        />
        {onStop ? (
          <button
            type="button"
            data-cy="chat-stop"
            onClick={onStop}
            onMouseDown={e => e.preventDefault()}
            aria-label={t('ChatInputStop')}
            title={t('ChatInputStop')}
            className="absolute right-2 top-1/2 -translate-y-1/2 transform rounded-full p-1 hover:bg-[#444844]"
          >
            <svg
              className="h-5 w-5 text-white"
              fill="currentColor"
              viewBox="0 0 24 24"
            >
              <rect
                x="6"
                y="6"
                width="12"
                height="12"
                rx="2"
              />
            </svg>
          </button>
        ) : (
          <button
            type="submit"
            data-cy="chat-send"
            disabled={!canSend}
            // keep the keyboard focus in the text field when the button is clicked
            onMouseDown={e => e.preventDefault()}
            aria-label={t('ChatInputSend')}
            className={`absolute right-2 top-1/2 -translate-y-1/2 transform rounded-full p-1 ${
              canSend ? 'opacity-100 hover:bg-[#444844]' : 'cursor-not-allowed opacity-50'
            }`}
          >
            <svg
              className="h-5 w-5 text-white"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"
              />
            </svg>
          </button>
        )}
      </div>
    </form>
  );
};
