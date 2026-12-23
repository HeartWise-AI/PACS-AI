import React from 'react';

// Box (24 px icon + px-2 = 40 px), radius and centring of ui-next's ToolButton (w-10 h-10 rounded-lg), so
// the accent buttons line up with the tools beside them. shrink-0: the viewer
// header is a flex row that must never squeeze one button and not the other.
const layoutClasses =
  'relative inline-flex h-10 shrink-0 items-center justify-center gap-1 rounded-lg px-2';
// Both stops keep a white icon above the 3:1 contrast asked of controls.
const accentClasses = 'bg-gradient-to-r from-[#6C69F4] to-[#2878FF] text-white';
const stateClasses =
  'transition hover:brightness-110 active:brightness-90 ' +
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-white ' +
  'aria-expanded:ring-2 aria-expanded:ring-white/60 ' +
  'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100';

export interface ToolbarAccentButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'className'> {
  /** Accessible name; also the tooltip unless `title` is given. */
  label: string;
  /** Content of the icon: paths drawn on a 24 x 24 grid with a 2 px stroke. */
  icon: React.ReactNode;
  /** Whether the menu or panel the button toggles is open. */
  isOpen: boolean;
}

/**
 * A coloured button of the viewer toolbar that opens a PACS-AI surface (the AI
 * menu, the chat). Its look is fixed here so that these buttons stay a pair;
 * children (a badge, for instance) follow the icon.
 */
const ToolbarAccentButton = ({
  label,
  icon,
  isOpen,
  title = label,
  children,
  ...buttonProps
}: ToolbarAccentButtonProps) => (
  <button
    {...buttonProps}
    type="button"
    className={`${layoutClasses} ${accentClasses} ${stateClasses}`}
    aria-label={label}
    aria-expanded={isOpen}
    title={title}
  >
    <svg
      className="h-6 w-6 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {icon}
    </svg>
    {children}
  </button>
);

export default ToolbarAccentButton;
