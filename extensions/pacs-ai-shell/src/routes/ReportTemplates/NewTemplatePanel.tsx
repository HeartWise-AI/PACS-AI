import React, { useEffect, useState } from 'react';
import repository, {
  type ReportTemplateError,
} from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { inLanguage } from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import type {
  ReportLanguage,
  ReportTemplate,
  ReportText,
  TemplateContent,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import { addSection } from './builderModel';
import { findHeadings, type Heading } from './pastReport';
import { describeError, type Words } from './templateErrors';
import { BUTTON, FIELD, FOCUS, PRIMARY, Segmented } from './ui';

type Start = 'blank' | 'builtin' | 'past';

const PHRASE = /^\.[a-z][a-z0-9-]{1,31}$/;
/** As the server reads it: "Coro" is ".coro". */
const normal = (value: string) => {
  const phrase = value.trim().toLowerCase();
  return phrase && !phrase.startsWith('.') ? `.${phrase}` : phrase;
};

export function NewTemplatePanel({
  templates,
  duplicated,
  language,
  words,
  onCreated,
  onClose,
}: {
  templates: ReportTemplate[];
  /** The template to copy, chosen in the list. */
  duplicated?: ReportTemplate;
  language: ReportLanguage;
  words: Words;
  onCreated: (template: ReportTemplate) => void;
  onClose: () => void;
}) {
  const builtIn = templates.filter(template => template.origin === 'builtin');
  const [start, setStart] = useState<Start>('blank');
  const [copied, setCopied] = useState(builtIn[0]?.id ?? '');
  const [name, setName] = useState('');
  const [phrase, setPhrase] = useState('');
  const [headings, setHeadings] = useState<(Heading & { kept: boolean })[] | null>(null);
  const [error, setError] = useState<{ message: string; field?: 'dotPhrase' } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setError(null), [phrase, name, start]);

  const typed = normal(phrase);
  const user = templates.find(template => template.dotPhrase === typed);
  const phraseError = user
    ? words('UsedBy', { phrase: typed, name: inLanguage(user.name, language) })
    : typed.length > 2 && !PHRASE.test(typed)
      ? words('ErrorPhrase')
      : error?.field
        ? error.message
        : '';
  const kept = (headings ?? []).filter(heading => heading.kept);
  const source = duplicated?.id ?? (start === 'builtin' ? copied : '');
  const ready =
    !!name.trim() &&
    PHRASE.test(typed) &&
    !phraseError &&
    !busy &&
    (duplicated || start !== 'past' || kept.length > 0) &&
    (duplicated || start !== 'builtin' || !!copied);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready) {
      return;
    }
    const inApp = (value: string) => ({ fr: '', en: '', [language]: value }) as ReportText;
    const content = (start === 'past' ? kept : []).reduce<TemplateContent>(
      (all, heading) => addSection(all, all.sections.length, inApp(heading.title), []).content,
      { sections: [], questions: [] }
    );
    setBusy(true);
    try {
      onCreated(
        source
          ? await repository.Duplicate(source, inApp(name.trim()), typed)
          : await repository.Create({
              name: inApp(name.trim()),
              dotPhrase: typed,
              examType: '',
              content,
            })
      );
    } catch (failure: unknown) {
      setError(describeError(failure as ReportTemplateError, typed, language, words));
      setBusy(false);
    }
  };

  return (
    <aside
      className="ohif-scrollbar w-full shrink-0 overflow-y-auto bg-[#2B2E2C] p-6 text-sm md:w-[400px]"
      aria-labelledby="new-template-title"
      data-cy="new-template"
    >
      <form
        className="grid gap-6"
        onSubmit={create}
      >
        <div className="flex items-start justify-between gap-4">
          <h2
            id="new-template-title"
            className="text-base font-semibold"
          >
            {duplicated
              ? words('DuplicateTitle', { name: inLanguage(duplicated.name, language) })
              : words('NewTemplate')}
          </h2>
          <button
            type="button"
            aria-label={words('Close')}
            className={`rounded px-1.5 text-lg leading-none text-white/75 hover:text-white ${FOCUS}`}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        {!duplicated && (
          <div className="grid gap-2">
            <span>{words('StartFrom')}</span>
            <div>
              <Segmented<Start>
                label={words('StartFrom')}
                value={start}
                options={[
                  { id: 'blank', label: words('Blank') },
                  { id: 'builtin', label: words('StartBuiltIn') },
                  { id: 'past', label: words('PastReport') },
                ]}
                onChange={setStart}
              />
            </div>
          </div>
        )}
        {!duplicated && start === 'builtin' && (
          <label className="grid gap-2">
            {words('Template')}
            <select
              className={`${FIELD} bg-[#2B2E2C]`}
              value={copied}
              onChange={event => setCopied(event.target.value)}
            >
              {builtIn.map(template => (
                <option
                  key={template.id}
                  value={template.id}
                >
                  {inLanguage(template.name, language)}
                </option>
              ))}
            </select>
          </label>
        )}
        {!duplicated && start === 'past' && (
          <div className="grid gap-2">
            <label className="grid gap-2">
              {words('PasteReport')}
              <textarea
                className={FIELD}
                rows={7}
                aria-describedby="paste-help"
                onChange={event =>
                  setHeadings(
                    event.target.value.trim()
                      ? findHeadings(event.target.value).map(heading => ({
                          ...heading,
                          kept: heading.usual,
                        }))
                      : null
                  )
                }
              />
            </label>
            <p
              id="paste-help"
              className="text-white/65 text-xs"
            >
              {words('PasteHelp')}
            </p>
            {headings?.length === 0 && <p role="status">{words('NoHeadings')}</p>}
            {headings?.map((heading, index) => (
              <label
                key={heading.title}
                className="flex items-center gap-2"
              >
                <input
                  type="checkbox"
                  className="accent-[#C8F469]"
                  checked={heading.kept}
                  onChange={event =>
                    setHeadings(
                      headings.map((item, place) =>
                        place === index ? { ...item, kept: event.target.checked } : item
                      )
                    )
                  }
                />
                {heading.title}
              </label>
            ))}
          </div>
        )}
        <label className="grid gap-2">
          {words('Name')}
          <input
            type="text"
            className={FIELD}
            maxLength={120}
            autoFocus
            value={name}
            onChange={event => setName(event.target.value)}
          />
        </label>
        <div className="grid gap-2">
          <label className="grid gap-2">
            {words('DotPhrase')}
            <input
              type="text"
              className={`${FIELD} ${phraseError ? '!border-[#FF6B6B]' : ''}`}
              maxLength={33}
              placeholder="."
              autoComplete="off"
              aria-invalid={!!phraseError}
              aria-describedby={phraseError ? 'phrase-error' : undefined}
              value={phrase}
              onChange={event => setPhrase(event.target.value)}
            />
          </label>
          {phraseError && (
            <p
              id="phrase-error"
              role="alert"
              className="text-[#FF8A80]"
            >
              {phraseError}
            </p>
          )}
        </div>
        {error && !error.field && (
          <p
            role="alert"
            className="text-[#FF8A80]"
          >
            {error.message}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="submit"
            className={PRIMARY}
            disabled={!ready}
          >
            {words('CreateTemplate')}
          </button>
          <button
            type="button"
            className={BUTTON}
            onClick={onClose}
          >
            {words('Cancel')}
          </button>
        </div>
      </form>
    </aside>
  );
}
