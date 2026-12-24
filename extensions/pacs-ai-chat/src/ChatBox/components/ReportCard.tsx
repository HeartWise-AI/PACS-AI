import React, { useState } from 'react';
import i18n from 'i18next';
import {
  inLanguage,
  labelSeparator,
  otherLanguage,
  plainReport,
  reportBlocks,
  type ReportLine,
} from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import type { ReportLanguage } from '@pacs-ai/extension-core/src/reportTemplates/types';
import { optionLabel, type ReportState } from '../hooks/useReports';
import type { QuestionResponse } from '../utils/questionCard';
import { isChatToggleShortcut } from '../utils/keyboardIsolation';
import { QuestionCard } from './QuestionCard';

type Words = (key: string, values?: Record<string, string>) => string;

/** The card speaks the language of the report, whatever the language of the viewer. */
export const reportWords = (language: ReportLanguage): Words => {
  const t = i18n.getFixedT(language === 'fr' ? 'fr' : 'en-US', 'ReportTemplates');
  return (key, values) => t(key, { ...values, interpolation: { escapeValue: false } }) as string;
};

const MAX_LINE_CHARS = 600;

interface ReportCardProps {
  state: ReportState;
  onAnswer: (responses: Record<string, QuestionResponse> | null) => void;
  onChange: (change: Partial<ReportState>) => void;
  onRetry: () => void;
  /** The button that was clicked is about to leave the screen. */
  onButtonLeaves: () => void;
}

/** Where a line comes from, in one short line. */
function sourceLine({ edited, sentence }: ReportLine, language: ReportLanguage, words: Words) {
  if (edited) {
    return words('SourceYou');
  }
  const { source, cautions = [] } = sentence;
  const origin = {
    model: [source.modelName, source.modelVersion].filter(Boolean).join(' '),
    measured: words('MeasuredEcho'),
    rule: [words('SourceRule'), inLanguage(source.rule, language)]
      .filter(Boolean)
      .join(labelSeparator(language)),
    question: words('SourceAnswer'),
    text: words('SourceText'),
  }[source.kind];
  return [origin, ...cautions.map(caution => inLanguage(caution, language))]
    .filter(Boolean)
    .join('. ');
}

/** Keys used on a report never reach the viewer: a line or a button of it can have the focus. */
const keepKey = (event: React.KeyboardEvent) => {
  if (!isChatToggleShortcut(event.nativeEvent)) {
    event.stopPropagation();
  }
};

/** Shown only: a number keeps its "%", and a word its " ;" or " :", on the same line. */
const unbroken = (text: string) => text.replace(/ (?=[%;:])/g, '\u00a0');

export function ReportCard(props: ReportCardProps) {
  return (
    <div
      onKeyDown={keepKey}
      onKeyUp={keepKey}
      onKeyPress={keepKey}
    >
      <ReportCardContent {...props} />
    </div>
  );
}

function ReportCardContent({
  state,
  onAnswer,
  onChange,
  onRetry,
  onButtonLeaves,
}: ReportCardProps) {
  const { language, report, edits, confirmed, status } = state;
  const words = reportWords(language);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState<'Copied' | 'CopyFailed' | null>(null);

  if (status !== 'ready' || !report) {
    return (
      <section
        className="chat-report-card"
        data-cy="chat-report-card"
      >
        {status === 'error' ? (
          <>
            <p role="alert">{words(state.error ?? 'ErrorNetwork')}</p>
            {state.studyInstanceUID && (
              <div className="chat-report-actions">
                <button
                  type="button"
                  className="chat-report-button"
                  onClick={() => {
                    onButtonLeaves();
                    onRetry();
                  }}
                >
                  {words('Retry')}
                </button>
              </div>
            )}
          </>
        ) : (
          <p role="status">{words('Filling')}</p>
        )}
      </section>
    );
  }

  if (report.pending.length > 0) {
    return (
      <QuestionCard
        // A new set of questions starts empty.
        key={report.pending.map(question => question.id).join()}
        open
        card={{
          id: state.id,
          questions: report.pending.map(question => ({
            id: question.id,
            header: '',
            question: [inLanguage(question.label, language), inLanguage(question.reason, language)]
              .filter(Boolean)
              .join(labelSeparator(language)),
            multiSelect: false,
            allowOther: true,
            options: question.options.map(option => ({
              label: optionLabel(option.label, language),
            })),
          })),
        }}
        labels={{
          title: words('AskTitle'),
          send: words('AskContinue'),
          skip: words('AskSkip'),
          other: words('AskOther'),
        }}
        onResponses={responses => {
          onButtonLeaves();
          onAnswer(responses);
        }}
      />
    );
  }

  const blocks = reportBlocks(report, editing ? {} : edits, language);
  const removed = report.sections
    .flatMap(section => section.sentences.map(sentence => ({ section, sentence })))
    .filter(({ section, sentence }) => edits[`${section.id}/${sentence.id}`] === '');
  const leftOut = [
    ...report.omitted.map(
      item => `${inLanguage(item.label, language)} (${inLanguage(item.reason, language)})`
    ),
    ...removed.map(
      ({ sentence }) =>
        `${inLanguage(sentence.label ?? sentence.text, language)} (${words('RemovedByYou')})`
    ),
  ];

  const edit = (line: ReportLine, value: string) => {
    const next = { ...edits };
    if (value.trim() === inLanguage(line.sentence.text, language)) {
      delete next[line.key];
    } else {
      next[line.key] = value;
    }
    // A changed report is a draft again.
    onChange({ edits: next, confirmed: false });
  };
  const finishEditing = () => {
    onChange({
      edits: Object.fromEntries(
        Object.entries(edits).map(([key, value]) => [key, value.replace(/\s+/g, ' ').trim()])
      ),
    });
    onButtonLeaves();
    setEditing(false);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plainReport(report, edits, language));
      setCopied('Copied');
    } catch (_error) {
      setCopied('CopyFailed');
    }
    setTimeout(() => setCopied(null), 4000);
  };

  return (
    <section
      className="chat-report-card"
      data-cy="chat-report-card"
      lang={language}
      aria-label={inLanguage(report.template.name, language)}
    >
      <header className="chat-report-header">
        <h3>{inLanguage(report.template.name, language)}</h3>
        <span data-cy="chat-report-mark">{words(confirmed ? 'Confirmed' : 'Draft')}</span>
      </header>
      {blocks.map(block => (
        <div
          key={block.id}
          className="chat-report-section"
        >
          <h4>{block.title}</h4>
          <ul>
            {block.lines.map((line, index) => {
              const amber = !!line.sentence.predicted && !line.edited;
              const kind = line.edited ? 'you' : line.sentence.source.kind;
              const value = edits[line.key] ?? line.text;
              return (
                <li
                  key={line.key}
                  className="chat-report-line"
                  data-cy="chat-report-line"
                  data-kind={amber ? 'predicted' : kind}
                  data-state={line.edited ? 'written' : line.sentence.state}
                  tabIndex={editing ? undefined : 0}
                >
                  <span
                    className="chat-report-dot"
                    aria-hidden="true"
                  />
                  {editing ? (
                    <label className="chat-report-edit">
                      {line.label && <span>{line.label}</span>}
                      <textarea
                        value={value}
                        rows={Math.max(1, Math.ceil(value.length / 42))}
                        maxLength={MAX_LINE_CHARS}
                        autoFocus={block === blocks[0] && index === 0}
                        aria-label={words('EditLine', { name: line.label || block.title })}
                        onChange={event => edit(line, event.target.value)}
                      />
                    </label>
                  ) : (
                    <div className={line.label && !amber ? 'chat-report-pair' : undefined}>
                      {line.label && (
                        <span>
                          {line.label}
                          <span className={amber ? undefined : 'sr-only'}>
                            {labelSeparator(language)}
                          </span>
                        </span>
                      )}
                      <span>{unbroken(line.text)}</span>
                    </div>
                  )}
                  {!editing && (
                    <small className="chat-report-source">
                      {sourceLine(line, language, words)}
                    </small>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {leftOut.length > 0 && !editing && (
        <p
          className="chat-report-left-out"
          data-cy="chat-report-left-out"
        >
          {[words('LeftOut'), leftOut.join(', ')].join(labelSeparator(language))}
        </p>
      )}
      <div className="chat-report-actions">
        {editing ? (
          <button
            type="button"
            className="chat-report-button chat-report-primary"
            onClick={finishEditing}
          >
            {words('DoneEditing')}
          </button>
        ) : (
          <>
            {confirmed ? (
              // Writing to the exam is not part of this version. aria-disabled keeps the tooltip.
              <button
                type="button"
                className="chat-report-button"
                aria-disabled="true"
                title={words('ComingSoon')}
              >
                {words('WriteToExam')}
              </button>
            ) : (
              <button
                type="button"
                className="chat-report-button chat-report-primary"
                onClick={() => {
                  onButtonLeaves();
                  onChange({ confirmed: true });
                }}
              >
                {words('ConfirmAll')}
              </button>
            )}
            <button
              type="button"
              className="chat-report-button"
              onClick={() => setEditing(true)}
            >
              {words('Edit')}
            </button>
            <button
              type="button"
              className="chat-report-button"
              onClick={copy}
            >
              {words(copied === 'Copied' ? 'Copied' : 'Copy')}
            </button>
            <button
              type="button"
              className="chat-report-button"
              lang={otherLanguage(language)}
              onClick={() => onChange({ language: otherLanguage(language) })}
            >
              {words('SwitchLanguage')}
            </button>
          </>
        )}
      </div>
      {copied === 'CopyFailed' && <p role="alert">{words('CopyFailed')}</p>}
    </section>
  );
}
