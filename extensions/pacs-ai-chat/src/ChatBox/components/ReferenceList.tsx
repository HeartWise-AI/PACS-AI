import React, { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatCitation, ChatModelResultCitation } from '../types';
import { useChatCitationResultActions } from '../citations/ChatCitationHost';
import {
  ACTION_CLASS,
  CitationChip,
  ModelResultDates,
  SourceDetails,
  useCitationCard,
} from './CitationChip';

// A list longer than this starts with its first ones only.
const LONG_LIST = 15;
const SHORTENED_TO = 10;

const ModelResultReference: React.FC<{ citation: ChatModelResultCitation }> = ({ citation }) => {
  const { t } = useTranslation('ChatBox');
  const id = useId();
  const { open } = useChatCitationResultActions(citation, false);
  // The viewer does not hold the result (yet): its card asks for it, and says so if it is not there.
  const { anchorProps, card, open: openCard } = useCitationCard(citation);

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
        onClick={open ?? openCard}
        data-cy="chat-reference-open-result"
      >
        {t('CitationOpenResult', { defaultValue: 'Open result' })}
      </button>
      {card}
    </>
  );
};

/** Under an answer: what each of its numbers refers to, always in sight. */
export const ReferenceList: React.FC<{ citations: ChatCitation[] }> = ({ citations }) => {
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
    </div>
  );
};
