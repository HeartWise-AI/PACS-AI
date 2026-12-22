const MODAL_SELECTOR = '[aria-modal="true"]';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), summary, a[href], area[href], input:not([disabled]):not([type="hidden"]), ' +
  'select:not([disabled]), textarea:not([disabled]), iframe, [contenteditable="true"], ' +
  '[tabindex]:not([tabindex="-1"])';

// Menus, lists and pop-ups that handle the keyboard themselves while they are open.
const POPUP_SELECTOR =
  '[role="menu"], [role="listbox"], [role="dialog"]:not([aria-modal="true"]), ' +
  '[aria-haspopup][aria-expanded="true"], [role="combobox"][aria-expanded="true"]';

// The control of the click being handled; forgotten once it has been.
let clicked: Element | null = null;

if (typeof document !== 'undefined') {
  document.addEventListener(
    'click',
    ({ target }) => {
      const control = target instanceof Element ? target.closest(FOCUSABLE_SELECTOR) : null;
      clicked = control;
      window.setTimeout(() => {
        if (clicked === control) {
          clicked = null;
        }
      });
    },
    true
  );
}

/**
 * The control that opens a dialog, to give the focus back to: the focused one,
 * or, when the focus is on none, the one whose click is being handled: our
 * Button drops the focus on a click, before its onClick can open a dialog.
 */
export function modalOpener(): Element | null {
  const focused = document.activeElement;
  return focused && focused !== document.body ? focused : clicked;
}

/** The open modal dialogs and drawers, in page order; none without a page. */
export function openModals(): HTMLElement[] {
  return typeof document === 'undefined'
    ? []
    : Array.from(document.querySelectorAll<HTMLElement>(MODAL_SELECTOR));
}

/** Whether `dialog` gets the keys: it is the last one opened, and `target` is not in another. */
export function isTopmostModal(dialog: HTMLElement, target: EventTarget | null): boolean {
  const modals = openModals();
  const targetModal = target instanceof Element ? target.closest(MODAL_SELECTOR) : null;
  return modals[modals.length - 1] === dialog && (!targetModal || targetModal === dialog);
}

export function isInPopup(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(POPUP_SELECTOR) !== null;
}

function isTabStop(element: HTMLElement): boolean {
  if (element.tabIndex < 0 || element.closest('[hidden], [inert]')) {
    return false;
  }
  // Not in jsdom.
  if (typeof element.checkVisibility === 'function' && !element.checkVisibility()) {
    return false;
  }
  if (element instanceof HTMLInputElement && element.type === 'radio' && !element.checked) {
    // Tab only stops on the checked radio button of a group.
    return !Array.from(element.ownerDocument.querySelectorAll('input')).some(
      other =>
        other.type === 'radio' &&
        other.checked &&
        !!element.name &&
        other.name === element.name &&
        other.form === element.form
    );
  }
  return true;
}

/** Keeps Tab and Shift+Tab inside `dialog`, also when the focus was lost to the page. */
export function trapTab(event: KeyboardEvent, dialog: HTMLElement): void {
  const stops = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isTabStop
  );
  const active = document.activeElement;
  if (active && dialog.contains(active)) {
    const ahead = event.shiftKey
      ? Node.DOCUMENT_POSITION_PRECEDING
      : Node.DOCUMENT_POSITION_FOLLOWING;
    if (stops.some(stop => active.compareDocumentPosition(stop) & ahead)) {
      return; // the browser finds the next one
    }
  }
  event.preventDefault();
  const next = event.shiftKey ? stops[stops.length - 1] : stops[0];
  (next ?? dialog).focus();
}
