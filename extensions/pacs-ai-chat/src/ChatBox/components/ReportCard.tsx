import React, { useEffect, useRef, useState } from 'react';
import i18n from 'i18next';
import { AiSparkle } from '@pacs-ai/extension-core/src/reportTemplates/AiSparkle';
import {
  aiStateFor,
  aiStateIn,
  generatesByItself,
  isBeingWritten,
  leftOut as leftOutByUser,
  replacesUserText,
  toReview,
  withAiState,
  type AiFieldState,
} from '@pacs-ai/extension-core/src/reportTemplates/aiFields';
import {
  inLanguage,
  modelWords,
  labelSeparator,
  otherLanguage,
  plainReport,
  printedBlocks,
  reportBlocks,
  sameBreaks,
  type ReportBlock,
  type ReportLine,
} from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import type {
  ReportLanguage,
  SentenceSource,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import { asksQuestions, optionLabel, type ReportState } from '../hooks/useReports';
import type { QuestionResponse } from '../utils/questionCard';
import { isChatToggleShortcut } from '../utils/keyboardIsolation';
import { QuestionCard } from './QuestionCard';

type Words = (key: string, values?: Record<string, string>) => string;

/** The card speaks the language of the report, whatever the language of the viewer. */
export const reportWords = (language: ReportLanguage): Words => {
  const t = i18n.getFixedT(language === 'fr' ? 'fr' : 'en-US', 'ReportTemplates');
  return (key, values) => t(key, { ...values, interpolation: { escapeValue: false } }) as string;
};

const MAX_LINE_CHARS = 4000;

/** What a finished line may hold: a text of a model leaves room to add to it, however long. */
const maxLength = ({ sentence: { text } }: ReportLine) =>
  Math.max(
    MAX_LINE_CHARS,
    ...[text.fr, text.en].map(written => sameBreaks(written ?? '').length + 1000)
  );

/** The user's line, without stray spaces; its line breaks stay, also an empty line. */
const tidyLines = (text: string) =>
  sameBreaks(text)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .trim();

const MAX_ROWS = 12;

/** A row for each line on screen; a long text scrolls in its field. */
const textRows = (text: string) =>
  Math.min(
    MAX_ROWS,
    sameBreaks(text)
      .split('\n')
      .reduce((rows, line) => rows + Math.max(1, Math.ceil(line.length / 42)), 0)
  );

/** How long a line is as it is written, a line break counted as one character. */
const lineLength = (text: string) => sameBreaks(text).length;

const isNearLimit = (used: number, max: number) => used >= max * 0.9;

/** A pause in the typing, after which a screen reader says that the line is too long. */
const ANNOUNCE_AFTER_MS = 1000;

/**
 * Near the limit, how many characters there are; over it, also how many too many. Nothing is
 * refused or cut while the user writes: the report cannot be finished until the line fits.
 */
function LineLength({
  id,
  name,
  used,
  max,
  language,
}: {
  id: string;
  /** Said with the count: more than one line can be too long. */
  name: string;
  used: number;
  max: number;
  language: ReportLanguage;
}) {
  const words = reportWords(language);
  const number = (value: number) => value.toLocaleString(language === 'fr' ? 'fr-CA' : 'en-US');
  const tooLong =
    used > max
      ? words('LineTooLong', { used: number(used), max: number(max), over: number(used - max) })
      : '';
  // Not at each key: the count changes with every one.
  const [announced, setAnnounced] = useState('');
  useEffect(() => {
    if (!tooLong) {
      // At once: the same count a moment later is said again.
      setAnnounced('');
      return;
    }
    const timer = setTimeout(() => setAnnounced(tooLong), ANNOUNCE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [tooLong]);
  return (
    <>
      {/* There before it has words: a screen reader says only what changes in it. */}
      <span
        className="sr-only"
        role="status"
      >
        {announced && `${name}${labelSeparator(language)}${announced}`}
      </span>
      {isNearLimit(used, max) && (
        <small
          id={id}
          className="chat-report-length"
          data-cy="chat-report-length"
          data-over={!!tooLong}
        >
          {tooLong || words('LineLength', { used: number(used), max: number(max) })}
        </small>
      )}
    </>
  );
}

interface ReportCardProps {
  state: ReportState;
  onAnswer: (responses: Record<string, QuestionResponse>, skipRest: boolean) => void;
  /** `seen`: the report on screen when the user decided: not for a report that changed since. */
  onChange: (change: Partial<ReportState>, seen?: ReportState) => void;
  onRetry: () => void;
  /** Asks the chat model for the text of an AI field. Absent: such fields stay empty. */
  onGenerate?: (fieldId: string) => void;
  /** The button that was clicked is about to leave the screen. */
  onButtonLeaves: () => void;
}

/** "20 déc. 2026, 10:04" (or the day alone), or nothing for a date that cannot be read. */
function resultDate(completedAt: string | undefined, language: ReportLanguage, dayOnly = false) {
  const date = new Date(completedAt ?? '');
  return Number.isNaN(date.getTime())
    ? ''
    : date
        .toLocaleString(language === 'fr' ? 'fr-CA' : 'en-US', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          ...(dayOnly ? {} : { hour: 'numeric', minute: '2-digit' }),
        })
        .replace(/\s/g, '\u00a0');
}

function origin(source: SentenceSource, language: ReportLanguage, words: Words) {
  const name = {
    model: [source.modelName, source.modelVersion].filter(Boolean).join(' '),
    measured: words('MeasuredEcho'),
    // The rule is a sentence of its own; here the date follows it.
    rule: [words('SourceRule'), modelWords(source.rule, language).replace(/\.$/, '')]
      .filter(Boolean)
      .join(labelSeparator(language)),
    question: words('SourceAnswer'),
    text: words('SourceText'),
    ai: words('AiWritten'),
  }[source.kind];
  const date = resultDate(source.completedAt, language);
  return [name, modelWords(source.provenance, language), date && words('ResultDate', { date })]
    .filter(Boolean)
    .join(', ');
}

const NEWER_RUN = { failed: 'NewerRunFailed', running: 'NewerRunRunning' };

/** The model runs behind the lines of the report, also behind those the user edited. */
const modelSources = (blocks: ReportBlock[], keep: (line: ReportLine) => boolean = () => true) =>
  blocks
    .flatMap(block => block.lines)
    .filter(keep)
    .flatMap(({ sentence, ai }) =>
      // An AI field names the runs its text was written from, also when the user changed words of it.
      ai
        ? ai.state?.status === 'written'
          ? ai.state.sources
          : []
        : sentence.sources?.length
          ? sentence.sources
          : [sentence.source]
    )
    .filter(({ kind, modelName }) => modelName && (kind === 'model' || kind === 'rule'));

/**
 * The values of a model are not of its last run: of which day they are, and what became of
 * the newer run. Once per model; shown on the card and copied with the text.
 */
function newerRuns(blocks: ReportBlock[], language: ReportLanguage, words: Words) {
  const notes = modelSources(blocks).flatMap(source => {
    const { newerRun, modelName, modelVersion, completedAt } = source;
    if (!newerRun) {
      return [];
    }
    const values = resultDate(completedAt, language, true);
    const newer = [
      newerRun.modelVersion !== modelVersion && newerRun.modelVersion,
      resultDate(newerRun.completedAt || newerRun.startedAt, language, true),
    ].filter(Boolean);
    const said = [
      values && words('ValuesOf', { date: values }),
      words(NEWER_RUN[newerRun.status] ?? 'NewerRunNotFinished') +
        (newer.length ? ` (${newer.join(', ')})` : ''),
    ];
    const separator = language === 'fr' ? ' ; ' : '; ';
    return [`${modelName}${labelSeparator(language)}${said.filter(Boolean).join(separator)}.`];
  });
  return [...new Set(notes)];
}

/** "Valeurs proposées par IA : DeepCORO-JEPA 2.2.10 (22 déc. 2026), ...", for the copied text. */
function proposedByAI(blocks: ReportBlock[], language: ReportLanguage, words: Words) {
  const runs = modelSources(blocks, line => line.sentence.state !== 'not_assessed').map(source => {
    const date = resultDate(source.completedAt, language, true);
    const name = [source.modelName, source.modelVersion].filter(Boolean).join(' ');
    return date ? `${name} (${date})` : name;
  });
  return runs.length
    ? `${words('ProposedByAI')}${labelSeparator(language)}${[...new Set(runs)].join(', ')}.`
    : '';
}

/** Where a line comes from, and of which day its results are, in one short line. */
function sourceLine(line: ReportLine, language: ReportLanguage, words: Words) {
  const { edited, sentence } = line;
  if (edited) {
    return words('SourceYou');
  }
  if (line.ai) {
    const state = line.ai.state;
    if (state?.status !== 'written') {
      return '';
    }
    // The runs the text was written from, by model: a rule is named by the model it reads,
    // a measurement by where it was made.
    const from = [
      ...new Set(
        state.sources.map(item =>
          item.kind === 'measured'
            ? words('MeasuredEcho')
            : [item.modelName, item.modelVersion].filter(Boolean).join(' ') ||
              origin(item, language, words)
        )
      ),
    ].join(language === 'fr' ? ' ; ' : '; ');
    const by = state.byRule
      ? { from: 'RuleWrittenFrom', written: 'RuleWritten', accepted: 'RuleAccepted' }
      : { from: 'AiWrittenFrom', written: 'AiWritten', accepted: 'AiAccepted' };
    return joinSourceParts([
      ...new Set([
        from ? words(by.from, { sources: from }) : state.accepted ? '' : words(by.written),
        // The cautions are in sight under the text at any time: they are not said twice.
        state.accepted ? words(by.accepted) : '',
      ]),
    ]);
  }
  const { source, sources, cautions = [] } = sentence;
  const origins = (sources?.length ? sources : [source]).map(item => origin(item, language, words));
  return joinSourceParts([
    ...new Set(origins),
    ...cautions.map(caution => modelWords(caution, language)),
  ]);
}

/** Parts of a source line, one full stop between them: a caution may already end with one. */
export function joinSourceParts(parts: Array<string | null | undefined>) {
  const kept = parts.map(part => (part ?? '').trim()).filter(Boolean);
  return kept
    .map((part, index) => (index < kept.length - 1 ? part.replace(/[.\s]+$/, '') : part))
    .join('. ');
}

/** "Sans résultat : Score SYNTAX (aucun résultat de DeepCORO-SYNTAX pour cet examen)". */
function missingResults(state: AiFieldState | undefined, language: ReportLanguage, words: Words) {
  const missing = (state?.missing ?? []).map(
    item => `${inLanguage(item.label, language)} (${modelWords(item.reason, language)})`
  );
  return missing.length
    ? `${words('AiMissing')}${labelSeparator(language)}${missing.join(', ')}`
    : '';
}

/**
 * What goes with a field of the copied text, as the card says it: that a value is predicted, the
 * cautions of the results in it, the results left out of it and those the exam does not have,
 * also of a field without a text. One line for each field.
 */
function aiCopyNotes(lines: ReportLine[], language: ReportLanguage, words: Words) {
  return lines
    .filter(line => !line.edited)
    .flatMap(line => {
      const state = line.ai?.state;
      if (!state || state.status === 'generating') {
        return [];
      }
      const isWritten = state.status === 'written';
      const said = joinSourceParts([
        ...new Set(
          isWritten
            ? [
                state.predicted ? words('AiPredicted') : '',
                ...state.cautions.map(caution => modelWords(caution, language)),
              ]
            : []
        ),
        isWritten ? notIncluded(state, language, words) : '',
        missingResults(state, language, words),
      ]);
      return said ? [`${line.label || words('AiField')}${labelSeparator(language)}${said}`] : [];
    })
    .join('\n');
}

/** Why a field has no text, when the service gave no reason. */
const NO_TEXT = {
  refused: 'AiRefused',
  unavailable: 'AiUnavailable',
  limited: 'AiLimited',
  missing_inputs: 'AiNoText',
  out_of_date: 'AiReportOutOfDate',
  not_used: 'AiNotUsed',
  not_used_editing: 'AiNotUsedEditing',
};

/** "Lu, absent du texte : Score SYNTAX estimé": what the model read and left out. */
function notIncluded(state: AiFieldState | undefined, language: ReportLanguage, words: Words) {
  const left = [
    ...new Set((state?.notIncluded ?? []).map(item => inLanguage(item.label, language))),
  ].filter(Boolean);
  return left.length
    ? `${words('AiNotIncluded')}${labelSeparator(language)}${left.join(', ')}`
    : '';
}

/**
 * What an AI field says of itself under its text, and its buttons. The text says who wrote it,
 * the model or a rule, until the user accepts it with its own button or edits it: confirming the report
 * does neither. Generating again asks first when it would replace words of the user. A button
 * that leaves the screen hands the focus to one that stays, or to the chat.
 */
function AiFieldTools({
  line,
  language,
  otherLanguageHasText,
  reportOutOfDate,
  held,
  onKeep,
  onGenerate,
  onAccept,
  onLeaveOut,
  onButtonLeaves,
}: {
  line: ReportLine;
  language: ReportLanguage;
  /** The field has a text in the other language: here it is asked for by the user only. */
  otherLanguageHasText: boolean;
  /** The report on screen is old: the card says so once, and no field is written before it is filled again. */
  reportOutOfDate: boolean;
  /** The user wrote the text before the report changed, and has not said yet that it stays. */
  held: boolean;
  onKeep: () => void;
  onGenerate?: () => void;
  onAccept: () => void;
  onLeaveOut: () => void;
  onButtonLeaves: () => void;
}) {
  const words = reportWords(language);
  const [asking, setAsking] = useState(false);
  const again = useRef<HTMLButtonElement>(null);
  const backToAgain = useRef(false);
  const state = line.ai?.state;
  const busy = isBeingWritten(state, line.edited);
  const written = !line.edited && state?.status === 'written';
  const isLeftOut = !line.edited && state?.status === 'left_out';
  const failed = !line.edited && !!state && !busy && !written && !isLeftOut;
  // The text was written from an earlier report: it is not shown, and says why.
  const stale = !line.edited && !!line.ai?.stale;
  // Said once, for the whole report, by the card.
  const saidByCard = reportOutOfDate && !stale && state?.status === 'out_of_date';
  const noText = ({ status, reason }: NonNullable<AiFieldState['failed']>) =>
    modelWords(reason, language) ||
    words(NO_TEXT[status as keyof typeof NO_TEXT] ?? 'AiUnavailable');
  const why = stale
    ? words('AiOutOfDate')
    : failed && !saidByCard && !state.failed
      ? noText(state)
      : '';
  // The text on screen is the one there was: no new one came.
  const kept =
    !busy && state?.failed && !(reportOutOfDate && state.failed.status === 'out_of_date')
      ? noText(state.failed)
      : '';
  const missing = line.edited ? '' : missingResults(state, language, words);
  const left = written ? notIncluded(state, language, words) : '';
  const review = toReview(state, line.edited);
  const name = line.label || words('AiField');
  // The question is about one text in one language: it does not outlive either.
  useEffect(() => setAsking(false), [language, busy, line.edited]);
  useEffect(() => {
    if (backToAgain.current) {
      backToAgain.current = false;
      again.current?.focus();
    }
  });
  /** Leaving the question decides nothing. */
  const cancel = () => {
    backToAgain.current = true;
    setAsking(false);
  };
  const generate = () => {
    if (replacesUserText(state, line.edited, line.text)) {
      setAsking(true);
    } else {
      onButtonLeaves();
      onGenerate?.();
    }
  };
  return (
    <div
      className="chat-report-ai"
      data-cy="chat-report-ai"
      data-status={line.edited ? 'edited' : (state?.status ?? 'empty')}
    >
      {busy && <span role="status">{words('AiGenerating')}</span>}
      {!line.edited && !state && (
        <span>{words(otherLanguageHasText ? 'AiOtherLanguage' : 'AiEmpty')}</span>
      )}
      {isLeftOut && <span>{words('AiLeftOut')}</span>}
      {why && (
        <span
          role="alert"
          data-cy="chat-report-ai-reason"
        >
          {why}
        </span>
      )}
      {kept && (
        <span
          role="alert"
          data-cy="chat-report-ai-failed"
        >
          {kept}
        </span>
      )}
      {missing && <span data-cy="chat-report-ai-missing">{unbroken(missing)}</span>}
      {left && <span data-cy="chat-report-ai-not-included">{unbroken(left)}</span>}
      {review && (
        <span
          className="chat-report-ai-mark"
          data-cy="chat-report-ai-mark"
        >
          {words(state?.byRule ? 'RuleWritten' : 'AiWritten')}
        </span>
      )}
      {written &&
        [
          ...new Set(
            [
              ...(state?.predicted ? [words('AiPredicted')] : []),
              ...(state?.cautions ?? []).map(caution => modelWords(caution, language)),
            ].filter(Boolean)
          ),
        ].map(caution => (
          <span
            key={caution}
            className="chat-report-ai-caution"
            data-cy="chat-report-ai-caution"
          >
            {unbroken(caution)}
          </span>
        ))}
      {asking ? (
        <span
          role="alertdialog"
          aria-label={words('AiReplaceAsk')}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              cancel();
            }
          }}
        >
          {words('AiReplaceAsk')}{' '}
          <button
            type="button"
            className="chat-report-link"
            onClick={() => {
              setAsking(false);
              onButtonLeaves();
              onGenerate?.();
            }}
          >
            {words('AiReplace')}
          </button>{' '}
          <button
            type="button"
            className="chat-report-link"
            autoFocus
            onClick={cancel}
          >
            {/* Under a text of before, "Keep my text" is a decision: it has its own button. */}
            {words(held ? 'AiFieldCancel' : 'AiKeep')}
          </button>
        </span>
      ) : (
        <>
          {held && !busy && (
            <button
              type="button"
              className="chat-report-link"
              aria-label={words('KeepTextName', { name })}
              onClick={() => {
                onButtonLeaves();
                onKeep();
              }}
            >
              {words('AiKeep')}
            </button>
          )}
          {/* The text of an old report is not accepted: the report is filled again first. */}
          {review && !reportOutOfDate && (
            <button
              type="button"
              className="chat-report-link"
              aria-label={words('AiAcceptName', { name })}
              onClick={() => {
                // The button leaves; the one beside it stays.
                if (again.current) {
                  again.current.focus();
                } else {
                  onButtonLeaves();
                }
                onAccept();
              }}
            >
              {words('AiAccept')}
            </button>
          )}
          {onGenerate && !busy && !reportOutOfDate && (
            <button
              ref={again}
              type="button"
              className="chat-report-link"
              aria-label={words(written || line.edited ? 'AiRegenerateName' : 'AiGenerateName', {
                name,
              })}
              onClick={generate}
            >
              {words(written || line.edited ? 'AiRegenerate' : 'AiGenerate')}
            </button>
          )}
          {!line.edited && !written && !busy && !isLeftOut && !reportOutOfDate && (
            <button
              type="button"
              className="chat-report-link"
              aria-label={words('AiLeaveOutName', { name })}
              onClick={() => {
                // The button leaves; the one beside it stays.
                if (again.current) {
                  again.current.focus();
                } else {
                  onButtonLeaves();
                }
                onLeaveOut();
              }}
            >
              {words('AiLeaveOut')}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** On a line without an AI field: the words of the user, or what the line says now. */
function HeldLineTools({
  line,
  name,
  language,
  onKeep,
  onReplace,
}: {
  line: ReportLine;
  name: string;
  language: ReportLanguage;
  onKeep: () => void;
  onReplace: () => void;
}) {
  const words = reportWords(language);
  const { gone } = line.sentence;
  return (
    <div className="chat-report-ai">
      <span data-cy="chat-report-line-now">
        {gone
          ? words('LineGone')
          : `${words('LineNow')}${labelSeparator(language)}${unbroken(line.unedited)}`}
      </span>
      <button
        type="button"
        className="chat-report-link"
        aria-label={words('KeepTextName', { name })}
        onClick={onKeep}
      >
        {words('AiKeep')}
      </button>
      <button
        type="button"
        className="chat-report-link"
        aria-label={words(gone ? 'LineRemoveName' : 'LineTakeName', { name })}
        onClick={onReplace}
      >
        {words(gone ? 'LineRemove' : 'LineTake')}
      </button>
    </div>
  );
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
  onGenerate,
  onButtonLeaves,
}: ReportCardProps) {
  const { language, report, edits, confirmed, status, editing } = state;
  const ai = state.ai ?? {};
  const outOfDate = !!state.outOfDate;
  const words = reportWords(language);
  const [copied, setCopied] = useState<'Copied' | 'CopyFailed' | null>(null);
  // How many times Done was refused since the last change.
  const [refusals, setRefusals] = useState(0);
  // With the changes that are not rendered yet.
  const latestEdits = useRef(edits);
  latestEdits.current = edits;
  // The lines of AI fields typed in since Edit, kept with the report: the card is unmounted
  // when the chat closes, also while editing.
  const typedAi = useRef(state.typedAi ?? []);
  typedAi.current = state.typedAi ?? [];

  // An AI field is asked for by itself once, when the report is first on screen, in the language
  // it opened in, and never over a line the user wrote. After that, and in the other language,
  // only the user asks.
  const asked = useRef(new Set<string>());
  const shown = status === 'ready' && !!report && !asksQuestions(state);
  useEffect(() => {
    if (!shown || !report || !onGenerate || outOfDate) {
      return;
    }
    reportBlocks(report, edits, language, ai)
      .flatMap(block => block.lines)
      .forEach(line => {
        const field = line.ai?.field;
        if (field && !asked.current.has(field) && generatesByItself(ai, field, line.edited)) {
          asked.current.add(field);
          onGenerate(field);
        }
      });
  });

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

  if (asksQuestions(state)) {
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
            question:
              [inLanguage(question.label, language), modelWords(question.reason, language)]
                .filter(Boolean)
                .join(labelSeparator(language)) +
              (question.multiple ? ` (${words('AskSeveral')})` : ''),
            multiSelect: !!question.multiple,
            allowOther: true,
            options: question.options.map(option => ({
              id: option.id,
              exclusive: question.multiple && option.exclusive,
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
        onResponses={(responses, skipRest) => {
          onButtonLeaves();
          onAnswer(responses, skipRest);
        }}
      />
    );
  }

  const blocks = reportBlocks(report, editing ? {} : edits, language, ai);
  const aiLines = blocks.flatMap(block => block.lines).filter(line => !!line.ai);
  // In either language: the words of the user that the text would replace are in both.
  const aiBusy = aiLines.some(line =>
    [language, otherLanguage(language)].some(one =>
      isBeingWritten(aiStateIn(ai, line.ai?.field, one), line.edited)
    )
  );
  // Words the user wrote before the results or the template changed: they stay, and the user
  // says so, or takes what the report says now, before it is confirmed.
  const held = state.held ?? [];
  const heldLines = blocks.flatMap(block =>
    block.lines.filter(line => held.includes(line.key)).map(line => line.label || block.title)
  );
  const heldNote = heldLines.length
    ? `${words('TextBeforeChangeToConfirm')}${labelSeparator(language)}${heldLines.join(', ')}`
    : '';
  const release = (key: string) => ({ held: held.filter(line => line !== key) });
  // A text written from an earlier report, or refused because the report on screen is one: the
  // field is written again, or by the user, before the report is confirmed.
  const aiOutOfDate = aiLines
    .filter(line => !line.edited && line.ai?.state?.status === 'out_of_date')
    .map(line => line.label || words('AiField'));
  // Without a text in the language on screen: it is written, or left out by the user, before the
  // report is confirmed.
  const aiWithoutText = aiLines.filter(line => !line.edited && !line.text);
  const aiEmpty = aiWithoutText
    .filter(
      line => !['generating', 'out_of_date', 'left_out'].includes(line.ai?.state?.status ?? '')
    )
    .map(line => line.label || words('AiField'));
  // The fields whose text is not the user's, by who wrote it, for the copy.
  const writtenBy = (byRule: boolean) => {
    const names = aiLines
      .filter(
        ({ edited, ai: field }) =>
          !edited && field?.state?.status === 'written' && field.state.byRule === byRule
      )
      .map(
        line =>
          (line.label || words('AiField')) +
          (line.ai?.state?.accepted ? '' : ` (${words('AiNotAccepted')})`)
      );
    return names.length
      ? `${words(byRule ? 'RuleWrittenCopy' : 'AiWrittenCopy')}${labelSeparator(language)}${names.join(', ')}.`
      : '';
  };
  const aiNote = [writtenBy(false), writtenBy(true), aiCopyNotes(aiLines, language, words)]
    .filter(Boolean)
    .join('\n');
  // A text of the model holds the confirmation until the user accepts it or edits it, each
  // with its own button: confirming the report never accepts one.
  const aiToReview = aiLines
    .filter(line => toReview(line.ai?.state, line.edited))
    .map(line => line.label || words('AiField'));
  /** Accepting a text keeps it as it is; it is no longer marked. */
  const accept = (field: string) => {
    const current = aiStateIn(ai, field, language);
    return current?.status === 'written'
      ? withAiState(ai, field, language, {
          ...current,
          accepted: true,
          whileFilling: false,
          failed: undefined,
        })
      : ai;
  };
  const removed = report.sections
    .flatMap(section => section.sentences.map(sentence => ({ section, sentence })))
    .filter(({ section, sentence }) => edits[`${section.id}/${sentence.id}`] === '');
  const leftOut = [
    ...report.omitted.map(
      item => `${inLanguage(item.label, language)} (${modelWords(item.reason, language)})`
    ),
    ...removed.map(
      // Never the words that were removed.
      ({ section, sentence }) =>
        `${inLanguage(sentence.label ?? section.title, language)} (${words('RemovedByYou')})`
    ),
    ...aiWithoutText
      .filter(line => line.ai?.state?.status === 'left_out')
      .map(line => `${line.label || words('AiField')} (${words('LeftOutByYou')})`),
  ];
  const leftOutNote =
    leftOut.length > 0 ? [words('LeftOut'), leftOut.join(', ')].join(labelSeparator(language)) : '';

  const newerRunNotes = newerRuns(blocks, language, words);

  // What holds the confirmation: a line with an open question, or one that no line shows.
  const said = report.sections.flatMap(section =>
    section.sentences.flatMap(sentence => sentence.sources.map(source => source.question))
  );
  const incomplete =
    blocks.some(block =>
      block.lines.some(line =>
        line.edited
          ? /à préciser|to be specified/i.test(line.text)
          : line.sentence.state === 'to_complete'
      )
    ) || report.pending.some(question => !said.includes(question.id));

  const isTooLong = (line: ReportLine, written: ReportState['edits']) =>
    lineLength(written[line.key] ?? line.text) > maxLength(line);
  const hasTooLong = (written: ReportState['edits']) =>
    blocks.some(block => block.lines.some(line => isTooLong(line, written)));
  const blocked = editing && hasTooLong(edits);

  // As typed until Done: tidied at each key, a space or a line break could not be typed.
  const edit = (line: ReportLine, text: string) => {
    setRefusals(0);
    // A changed report is a draft again.
    latestEdits.current = { ...latestEdits.current, [line.key]: text };
    const change = { edits: latestEdits.current, confirmed: false };
    if (line.ai && !typedAi.current.includes(line.key)) {
      typedAi.current = [...typedAi.current, line.key];
      onChange({ ...change, typedAi: typedAi.current });
    } else {
      onChange(change);
    }
  };
  const finishEditing = (event: React.MouseEvent<HTMLButtonElement>) => {
    // A screen reader can use the button without leaving the field: what is being composed there
    // ends first, not after the edits were checked and tidied.
    event.currentTarget.focus();
    if (hasTooLong(latestEdits.current)) {
      setRefusals(count => count + 1);
      return;
    }
    // While editing, the blocks have the text of the report. A line that still says it is not
    // the user's: it keeps its source, its caution and its other language.
    const originals = new Map(
      blocks.flatMap(block => block.lines).map(line => [line.key, tidyLines(line.text)])
    );
    // The empty line of an AI field that the user removed before, and did not type in since,
    // stays removed: it reads like the field without a text, and is not one. So does a line that
    // is only there for the words of the user.
    const removedAi = new Set(
      blocks
        .flatMap(block => block.lines)
        .filter(line => line.sentence.gone || (line.ai && !typedAi.current.includes(line.key)))
        .map(line => line.key)
    );
    onChange({
      editing: false,
      typedAi: [],
      editedFrom: undefined,
      // Words written now are written beside the results of now. Those that are as they were are not.
      held: held.filter(
        key =>
          tidyLines(latestEdits.current[key] ?? '') ===
          tidyLines((state.editedFrom ?? edits)[key] ?? '')
      ),
      edits: Object.fromEntries(
        Object.entries(latestEdits.current)
          .map(([key, value]) => [key, tidyLines(value)])
          .filter(
            ([key, value]) => value !== originals.get(key) || (value === '' && removedAi.has(key))
          )
      ),
    });
    onButtonLeaves();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        plainReport(report, edits, language, {
          before: [
            confirmed ? '' : words('DraftCopy'),
            outOfDate ? words('ReportOutOfDate') : '',
            heldNote && `${heldNote}.`,
          ]
            .filter(Boolean)
            .join('\n'),
          ai,
          aiMark: words('AiNotAcceptedMark'),
          ruleMark: words('RuleNotAcceptedMark'),
          after: [
            leftOutNote,
            newerRunNotes.join('\n'),
            aiNote,
            proposedByAI(blocks, language, words),
          ]
            .filter(Boolean)
            .join('\n\n'),
        })
      );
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
        {!editing && (
          <button
            type="button"
            className="chat-report-link"
            lang={otherLanguage(language)}
            // What was confirmed is the text on screen; the other language was not read yet.
            onClick={() => onChange({ language: otherLanguage(language), confirmed: false }, state)}
          >
            {words('SwitchLanguage')}
          </button>
        )}
      </header>
      {outOfDate && (
        <p
          id={`${state.id}-old`}
          className="chat-report-newer-run"
          data-cy="chat-report-out-of-date"
          role="alert"
        >
          {words('ReportOutOfDate')}{' '}
          {!editing && (
            <button
              type="button"
              className="chat-report-link"
              onClick={() => {
                onButtonLeaves();
                onRetry();
              }}
            >
              {words('AiRefreshReport')}
            </button>
          )}
        </p>
      )}
      {newerRunNotes.map(note => (
        <p
          key={note}
          className="chat-report-newer-run"
          data-cy="chat-report-newer-run"
        >
          {unbroken(note)}
        </p>
      ))}
      {printedBlocks(blocks, language).map(({ block, title, lines, joined }) => (
        <div
          key={block.id}
          className="chat-report-section"
          data-joined={joined || undefined}
          data-untitled={!title || undefined}
        >
          {title && <h4>{title}</h4>}
          <ul>
            {lines.map(({ line, label }, index) => {
              const amber =
                !line.edited &&
                (!!line.sentence.predicted ||
                  (line.ai?.state?.status === 'written' && line.ai.state.predicted));
              const kind = line.edited
                ? 'you'
                : line.ai?.state?.byRule
                  ? 'rule'
                  : line.sentence.source.kind;
              const aiStatus = line.ai?.state?.status;
              const value = edits[line.key] ?? line.text;
              const max = maxLength(line);
              const used = lineLength(value);
              const lengthId = `${state.id}-${line.key}-length`;
              return (
                <li
                  key={line.key}
                  className="chat-report-line"
                  data-cy="chat-report-line"
                  data-kind={amber ? 'predicted' : kind}
                  data-state={
                    line.edited || aiStatus === 'written' ? 'written' : line.sentence.state
                  }
                  tabIndex={editing ? undefined : 0}
                >
                  <span
                    className="chat-report-dot"
                    aria-hidden="true"
                  />
                  {editing ? (
                    <label className="chat-report-edit">
                      {label && <span>{label}</span>}
                      <textarea
                        value={value}
                        // Not `maxLength`: the browser would cut a paste unnoticed.
                        data-max={max}
                        rows={textRows(value)}
                        autoFocus={block === blocks[0] && index === 0}
                        aria-label={words('EditLine', { name: line.label || block.title })}
                        aria-invalid={used > max || undefined}
                        aria-describedby={isNearLimit(used, max) ? lengthId : undefined}
                        onChange={event => edit(line, event.target.value)}
                      />
                    </label>
                  ) : (
                    <div className={label ? 'chat-report-pair' : undefined}>
                      {label && (
                        <span>
                          {title ? label : unbroken(label)}
                          {/* Without a title the line is "Tronc commun : ..." on the screen too. */}
                          <span className={title ? 'sr-only' : undefined}>
                            {title ? labelSeparator(language) : unbroken(labelSeparator(language))}
                          </span>
                        </span>
                      )}
                      <span className="chat-report-text">
                        {line.ai &&
                          !line.edited &&
                          aiStatus === 'written' &&
                          !line.ai.state?.byRule && (
                            <AiSparkle
                              label={words('WrittenByAi')}
                              className="mr-1.5"
                            />
                          )}
                        {unbroken(line.text)}
                      </span>
                    </div>
                  )}
                  {editing && (
                    <LineLength
                      id={lengthId}
                      name={line.label || block.title}
                      used={used}
                      max={max}
                      language={language}
                    />
                  )}
                  {held.includes(line.key) && (
                    <p
                      className="chat-report-newer-run"
                      data-cy="chat-report-held"
                      role="alert"
                    >
                      {words('TextBeforeChange')}
                    </p>
                  )}
                  {!editing && !line.ai && held.includes(line.key) && (
                    <HeldLineTools
                      line={line}
                      name={line.label || block.title}
                      language={language}
                      onKeep={() => {
                        onButtonLeaves();
                        onChange(release(line.key), state);
                      }}
                      onReplace={() => {
                        onButtonLeaves();
                        const { [line.key]: _replaced, ...kept } = latestEdits.current;
                        // A line that is no longer in the report leaves with the words.
                        latestEdits.current = line.sentence.gone
                          ? { ...kept, [line.key]: '' }
                          : kept;
                        onChange(
                          { edits: latestEdits.current, confirmed: false, ...release(line.key) },
                          state
                        );
                      }}
                    />
                  )}
                  {!editing && line.ai && (
                    <AiFieldTools
                      held={held.includes(line.key)}
                      onKeep={() => onChange(release(line.key), state)}
                      line={line}
                      language={language}
                      otherLanguageHasText={
                        aiStateFor(
                          aiStateIn(ai, line.ai.field, otherLanguage(language)),
                          line.sentence.aiBasis
                        ).state?.status === 'written'
                      }
                      reportOutOfDate={outOfDate}
                      onButtonLeaves={onButtonLeaves}
                      onGenerate={onGenerate && (() => onGenerate(line.ai!.field))}
                      onAccept={() => onChange({ ai: accept(line.ai!.field) }, state)}
                      onLeaveOut={() =>
                        onChange(
                          {
                            ai: withAiState(
                              ai,
                              line.ai!.field,
                              language,
                              leftOutByUser(line.sentence.aiBasis, line.ai!.state?.missing)
                            ),
                            confirmed: false,
                          },
                          state
                        )
                      }
                    />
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
      {leftOutNote && !editing && (
        <p
          className="chat-report-left-out"
          data-cy="chat-report-left-out"
        >
          {leftOutNote}
        </p>
      )}
      <div className="chat-report-actions chat-report-sticky">
        {(incomplete || state.error) && !editing && (
          <p
            id={`${state.id}-open`}
            className="chat-report-open"
            role={state.error ? 'alert' : undefined}
          >
            {/* The template on the server is another one: these questions cannot be answered. */}
            {state.error
              ? words(state.error, { phrase: state.dotPhrase })
              : words('OpenQuestions')}{' '}
            {!state.error && report.pending.length > 0 && (
              <button
                type="button"
                className="chat-report-link"
                onClick={() => {
                  onButtonLeaves();
                  onChange({ left: [] }, state);
                }}
              >
                {words('AnswerQuestions')}
              </button>
            )}
          </p>
        )}
        {aiBusy && !editing && !incomplete && (
          <p
            id={`${state.id}-ai`}
            className="chat-report-open"
          >
            {words('AiPending')}
          </p>
        )}
        {aiOutOfDate.length > 0 &&
          !outOfDate &&
          !editing &&
          !incomplete &&
          !aiBusy &&
          !confirmed && (
            <p
              id={`${state.id}-ai-out-of-date`}
              className="chat-report-open"
              data-cy="chat-report-ai-out-of-date"
            >
              {words('AiOutOfDateToConfirm')}
              {labelSeparator(language)}
              {aiOutOfDate.join(', ')}
            </p>
          )}
        {heldNote && !outOfDate && !editing && !incomplete && !aiBusy && (
          <p
            id={`${state.id}-held`}
            className="chat-report-open"
            data-cy="chat-report-held-lines"
          >
            {heldNote}
          </p>
        )}
        {aiEmpty.length > 0 && !outOfDate && !editing && !incomplete && !aiBusy && !confirmed && (
          <p
            id={`${state.id}-ai-empty`}
            className="chat-report-open"
            data-cy="chat-report-ai-empty"
          >
            {words('AiEmptyToConfirm')}
            {labelSeparator(language)}
            {aiEmpty.join(', ')}
          </p>
        )}
        {aiToReview.length > 0 &&
          !outOfDate &&
          !editing &&
          !incomplete &&
          !aiBusy &&
          !confirmed && (
            <p
              id={`${state.id}-ai-review`}
              className="chat-report-open"
              data-cy="chat-report-ai-review"
            >
              {words('AiToReview')}
              {labelSeparator(language)}
              {aiToReview.join(', ')}
            </p>
          )}
        {editing && (
          // The button can have the focus before it says that it is disabled, and why.
          <span
            className="sr-only"
            role="status"
            data-cy="chat-report-not-finished"
          >
            {/* A new element each time: the same words are said again. */}
            {refusals > 0 && <span key={refusals}>{words('LinesTooLong')}</span>}
          </span>
        )}
        {blocked && (
          <p
            id={`${state.id}-too-long`}
            className="chat-report-open"
          >
            {words('LinesTooLong')}
          </p>
        )}
        <div className="chat-report-buttons">
          {editing ? (
            // aria-disabled, not disabled: the button keeps the focus, and says why.
            <button
              type="button"
              className="chat-report-button chat-report-primary"
              aria-disabled={blocked || undefined}
              aria-describedby={blocked ? `${state.id}-too-long` : undefined}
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
                  disabled={
                    outOfDate ||
                    incomplete ||
                    aiBusy ||
                    !!heldNote ||
                    aiOutOfDate.length > 0 ||
                    aiEmpty.length > 0 ||
                    aiToReview.length > 0
                  }
                  aria-describedby={
                    outOfDate
                      ? `${state.id}-old`
                      : incomplete
                        ? `${state.id}-open`
                        : aiBusy
                          ? `${state.id}-ai`
                          : [
                              heldNote && `${state.id}-held`,
                              aiOutOfDate.length > 0 && `${state.id}-ai-out-of-date`,
                              aiEmpty.length > 0 && `${state.id}-ai-empty`,
                              aiToReview.length > 0 && `${state.id}-ai-review`,
                            ]
                              .filter(Boolean)
                              .join(' ') || undefined
                  }
                  onClick={() => {
                    onButtonLeaves();
                    // Every AI text on screen was accepted or edited, one by one.
                    onChange({ confirmed: true }, state);
                  }}
                >
                  {words('ConfirmAll')}
                </button>
              )}
              <button
                type="button"
                className="chat-report-button"
                onClick={() => onChange({ editing: true, typedAi: [], editedFrom: edits }, state)}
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
            </>
          )}
        </div>
      </div>
      {copied === 'CopyFailed' && <p role="alert">{words('CopyFailed')}</p>}
    </section>
  );
}
