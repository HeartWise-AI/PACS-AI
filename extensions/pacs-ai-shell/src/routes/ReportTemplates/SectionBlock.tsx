import React, { useEffect, useId, useRef, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@ohif/ui-next';
import { inLanguage } from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import { MAX_AI_PROMPT_CHARS } from '@pacs-ai/extension-core/src/reportTemplates/aiFields';
import type {
  IfNoResult,
  ReportLanguage,
  TemplateCondition,
  TemplateItem,
  TemplateQuestion,
  TemplateSection,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import {
  editedAiField,
  sectionLines,
  textItem,
  tidy,
  type Caret,
  type Preview,
} from './builderModel';
import type { Words } from './templateErrors';
import { BUTTON, FIELD, FOCUS, GrowingInput, MENU, PRIMARY } from './ui';

const DOT: Record<Preview['kind'], string> = {
  model: 'bg-[#5CC8E8]',
  predicted: 'bg-[#FBBF24]',
  rule: 'border-[1.5px] border-white/75',
  question: 'bg-white',
  ai: 'bg-[#C4A7FF]',
};
const TOOL = `rounded p-1.5 text-white/75 hover:bg-white/10 hover:text-white ${FOCUS}`;

const Icon = ({ path, dots }: { path: string; dots?: boolean }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={dots ? 2 : 1.2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={path} />
  </svg>
);
const EYE =
  'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Zm8.5 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z';
const EYE_OFF = `${EYE}M2.5 13.5l11-11`;
const TRASH = 'M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.6 9h6.8l.6-9M6.7 7v4M9.3 7v4';
const MORE = 'M3 8h.01M8 8h.01M13 8h.01';
const HANDLE = 'M6 3h.01M10 3h.01M6 8h.01M10 8h.01M6 13h.01M10 13h.01';

/** "question:access:right-radial" or "element:lvef:assessed"; "" for no condition. */
const conditionValue = (condition?: TemplateCondition) =>
  !condition
    ? ''
    : 'question' in condition
      ? `question|${condition.question}|${condition.in.join(',')}`
      : `element|${condition.element}|${condition.is}`;
const toCondition = (value: string): TemplateCondition | undefined => {
  const [kind, id, state] = value.split('|');
  if (kind === 'question') {
    return { question: id, in: state.split(',') };
  }
  return kind === 'element' ? { element: id, is: state as 'assessed' | 'not_assessed' } : undefined;
};

export interface SectionBlockProps {
  section: TemplateSection;
  focused: boolean;
  readOnly: boolean;
  language: ReportLanguage;
  words: Words;
  questions: TemplateQuestion[];
  /** Elements the template reads, for the condition. */
  elements: { id: string; label: string }[];
  /**
   * The name of an element of the registry, placed in the template or not: an AI field may read
   * results the template does not write. Empty for an element the registry does not know.
   */
  elementLabel?: (id: string) => string;
  preview: (item: TemplateItem) => Preview;
  /** AI fields are on: the title and the request of one can be changed in place. */
  aiFieldsEditable?: boolean;
  autoFocusTitle: boolean;
  onFocus: () => void;
  onChange: (section: TemplateSection) => void;
  onRemoveItem: (index: number, name: string) => void;
  onMove: (step: number) => void;
  onDragStart: () => void;
  onDrop: () => void;
  onHide: () => void;
  onDelete: () => void;
  renderInsert: (caret: Caret | null, close: () => void) => React.ReactNode;
}

export function SectionBlock({
  section,
  focused,
  readOnly,
  language,
  words,
  questions,
  elements,
  elementLabel,
  preview,
  aiFieldsEditable = false,
  autoFocusTitle,
  onFocus,
  onChange,
  onRemoveItem,
  onMove,
  onDragStart,
  onDrop,
  onHide,
  onDelete,
  renderInsert,
}: SectionBlockProps) {
  const [inserting, setInserting] = useState(false);
  const [over, setOver] = useState(false);
  // The AI field being changed, by its id: lines above it can be added or removed meanwhile.
  // What is typed is of one language: changing the language of the template ends it.
  const [aiDraft, setAiDraft] = useState<{
    id: string;
    label: string;
    prompt: string;
    readAll: boolean;
  } | null>(null);
  useEffect(() => setAiDraft(null), [language]);
  const aiHelpId = useId();
  const caret = useRef<Caret | null>(null);
  const blockRef = useRef<HTMLDivElement>(null);
  const name = inLanguage(section.title, language);
  // With the switch off, a line that holds AI fields only is not shown. An empty line is a
  // line of the template like any other: it stays, as it does without this feature.
  const lines = sectionLines(section).filter(
    line =>
      aiFieldsEditable ||
      line.items.length === 0 ||
      !line.items.every(({ item }) => item.type === 'ai')
  );

  const setContent = (content: TemplateItem[]) => onChange({ ...section, content });
  const setText = (index: number, value: string) =>
    setContent(
      section.content.map((item, place) =>
        place === index && item.type === 'text'
          ? { ...item, text: { ...item.text, [language]: value } }
          : item
      )
    );
  const focusItem = (index: number) =>
    setTimeout(
      () => blockRef.current?.querySelector<HTMLElement>(`[data-item="${index}"]`)?.focus(),
      0
    );
  const onTextKey = (event: React.KeyboardEvent<HTMLInputElement>, index: number) => {
    const { selectionStart, selectionEnd, value } = event.currentTarget;
    const item = section.content[index];
    if (event.key === 'Enter' && !event.nativeEvent.isComposing && item?.type === 'text') {
      event.preventDefault();
      const at = selectionStart ?? value.length;
      setContent([
        ...section.content.slice(0, index),
        { ...item, text: { ...item.text, [language]: value.slice(0, at) } },
        { type: 'break' },
        textItem(value.slice(at), language),
        ...section.content.slice(index + 1),
      ]);
      focusItem(index + 2);
    } else if (
      event.key === 'Backspace' &&
      selectionStart === 0 &&
      selectionEnd === 0 &&
      section.content[index - 1]?.type === 'break'
    ) {
      event.preventDefault();
      setContent(section.content.filter((_item, place) => place !== index - 1));
      focusItem(index - 1);
    }
  };
  const addText = (value: string) => {
    const kept = tidy(section.content);
    const index = kept.length ? kept.length + 1 : 0;
    setContent([
      ...kept,
      ...(kept.length ? [{ type: 'break' } as TemplateItem] : []),
      textItem(value, language),
    ]);
    focusItem(index);
  };

  const aiForm = (item: Extract<TemplateItem, { type: 'ai' }>) => {
    const draft = aiDraft!;
    const next = editedAiField(item.ai, draft.label, draft.prompt, language, draft.readAll);
    const inputs = draft.readAll ? [] : (item.ai.inputs ?? []);
    return (
      <fieldset
        key={item.ai.id}
        className="grid w-full gap-2 rounded border border-[#C4A7FF]/60 p-2 text-sm"
        data-cy="ai-field-edit"
      >
        <legend className="sr-only">{words('AiField')}</legend>
        <input
          type="text"
          className={FIELD}
          aria-label={words('AiFieldLabel')}
          maxLength={200}
          autoFocus
          // The title of the other language is shown, not copied: it is written only when typed.
          placeholder={item.ai.label?.[language === 'fr' ? 'en' : 'fr'] ?? ''}
          value={draft.label}
          onChange={event => setAiDraft({ ...draft, label: event.target.value })}
        />
        <textarea
          className={FIELD}
          rows={3}
          aria-label={words('AiFieldPrompt')}
          aria-describedby={aiHelpId}
          maxLength={MAX_AI_PROMPT_CHARS}
          value={draft.prompt}
          onChange={event => setAiDraft({ ...draft, prompt: event.target.value })}
        />
        <p
          id={aiHelpId}
          className="text-white/65 text-xs"
        >
          {words('AiFieldPromptHelp')}{' '}
          {words('AiFieldPromptLength', {
            used: String(draft.prompt.length),
            max: String(MAX_AI_PROMPT_CHARS),
          })}
        </p>
        <p
          className="text-xs text-white/80"
          data-cy="ai-field-inputs"
        >
          {words('AiFieldInputsList', {
            inputs: inputs.length
              ? inputs
                  .map(
                    id =>
                      elementLabel?.(id) ||
                      elements.find(element => element.id === id)?.label ||
                      // Never the id of the registry: it is not a word of the report.
                      words('AiFieldInputUnknown')
                  )
                  .join(', ')
              : words('AiFieldAllResults'),
          })}{' '}
          {inputs.length > 0 && (
            <button
              type="button"
              className={`underline hover:text-[#C8F469] ${FOCUS}`}
              onClick={() => setAiDraft({ ...draft, readAll: true })}
            >
              {words('AiFieldInputsReset')}
            </button>
          )}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            className={PRIMARY}
            disabled={!next}
            onClick={() => {
              if (next) {
                setContent(
                  section.content.map(current =>
                    current.type === 'ai' && current.ai.id === draft.id
                      ? { type: 'ai', ai: next }
                      : current
                  )
                );
                setAiDraft(null);
              }
            }}
          >
            {words('AiFieldDone')}
          </button>
          <button
            type="button"
            className={BUTTON}
            onClick={() => setAiDraft(null)}
          >
            {words('AiFieldCancel')}
          </button>
        </div>
      </fieldset>
    );
  };

  const chip = (item: TemplateItem, index: number, withLabel: boolean) => {
    if (item.type === 'ai' && !aiFieldsEditable) {
      // With the switch off an AI field is neither shown nor removable; it stays in the
      // template as it was stored.
      return null;
    }
    if (item.type === 'ai' && aiDraft?.id === item.ai.id && !readOnly) {
      return aiForm(item);
    }
    const shown = preview(item);
    return (
      <span
        key={index}
        className="group/chip relative inline-flex max-w-full items-start gap-2 justify-self-start rounded bg-[#383B39] px-2 py-0.5"
        data-cy="template-chip"
        data-kind={shown.kind}
      >
        <span
          aria-hidden="true"
          className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${DOT[shown.kind]}`}
        />
        <span
          // Its first line is level with the dot, and with the words beside the chip.
          className={`min-w-0 self-baseline whitespace-pre-line break-words ${
            shown.missing ? 'text-white/60' : shown.kind === 'predicted' ? 'text-[#FBBF24]' : ''
          }`}
        >
          {withLabel && shown.label && shown.kind !== 'question' && `${shown.label} : `}
          {shown.text}
        </span>
        {!readOnly && aiFieldsEditable && item.type === 'ai' && (
          <button
            type="button"
            className={`shrink-0 self-baseline text-xs underline hover:text-[#C8F469] ${FOCUS}`}
            aria-label={
              shown.label
                ? words('AiFieldEditName', { name: shown.label })
                : words('AiFieldEditUnnamed')
            }
            onClick={() =>
              setAiDraft({
                id: item.ai.id,
                // The title of this language only: the other one is never typed into this one.
                label: item.ai.label?.[language] ?? '',
                prompt: item.ai.prompt,
                readAll: false,
              })
            }
          >
            {words('AiFieldEdit')}
          </button>
        )}
        {!readOnly && (
          <button
            type="button"
            className={`absolute -right-2 -top-2 z-10 h-4 w-4 rounded-full bg-[#5A5F5B] text-xs leading-none text-white opacity-0 focus:opacity-100 group-hover/chip:opacity-100 ${FOCUS}`}
            aria-label={words('RemoveItem', { name: shown.label || shown.text })}
            onKeyDown={event => {
              if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault();
                onRemoveItem(index, shown.label || shown.text);
              }
            }}
            onClick={() => onRemoveItem(index, shown.label || shown.text)}
          >
            ×
          </button>
        )}
      </span>
    );
  };

  const conditions = [
    ...questions.flatMap(question =>
      question.options.map(option => ({
        value: `question|${question.id}|${option.id}`,
        label: words('AnswerIs', {
          name: inLanguage(question.label, language),
          answer: inLanguage(option.label, language),
        }),
      }))
    ),
    ...elements.flatMap(({ id, label }) => [
      { value: `element|${id}|assessed`, label: words('HasResult', { name: label }) },
      { value: `element|${id}|not_assessed`, label: words('HasNoResult', { name: label }) },
    ]),
  ];
  const condition = conditionValue(section.showIf);
  const conditionLabel =
    conditions.find(item => item.value === condition)?.label ??
    (section.showIf && 'question' in section.showIf
      ? words('AnswerIs', {
          name: inLanguage(
            questions.find(q => q.id === (section.showIf as { question: string }).question)?.label,
            language
          ),
          answer: section.showIf.in
            .map(id =>
              inLanguage(
                questions
                  .find(q => q.id === (section.showIf as { question: string }).question)
                  ?.options.find(option => option.id === id)?.label,
                language
              )
            )
            .join(' / '),
        })
      : condition);
  const noResult: { id: IfNoResult; label: string }[] = [
    { id: 'not_assessed', label: words('WriteNotAssessed') },
    { id: 'omit', label: words('LeaveOut') },
    { id: 'ask', label: words('AskMe') },
  ];

  return (
    <div
      ref={blockRef}
      role="group"
      aria-label={name}
      data-cy="template-section"
      data-focused={focused}
      className={`relative grid grid-cols-[20px_132px_minmax(0,1fr)] gap-x-3 rounded-md px-3 py-3 text-sm ${
        focused ? 'bg-[#2B2E2C]' : ''
      } ${over ? 'ring-1 ring-[#C8F469]' : ''} ${section.hidden ? 'opacity-60' : ''}`}
      onFocusCapture={onFocus}
      onMouseDown={onFocus}
      onDragOver={event => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={event => {
        event.preventDefault();
        setOver(false);
        onDrop();
      }}
    >
      {focused && !readOnly ? (
        <button
          type="button"
          draggable
          className={`h-7 cursor-grab text-white/70 ${FOCUS}`}
          aria-label={words('MoveSection', { name })}
          onDragStart={event => {
            event.dataTransfer?.setData('text/plain', section.id);
            onDragStart();
          }}
          onKeyDown={event => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault();
              onMove(event.key === 'ArrowUp' ? -1 : 1);
            }
          }}
        >
          <Icon
            path={HANDLE}
            dots
          />
        </button>
      ) : (
        <span />
      )}
      <div>
        <textarea
          rows={Math.max(1, Math.ceil((section.title[language] || name).length / 17))}
          className="w-full resize-none bg-transparent py-1 font-semibold leading-5 text-white placeholder:text-white/50 focus:outline-none"
          aria-label={words('SectionTitle')}
          placeholder={name || words('SectionTitle')}
          readOnly={readOnly}
          maxLength={80}
          autoFocus={autoFocusTitle}
          onFocus={event => autoFocusTitle && event.currentTarget.select()}
          value={section.title[language]}
          onKeyDown={event => event.key === 'Enter' && event.preventDefault()}
          onChange={event =>
            onChange({
              ...section,
              title: { ...section.title, [language]: event.target.value.replace(/\n/g, ' ') },
            })
          }
        />
        {section.hidden && <p className="text-white/65 text-xs">{words('Hidden')}</p>}
      </div>
      <div className="min-w-0">
        {lines.map((line, place) => {
          const only =
            line.items.length === 1 &&
            ['element', 'ai'].includes(line.items[0].item.type) &&
            // The form of an AI field has its own title field.
            !(line.items[0].item.type === 'ai' && line.items[0].item.ai.id === aiDraft?.id);
          const label = only ? preview(line.items[0].item).label : '';
          return (
            <div
              key={place}
              data-cy="template-line"
              // The tools lie over the end of the first line.
              className={`${focused && !readOnly && place === 0 ? 'pr-44' : ''} ${
                label
                  ? 'grid grid-cols-[168px_minmax(0,1fr)] items-start gap-x-3 py-1'
                  : 'flex flex-wrap items-baseline gap-x-1.5 gap-y-1 py-1'
              }`}
            >
              {label && <span className="py-0.5">{label}</span>}
              {line.items.map(({ item, index }) =>
                item.type === 'text' ? (
                  <GrowingInput
                    key={index}
                    data-item={index}
                    className="py-0.5 text-white"
                    readOnly={readOnly}
                    maxLength={600}
                    aria-label={words('WriteText')}
                    placeholder={inLanguage(item.text, language)}
                    value={item.text[language]}
                    onChange={event => setText(index, event.target.value)}
                    onKeyDown={event => onTextKey(event, index)}
                    onSelect={event => {
                      caret.current = { index, offset: event.currentTarget.selectionStart ?? 0 };
                    }}
                  />
                ) : (
                  chip(item, index, !only)
                )
              )}
            </div>
          );
        })}
        {focused && !readOnly && (
          <input
            type="text"
            className="w-full bg-transparent py-1 text-white placeholder:text-white/60 focus:outline-none"
            placeholder={words('WriteText')}
            aria-label={`${name}: ${words('WriteText')}`}
            value=""
            onFocus={() => {
              caret.current = null;
            }}
            onChange={event => addText(event.target.value)}
          />
        )}
        {section.showIf && (
          <p className="text-white/65 pt-1 text-xs">
            {words('ShowOnlyIf')} {conditionLabel}
          </p>
        )}
      </div>
      {focused && !readOnly && (
        <div className="absolute right-3 top-2.5 flex items-center gap-0.5 rounded bg-[#2B2E2C] pl-2">
          <Popover
            open={inserting}
            onOpenChange={setInserting}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                className={`rounded px-2 py-1 text-sm hover:bg-white/10 ${FOCUS}`}
              >
                {words('Insert')}
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className={`w-[520px] p-3 ${MENU}`}
            >
              {renderInsert(caret.current, () => setInserting(false))}
            </PopoverContent>
          </Popover>
          <button
            type="button"
            className={TOOL}
            aria-label={words(section.hidden ? 'ShowSection' : 'HideSection', { name })}
            onClick={onHide}
          >
            <Icon path={section.hidden ? EYE_OFF : EYE} />
          </button>
          <button
            type="button"
            className={TOOL}
            aria-label={words('DeleteSection', { name })}
            onClick={onDelete}
          >
            <Icon path={TRASH} />
          </button>
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={TOOL}
                aria-label={words('MoreOptions', { name })}
              >
                <Icon
                  path={MORE}
                  dots
                />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className={`grid w-80 gap-4 p-4 text-sm ${MENU}`}
            >
              <label className="grid gap-1.5">
                {words('ShowOnlyIf')}
                <select
                  className={`${FIELD} bg-[#1E211F]`}
                  value={condition}
                  onChange={event =>
                    onChange({ ...section, showIf: toCondition(event.target.value) })
                  }
                >
                  <option value="">{words('Always')}</option>
                  {condition && !conditions.some(item => item.value === condition) && (
                    <option value={condition}>{conditionLabel}</option>
                  )}
                  {conditions.map(item => (
                    <option
                      key={item.value}
                      value={item.value}
                    >
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <fieldset className="grid gap-1.5">
                <legend className="mb-1.5">{words('IfNoResult')}</legend>
                {noResult.map(option => (
                  <label
                    key={option.id}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="radio"
                      name={`no-result-${section.id}`}
                      className="accent-[#C8F469]"
                      checked={section.ifNoResult === option.id}
                      onChange={() => onChange({ ...section, ifNoResult: option.id })}
                    />
                    {option.label}
                  </label>
                ))}
              </fieldset>
            </PopoverContent>
          </Popover>
        </div>
      )}
    </div>
  );
}
