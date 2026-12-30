import React from 'react';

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
      {/* "sparkles" of lucide (ISC), here: the icons of the platform stay as upstream has them. */}
      <svg
        width="1em"
        height="1em"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
        <path d="M20 3v4M22 5h-4M4 17v2M5 18H3" />
      </svg>
    </span>
  );
}
