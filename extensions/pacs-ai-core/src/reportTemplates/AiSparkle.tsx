import React from 'react';
// The icon alone: the whole library is not loaded where the chat is.
import { Sparkles } from '@ohif/ui-next/components/Icons/Sources/Sparkles';

/**
 * The mark of a field AI writes. An icon without characters: text copied from the screen, and
 * the report, never hold it. Without a label it only repeats words beside it.
 */
export function AiSparkle({ label, className = '' }: { label?: string; className?: string }) {
  return (
    <span
      {...(label ? { role: 'img', 'aria-label': label, title: label } : { 'aria-hidden': true })}
      data-cy="ai-sparkle"
      className={className}
      style={{ display: 'inline-block', color: '#C4A7FF', verticalAlign: '-0.125em' }}
    >
      <Sparkles
        size="1em"
        aria-hidden="true"
      />
    </span>
  );
}
