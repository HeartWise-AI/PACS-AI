import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  MAX_AI_FIELDS,
  MAX_AI_PROMPT_CHARS,
} from '@pacs-ai/extension-core/src/reportTemplates/aiFields';
import { inLanguage } from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import type {
  ReportLanguage,
  ReportText,
  TemplateItem,
  TemplateQuestion,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import {
  aiFieldItem,
  choicesProblem,
  newQuestion,
  offeredAiExamples,
  previewElement,
  tidyPrompt,
  type LibraryEntry,
} from './builderModel';
import type { SampleCase } from './samples';
import type { Words } from './templateErrors';
import { FIELD, FOCUS, PRIMARY } from './ui';

export interface Insertion {
  item: TemplateItem;
  title: ReportText;
  /** A question the template does not hold yet. */
  question?: TemplateQuestion;
}

type Tab = 'models' | 'questions' | 'rules' | 'ai';

interface Row {
  key: string;
  label: string;
  source: string;
  value: string;
  tone: 'plain' | 'missing' | 'predicted';
  evidence?: string;
  insertion: Insertion;
}

const matches = (text: string, search: string) => {
  const plain = (value: string) =>
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  return plain(search)
    .split(/\s+/)
    .every(word => plain(text).includes(word));
};

export function InsertPopover({
  entries,
  libraryError,
  questions,
  offeredQuestions,
  sampleCase,
  language,
  words,
  onInsert,
  onBlank,
  examType = '',
  aiFields,
}: {
  entries: LibraryEntry[];
  /** Why the model results cannot be listed. */
  libraryError?: string;
  /** Of this template. */
  questions: TemplateQuestion[];
  /** Of the built-in templates. */
  offeredQuestions: TemplateQuestion[];
  sampleCase: SampleCase;
  language: ReportLanguage;
  words: Words;
  onInsert: (insertion: Insertion) => void;
  /** Absent when inserting inside a section. */
  onBlank?: () => void;
  examType?: string;
  /** The ids of the AI fields of this template; absent while AI fields are off. */
  aiFields?: string[];
}) {
  const [tab, setTab] = useState<Tab>('models');
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(0);
  const [label, setLabel] = useState('');
  const [choices, setChoices] = useState('');
  const [otherLabel, setOtherLabel] = useState('');
  const [otherChoices, setOtherChoices] = useState('');
  const [several, setSeveral] = useState(false);
  const [aiLabel, setAiLabel] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiInputs, setAiInputs] = useState<string[]>([]);
  // The title of an example in both languages, while the author has not written another.
  const [aiExampleLabel, setAiExampleLabel] = useState<ReportText | null>(null);
  const listId = useId();
  const listRef = useRef<HTMLUListElement>(null);

  const rows = useMemo<Row[]>(() => {
    if (tab === 'questions') {
      const own = questions.map(question => question.id);
      return [...questions, ...offeredQuestions.filter(item => !own.includes(item.id))].map(
        question => ({
          key: question.id,
          label: inLanguage(question.label, language),
          source: own.includes(question.id) ? words('InThisTemplate') : '',
          value: question.options.map(option => inLanguage(option.label, language)).join(', '),
          tone: 'missing' as const,
          insertion: {
            item: { type: 'question' as const, question: question.id },
            title: question.label,
            question: own.includes(question.id) ? undefined : question,
          },
        })
      );
    }
    return entries
      .filter(entry => entry.tab === tab)
      .map(entry => {
        const preview = previewElement(entry.id, entry, sampleCase, language, words('NotAssessed'));
        const names = (measured: boolean) =>
          entry.models.filter(model => model.measured === measured).map(model => model.name);
        const models = names(false).join(', ');
        const measured = names(true).length > 0;
        return {
          key: entry.id,
          label: inLanguage(entry.label, language),
          source:
            measured && models
              ? words('MeasuredFirst', { models })
              : measured
                ? words('MeasuredEcho')
                : models || words('Rules'),
          value: preview.text,
          tone: preview.missing ? 'missing' : preview.kind === 'predicted' ? 'predicted' : 'plain',
          evidence:
            tab === 'models'
              ? words('Evidence', { evidence: entry.evidence || words('EvidenceNotStated') })
              : undefined,
          insertion: { item: { type: 'element' as const, element: entry.id }, title: entry.label },
        };
      });
  }, [tab, entries, questions, offeredQuestions, sampleCase, language, words]);

  const shown = rows.filter(row => matches(`${row.label} ${row.source}`, search));
  const current = Math.min(active, Math.max(0, shown.length - 1));
  useEffect(() => setActive(0), [tab, search]);
  useEffect(() => {
    listRef.current?.children[current]?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);

  // An api-pacs that takes one answer only refuses a template with such a question. One that
  // knows it has it in a built-in template.
  const severalKnown = offeredQuestions.some(question => question.multiple);
  const question = newQuestion(
    { label, choices, otherLabel, otherChoices },
    several && severalKnown,
    language,
    [...questions, ...offeredQuestions].map(item => item.id)
  );
  const problem = choicesProblem({ choices, otherChoices });
  const inOther = { language: words(language === 'fr' ? 'InEnglish' : 'InFrench') };
  const text = (value: string) => ({ fr: '', en: '', [language]: value }) as ReportText;
  const addQuestion = () => {
    if (question) {
      onInsert({
        item: { type: 'question', question: question.id },
        title: question.label,
        question,
      });
    }
  };

  const known = useMemo(() => new Map(entries.map(entry => [entry.id, entry])), [entries]);
  const examples = useMemo(
    () => offeredAiExamples(new Set(known.keys()), examType),
    [known, examType]
  );
  const aiFull = (aiFields?.length ?? 0) >= MAX_AI_FIELDS;
  const aiReady = !aiFull && !!aiLabel.trim() && !!tidyPrompt(aiPrompt);
  const addAiField = () => {
    const typed = aiLabel.trim();
    const title =
      aiExampleLabel && inLanguage(aiExampleLabel, language) === typed
        ? aiExampleLabel
        : text(typed);
    onInsert({
      item: aiFieldItem(title, aiPrompt.slice(0, MAX_AI_PROMPT_CHARS), aiInputs, aiFields ?? []),
      title,
    });
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: 'models', label: words('ModelResults') },
    { id: 'questions', label: words('Questions') },
    { id: 'rules', label: words('Rules') },
    ...(aiFields ? [{ id: 'ai' as const, label: words('AiField') }] : []),
  ];
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current + step + shown.length) % Math.max(1, shown.length));
    } else if (event.key === 'Enter' && shown[current]) {
      event.preventDefault();
      onInsert(shown[current].insertion);
    }
  };

  return (
    <div data-cy="insert-popover">
      {/* The AI field is written, not searched for: its tab has neither search nor list. */}
      <input
        type="text"
        role="combobox"
        hidden={tab === 'ai'}
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={shown[current] ? `${listId}-${current}` : undefined}
        autoFocus
        className={FIELD}
        placeholder={words('Search')}
        aria-label={words('Search')}
        value={search}
        onChange={event => setSearch(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <div
        role="tablist"
        className="mt-2 flex gap-6 px-3 text-sm"
      >
        {tabs.map(item => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`border-b-2 pb-1.5 ${FOCUS} ${
              tab === item.id
                ? 'border-white text-white'
                : 'text-white/65 border-transparent hover:text-white'
            }`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <ul
        id={listId}
        ref={listRef}
        role="listbox"
        hidden={tab === 'ai'}
        aria-label={tabs.find(item => item.id === tab)?.label}
        className="ohif-scrollbar mt-2 max-h-72 overflow-y-auto"
      >
        {shown.map((row, index) => (
          <li
            key={row.key}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === current}
            className={`grid cursor-pointer grid-cols-[180px_1fr_auto] items-baseline gap-x-3 rounded px-3 py-2 text-sm ${
              index === current ? 'bg-[#3C403D]' : 'hover:bg-[#343735]'
            }`}
            onMouseDown={event => event.preventDefault()}
            onClick={() => onInsert(row.insertion)}
          >
            <span>{row.label}</span>
            <span className="text-white/65 truncate text-xs">{row.source}</span>
            <span
              className={`max-w-[170px] truncate text-right ${
                { plain: '', missing: 'text-white/55', predicted: 'text-[#FBBF24]' }[row.tone]
              }`}
            >
              {row.value}
            </span>
            {row.evidence && index === current && (
              <span className="text-white/65 col-span-3 mt-1 text-xs">{row.evidence}</span>
            )}
          </li>
        ))}
      </ul>
      {tab === 'ai' && (
        <fieldset
          className="grid gap-2 px-3 pt-1 text-sm"
          data-cy="ai-field-form"
        >
          <legend className="sr-only">{words('AiField')}</legend>
          {examples.length > 0 && (
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-white/65 text-xs">{words('AiFieldExamples')}</span>
              {examples.map(example => (
                <button
                  key={example.id}
                  type="button"
                  className={`text-xs underline hover:text-[#C8F469] ${FOCUS}`}
                  onClick={() => {
                    setAiLabel(inLanguage(example.label, language));
                    setAiExampleLabel(example.label);
                    setAiPrompt(inLanguage(example.prompt, language));
                    setAiInputs(example.inputs);
                  }}
                >
                  {inLanguage(example.name, language)}
                </button>
              ))}
            </div>
          )}
          <input
            type="text"
            className={FIELD}
            placeholder={words('AiFieldLabel')}
            aria-label={words('AiFieldLabel')}
            maxLength={200}
            value={aiLabel}
            onChange={event => setAiLabel(event.target.value)}
          />
          <textarea
            className={FIELD}
            rows={3}
            placeholder={words('AiFieldPrompt')}
            aria-label={words('AiFieldPrompt')}
            aria-describedby={`${listId}-ai-help`}
            maxLength={MAX_AI_PROMPT_CHARS}
            value={aiPrompt}
            onChange={event => setAiPrompt(event.target.value)}
          />
          <p
            id={`${listId}-ai-help`}
            className="text-white/65 text-xs"
          >
            {words('AiFieldPromptHelp')}{' '}
            {words('AiFieldPromptLength', {
              used: String(aiPrompt.length),
              max: String(MAX_AI_PROMPT_CHARS),
            })}
          </p>
          <p
            className="text-xs text-white/80"
            data-cy="ai-field-inputs"
          >
            {words('AiFieldInputsList', {
              inputs: aiInputs.length
                ? aiInputs.map(id => inLanguage(known.get(id)?.label, language) || id).join(', ')
                : words('AiFieldAllResults'),
            })}{' '}
            {aiInputs.length > 0 && (
              <button
                type="button"
                className={`underline hover:text-[#C8F469] ${FOCUS}`}
                onClick={() => setAiInputs([])}
              >
                {words('AiFieldInputsReset')}
              </button>
            )}
          </p>
          {aiFull && <p role="alert">{words('AiFieldLimit', { max: String(MAX_AI_FIELDS) })}</p>}
          <button
            type="button"
            className={`${PRIMARY} justify-self-start`}
            disabled={!aiReady}
            onClick={addAiField}
          >
            {words('AiFieldAdd')}
          </button>
        </fieldset>
      )}
      {tab !== 'questions' && tab !== 'ai' && libraryError && (
        <p
          role="alert"
          className="px-3 py-2 text-sm text-white/80"
        >
          {libraryError}
        </p>
      )}
      {tab !== 'ai' && shown.length === 0 && search && (
        <p className="text-white/65 px-3 py-2 text-sm">{words('NothingFound')}</p>
      )}
      {tab === 'questions' && (
        <fieldset className="border-white/15 mt-2 grid gap-2 border-t px-3 pt-3">
          <legend className="sr-only">{words('NewQuestion')}</legend>
          <input
            type="text"
            className={FIELD}
            placeholder={words('NewQuestion')}
            aria-label={words('NewQuestion')}
            maxLength={200}
            value={label}
            onChange={event => setLabel(event.target.value)}
          />
          {label.trim() && (
            <>
              <textarea
                className={FIELD}
                rows={3}
                placeholder={words('QuestionChoices')}
                aria-label={words('QuestionChoices')}
                value={choices}
                onChange={event => setChoices(event.target.value)}
              />
              <input
                type="text"
                className={FIELD}
                placeholder={words('QuestionInOther', inOther)}
                aria-label={words('QuestionInOther', inOther)}
                maxLength={200}
                value={otherLabel}
                onChange={event => setOtherLabel(event.target.value)}
              />
              {choices.trim() && (
                <textarea
                  className={FIELD}
                  rows={3}
                  placeholder={words('QuestionChoicesInOther', inOther)}
                  aria-label={words('QuestionChoicesInOther', inOther)}
                  value={otherChoices}
                  onChange={event => setOtherChoices(event.target.value)}
                />
              )}
              {problem && <p role="alert">{words(problem)}</p>}
              {severalKnown && choices.trim() && (
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="accent-[#C8F469]"
                    checked={several}
                    onChange={event => setSeveral(event.target.checked)}
                  />
                  {words('QuestionSeveral')}
                </label>
              )}
              <button
                type="button"
                className={`${PRIMARY} justify-self-start`}
                disabled={!question}
                onClick={addQuestion}
              >
                {words('AddQuestion')}
              </button>
            </>
          )}
        </fieldset>
      )}
      {onBlank && (
        <button
          type="button"
          className={`border-white/15 mt-2 w-full rounded border-t px-3 pb-1 pt-3 text-left text-sm hover:text-[#C8F469] ${FOCUS}`}
          onClick={onBlank}
        >
          <span aria-hidden="true">+&nbsp;&nbsp;</span>
          {words('BlankSection')}
        </button>
      )}
    </div>
  );
}
