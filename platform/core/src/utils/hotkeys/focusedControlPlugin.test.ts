import hotkeys from './index';
import { VIEWER_CONTROLS } from './focusedControlPlugin';

describe('Enter and Space on the focused control', () => {
  const shortcut = jest.fn();

  beforeEach(() => {
    shortcut.mockReset();
    for (const key of ['space', 'enter', 'down', 'ctrl+enter']) {
      hotkeys.bind(key, event => {
        event.preventDefault();
        shortcut(key);
      });
    }
  });
  afterEach(() => {
    hotkeys.reset();
    document.body.innerHTML = '';
  });

  const add = (html: string, parent: Element = document.body) => {
    parent.insertAdjacentHTML('beforeend', html);
    return parent.lastElementChild as HTMLElement;
  };
  /** Presses a key on the element that has the focus; true when a shortcut ran. */
  const press = (key: string, code: number, init = {}) => {
    shortcut.mockClear();
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    Object.defineProperty(event, 'which', { value: code });
    document.activeElement!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(shortcut.mock.calls.length > 0);
    return event.defaultPrevented;
  };
  const enter = () => press('Enter', 13);
  const space = () => press(' ', 32);
  const tabTo = (element: HTMLElement) => {
    press('Tab', 9);
    element.focus();
  };
  const click = (element: HTMLElement) => {
    element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    element.focus();
    element.click();
  };

  it.each([
    '<button>a</button>',
    '<a href="#a">a</a>',
    '<details open><summary>a</summary></details>',
    '<input type="checkbox">',
    '<select><option>a</option></select>',
    ...['button', 'checkbox', 'radio', 'switch', 'tab', 'option', 'listbox', 'menuitem'].map(
      role => `<div role="${role}" tabindex="0">a</div>`
    ),
  ])('are those of %s, clicked or not', html => {
    const added = add(`<div role="dialog">${html}</div>`);
    const control = (added.querySelector('summary') ?? added.firstElementChild) as HTMLElement;
    for (const reach of [tabTo, click]) {
      reach(control);
      expect(document.activeElement).toBe(control);
      expect([enter(), space()]).toEqual([false, false]);
      control.blur();
    }
    if (!control.matches('input, select')) {
      tabTo(control);
      // The other keys stay with the viewer.
      expect(press('ArrowDown', 40)).toBe(true);
      expect(press('Enter', 13, { ctrlKey: true })).toBe(true);
    }
  });

  it('are those of the viewer on the page, the image and a panel without a control', () => {
    expect([enter(), space()]).toEqual([true, true]);
    for (const html of [
      '<div tabindex="0"><canvas></canvas></div>',
      '<aside tabindex="-1"></aside>',
    ]) {
      add(html).focus();
      expect([enter(), space()]).toEqual([true, true]);
    }
    const slider = add('<input type="range" class="mousetrap">');
    slider.focus();
    expect([enter(), space()]).toEqual([true, true]);
  });

  it('are those of the viewer on a tool that was clicked, not on one reached with Tab', () => {
    const around = add(`<main ${VIEWER_CONTROLS}=""><button>a</button><button>b</button></main>`);
    const [tool, other] = Array.from(around.querySelectorAll('button'));
    click(tool);
    expect([enter(), space()]).toEqual([true, true]);
    // The window loses the focus and gets it back.
    tool.blur();
    tool.focus();
    expect(space()).toBe(true);
    tabTo(other);
    expect([enter(), space()]).toEqual([false, false]);
    // Clicked while it has the focus.
    click(other);
    expect(space()).toBe(true);
    // A dialog among the tools is a panel.
    const inside = add('<div role="dialog"><button>c</button></div>', around);
    click(inside.querySelector('button')!);
    expect(space()).toBe(false);
  });

  it('are those of a clicked tool that lost the focus and got it back with Tab', () => {
    const tool = add(`<main ${VIEWER_CONTROLS}=""><button>a</button></main>`)
      .firstElementChild as HTMLElement;
    click(tool);
    expect(space()).toBe(true);
    tool.blur();
    tabTo(tool);
    expect([enter(), space()]).toEqual([false, false]);
  });

  it('are those of the viewer after a press on an image, whatever had the focus', () => {
    const image = add('<div data-cy="viewport-pane"><canvas></canvas><input></div>');
    const press = (element: Element) =>
      element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    const panel = add('<aside><button>a</button><input><textarea></textarea></aside>');
    for (const control of Array.from(panel.children) as HTMLInputElement[]) {
      control.value = 'typed';
      tabTo(control);
      expect([enter(), space()]).toEqual([false, false]);
      // Elsewhere, the focus is the browser's.
      press(panel);
      expect(document.activeElement).toBe(control);
      press(image.querySelector('canvas')!);
      expect([enter(), space()]).toEqual([true, true]);
      expect(control.value).toBe('typed');
    }
    // A field on the image itself keeps the focus when it is pressed.
    const field = image.querySelector('input')!;
    field.focus();
    press(field);
    expect(document.activeElement).toBe(field);
  });

  it('do nothing for the viewer while the shortcuts are paused', () => {
    hotkeys.pause();
    expect(enter()).toBe(false);
    hotkeys.unpause();
    expect(enter()).toBe(true);
  });
});
