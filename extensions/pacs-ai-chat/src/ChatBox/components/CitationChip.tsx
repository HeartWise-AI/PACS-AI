import {
  mapStoredResultCoverage,
  PROVISIONAL_NAMESPACE,
  provisionalText,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import { withoutModelFlagIn } from '@pacs-ai/extension-core/src/utils/modelFlag';
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { ChatCitation, ChatModelResultCitation, ChatWebSourceCitation } from '../types';
import {
  useChatCitationResultActions,
  useProvisionalCitation,
} from '../citations/ChatCitationHost';
import {
  citationAuthors,
  citationExcerpt,
  citationLabel,
  citationLinks,
  citationName,
  citationShortName,
  citationTypeKey,
  citationYear,
  sourceToCheck,
  formatCitationDate,
  formatStudyDate,
} from '../utils/citations';

type Translate = (key: string, options?: Record<string, unknown>) => string;

const POPOVER_WIDTH = 288;
const POPOVER_GAP = 6;
const VIEWPORT_MARGIN = 8;

interface CitationChipProps {
  citation: ChatCitation;
  // Where the name of the source is written beside the chip.
  numberOnly?: boolean;
  dataCy?: string;
}

const CHIP_CLASS =
  'mx-0.5 inline-flex h-4 min-w-[1rem] items-center justify-center rounded-full border px-1 align-super text-[10px] font-semibold leading-none transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[#C8F469]';
// A citation of an unknown kind keeps the neutral look of the first chips.
const NEUTRAL_CHIP_CLASS =
  'border-white/30 bg-white/10 text-white/90 hover:border-[#C8F469] hover:text-[#C8F469] focus-visible:border-[#C8F469] focus-visible:text-[#C8F469] aria-expanded:border-[#C8F469] aria-expanded:text-[#C8F469]';

/**
 * How a chip shows what it cites: a model result and a published source
 * have their own colours (ChatBox.styles.ts) and say their kind as tooltip.
 */
export const CITATION_KINDS: Record<
  string,
  { className: string; labelKey: string; defaultLabel: string }
> = {
  model_result: {
    className: 'chat-citation-chip-model',
    labelKey: 'CitationModelResult',
    defaultLabel: 'AI model result',
  },
  web_source: {
    className: 'chat-citation-chip-source',
    labelKey: 'CitationWebSource',
    defaultLabel: 'Published source',
  },
};

const HOVER_OPEN_MS = 250;
const HOVER_CLOSE_MS = 200;

/**
 * 'hover': open while the pointer rests on the mark or the card. 'kept': open until it is
 * closed, after a press in it. 'focused': the same, after a click on the mark, with the focus in it.
 */
type CardState = 'closed' | 'hover' | 'kept' | 'focused';

// One card is open at a time in the page.
let openCard: { isKept: boolean; close: () => void } | null = null;

/** The card of a citation, and what the button that opens it needs. */
export function useCitationCard(citation: ChatCitation) {
  const { t } = useTranslation('ChatBox');
  const [state, setState] = useState<CardState>('closed');
  const anchorRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number>();
  const isOpen = state !== 'closed';
  const label = citationLabel(citation, t as Translate);

  const change = useCallback((next: (state: CardState) => CardState) => {
    window.clearTimeout(timer.current);
    setState(next);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const card = { isKept: state !== 'hover', close: () => change(() => 'closed') };
    openCard?.close();
    openCard = card;
    return () => {
      if (openCard === card) {
        openCard = null;
      }
    };
  }, [state, isOpen, change]);

  const close = useCallback(
    (returnFocus: boolean) => {
      const focused = document.activeElement;
      // The focus goes back to the mark from the card, and is never taken from a text field.
      if (
        returnFocus &&
        openCard?.isKept &&
        (!focused || focused === document.body || cardRef.current?.contains(focused))
      ) {
        anchorRef.current?.focus();
      }
      change(() => 'closed');
    },
    [change]
  );
  const keep = useCallback(
    () => change(current => (current === 'hover' ? 'kept' : current)),
    [change]
  );
  const open = useCallback(() => change(() => 'focused'), [change]);

  const hoverProps = {
    onPointerEnter: (event: React.PointerEvent) => {
      // A finger has no hover: its tap is a click.
      if (event.pointerType === 'touch') {
        return;
      }
      window.clearTimeout(timer.current);
      if (!isOpen) {
        timer.current = window.setTimeout(() => {
          // A card kept open is not replaced by a pointer that passes.
          if (!openCard?.isKept) {
            setState('hover');
          }
        }, HOVER_OPEN_MS);
      }
    },
    onPointerLeave: () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(
        () => setState(current => (current === 'hover' ? 'closed' : current)),
        HOVER_CLOSE_MS
      );
    },
  };

  return {
    label,
    isOpen,
    close,
    anchorProps: {
      ...hoverProps,
      ref: anchorRef,
      'aria-label': label,
      'aria-haspopup': 'dialog' as const,
      'aria-expanded': isOpen,
      onClick: () => (isOpen && state !== 'hover' ? change(() => 'closed') : open()),
    },
    card: isOpen && (
      <CitationPopover
        citation={citation}
        label={label}
        state={state}
        anchorRef={anchorRef}
        popoverRef={cardRef}
        hoverProps={hoverProps}
        onKeep={keep}
        onClose={close}
      />
    ),
  };
}

/**
 * The "[n]" marker of an answer as a small chip, with the short name of what it cites. The card
 * that says more opens while the pointer rests on it, and stays open after a click.
 */
export const CitationChip: React.FC<CitationChipProps> = ({
  citation,
  numberOnly = false,
  dataCy = 'chat-citation-chip',
}) => {
  const { t } = useTranslation('ChatBox');
  const { anchorProps, card, isOpen } = useCitationCard(citation);
  const kind = CITATION_KINDS[citation.kind];
  const name = numberOnly ? '' : citationShortName(citation);

  return (
    <>
      <button
        {...anchorProps}
        type="button"
        className={`${CHIP_CLASS} ${kind ? kind.className : NEUTRAL_CHIP_CLASS}`}
        // The card says the kind too: no tooltip over it.
        title={kind && !isOpen ? t(kind.labelKey, { defaultValue: kind.defaultLabel }) : undefined}
        data-cy={dataCy}
        data-citation-kind={citation.kind}
      >
        {name && (
          <span
            className="mr-1 max-w-[12rem] truncate leading-4"
            data-cy="chat-citation-name"
          >
            {`${name} `}
          </span>
        )}
        {citation.index}
      </button>
      {card}
    </>
  );
};

interface CitationPopoverProps {
  citation: ChatCitation;
  label: string;
  state: CardState;
  anchorRef: React.RefObject<HTMLButtonElement>;
  popoverRef: React.RefObject<HTMLDivElement>;
  hoverProps: Pick<React.DOMAttributes<HTMLElement>, 'onPointerEnter' | 'onPointerLeave'>;
  // The card was pressed: it no longer closes with the pointer.
  onKeep: () => void;
  onClose: (returnFocus: boolean) => void;
}

const CitationPopover: React.FC<CitationPopoverProps> = ({
  citation,
  label,
  state,
  anchorRef,
  popoverRef,
  hoverProps,
  onKeep,
  onClose,
}) => {
  const { t } = useTranslation('ChatBox');
  const [position, setPosition] = useState<React.CSSProperties>({ top: 0, left: 0 });

  // Below the chip, or above it when there is more room there. It stays inside the messages of the
  // chat, so it never covers the input under them, and scrolls in itself when it is taller.
  useLayoutEffect(() => {
    const anchor = anchorRef.current?.getBoundingClientRect();
    if (!anchor) {
      return;
    }
    const room = {
      top: VIEWPORT_MARGIN,
      bottom: window.innerHeight - VIEWPORT_MARGIN,
      left: VIEWPORT_MARGIN,
      right: window.innerWidth - VIEWPORT_MARGIN,
    };
    const messages = anchorRef.current
      ?.closest('[data-cy="chat-messages"]')
      ?.getBoundingClientRect();
    if (messages?.height) {
      room.top = Math.max(room.top, messages.top);
      room.bottom = Math.min(room.bottom, messages.bottom);
      room.left = Math.max(room.left, messages.left);
      room.right = Math.min(room.right, messages.right);
    }
    const width = Math.min(POPOVER_WIDTH, room.right - room.left);
    const left = Math.max(room.left, Math.min(anchor.left, room.right - width));
    // The mark itself may be partly out of the messages.
    const under = Math.max(room.top, anchor.bottom + POPOVER_GAP);
    const over = Math.min(room.bottom, anchor.top - POPOVER_GAP);
    const below = room.bottom - under;
    const above = over - room.top;
    const height = popoverRef.current?.offsetHeight ?? 0;
    setPosition(
      height <= below || below >= above
        ? { left, width, top: under, maxHeight: below }
        : // Held by its bottom: it grows upwards when its raw result is shown.
          { left, width, bottom: window.innerHeight - over, maxHeight: above }
    );
  }, [anchorRef, popoverRef]);

  useEffect(() => {
    if (state === 'focused') {
      popoverRef.current?.focus();
    }
  }, [state, popoverRef]);

  useEffect(() => {
    const outside = (target: EventTarget | null) =>
      !(target instanceof Node) ||
      (!popoverRef.current?.contains(target) && !anchorRef.current?.contains(target));
    const onPointerDown = (event: MouseEvent) => {
      if (outside(event.target)) {
        onClose(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose(true);
      }
    };
    // The popover is placed once: when what is behind it moves, it goes away.
    const onScroll = (event: Event) => {
      if (outside(event.target) || event.target === document) {
        onClose(false);
      }
    };
    const onResize = () => onClose(false);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [anchorRef, popoverRef, onClose]);

  return createPortal(
    <div
      {...hoverProps}
      ref={popoverRef}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className="border-white/15 fixed z-[60] overflow-y-auto rounded-lg border bg-[#232823] p-3 text-left text-xs text-white shadow-xl [overflow-wrap:anywhere] focus:outline-none"
      style={{ width: POPOVER_WIDTH, maxWidth: 'calc(100vw - 16px)', ...position }}
      // The chat box is draggable; a press in the popover is not a drag.
      onMouseDown={event => {
        event.stopPropagation();
        onKeep();
      }}
      onFocus={onKeep}
      data-verification={(citation.kind === 'web_source' && citation.verification) || undefined}
      data-cy="chat-citation-popover"
    >
      <button
        type="button"
        className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded text-white/60 hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-[#C8F469]"
        aria-label={t('CitationClose', { defaultValue: 'Close' })}
        onClick={() => onClose(true)}
      >
        <span aria-hidden="true">×</span>
      </button>
      {citation.kind === 'model_result' ? (
        <ModelResultCitationDetails
          citation={citation}
          isKept={state !== 'hover'}
          onClose={onClose}
        />
      ) : (
        <WebSourceCitationDetails citation={citation} />
      )}
    </div>,
    document.body
  );
};

const PROVISIONAL_CLASS = 'font-semibold text-[#ffd98a]';
const KIND_CLASS = 'pr-6 text-[10px] font-semibold uppercase tracking-wide text-white/50';
export const ACTION_CLASS =
  'rounded-md border border-white/20 px-2 py-1 text-xs font-semibold text-white/90 hover:border-[#C8F469] hover:text-[#C8F469] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#C8F469]';
const DISABLED_ACTION_CLASS =
  'cursor-not-allowed rounded-md border border-white/10 px-2 py-1 text-xs font-semibold text-white/40 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/40';

type RawResultState =
  | { status: 'hidden' }
  | { status: 'loading' }
  | { status: 'ready'; text: string; coverage: ReturnType<typeof mapStoredResultCoverage> }
  | { status: 'error' };

function rawResultText(stored: unknown): string {
  const value = withoutModelFlagIn(stored);
  if (typeof value === 'string') {
    return value;
  }
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch (error: unknown) {
    return String(value);
  }
}

const ModelResultCitationDetails: React.FC<{
  citation: ChatModelResultCitation;
  isKept: boolean;
  onClose: (returnFocus: boolean) => void;
}> = ({ citation, isKept, onClose }) => {
  const { t } = useTranslation('ChatBox');
  const { t: tProvisional } = useTranslation(PROVISIONAL_NAMESPACE);
  const provisional = useProvisionalCitation(citation);
  const { open, loadRawResult, loading } = useChatCitationResultActions(citation, isKept);
  const [raw, setRaw] = useState<RawResultState>({ status: 'hidden' });
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    []
  );
  const unavailable = t('CitationResultUnavailable', {
    defaultValue: 'This result is not available in the viewer',
  });

  const toggleRaw = () => {
    if (!loadRawResult) {
      return;
    }
    if (raw.status !== 'hidden') {
      setRaw({ status: 'hidden' });
      return;
    }
    setRaw({ status: 'loading' });
    loadRawResult().then(
      ({ result, examCoverage }) =>
        mounted.current &&
        setRaw({
          status: 'ready',
          text: rawResultText(result),
          coverage: mapStoredResultCoverage(examCoverage, result),
        }),
      () => mounted.current && setRaw({ status: 'error' })
    );
  };

  // The stored result says what it was read on, too.
  const rawMark =
    provisional?.text ??
    (raw.status === 'ready' ? provisionalText(tProvisional, raw.coverage) : null);

  return (
    <>
      <p className={KIND_CLASS}>{t('CitationModelResult', { defaultValue: 'AI model result' })}</p>
      <p className="mt-0.5 break-words text-sm font-semibold">
        {citation.title || citation.modelName}
        {citation.modelVersion && (
          <span className="ml-1.5 text-xs font-normal text-[#c5cbc5]">
            v{citation.modelVersion}
          </span>
        )}
      </p>
      <ModelResultDates
        citation={citation}
        className="mt-0.5 text-[#c5cbc5]"
      />
      {citation.summary && <p className="mt-2 break-words">{citation.summary}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {open ? (
          <button
            type="button"
            className={ACTION_CLASS}
            onClick={() => {
              onClose(false);
              open();
            }}
            data-cy="chat-citation-open-result"
          >
            {t('CitationOpenResult', { defaultValue: 'Open result' })}
          </button>
        ) : (
          // Not `disabled`, so that it keeps its tooltip and can be reached
          // with the keyboard to learn why.
          <button
            type="button"
            className={DISABLED_ACTION_CLASS}
            aria-disabled="true"
            aria-busy={loading || undefined}
            title={loading ? undefined : unavailable}
            data-cy="chat-citation-open-result"
          >
            {t('CitationOpenResult', { defaultValue: 'Open result' })}
          </button>
        )}
        {loadRawResult && (
          <button
            type="button"
            className={ACTION_CLASS}
            aria-expanded={raw.status !== 'hidden'}
            onClick={toggleRaw}
            data-cy="chat-citation-raw-result"
          >
            {t('CitationRawResult', { defaultValue: 'Raw result' })}
          </button>
        )}
      </div>
      {!open && !loading && (
        <p
          className="mt-2 text-[#c5cbc5]"
          data-cy="chat-citation-unavailable"
        >
          {unavailable}
        </p>
      )}
      {raw.status === 'loading' && (
        <p
          role="status"
          className="mt-2 text-[#c5cbc5]"
        >
          {t('CitationRawLoading', { defaultValue: 'Loading result…' })}
        </p>
      )}
      {raw.status === 'error' && (
        <p
          role="alert"
          className="mt-2 text-[#ffb0b0]"
        >
          {t('CitationRawError', { defaultValue: 'The raw result could not be loaded.' })}
        </p>
      )}
      {raw.status === 'ready' && rawMark && (
        <p
          className={`mt-2 ${PROVISIONAL_CLASS}`}
          data-cy="chat-citation-raw-provisional"
        >
          {rawMark}
        </p>
      )}
      {raw.status === 'ready' && (
        <pre
          className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-white/10 bg-black/30 p-2 font-mono text-[11px] text-white/90"
          tabIndex={0}
          aria-label={t('CitationRawResult', { defaultValue: 'Raw result' })}
          data-cy="chat-citation-raw-data"
        >
          {raw.text}
        </pre>
      )}
    </>
  );
};

/**
 * "Exam 2026-11-12 · Completed 2026-11-13 09:00", or the one that is known; first, that the
 * result was read on part of the exam.
 */
export const ModelResultDates: React.FC<{
  citation: ChatModelResultCitation;
  className: string;
}> = ({ citation, className }) => {
  const { t, i18n } = useTranslation('ChatBox');
  const provisional = useProvisionalCitation(citation);
  const exam = formatStudyDate(citation.studyDate, i18n?.language);
  const completed = formatCitationDate(citation.completedAt, i18n?.language);
  const dates = [
    exam && t('CitationStudyDate', { date: exam, defaultValue: `Exam ${exam}` }),
    completed &&
      t('CitationCompletedAt', { date: completed, defaultValue: `Completed ${completed}` }),
  ].filter(Boolean);
  return (
    <>
      {provisional && (
        <p
          className={`mt-0.5 ${PROVISIONAL_CLASS}`}
          data-cy="chat-citation-provisional"
        >
          {provisional.text}
        </p>
      )}
      {!!dates.length && (
        <p
          className={className}
          data-cy="chat-citation-completed"
        >
          {dates.join(' · ')}
        </p>
      )}
    </>
  );
};

/** Title, authors, journal, year and links of a published source, in its card and in the list. */
export const SourceDetails: React.FC<{
  citation: ChatWebSourceCitation;
  titleClassName: string;
  children?: React.ReactNode;
}> = ({ citation, titleClassName, children }) => {
  const { t } = useTranslation('ChatBox');
  const id = useId();
  const authors = citationAuthors(citation);
  const published = [citation.publisher || citation.siteName, citationYear(citation)]
    .filter(Boolean)
    .join(', ');
  const links = citationLinks(citation);
  const toCheck = sourceToCheck(citation);

  return (
    <>
      <p
        id={id}
        className={titleClassName}
      >
        {citationName(citation) || t('CitationWebSource', { defaultValue: 'Published source' })}
      </p>
      {authors && <p className="mt-0.5 text-[#c5cbc5]">{authors}</p>}
      {published && <p className="mt-0.5 text-[#c5cbc5]">{published}</p>}
      {toCheck && (
        <p
          className="mt-1 text-[#FBBF24]"
          data-cy="chat-citation-check"
        >
          <span aria-hidden="true">⚠ </span>
          <span className="font-semibold">
            {t('CitationCheckSource', { defaultValue: 'Check this source' })}
          </span>
          {toCheck === 'not_retrieved' && (
            <span className="block">
              {' '}
              {t('CitationCheckSourceWhy', {
                defaultValue: 'This source was not retrieved: check it before you rely on it',
              })}
            </span>
          )}
        </p>
      )}
      {children}
      {links.length > 0 && (
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
          {links.map(({ kind, href, label }) => (
            <a
              key={kind}
              id={`${id}-${kind}`}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 break-all text-[#C8F469] underline hover:text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-[#C8F469]"
              title={href}
              // "PubMed" alone does not say which source it opens.
              aria-labelledby={`${id}-${kind} ${id}`}
              data-cy="chat-citation-link"
            >
              {label}
              <span aria-hidden="true"> ↗</span>
            </a>
          ))}
        </p>
      )}
    </>
  );
};

const WebSourceCitationDetails: React.FC<{ citation: ChatWebSourceCitation }> = ({ citation }) => {
  const { t } = useTranslation('ChatBox');
  const typeKey = citationTypeKey(citation);
  const excerpt = citationExcerpt(citation);

  return (
    <>
      <p className={KIND_CLASS}>
        {t('CitationWebSource', { defaultValue: 'Published source' })}
        {typeKey && ` · ${t(typeKey)}`}
      </p>
      <SourceDetails
        citation={citation}
        titleClassName="mt-0.5 text-sm font-semibold"
      >
        {excerpt && (
          <blockquote
            className="mt-2 border-l-2 border-white/20 pl-2 text-white/90"
            data-cy="chat-citation-excerpt"
          >
            {excerpt}
          </blockquote>
        )}
      </SourceDetails>
    </>
  );
};

export default CitationChip;
