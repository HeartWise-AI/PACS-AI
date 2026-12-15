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
  return (
    <button
      type="button"
      className="hover:text-primary inline-flex items-center gap-2 rounded text-left font-medium"
      aria-expanded={expanded}
      aria-controls={expanded ? controls : undefined}
      onClick={event => {
        event.stopPropagation();
        onToggle();
      }}
    >
      <span
        className="text-primary"
        aria-hidden="true"
      >
        {expanded ? '⌄' : '›'}
      </span>
      <span>{children}</span>
      <span className="sr-only">{t('StudyDetails', { defaultValue: 'Study details' })}</span>
    </button>
  );
}
