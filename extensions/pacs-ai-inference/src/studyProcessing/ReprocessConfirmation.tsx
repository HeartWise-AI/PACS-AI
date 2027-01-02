import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

interface ReprocessConfirmationProps {
  title: string;
  description: string;
  confirmLabel: string;
  submitting: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
  /** Start of the test ids of the two buttons. */
  testId: string;
}

/**
 * Asks before a reprocess. Mounted is open. The browser keeps the page behind a modal <dialog>
 * out of reach and puts the focus on the first button; it goes back to the opener at the end.
 */
export function ReprocessConfirmation({
  title,
  description,
  confirmLabel,
  submitting,
  onConfirm,
  onDismiss,
  testId,
}: ReprocessConfirmationProps) {
  const { t } = useTranslation('StudyList');
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialogRef.current.showModal();
    // After this update of the page: the opener was disabled while the request ran.
    return () => queueMicrotask(() => opener?.focus({ preventScroll: true }));
  }, []);

  useEffect(() => {
    if (submitting) {
      // A disabled button drops the focus, and the keys would scroll the list again.
      dialogRef.current.focus();
    }
  }, [submitting]);

  const dismiss = () => {
    if (!submitting) {
      onDismiss();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      aria-modal="true"
      aria-labelledby={`${testId}-title`}
      aria-describedby={`${testId}-description`}
      className="m-0 flex h-full max-h-full w-full max-w-none items-center justify-center bg-black/70 px-4 text-white outline-none"
      onMouseDown={event => {
        if (event.target === event.currentTarget) {
          // The click itself would take the focus from the opener.
          event.preventDefault();
          dismiss();
        }
      }}
      onKeyDown={event => {
        if (event.key === 'Tab') {
          // From one button to the other, both ways: the browser would go on to its own bars.
          event.preventDefault();
          const buttons = [...event.currentTarget.querySelectorAll('button')];
          buttons.find(button => button !== document.activeElement)?.focus();
        }
      }}
      onCancel={event => {
        event.preventDefault();
        dismiss();
      }}
      onClose={() => {
        // A second Escape closes it whatever onCancel says: not while the request runs.
        if (dialogRef.current && !dialogRef.current.open) {
          dialogRef.current.showModal();
          dismiss();
        }
      }}
    >
      <div className="border-white/15 w-full max-w-lg rounded-lg border bg-[#252925] p-6 shadow-2xl">
        <h2
          id={`${testId}-title`}
          className="text-lg font-bold"
        >
          {title}
        </h2>
        <p
          id={`${testId}-description`}
          className="mt-3 text-sm leading-6 text-[#c5cbc5]"
        >
          {description}
        </p>
        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            className="rounded-md border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 hover:bg-white/10 disabled:opacity-50"
            onClick={onDismiss}
            disabled={submitting}
            data-testid={`${testId}-cancel`}
          >
            {t('Cancel', { defaultValue: 'Cancel' })}
          </button>
          <button
            type="button"
            className="bg-primary rounded-md px-4 py-2 text-sm font-bold text-black hover:brightness-105 disabled:cursor-wait disabled:opacity-60"
            onClick={onConfirm}
            disabled={submitting}
            data-testid={`${testId}-confirm`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
