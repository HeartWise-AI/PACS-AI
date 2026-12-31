import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
} from '@ohif/ui-next';
import repository, {
  type ReportTemplateError,
} from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { reportTemplateAiFieldsEnabled } from '@pacs-ai/extension-core/src/reportTemplates/flag';
import { inLanguage } from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import type {
  ReportLanguage,
  ReportText,
  ReportTemplate,
  TemplateContent,
  TemplateItem,
  TemplateQuestion,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import {
  addSection,
  insertAtEnd,
  insertItem,
  libraryEntries,
  libraryNames,
  moveSection,
  aiFields,
  previewAiField,
  previewElement,
  previewQuestion,
  removeItem,
  removeSection,
  toSave,
  updateSection,
  type Caret,
  type KeptField,
  type LibraryEntry,
} from './builderModel';
import { InsertPopover, type Insertion } from './InsertPopover';
import { SAMPLE_CASES } from './samples';
import { SectionBlock } from './SectionBlock';
import { describeError } from './templateErrors';
import {
  BUTTON,
  FIELD,
  FOCUS,
  GrowingInput,
  keepKeys,
  MENU,
  PRIMARY,
  Segmented,
  useWords,
} from './ui';

const TOAST_MS = 8000;

export default function BuilderPage() {
  const { templateId = '' } = useParams();
  const { words, language: appLanguage } = useWords();
  const navigate = useNavigate();
  const [template, setTemplate] = useState<ReportTemplate | null>(null);
  const [content, setContent] = useState<TemplateContent>({ sections: [], questions: [] });
  const [name, setName] = useState({ fr: '', en: '' });
  const [dotPhrase, setDotPhrase] = useState('');
  const [language, setLanguage] = useState<ReportLanguage>(appLanguage);
  const [sampleId, setSampleId] = useState(SAMPLE_CASES[0].id);
  const [entries, setEntries] = useState<LibraryEntry[]>([]);
  const [libraryError, setLibraryError] = useState<string>();
  const [offeredQuestions, setOfferedQuestions] = useState<TemplateQuestion[]>([]);
  const [focused, setFocused] = useState<string | null>(null);
  const [newSection, setNewSection] = useState<string | null>(null);
  const [inserting, setInserting] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; undo: TemplateContent } | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const wordsRef = useRef(words);
  wordsRef.current = words;
  const appLanguageRef = useRef(appLanguage);
  appLanguageRef.current = appLanguage;
  const latest = useRef({ content, name, dotPhrase });
  latest.current = { content, name, dotPhrase };
  const [leaving, setLeaving] = useState(false);
  const keptFields = useRef<KeptField[]>([]);
  const [names, setNames] = useState<Map<string, ReportText> | null>(null);

  const show = useCallback((loaded: ReportTemplate) => {
    setTemplate(loaded);
    setContent(loaded.content ?? { sections: [], questions: [] });
    setName(loaded.name);
    setDotPhrase(loaded.dotPhrase);
  }, []);
  const explain = useCallback(
    (error: ReportTemplateError, phrase = '') =>
      setMessage({
        text: describeError(error, phrase, appLanguageRef.current, wordsRef.current).message,
        error: true,
      }),
    []
  );

  useEffect(() => {
    let left = false;
    // The requests kept from switched fields are of one template, until it is saved.
    keptFields.current = [];
    setLibraryError(undefined);
    document.title = 'Report templates - PACS AI';
    repository.Get(templateId).then(
      loaded => {
        if (left) {
          return;
        }
        show(loaded);
        setLanguage(current =>
          loaded.languages.includes(current) ? current : (loaded.languages[0] ?? current)
        );
        repository.Library().then(
          library => {
            if (!left) {
              setEntries(libraryEntries(library, loaded.examType));
              setNames(libraryNames(library));
            }
          },
          error =>
            !left &&
            setLibraryError(
              describeError(error, '', appLanguageRef.current, wordsRef.current).message
            )
        );
      },
      error => !left && explain(error)
    );
    // The questions of the built-in templates are offered in every template.
    repository
      .List()
      .then(list =>
        Promise.all(
          list.filter(item => item.origin === 'builtin').map(item => repository.Get(item.id))
        )
      )
      .then(
        builtIn =>
          !left && setOfferedQuestions(builtIn.flatMap(item => item.content?.questions ?? [])),
        () => undefined
      );
    return () => {
      left = true;
    };
    // Not again when the language of the page changes: what was typed would be lost.
  }, [templateId, show, explain]);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const draft = useMemo(
    () => ({
      name,
      dotPhrase: dotPhrase.trim(),
      examType: template?.examType ?? '',
      content: toSave(content),
    }),
    [name, dotPhrase, template?.examType, content]
  );
  const changed =
    !!template?.content &&
    JSON.stringify([draft.name, draft.dotPhrase, draft.content]) !==
      JSON.stringify([template.name, template.dotPhrase, toSave(template.content)]);
  const readOnly = !template?.canEdit;
  const unsaved = changed && !readOnly;
  useEffect(() => {
    if (!unsaved) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    // The browser's Back cannot be refused: a second entry of this page takes it.
    const hold = () => {
      if (!window.history.state?.unsavedReportTemplate) {
        window.history.pushState({ ...window.history.state, unsavedReportTemplate: true }, '');
      }
    };
    const back = () => {
      hold();
      setLeaving(true);
    };
    hold();
    window.addEventListener('beforeunload', warn);
    window.addEventListener('popstate', back);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('popstate', back);
    };
  }, [unsaved]);
  const sampleCase = SAMPLE_CASES.find(item => item.id === sampleId) ?? SAMPLE_CASES[0];
  const byId = useMemo(() => new Map(entries.map(entry => [entry.id, entry])), [entries]);
  const preview = (item: TemplateItem, inWords: ReportLanguage = language) =>
    item.type === 'ai'
      ? previewAiField(item.ai, inWords, prompt => words('AiFieldChip', { prompt }))
      : item.type === 'question'
        ? previewQuestion(item.question, content.questions, sampleCase, inWords)
        : previewElement(
            item.type === 'element' ? item.element : '',
            byId.get(item.type === 'element' ? item.element : ''),
            sampleCase,
            inWords,
            inWords === 'fr' ? 'non évalué' : 'not assessed'
          );
  const elements = [
    ...new Set(
      content.sections.flatMap(section =>
        section.content.flatMap(item => (item.type === 'element' ? [item.element] : []))
      )
    ),
  ].map(id => ({ id, label: inLanguage(names?.get(id), language) || id }));
  /** Never the id of the registry: it is not a word of the report. */
  const nameOf = (id: string) =>
    names
      ? inLanguage(names.get(id), language) || words('AiFieldInputUnknown')
      : words('FieldResultUnread');

  const results = useMemo(
    () => entries.map(({ id, label: title }) => ({ id, label: inLanguage(title, language) })),
    [entries, language]
  );

  const change = (next: TemplateContent, done?: string) => {
    setMessage(null);
    setContent(next);
    // Undo puts the content back as it was before the last change: any later one ends it.
    setToast(done ? { message: done, undo: content } : null);
  };
  const withQuestion = (current: TemplateContent, question?: TemplateQuestion) =>
    question ? { ...current, questions: [...current.questions, question] } : current;
  const insertSection = (index: number) => {
    const added = addSection(content, index, { fr: '', en: '' }, []);
    change(added.content, words('SectionAdded'));
    setFocused(added.id);
    setNewSection(added.id);
  };
  const insertLast = ({ item, title, question }: Insertion) => {
    const added = insertAtEnd(withQuestion(content, question), item, language);
    change(added.content, words('ItemAdded', { name: inLanguage(title, language) }));
    setFocused(added.id);
    setInserting(false);
  };
  const insertInto = (sectionId: string, insertion: Insertion, caret: Caret | null) =>
    change(
      updateSection(withQuestion(content, insertion.question), sectionId, section =>
        // An AI field is a line of its own.
        insertItem(section, insertion.item, insertion.item.type === 'ai' ? null : caret, language)
      )
    );

  const version = template?.version;
  const phraseInUse = template?.dotPhrase;
  const save = async () => {
    const sent = { content, name, dotPhrase };
    setBusy(true);
    setMessage(null);
    setToast(null);
    try {
      const saved = await repository.Save(templateId, { ...draft, version });
      setTemplate(saved);
      if (latest.current.content === sent.content) {
        keptFields.current = [];
      }
      // What was typed since stays, and is still to be saved.
      setContent(current => (current === sent.content && saved.content ? saved.content : current));
      setName(current => (current === sent.name ? saved.name : current));
      setDotPhrase(current => (current === sent.dotPhrase ? saved.dotPhrase : current));
      const now = latest.current;
      if (
        now.content === sent.content &&
        now.name === sent.name &&
        now.dotPhrase === sent.dotPhrase
      ) {
        setMessage({ text: words('Saved'), error: false });
      }
    } catch (error: unknown) {
      explain(error as ReportTemplateError, draft.dotPhrase);
    }
    setBusy(false);
  };
  const share = async (shared: boolean) => {
    setMessage(null);
    try {
      const saved = await repository.Share(templateId, shared);
      setTemplate(
        current => current && { ...current, shared: saved.shared, version: saved.version }
      );
    } catch (error: unknown) {
      explain(error as ReportTemplateError, phraseInUse);
    }
  };

  const popover = (onInsert: (insertion: Insertion) => void) => (
    <InsertPopover
      entries={entries}
      libraryError={libraryError}
      nameOf={nameOf}
      questions={content.questions}
      offeredQuestions={offeredQuestions}
      sampleCase={sampleCase}
      language={language}
      words={words}
      onInsert={onInsert}
      examType={template?.examType ?? ''}
      aiFields={
        reportTemplateAiFieldsEnabled() ? aiFields(content).map(field => field.id) : undefined
      }
    />
  );

  return (
    <div
      className="flex h-screen w-screen flex-col bg-[#1F2220] text-white"
      data-cy="template-builder"
      {...keepKeys}
    >
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-[#2B2E2C] px-6 py-3.5">
        <Link
          to="/report-templates"
          aria-label={words('BackToTemplates')}
          title={words('BackToTemplates')}
          onClick={event => {
            if (unsaved) {
              event.preventDefault();
              setLeaving(true);
            }
          }}
          className={`-ml-2 rounded px-2 py-1 text-white/75 hover:text-white ${FOCUS}`}
        >
          ‹
        </Link>
        {template && (
          <>
            <GrowingInput
              aria-label={words('Name')}
              className="font-semibold"
              readOnly={readOnly}
              maxLength={120}
              placeholder={inLanguage(name, language)}
              value={name[language]}
              onChange={event => setName({ ...name, [language]: event.target.value })}
            />
            <input
              type="text"
              aria-label={words('DotPhrase')}
              className="text-white/65 w-28 bg-transparent text-sm focus:outline-none focus:ring-1 focus:ring-white/30"
              readOnly={readOnly}
              maxLength={33}
              value={dotPhrase}
              onChange={event => setDotPhrase(event.target.value)}
            />
            <div className="ml-auto flex flex-wrap items-center gap-4">
              <Segmented<ReportLanguage>
                label={words('Language')}
                value={language}
                options={[
                  { id: 'fr', label: 'FR' },
                  { id: 'en', label: 'EN' },
                ]}
                onChange={setLanguage}
              />
              <select
                aria-label={words('SampleCase')}
                className={`${FIELD} w-auto bg-[#2B2E2C]`}
                value={sampleId}
                onChange={event => setSampleId(event.target.value)}
              >
                {SAMPLE_CASES.map(item => (
                  <option
                    key={item.id}
                    value={item.id}
                  >
                    {words('Sample', { name: words(item.name) })}
                  </option>
                ))}
              </select>
              {readOnly ? (
                <button
                  type="button"
                  className={PRIMARY}
                  onClick={() =>
                    navigate(`/report-templates?duplicate=${encodeURIComponent(templateId)}`)
                  }
                >
                  {words('Duplicate')}
                </button>
              ) : (
                <>
                  <label className="flex items-center gap-2 text-sm">
                    {words('Share')}
                    <Switch
                      checked={template.shared}
                      onCheckedChange={share}
                      aria-label={words('Share')}
                    />
                  </label>
                  <button
                    type="button"
                    className={PRIMARY}
                    disabled={busy}
                    onClick={save}
                  >
                    {words('Save')}
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </header>
      <p
        role={message?.error ? 'alert' : 'status'}
        className={`min-h-[1.75rem] px-6 pt-2 text-right text-sm ${
          message?.error ? 'text-[#FF8A80]' : 'text-white/65'
        }`}
      >
        {message?.text ??
          (!template
            ? words('Loading')
            : readOnly
              ? words('ReadOnly')
              : changed
                ? words('Unsaved')
                : '')}
      </p>
      {template && (
        <main className="ohif-scrollbar min-h-0 grow overflow-y-auto px-6 pb-32 pt-6">
          <div
            className="mx-auto max-w-[880px]"
            lang={language}
          >
            {content.sections.map((section, index) => (
              <React.Fragment key={section.id}>
                <SectionBlock
                  section={section}
                  focused={focused === section.id}
                  readOnly={readOnly}
                  language={language}
                  words={words}
                  questions={content.questions}
                  elements={elements}
                  results={results}
                  titleOf={id => names?.get(id)}
                  nameOf={nameOf}
                  preview={preview}
                  aiFieldsEditable={reportTemplateAiFieldsEnabled()}
                  aiFieldIds={aiFields(content).map(field => field.id)}
                  keptFields={keptFields}
                  autoFocusTitle={newSection === section.id}
                  onFocus={() => setFocused(section.id)}
                  onChange={next => change(updateSection(content, section.id, () => next))}
                  onRemoveItem={(place, item) =>
                    change(
                      updateSection(content, section.id, current => removeItem(current, place)),
                      words('ItemRemoved', { name: item })
                    )
                  }
                  onMove={step => change(moveSection(content, section.id, index + step))}
                  onDragStart={() => setDragged(section.id)}
                  onDrop={() => {
                    if (dragged) {
                      change(moveSection(content, dragged, index));
                      setDragged(null);
                    }
                  }}
                  onHide={() =>
                    change(
                      updateSection(content, section.id, current => ({
                        ...current,
                        hidden: !current.hidden,
                      }))
                    )
                  }
                  onDelete={() =>
                    change(removeSection(content, section.id), words('SectionDeleted'))
                  }
                  renderInsert={(caret, close) =>
                    popover(insertion => {
                      insertInto(section.id, insertion, caret);
                      close();
                    })
                  }
                />
                {!readOnly && index < content.sections.length - 1 ? (
                  <div
                    className={`flex h-5 items-center gap-3 transition-opacity focus-within:opacity-100 hover:opacity-100 ${
                      focused === section.id ? '' : 'opacity-0'
                    }`}
                  >
                    <span className="h-px grow bg-white/20" />
                    <button
                      type="button"
                      aria-label={words('InsertHere')}
                      className={`rounded px-1.5 text-lg leading-none hover:text-[#C8F469] ${FOCUS}`}
                      onClick={() => insertSection(index + 1)}
                    >
                      +
                    </button>
                    <span className="h-px grow bg-white/20" />
                  </div>
                ) : (
                  <div className="h-5" />
                )}
              </React.Fragment>
            ))}
            {!readOnly && (
              <div className="flex gap-6 pl-8">
                <Popover
                  open={inserting}
                  onOpenChange={setInserting}
                >
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className={`rounded py-1 pr-2 text-sm hover:text-[#C8F469] ${FOCUS}`}
                    >
                      <span aria-hidden="true">+&nbsp;&nbsp;</span>
                      {words('InsertAtEnd')}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    className={`w-[520px] p-3 ${MENU}`}
                  >
                    {popover(insertLast)}
                  </PopoverContent>
                </Popover>
                <button
                  type="button"
                  className={`rounded py-1 pr-2 text-sm hover:text-[#C8F469] ${FOCUS}`}
                  onClick={() => insertSection(content.sections.length)}
                >
                  <span aria-hidden="true">+&nbsp;&nbsp;</span>
                  {words('AddSection')}
                </button>
              </div>
            )}
          </div>
        </main>
      )}
      <Dialog
        open={leaving}
        onOpenChange={setLeaving}
      >
        <DialogContent
          role="alertdialog"
          unstyled
          className={`w-full max-w-sm border ${MENU}`}
        >
          <DialogTitle className="text-base text-white">{words('LeaveAsk')}</DialogTitle>
          <DialogDescription className="text-sm text-white/75">
            {words('LeaveText')}
          </DialogDescription>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className={BUTTON}
              onClick={() => navigate('/report-templates')}
            >
              {words('Leave')}
            </button>
            <button
              type="button"
              className={PRIMARY}
              onClick={() => setLeaving(false)}
            >
              {words('KeepEditing')}
            </button>
          </div>
        </DialogContent>
      </Dialog>
      {toast && (
        <div
          role="status"
          className="fixed bottom-8 left-1/2 flex -translate-x-1/2 items-center gap-6 rounded-md bg-[#3C403D] px-4 py-2.5 text-sm shadow-lg"
        >
          {toast.message}
          <button
            type="button"
            className={`rounded text-[#C8F469] ${FOCUS}`}
            onClick={() => {
              setContent(toast.undo);
              setToast(null);
            }}
          >
            {words('Undo')}
          </button>
        </div>
      )}
    </div>
  );
}
