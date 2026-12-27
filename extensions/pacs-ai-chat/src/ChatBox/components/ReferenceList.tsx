import React, { useId, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { useTranslation } from 'react-i18next';
import type { ChatCitation, ChatModelResultCitation } from '../types';
import { useChatCitationResultActions } from '../citations/ChatCitationHost';
import type { MergedSources } from '../utils/listedSources';
import {
  ACTION_CLASS,
  CITATION_KINDS,
  CitationChip,
  ModelResultDates,
  SourceDetails,
  useCitationCard,
} from './CitationChip';

import { safeMarkdownComponents } from './safeMarkdown';

// A list longer than this starts with its first ones only.
const LONG_LIST = 15;
const SHORTENED_TO = 10;

const ModelResultReference: React.FC<{ citation: ChatModelResultCitation }> = ({ citation }) => {
  const { t } = useTranslation('ChatBox');
  const id = useId();
  const { open, loading } = useChatCitationResultActions(citation, false);
  // The viewer does not hold the result (yet): its card asks for it, and says so if it is not there.
  const { anchorProps, card, isOpen, close } = useCitationCard(citation);

  return (
    <>
      <p id={id}>
        <span className="font-semibold">{citation.title || citation.modelName}</span>
        {citation.modelVersion && (
          <span className="ml-1.5 text-[#c5cbc5]">v{citation.modelVersion}</span>
        )}
      </p>
      <ModelResultDates
        citation={citation}
        className="mt-0.5 text-[#c5cbc5]"
      />
      <button
        ref={anchorProps.ref}
        id={`${id}-open`}
        type="button"
        className={`${ACTION_CLASS} mt-1`}
        aria-labelledby={`${id}-open ${id}`}
        aria-haspopup={open ? undefined : 'dialog'}
        aria-expanded={open ? undefined : isOpen}
        onClick={
          open
            ? () => {
                close(false);
                open();
              }
            : anchorProps.onClick
        }
        data-cy="chat-reference-open-result"
      >
        {open || loading
          ? t('CitationOpenResult', { defaultValue: 'Open result' })
          : t('CitationResultUnavailable', {
              defaultValue: 'This result is not available in the viewer',
            })}
      </button>
      {card}
    </>
  );
};

/** "● AI model result ● Published source", when the answer cites both kinds. */
function CitationKey({ citations }: { citations: ChatCitation[] }) {
  const { t } = useTranslation('ChatBox');
  const kinds = new Set(citations.map(citation => citation.kind));
  if (!kinds.has('model_result') || !kinds.has('web_source')) {
    return null;
  }
  return (
    <div
      className="chat-citation-key"
      data-cy="chat-citation-key"
    >
      {(['model_result', 'web_source'] as const).map(name => (
        <span
          key={name}
          className={`chat-citation-key-${name === 'model_result' ? 'model' : 'source'}`}
        >
          {t(CITATION_KINDS[name].labelKey, { defaultValue: CITATION_KINDS[name].defaultLabel })}
        </span>
      ))}
    </div>
  );
}

/** Under an answer: what each of its numbers refers to, always in sight. */
export const ReferenceList: React.FC<{
  citations: ChatCitation[];
  // What the answer itself said of its sources and is not in the citations.
  merged: MergedSources | null;
  // How the answer is drawn.
  markdown: Pick<React.ComponentProps<typeof ReactMarkdown>, 'components' | 'remarkPlugins'>;
}> = ({ citations, merged, markdown }) => {
  const { t } = useTranslation('ChatBox');
  const id = useId();
  const [showsAll, setShowsAll] = useState(false);
  const sorted = useMemo(() => [...citations].sort((a, b) => a.index - b.index), [citations]);
  const total = sorted.length;
  if (!total) {
    return null;
  }
  const isLong = total > LONG_LIST;
  const listed = isLong && !showsAll ? sorted.slice(0, SHORTENED_TO) : sorted;

  const asWritten = (text: string | undefined, dataCy: string) =>
    text && (
      <div
        className="mt-0.5 text-[#c5cbc5]"
        data-cy={dataCy}
      >
        <ReactMarkdown
          className="markdown-content chat-card-markdown"
          components={{ ...markdown.components, ...safeMarkdownComponents }}
          remarkPlugins={markdown.remarkPlugins}
        >
          {`${text}\n\n${merged?.definitions ?? ''}`}
        </ReactMarkdown>
      </div>
    );

  return (
    <div
      className="border-white/15 mt-3 border-t pt-2 text-xs [overflow-wrap:anywhere]"
      data-cy="chat-references"
    >
      <p
        id={`${id}-title`}
        className="font-semibold text-white/80"
        data-cy="chat-references-title"
      >
        {t('CitationReferences', { defaultValue: 'References' })}
      </p>
      <CitationKey citations={citations} />
      <ol
        id={`${id}-list`}
        // Said again: some screen readers drop the list of an <ol> without its own numbers.
        role="list"
        aria-labelledby={`${id}-title`}
        className="m-0 mt-1.5 list-none space-y-2 p-0"
      >
        {listed.map(citation => (
          <li
            key={citation.index}
            value={citation.index}
            className="flex items-start gap-1.5"
            data-verification={
              (citation.kind === 'web_source' && citation.verification) || undefined
            }
            data-cy="chat-reference"
          >
            <span className="shrink-0">
              <CitationChip
                citation={citation}
                numberOnly
                dataCy="chat-reference-number"
              />
            </span>
            <div className="min-w-0 flex-1">
              {citation.kind === 'model_result' ? (
                <ModelResultReference citation={citation} />
              ) : (
                <SourceDetails
                  citation={citation}
                  titleClassName="font-semibold"
                />
              )}
              {asWritten(merged?.notes.get(citation.index), 'chat-reference-note')}
            </div>
          </li>
        ))}
      </ol>
      {isLong && (
        <button
          type="button"
          className={`${ACTION_CLASS} mt-2`}
          aria-expanded={showsAll}
          aria-controls={`${id}-list`}
          onClick={() => setShowsAll(shown => !shown)}
          data-cy="chat-references-toggle"
        >
          {showsAll
            ? t('CitationShowFewer', { defaultValue: 'Show fewer references' })
            : t('CitationShowAll', { total, defaultValue: `Show all ${total} references` })}
        </button>
      )}
      {!!merged?.others.length && (
        <>
          <p
            id={`${id}-others`}
            className="mt-2 font-semibold text-white/80"
            data-cy="chat-other-sources-title"
          >
            {t('CitationOtherSources', { defaultValue: 'Other sources written in the answer' })}
          </p>
          <ul
            role="list"
            aria-labelledby={`${id}-others`}
            className="m-0 mt-1 list-none space-y-1 p-0"
          >
            {merged.others.map(({ number, text }, idx) => (
              <li
                key={`${idx}-${number}`}
                className="flex items-baseline gap-1.5"
                data-cy="chat-other-source"
              >
                {/* As text: a Markdown list would count from its first number. */}
                <span>{`${number}. `}</span>
                <div className="min-w-0 flex-1">{asWritten(text, 'chat-other-source-text')}</div>
              </li>
            ))}
          </ul>
        </>
      )}
      {asWritten(merged?.remark, 'chat-references-remark')}
    </div>
  );
};
