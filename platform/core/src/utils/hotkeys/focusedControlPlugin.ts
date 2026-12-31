/**
 * Enter and Space belong to the control that has the focus, not to the viewer's shortcuts
 * (Accept Preview, Reset): Mousetrap leaves the keys to text fields only, and a shortcut prevents
 * the key's default, so that a focused button could not be pressed with the keyboard. The one rule
 * for all panels, menus and dialogs. Other keys, and these two with Ctrl, Alt or Meta, are unchanged.
 *
 * Exception: a control clicked with the mouse around the images (toolbar, side panels, viewports:
 * inside VIEWER_CONTROLS) keeps the focus, but the next Space is meant for the image. There the
 * shortcut runs, unless the control was reached with the keyboard.
 */

/** Marks the part of the page around the images; a dialog or menu inside it is not of it. */
export const VIEWER_CONTROLS = 'data-viewer-controls';

const CONTROLS = [
  'button',
  'a[href]',
  'summary',
  'input',
  'select',
  'textarea',
  ...[
    'button',
    'link',
    'checkbox',
    'radio',
    'switch',
    'tab',
    'option',
    'listbox',
    'combobox',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'treeitem',
  ].map(role => `[role="${role}"]`),
].join(',');
const SURROUNDINGS = `[${VIEWER_CONTROLS}],[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]`;

let isPointerLast = false;
let focused: EventTarget | null = null;
let isFocusedByPointer = false;

if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    event => {
      isPointerLast = true;
      // Already focused: no focus event will come.
      if (focused instanceof Node && focused.contains(event.target as Node)) {
        isFocusedByPointer = true;
      }
    },
    true
  );
  document.addEventListener('keydown', () => (isPointerLast = false), true);
  document.addEventListener(
    'focusin',
    ({ target }) => {
      // The same one when the window itself gets the focus back: how it was reached has not changed.
      if (target !== focused) {
        focused = target;
        isFocusedByPointer = isPointerLast;
      }
    },
    true
  );
}

function isKeyOfControl(event: KeyboardEvent, element: Element): boolean {
  if (
    (event.key !== 'Enter' && event.key !== ' ') ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    !element?.matches?.(CONTROLS)
  ) {
    return false;
  }
  const isClickedInViewer =
    element === focused &&
    isFocusedByPointer &&
    !!element.closest(SURROUNDINGS)?.hasAttribute(VIEWER_CONTROLS);
  return !isClickedInViewer;
}

export default function focusedControlPlugin(Mousetrap) {
  const originalStopCallback = Mousetrap.prototype.stopCallback;

  Mousetrap.prototype.stopCallback = function (event, element, ...rest) {
    // The image slider asks for every shortcut with this class (see Mousetrap).
    const isKept = element?.classList?.contains('mousetrap');
    return (
      (!isKept && isKeyOfControl(event, element)) ||
      originalStopCallback.call(this, event, element, ...rest)
    );
  };

  Mousetrap.init();
}
