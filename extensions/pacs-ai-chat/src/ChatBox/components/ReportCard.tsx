import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import i18n from 'i18next';
import {
  inLanguage,
  labelSeparator,
  otherLanguage,
  plainReport,
  reportBlocks,
  sameBreaks,
  type ReportBlock,
  type ReportLine,
} from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import type {
  ReportLanguage,
  SentenceSource,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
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

const MAX_LINE_CHARS = 4000;

/** What may be written on a line: a text of a model leaves room to add to it, however long. */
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

/** Whether `at` is inside of a character written as two code units, like an emoji. */
const isInCharacter = (text: string, at: number) =>
  /[\ud800-\udbff]/.test(text.charAt(at - 1)) && /[\udc00-\udfff]/.test(text.charAt(at));

/** Where to cut a text at `at` or just before, not inside of a character. */
const safeCut = (text: string, at: number) => (isInCharacter(text, at) ? at - 1 : at);

/**
 * `maxLength` of a field does not hold dictation or a correction by the browser. Over the limit,
 * the text that was there is never cut. Only text added in one place, all of `before` still around
 * it, is taken as far as there is room; any other change is refused as a whole (`before` is
 * returned): a selection that was replaced, or a change in two places.
 *
 * Added text that reads like the text beside it could be in more than one place ("pas de " before
 * "pas de maladie"): `caret`, where the added text ends, says which. When it does not, the change
 * is refused too.
 *
 * With the text, where the caret belongs when a part was cut: after what was kept of the added
 * text. It is null when nothing was cut: the change was taken or refused as a whole.
 */
export function withinLimit(
  value: string,
  before: string,
  max: number,
  caret: number | null
): { text: string; caret: number | null } {
  const taken = { text: value, caret: null };
  const refused = { text: before, caret: null };
  const over = value.length - max;
  if (over <= 0) {
    return taken;
  }
  const shorter = Math.min(value.length, before.length);
  let start = 0;
  while (start < shorter && value[start] === before[start]) {
    start++;
  }
  let after = 0;
  while (after < shorter && value[value.length - 1 - after] === before[before.length - 1 - after]) {
    after++;
  }
  // Two emoji can share a half: that half is not text that stayed.
  start = safeCut(before, start);
  if (isInCharacter(before, before.length - after)) {
    after--;
  }
  if (start + after < shorter) {
    return refused;
  }
  if (value.length <= before.length) {
    // The text was over the limit already: a deletion is taken.
    return taken;
  }
  let end = value.length - after;
  if (start + after > before.length) {
    const place = caret === null ? -1 : caret - (value.length - before.length);
    if (caret === null || place > start || place < before.length - after) {
      return refused;
    }
    end = caret;
  }
  // Without room for any of it, nothing of the text before it is cut either.
  if (before.length >= max) {
    return refused;
  }
  const kept = safeCut(value, end - over);
  if (kept <= end - (value.length - before.length)) {
    return refused;
  }
  return { text: value.slice(0, kept) + value.slice(end), caret: kept };
}

type Selection = { start: number; end: number };

/**
 * The text that the browser is about to insert at the selection, its line breaks as in the field.
 * Null when it is not known what will change: a composition, a deletion, undo, or a correction
 * (`insertReplacementText`: the browser does not say which word, and the selection may be a part
 * of it).
 */
function textToInsert(event: InputEvent): string | null {
  if (!event.cancelable || event.isComposing) {
    return null;
  }
  switch (event.inputType) {
    case 'insertLineBreak':
    case 'insertParagraph':
      return '\n';
    case 'insertText':
    case 'insertFromPaste':
    case 'insertFromYank':
    case 'insertFromDrop':
      break;
    default:
      return null;
  }
  const text = event.data ?? event.dataTransfer?.getData('text/plain');
  return text ? text.replace(/\r\n?/g, '\n') : null;
}

/**
 * The field of a line. A change that goes over the limit is stopped before the browser makes it:
 * writing the text back afterwards would spoil the undo history of the field.
 *
 * Not every change can be stopped (dictation, a composition). Then React writes the held text back
 * when the limit cut or refused it, and the browser puts the caret at the end of the line: the next
 * Backspace would delete the last character of the report, far from where the user was writing.
 * The field puts it back.
 *
 * A composition (dictation, a dead key, an input method) is left alone until it ends: writing
 * the value or the selection would break it off, and leave half a word in the report.
 */
function LineField({
  value,
  max,
  onEdit,
  onRefuse,
  ...field
}: {
  value: string;
  max: number;
  /** Stores what the limit leaves of the typed text, and says what that is. */
  onEdit: (typed: string, caret: number | null) => ReturnType<typeof withinLimit>;
  /** Says that a change was stopped. */
  onRefuse: () => void;
} & Omit<React.ComponentPropsWithoutRef<'textarea'>, 'value' | 'rows' | 'onChange'>) {
  const area = useRef<HTMLTextAreaElement>(null);
  // What the user had selected before the change that comes next.
  const selected = useRef<Selection>({ start: 0, end: 0 });
  // To be selected once React has written the held text into the field.
  const pending = useRef<Selection | null>(null);
  // From the start of a composition to its end, as the browser says them.
  const isComposing = useRef(false);
  // Shown while composing; not in the report yet. Some keyboards say neither the start nor the
  // end, only that a change is part of a composition.
  const [composed, setComposed] = useState<string | null>(null);
  const composition = useRef<(Selection & { text: string }) | null>(null);
  // This composition began on a text that a refusal had just given back, or before undo was done:
  // it is refused too.
  const isRejected = useRef(false);
  // Counts the ends of compositions.
  const ends = useRef(0);
  const isTrimming = useRef(false);
  // Undo and redo may only stop at a text that was in the report. A text that was in the field
  // alone (while composing, or over the limit) is gone past. Any other is stray: after React wrote
  // into the field, the steps of the browser no longer fit its text, and can put a piece of an
  // older text anywhere.
  const reported = useRef(new Set<string>());
  reported.current.add(value);
  const passing = useRef(new Set<string>());
  const stepping = useRef<string | null>(null);
  // Until undo is done: what is selected meanwhile is not a choice of the user.
  const isStepping = useRef(false);
  // Undo and redo that the user asked for meanwhile.
  const queued = useRef<('undo' | 'redo')[]>([]);
  const [, renderAgain] = useState(0);

  const isHeld = () => isComposing.current || composition.current !== null;
  const remember = () => {
    if (area.current && !isHeld() && !isStepping.current) {
      const { selectionStart: start, selectionEnd: end } = area.current;
      selected.current = { start, end };
    }
  };
  const holdToLimit = (event: InputEvent) => {
    const element = area.current;
    if (!element || isTrimming.current) {
      return;
    }
    if (stepping.current !== null) {
      // Undo is not done yet.
      event.preventDefault();
      const isStep = event.inputType === 'historyUndo' || event.inputType === 'historyRedo';
      if (event.cancelable && isStep) {
        queued.current.push(event.inputType === 'historyUndo' ? 'undo' : 'redo');
      }
      return;
    }
    if (isStepping.current) {
      return;
    }
    const isPart = event.isComposing || event.inputType === 'insertCompositionText';
    if (composition.current && !isComposing.current && !isPart) {
      // It ended without saying so. It is stored first: this change is one to the text with it.
      let isRefused = false;
      flushSync(() => {
        isRefused = take(element);
      });
      if (isRefused) {
        // Made for a text that is no longer there.
        event.preventDefault();
        return;
      }
    }
    if (isHeld()) {
      return;
    }
    remember();
    const added = textToInsert(event);
    if (added === null) {
      return;
    }
    const before = element.value;
    const isDrop = event.inputType === 'insertFromDrop';
    // Dropped text goes where the pointer is; it does not replace what is selected.
    const replaced = isDrop ? 0 : selected.current.end - selected.current.start;
    const room = max - before.length + replaced;
    if (added.length <= Math.max(room, replaced)) {
      return;
    }
    const fitting = added.slice(0, safeCut(added, Math.max(0, room)));
    if (replaced > 0 || !fitting) {
      event.preventDefault();
      onRefuse();
      return;
    }
    // Inserted as if it was typed, the part that fits can be undone. Where a drop lands is not
    // known here: it is cut after the change, as is a part that the browser does not insert.
    if (!isDrop && document.activeElement === element) {
      document.execCommand?.('insertText', false, fitting);
      if (element.value !== before) {
        event.preventDefault();
      }
    }
  };
  useLayoutEffect(remember, []);
  useLayoutEffect(() => {
    const element = area.current;
    // The event of the browser, just before any change; onBeforeInput of React is another one.
    element?.addEventListener('beforeinput', holdToLimit);
    return () => element?.removeEventListener('beforeinput', holdToLimit);
  });
  // At every render, once: a later click or key of the user is never undone.
  useLayoutEffect(() => {
    const place = pending.current;
    pending.current = null;
    if (place && area.current && document.activeElement === area.current) {
      area.current.setSelectionRange(place.start, place.end);
      remember();
    }
  });

  /**
   * Whether a composition is refused as a whole, whatever the text is like: also when it begins
   * or ends with the words that were selected, it replaced them, and is not cut.
   */
  const isRefusedWhole = (typed: string) =>
    isRejected.current || (typed.length > max && selected.current.start < selected.current.end);
  /**
   * Takes what a composition added over the limit out of the field, as if the user did it: undo
   * still works then. What a refused composition replaced is put back. Returns what is selected
   * afterwards, or null when it could not be done.
   */
  const trim = (
    element: HTMLTextAreaElement,
    { text, caret }: ReturnType<typeof withinLimit>
  ): Selection | null => {
    const typed = element.value;
    const isCut = caret !== null;
    const from = isCut ? caret : selected.current.start;
    const replaced = isCut ? '' : value.slice(from, selected.current.end);
    const to = from + replaced.length + typed.length - text.length;
    if (
      !document.execCommand ||
      text === typed ||
      to < from ||
      (to === from && !replaced) ||
      typed.slice(0, from) + replaced + typed.slice(to) !== text ||
      document.activeElement !== element
    ) {
      return null;
    }
    isTrimming.current = true;
    try {
      element.setSelectionRange(from, to);
      if (replaced) {
        document.execCommand('insertText', false, replaced);
      } else {
        document.execCommand('delete');
      }
    } catch (_error) {
      // The text of the field says below whether it was done.
    } finally {
      isTrimming.current = false;
    }
    return element.value === text ? { start: from, end: from + replaced.length } : null;
  };
  /** When another change comes before undo is done. Returns whether it did. */
  const stopStepping = () => {
    const wasStepping = stepping.current !== null;
    if (wasStepping) {
      stepping.current = null;
      isStepping.current = false;
      queued.current = [];
    }
    return wasStepping;
  };
  /** Stores the text of the field, held to the limit. Returns whether the change was refused. */
  const take = (element: HTMLTextAreaElement): boolean => {
    const { value: typed, selectionStart: start, selectionEnd: end } = element;
    // Since a composition that did not say its end, the user may have gone elsewhere.
    const silent = !isComposing.current && composition.current;
    const last = silent && silent.text === typed ? silent : null;
    const wasHeld = isHeld();
    // Before undo is done the field has a text that is not of the report: nor is a change to it.
    const isWhole =
      (stopStepping() && !reported.current.has(typed)) || (wasHeld && isRefusedWhole(typed));
    isRejected.current = false;
    passing.current.add(typed);
    isComposing.current = false;
    composition.current = null;
    // The end of the selection: text that was dropped is selected.
    const addedTo = last ? last.end : end;
    const hasMoved = !!last && (last.start !== start || last.end !== end);
    // The same selection in `text`, where the part `from`-`to` of what was typed was cut, or
    // refused and what it replaced is back. Not found by comparing: words beside it can be alike.
    const moved = (text: string, cutAt: number | null): Selection => {
      const from = cutAt ?? selected.current.start;
      const less = typed.length - text.length;
      const to = from + less + (cutAt === null ? selected.current.end - from : 0);
      const place = (at: number) => (at <= from ? at : at >= to ? at - less : from);
      return { start: place(start), end: place(end) };
    };
    const trimmed = wasHeld
      ? trim(
          element,
          isWhole ? { text: value, caret: null } : withinLimit(typed, value, max, addedTo)
        )
      : null;
    setComposed(null);
    if (trimmed) {
      const text = element.value;
      const isRefused = text === value;
      pending.current = hasMoved ? moved(text, isRefused ? null : trimmed.end) : trimmed;
      if (isRefused) {
        onRefuse();
        return true;
      }
      onEdit(text, trimmed.end);
      return false;
    }
    if (isWhole) {
      pending.current = hasMoved ? moved(value, null) : selected.current;
      onRefuse();
      return true;
    }
    const { text, caret } = onEdit(typed, addedTo);
    if (text === typed) {
      remember();
      return false;
    }
    if (hasMoved) {
      pending.current = moved(text, caret);
    } else {
      pending.current = caret === null ? selected.current : { start: caret, end: caret };
    }
    return caret === null;
  };
  // The chat can be closed by a shortcut, without a blur: what was composed is stored then.
  const store = useRef(() => {});
  store.current = () => {
    if (composition.current && !isRefusedWhole(composition.current.text)) {
      onEdit(composition.current.text, composition.current.end);
    }
  };
  useEffect(() => () => store.current(), []);
  /** After undo or redo that cannot be taken: the field gets the text of the report back. */
  const putBack = () => {
    queued.current = [];
    stepping.current = null;
    isStepping.current = false;
    composition.current = null;
    isRejected.current = false;
    setComposed(null);
    pending.current = selected.current;
    renderAgain(count => count + 1);
  };
  /** One step more of undo or redo, once the browser is done with this one. */
  const stepAgain = (command: 'undo' | 'redo', text: string, start: number) => {
    stepping.current = text;
    isStepping.current = true;
    setTimeout(() => {
      const element = area.current;
      if (!element || stepping.current !== text) {
        // Another change came first.
        isStepping.current = stepping.current !== null;
        return;
      }
      try {
        finishStep(element, command, text, start);
      } catch (_error) {
        putBack();
      }
    });
  };
  const finishStep = (
    element: HTMLTextAreaElement,
    command: 'undo' | 'redo',
    text: string,
    start: number
  ) => {
    stepping.current = null;
    if (document.activeElement === element) {
      document.execCommand?.(command);
    }
    if (element.value === text) {
      putBack();
    } else if (isStepping.current && stepping.current === null) {
      // Done, at a text of the report.
      isStepping.current = false;
      if (command === 'undo') {
        // Chrome selects as much as was composed, now of the text behind it: the next key would
        // replace that.
        const place = Math.min(start, element.selectionStart);
        element.setSelectionRange(place, place);
      }
      remember();
      while (
        queued.current.length &&
        stepping.current === null &&
        document.activeElement === element
      ) {
        document.execCommand?.(queued.current.shift()!);
      }
    }
  };
  const startComposing = () => {
    const element = area.current;
    if (element && composition.current && !isComposing.current) {
      // One before it ended without saying so: this one is a change to the text with it.
      const before = ends.current;
      let isRefused = false;
      flushSync(() => {
        isRefused = take(element);
      });
      if (ends.current !== before) {
        // The browser broke this one off when the field was written into.
        return;
      }
      isRejected.current = isRefused;
    } else if (element && stopStepping()) {
      // Refused at its end, and the text of the report put back then: writing into the field now
      // could break it off.
      const { value: text, selectionStart: start, selectionEnd: end } = element;
      composition.current = { text, start, end };
      isRejected.current = true;
    }
    remember();
    isComposing.current = true;
  };
  const endComposing = (event: React.SyntheticEvent<HTMLTextAreaElement>) => {
    if (isHeld()) {
      take(event.currentTarget);
    }
  };
  const shown = composed ?? value;
  return (
    <textarea
      {...field}
      ref={area}
      value={shown}
      // Not `maxLength`: the browser would cut a paste over a selection unnoticed, and words of the
      // report would be lost.
      data-max={max}
      rows={textRows(shown)}
      onFocus={remember}
      onSelect={remember}
      onCompositionStart={startComposing}
      onCompositionEnd={event => {
        ends.current++;
        endComposing(event);
      }}
      // A composition that the browser drops without saying so.
      onBlur={event => {
        queued.current = [];
        endComposing(event);
      }}
      onChange={event => {
        const { value: text, selectionStart: start, selectionEnd: end } = event.target;
        const { isComposing: isPart, inputType } = event.nativeEvent as InputEvent;
        const isStep = inputType === 'historyUndo' || inputType === 'historyRedo';
        if (
          isComposing.current &&
          isPart === false &&
          /^(insertText|delete|history)/.test(inputType)
        ) {
          // An ordinary change: the browser broke the composition off without saying so.
          isComposing.current = false;
          isRejected.current = isRejected.current && composition.current !== null;
        }
        if (isTrimming.current) {
          // Not stored yet, but React must not write the text from before into the field.
          passing.current.add(text);
          setComposed(text);
        } else if (isComposing.current || isPart) {
          if (stopStepping()) {
            isRejected.current = true;
          }
          passing.current.add(text);
          composition.current = { text, start, end };
          setComposed(text);
        } else if (isStep && !reported.current.has(text)) {
          if (passing.current.has(text)) {
            setComposed(text);
            stepAgain(inputType === 'historyUndo' ? 'undo' : 'redo', text, start);
          } else {
            putBack();
          }
        } else {
          take(event.target);
        }
      }}
    />
  );
}

/**
 * Near the limit, how many characters there are; at the limit, why no more can be typed.
 * A screen reader says only what changes in an alert that was already there: it is empty
 * until the limit is reached.
 */
function LineLength({
  id,
  used,
  max,
  language,
}: {
  /** Set near the limit. */
  id?: string;
  used: number;
  max: number;
  language: ReportLanguage;
}) {
  const words = reportWords(language);
  const number = (value: number) => value.toLocaleString(language === 'fr' ? 'fr-CA' : 'en-US');
  const full = used >= max ? words('LineFull', { max: number(max) }) : '';
  return (
    <>
      <span
        className="sr-only"
        role="alert"
      >
        {full}
      </span>
      {id && (
        <small
          id={id}
          className="chat-report-length"
          data-cy="chat-report-length"
          data-full={!!full}
        >
          {full || words('LineLength', { used: number(used), max: number(max) })}
        </small>
      )}
    </>
  );
}

interface ReportCardProps {
  state: ReportState;
  onAnswer: (responses: Record<string, QuestionResponse>, skipRest: boolean) => void;
  onChange: (change: Partial<ReportState>) => void;
  onRetry: () => void;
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
    rule: [words('SourceRule'), inLanguage(source.rule, language).replace(/\.$/, '')]
      .filter(Boolean)
      .join(labelSeparator(language)),
    question: words('SourceAnswer'),
    text: words('SourceText'),
  }[source.kind];
  const date = resultDate(source.completedAt, language);
  return [name, inLanguage(source.provenance, language), date && words('ResultDate', { date })]
    .filter(Boolean)
    .join(', ');
}

const NEWER_RUN = { failed: 'NewerRunFailed', running: 'NewerRunRunning' };

/** The model runs behind the lines of the report, also behind those the user edited. */
const modelSources = (blocks: ReportBlock[], keep: (line: ReportLine) => boolean = () => true) =>
  blocks
    .flatMap(block => block.lines)
    .filter(keep)
    .flatMap(({ sentence }) => (sentence.sources?.length ? sentence.sources : [sentence.source]))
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
function sourceLine({ edited, sentence }: ReportLine, language: ReportLanguage, words: Words) {
  if (edited) {
    return words('SourceYou');
  }
  const { source, sources, cautions = [] } = sentence;
  const origins = (sources?.length ? sources : [source]).map(item => origin(item, language, words));
  return joinSourceParts([
    ...new Set(origins),
    ...cautions.map(caution => inLanguage(caution, language)),
  ]);
}

/** Parts of a source line, one full stop between them: a caution may already end with one. */
export function joinSourceParts(parts: Array<string | null | undefined>) {
  const kept = parts.map(part => (part ?? '').trim()).filter(Boolean);
  return kept
    .map((part, index) => (index < kept.length - 1 ? part.replace(/[.\s]+$/, '') : part))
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
  const { language, report, edits, confirmed, status, editing } = state;
  const words = reportWords(language);
  const [copied, setCopied] = useState<'Copied' | 'CopyFailed' | null>(null);
  // The line whose last change was refused.
  const [refused, setRefused] = useState<string | null>(null);
  // Counted: a second refusal of the same line must be shown again.
  const [refusals, setRefusals] = useState(0);
  // With the changes that are not rendered yet.
  const latestEdits = useRef(edits);
  latestEdits.current = edits;
  const card = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const notice = card.current?.querySelector<HTMLElement>('[data-refused="true"]');
    if (!refusals || !notice) {
      return;
    }
    // The bar sticks over the bottom of the card: for the browser a notice behind it is in
    // view, and scrollIntoView alone would leave it there.
    notice.scrollIntoView?.({ block: 'nearest' });
    const hidden =
      notice.getBoundingClientRect().bottom -
      (bar.current?.getBoundingClientRect().top ?? Infinity);
    if (hidden > 0) {
      let scroller = notice.parentElement;
      while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
        scroller = scroller.parentElement;
      }
      scroller?.scrollBy?.({ top: hidden + 8 });
    }
  }, [refusals]);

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

  if (report.pending.some(question => !state.left.includes(question.id))) {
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
        onResponses={(responses, skipRest) => {
          onButtonLeaves();
          onAnswer(responses, skipRest);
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
      // Never the words that were removed.
      ({ section, sentence }) =>
        `${inLanguage(sentence.label ?? section.title, language)} (${words('RemovedByYou')})`
    ),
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

  const refuse = (line: ReportLine) => {
    setRefused(line.key);
    setRefusals(count => count + 1);
  };
  // As typed until Done: tidied at each key, a space or a line break could not be typed.
  const edit = (line: ReportLine, value: string, caret: number | null) => {
    const before = latestEdits.current[line.key] ?? line.text;
    const held = withinLimit(value, before, maxLength(line), caret);
    const { text } = held;
    if (text === before && value !== before) {
      refuse(line);
    } else {
      setRefused(null);
    }
    if (text !== before) {
      // A changed report is a draft again.
      latestEdits.current = { ...latestEdits.current, [line.key]: text };
      onChange({ edits: latestEdits.current, confirmed: false });
    }
    return held;
  };
  const finishEditing = () => {
    // A screen reader can use the button without leaving the field: what is being composed there
    // is stored first, not after the edits were tidied.
    if (document.activeElement instanceof HTMLTextAreaElement) {
      document.activeElement.blur();
    }
    setRefused(null);
    // While editing, the blocks have the text of the report. A line that still says it is not
    // the user's: it keeps its source, its caution and its other language.
    const originals = new Map(
      blocks.flatMap(block => block.lines).map(line => [line.key, tidyLines(line.text)])
    );
    onChange({
      editing: false,
      edits: Object.fromEntries(
        Object.entries(latestEdits.current)
          .map(([key, value]) => [key, tidyLines(value)])
          .filter(([key, value]) => value !== originals.get(key))
      ),
    });
    onButtonLeaves();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        plainReport(report, edits, language, {
          before: confirmed ? '' : words('DraftCopy'),
          after: [leftOutNote, newerRunNotes.join('\n'), proposedByAI(blocks, language, words)]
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
      ref={card}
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
            onClick={() => onChange({ language: otherLanguage(language), confirmed: false })}
          >
            {words('SwitchLanguage')}
          </button>
        )}
      </header>
      {newerRunNotes.map(note => (
        <p
          key={note}
          className="chat-report-newer-run"
          data-cy="chat-report-newer-run"
        >
          {unbroken(note)}
        </p>
      ))}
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
              const max = maxLength(line);
              const lengthId =
                editing && value.length >= max * 0.9 ? `${state.id}-${line.key}-length` : undefined;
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
                      <LineField
                        value={value}
                        max={max}
                        autoFocus={block === blocks[0] && index === 0}
                        aria-label={words('EditLine', { name: line.label || block.title })}
                        aria-describedby={lengthId}
                        onEdit={(typed, caret) => edit(line, typed, caret)}
                        onRefuse={() => refuse(line)}
                      />
                    </label>
                  ) : (
                    <div className={line.label ? 'chat-report-pair' : undefined}>
                      {line.label && (
                        <span>
                          {line.label}
                          <span className="sr-only">{labelSeparator(language)}</span>
                        </span>
                      )}
                      <span className="chat-report-text">{unbroken(line.text)}</span>
                    </div>
                  )}
                  {editing && (
                    <>
                      <LineLength
                        id={lengthId}
                        used={value.length}
                        max={max}
                        language={language}
                      />
                      {/* There before it has words: a screen reader says only what changes in it. */}
                      <small
                        className="chat-report-length"
                        data-cy="chat-report-refused"
                        data-full="true"
                        role="status"
                        data-refused={refused === line.key}
                      >
                        {refused === line.key && words('ChangeRefused')}
                      </small>
                    </>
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
      <div
        className="chat-report-actions chat-report-sticky"
        ref={bar}
      >
        {incomplete && !editing && (
          <p
            id={`${state.id}-open`}
            className="chat-report-open"
          >
            {words('OpenQuestions')}{' '}
            {report.pending.length > 0 && (
              <button
                type="button"
                className="chat-report-link"
                onClick={() => {
                  onButtonLeaves();
                  onChange({ left: [] });
                }}
              >
                {words('AnswerQuestions')}
              </button>
            )}
          </p>
        )}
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
                disabled={incomplete}
                aria-describedby={incomplete ? `${state.id}-open` : undefined}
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
              onClick={() => onChange({ editing: true })}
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
      {copied === 'CopyFailed' && <p role="alert">{words('CopyFailed')}</p>}
    </section>
  );
}
