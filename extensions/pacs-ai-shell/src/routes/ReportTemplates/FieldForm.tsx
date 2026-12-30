import React, { useId } from 'react';
import {
  MAX_AI_INPUTS,
  MAX_AI_PROMPT_CHARS,
} from '@pacs-ai/extension-core/src/reportTemplates/aiFields';
import { AiSparkle } from '@pacs-ai/extension-core/src/reportTemplates/AiSparkle';
import type { FieldMode } from './builderModel';
import type { Words } from './templateErrors';
import { FIELD, FOCUS, Segmented } from './ui';

/** What the form of a field to insert and the form of a field in the template share. */

/** Fixed or AI, with what the chosen one does. */
export function FieldModeChoice({
  mode,
  words,
  onChange,
}: {
  mode: FieldMode;
  words: Words;
  onChange: (mode: FieldMode) => void;
}) {
  return (
    <div className="grid justify-items-start gap-1">
      <Segmented<FieldMode>
        label={words('FieldMode')}
        value={mode}
        options={[
          { id: 'fixed', label: words('FieldFixed') },
          { id: 'ai', label: words('FieldAi'), icon: <AiSparkle className="mr-1.5" /> },
        ]}
        onChange={onChange}
      />
      <p
        role="status"
        className="text-white/65 text-xs"
        data-cy="field-mode-help"
      >
        {words(mode === 'ai' ? 'FieldAiHelp' : 'FieldFixedHelp')}
      </p>
    </div>
  );
}

/** The author's request, with what AI can and cannot do. */
export function PromptInput({
  value,
  words,
  onChange,
}: {
  value: string;
  words: Words;
  onChange: (prompt: string) => void;
}) {
  const helpId = useId();
  return (
    <>
      <textarea
        className={FIELD}
        rows={3}
        placeholder={words('AiFieldPrompt')}
        aria-label={words('AiFieldPrompt')}
        aria-describedby={helpId}
        maxLength={MAX_AI_PROMPT_CHARS}
        value={value}
        onChange={event => onChange(event.target.value)}
      />
      <p
        id={helpId}
        className="text-white/65 text-xs"
        data-cy="ai-field-help"
      >
        {words('AiFieldPromptHelp')}{' '}
        {words('AiFieldPromptLength', {
          used: String(value.length),
          max: String(MAX_AI_PROMPT_CHARS),
        })}
      </p>
    </>
  );
}

/** The results of a field: those AI reads, or those the report writes. */
export function FieldResults({
  mode,
  results,
  offered,
  nameOf,
  words,
  onChange,
  onReadAll,
}: {
  mode: FieldMode;
  /** Empty for an AI field that reads every result of the template. */
  results: string[];
  offered: { id: string; label: string }[];
  nameOf: (id: string) => string;
  words: Words;
  onChange: (results: string[]) => void;
  onReadAll: () => void;
}) {
  const named = results.map((id, index) => (
    <React.Fragment key={id}>
      {index > 0 && ', '}
      <span className="whitespace-nowrap">
        {nameOf(id)}
        <button
          type="button"
          aria-label={words('FieldResultRemove', { name: nameOf(id) })}
          title={words('FieldResultRemove', { name: nameOf(id) })}
          className={`text-white/65 ml-1 rounded px-0.5 hover:text-white ${FOCUS}`}
          onClick={() => onChange(results.filter(result => result !== id))}
        >
          <svg
            width="8"
            height="8"
            viewBox="0 0 8 8"
            className="inline"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M1 1l6 6M7 1L1 7" />
          </svg>
        </button>
      </span>
    </React.Fragment>
  ));
  const [before, after] = words(mode === 'ai' ? 'AiFieldInputsList' : 'FieldFixedList', {
    inputs: '\n',
  }).split('\n');
  return (
    <>
      <p
        className="text-xs leading-5 text-white/80"
        data-cy="ai-field-inputs"
      >
        {before}
        {results.length ? named : words(mode === 'ai' ? 'AiFieldAllResults' : 'FieldNoResult')}
        {after}{' '}
        {mode === 'ai' && results.length > 0 && (
          <button
            type="button"
            className={`underline hover:text-[#C8F469] ${FOCUS}`}
            onClick={onReadAll}
          >
            {words('AiFieldInputsReset')}
          </button>
        )}
      </p>
      {offered.length > 0 && results.length < MAX_AI_INPUTS && (
        <select
          aria-label={words('FieldResultAdd')}
          className={`${FIELD} bg-[#1E211F]`}
          value=""
          onChange={event => event.target.value && onChange([...results, event.target.value])}
        >
          <option value="">{words('FieldResultAdd')}</option>
          {offered
            .filter(({ id }) => !results.includes(id))
            .map(({ id, label }) => (
              <option
                key={id}
                value={id}
              >
                {label}
              </option>
            ))}
        </select>
      )}
    </>
  );
}
