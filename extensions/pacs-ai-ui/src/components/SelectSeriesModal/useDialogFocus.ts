import { useEffect, useRef } from 'react';
import type { KeyboardEvent, RefObject } from 'react';

const FOCUSABLE =
  'button:not(:disabled), select:not(:disabled), input:not(:disabled), summary, [tabindex="0"]';

interface DialogFocus {
  // What the dialog shows; the focus moves to its start when it changes.
  step: string;
  onEscape?: () => void;
  returnFocusTo?: RefObject<HTMLElement>;
}

/**
 * Focus of a modal dialog: goes in when it opens, to the new content at each `step`, stays in with
 * Tab and when the focused element goes away, and goes back where it was (or to `returnFocusTo` when
 * that is gone). Its keys never reach the viewer, where Space and the arrows are hotkeys.
 */
export function useDialogFocus({ step, onEscape, returnFocusTo }: DialogFocus) {
  const ref = useRef<HTMLDivElement>(null);
  const shownStep = useRef('');

  useEffect(() => {
    const before = document.activeElement;
    return () => {
      const active = document.activeElement;
      // What opened meanwhile, such as the result, may have the focus already.
      if (active && active !== document.body) {
        return;
      }
      const usable =
        before instanceof HTMLElement && before !== document.body && before.isConnected;
      (usable ? before : returnFocusTo?.current)?.focus();
    };
  }, []);

  // After every render: a row can disappear, or Run become disabled, with the focus on it.
  useEffect(() => {
    const dialog = ref.current;
    const active = document.activeElement;
    const newStep = shownStep.current !== step;
    shownStep.current = step;
    if (!dialog) {
      return;
    }
    const start = dialog.querySelector<HTMLElement>(
      '[data-dialog-focus], [role="checkbox"][tabindex="0"]'
    );
    const lost = !dialog.contains(active) || !!active?.matches(':disabled');
    if (newStep || lost || (active === dialog && start)) {
      (start ?? dialog).focus();
    }
  });

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    // In a list of choices, Escape closes that list.
    if (event.key === 'Escape' && !(event.target instanceof HTMLSelectElement)) {
      onEscape?.();
    }
    if (event.key !== 'Tab') {
      return;
    }
    const stops = Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    const [first, last] = [stops[0], stops[stops.length - 1]];
    const active = document.activeElement;
    if (!first) {
      event.preventDefault();
    } else if (
      event.shiftKey ? active === first || !stops.some(stop => stop === active) : active === last
    ) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };

  return { ref, onKeyDown };
}
