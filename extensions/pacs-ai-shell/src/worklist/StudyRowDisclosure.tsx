import React from 'react';
import { useTranslation } from 'react-i18next';

/** Native disclosure keeps table navigation and bulk selection independent. */
export default function StudyRowDisclosure({
  expanded,
  controls,
  onToggle,
  children,
}: {
  expanded: boolean;
  controls: string;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation('StudyList');
  const actionLabel = expanded
    ? t('CollapseStudyDetails', { defaultValue: 'Collapse study details' })
    : t('ExpandStudyDetails', { defaultValue: 'Expand study details' });
  return (
    <button
      type="button"
      className="hover:text-primary focus-visible:ring-primary group inline-flex max-w-full items-center gap-2 rounded text-left font-medium focus:outline-none focus-visible:ring-2"
      aria-expanded={expanded}
      aria-controls={expanded ? controls : undefined}
      title={actionLabel}
      onClick={event => {
        event.stopPropagation();
        onToggle();
      }}
    >
      <span
        className="border-primary/40 text-primary group-hover:bg-primary/10 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border text-base"
        aria-hidden="true"
      >
        {expanded ? '−' : '+'}
      </span>
      <span className="truncate">{children}</span>
      <span className="sr-only">{t('StudyDetails', { defaultValue: 'Study details' })}</span>
    </button>
  );
}
