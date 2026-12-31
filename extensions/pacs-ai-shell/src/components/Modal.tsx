import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { isInPopup, isTopmostModal, modalOpener, trapTab } from './modalKeyboard';
import closeIcon from '../assets/pacs/icons/close-inactive.png';

type ModalProps = {
  children?: React.ReactNode;
  size?: string;
  isOpen?: boolean;
  onClose?: () => void;
  isCloseable?: boolean;
  // When set, Escape (in the topmost dialog) and a click on the backdrop call it.
  onDismiss?: () => void;
  // Escape alone, for a dialog that a click beside it must not close.
  onEscape?: () => void;
};

const ModalDialog = ({
  children,
  onClose,
  size,
  isCloseable,
  onDismiss,
  onEscape = onDismiss,
}: Omit<ModalProps, 'isOpen'>) => {
  const { t } = useTranslation('Common');
  const dialogRef = useRef<HTMLDivElement>(null);
  // Read while rendering: the content may take the focus as soon as it mounts.
  const [opener] = useState(modalOpener);

  const handleClose = useCallback(() => {
    if (onClose) {
      onClose();
    }
  }, [onClose]);

  // The dialog is at the end of the page, away from the button that opened it:
  // the focus moves into it, unless its content took it, and goes back after.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog?.contains(document.activeElement)) {
      dialog?.focus({ preventScroll: true });
    }
    return () => {
      const focused = document.activeElement;
      const focusLost = !focused || focused === document.body || dialog?.contains(focused);
      if (focusLost && opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [opener]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (
        !dialog ||
        event.defaultPrevented ||
        (event.key !== 'Escape' && event.key !== 'Tab') ||
        !isTopmostModal(dialog, event.target) ||
        isInPopup(event.target)
      ) {
        return;
      }
      if (event.key === 'Tab') {
        trapTab(event, dialog);
      } else if (onEscape) {
        event.preventDefault();
        // The other listeners are on the document too.
        event.stopImmediatePropagation();
        onEscape();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onEscape]);

  return (
    <div
      ref={dialogRef}
      id="modal"
      tabIndex={-1}
      className="fixed inset-0 z-[99999] overflow-y-auto outline-none"
      aria-labelledby="modal-title"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex min-h-screen items-end justify-center px-4 pt-4 pb-20 text-center sm:block sm:p-0">
        <div
          className="fixed inset-0 bg-gray-900 bg-opacity-50 transition-opacity"
          aria-hidden="true"
          data-cy="modal-backdrop"
          onClick={onDismiss}
        ></div>
        <span
          className="hidden sm:inline-block sm:h-screen sm:align-middle"
          aria-hidden="true"
        >
          &#8203;
        </span>

        <div
          className={`relative inline-block transform overflow-hidden rounded-xl bg-[#151815] p-5 text-left align-bottom shadow-xl transition-all sm:my-8 ${size} sm:align-middle`}
        >
          {/* close button */}
          {isCloseable && (
            <button
              onClick={handleClose}
              aria-label={t('Close', { defaultValue: 'Close' })}
              className="absolute top-4 right-4 z-[999999999]"
            >
              <img
                src={closeIcon}
                alt=""
              />
            </button>
          )}

          {/* content */}
          {children}
        </div>
      </div>
    </div>
  );
};

/**
 * Rendered on document.body: an ancestor with a filter, backdrop-filter or
 * transform would otherwise hold the `fixed` dialog inside its own box.
 */
const Modal = ({ isOpen, ...dialog }: ModalProps) =>
  isOpen && typeof document !== 'undefined'
    ? createPortal(<ModalDialog {...dialog} />, document.body)
    : null;

export default Modal;
