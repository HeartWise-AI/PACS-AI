import { useEffect, useRef } from 'react';
import type { KeyboardEvent } from 'react';

const FOCUSABLE =
  'button:not(:disabled), select:not(:disabled), input:not(:disabled), summary, [tabindex="0"]';

/**
 * Focus of a modal dialog: goes in when it opens or its content changes (`content`), stays in with
 * Tab, and goes back where it was. Its keys never reach the viewer, where Space and the arrows are
 * hotkeys.
 */
export function useDialogFocus(content: string, onEscape?: () => void) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement;
    return () => {
      if (before instanceof HTMLElement && before !== document.body && before.isConnected) {
        before.focus();
      }
    };
  }, []);

  useEffect(() => {
    const dialog = ref.current;
    const active = document.activeElement;
    if (dialog && (active === dialog || !dialog.contains(active))) {
      (dialog.querySelector<HTMLElement>('[role="checkbox"][tabindex="0"]') ?? dialog).focus();
    }
  }, [content]);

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
    } else if (event.shiftKey ? active === first || active === ref.current : active === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };

  return { ref, onKeyDown };
}
