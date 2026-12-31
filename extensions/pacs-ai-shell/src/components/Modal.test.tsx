import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import Button from '@pacs-ai/ui/src/components/Button/Button';
import Modal from './Modal';

// Only its icon tooltips, and not loadable here.
jest.mock('@ohif/ui-next', () => ({}));

const page = (isOpen: boolean, children: React.ReactNode, onDismiss?: () => void) => (
  <div
    className="backdrop-blur"
    data-testid="bar"
  >
    <button>Open</button>
    <Modal
      isOpen={isOpen}
      onDismiss={onDismiss}
    >
      {children}
    </Modal>
  </div>
);

test('is rendered on document.body, not inside the element that opens it', () => {
  const { unmount } = render(page(true, 'Content'));
  const dialog = screen.getByRole('dialog');
  expect(dialog.parentElement).toBe(document.body);
  expect(screen.getByTestId('bar').contains(dialog)).toBe(false);
  unmount();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('takes the focus when it opens and gives it back when it closes', () => {
  const { rerender } = render(page(false, 'Content'));
  const opener = screen.getByText('Open');
  opener.focus();
  rerender(page(true, 'Content'));
  expect(document.activeElement).toBe(screen.getByRole('dialog'));
  rerender(page(false, 'Content'));
  expect(document.activeElement).toBe(opener);
});

test('gives the focus back to a Button, which drops it before its onClick', () => {
  const Page = () => {
    const [isOpen, setIsOpen] = React.useState(false);
    return (
      <>
        <button>Other</button>
        <Button onClick={() => setIsOpen(true)}>Upload studies</Button>
        <Modal isOpen={isOpen}>
          <Button onClick={() => setIsOpen(false)}>Done</Button>
        </Modal>
      </>
    );
  };
  render(<Page />);
  const opener = screen.getByText('Upload studies');
  opener.focus();
  fireEvent.click(opener);
  expect(document.activeElement).toBe(screen.getByRole('dialog'));
  screen.getByText('Done').focus();
  fireEvent.click(screen.getByText('Done'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(opener);
});

test('gives the focus back to the button whose svg icon was clicked', () => {
  const Page = () => {
    const [isOpen, setIsOpen] = React.useState(false);
    return (
      <>
        <Button onClick={() => setIsOpen(true)}>
          <svg>
            <use
              href="#icon"
              data-testid="icon"
            />
          </svg>
        </Button>
        <Modal
          isOpen={isOpen}
          onDismiss={() => setIsOpen(false)}
        />
      </>
    );
  };
  render(<Page />);
  fireEvent.click(screen.getByTestId('icon'));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(document.activeElement).toBe(screen.getByRole('button'));
});

test('a dialog that no click opened does not give the focus to an earlier click', async () => {
  const { rerender } = render(page(false, 'Content'));
  fireEvent.click(screen.getByText('Open'));
  await new Promise(resolve => setTimeout(resolve, 5));
  rerender(page(true, 'Content'));
  rerender(page(false, 'Content'));
  expect(document.activeElement).toBe(document.body);
});

test('leaves the focus on the field its content chose, also when it renders again', () => {
  const { rerender } = render(page(false, null));
  screen.getByText('Open').focus();
  rerender(page(true, <input autoFocus />));
  expect(document.activeElement).toBe(screen.getByRole('textbox'));
  rerender(page(true, <input autoFocus />, () => undefined));
  expect(document.activeElement).toBe(screen.getByRole('textbox'));
  rerender(page(false, null));
  expect(document.activeElement).toBe(screen.getByText('Open'));
});

test('Escape and the backdrop dismiss it only with onDismiss', () => {
  const onDismiss = jest.fn();
  const { rerender } = render(page(true, 'Content'));
  const backdrop = () => document.querySelector('[data-cy="modal-backdrop"]') as Element;
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.click(backdrop());
  expect(screen.getByRole('dialog')).toBeTruthy();
  rerender(page(true, 'Content', onDismiss));
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.click(backdrop());
  expect(onDismiss).toHaveBeenCalledTimes(2);
});

test('with onEscape only, a click beside the dialog does not close it', () => {
  const onEscape = jest.fn();
  render(
    <Modal
      isOpen={true}
      isCloseable={true}
      onEscape={onEscape}
    />
  );
  fireEvent.click(document.querySelector('[data-cy="modal-backdrop"]') as Element);
  expect(onEscape).not.toHaveBeenCalled();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onEscape).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
});

const escape = (target: Element | Document = document) =>
  fireEvent.keyDown(target, { key: 'Escape' });

test('Escape closes only the topmost dialog, and goes no further', () => {
  const closeLower = jest.fn();
  const closeUpper = jest.fn();
  const elsewhere = jest.fn();
  window.addEventListener('keydown', elsewhere);
  const dialogs = (upper: boolean, dismissUpper?: () => void) => (
    <>
      <Modal
        isOpen={true}
        onDismiss={closeLower}
      >
        Lower
      </Modal>
      <Modal
        isOpen={upper}
        onDismiss={dismissUpper}
      >
        Upper
      </Modal>
    </>
  );
  const { rerender } = render(dialogs(true, closeUpper));
  // Not prevented by default: dispatchEvent would return true.
  expect(escape()).toBe(false);
  expect(closeUpper).toHaveBeenCalledTimes(1);
  expect(closeLower).not.toHaveBeenCalled();
  expect(elsewhere).not.toHaveBeenCalled();

  rerender(dialogs(true));
  escape();
  expect(closeLower).not.toHaveBeenCalled();

  rerender(dialogs(false));
  escape();
  expect(closeLower).toHaveBeenCalledTimes(1);
  window.removeEventListener('keydown', elsewhere);
});

test('Escape in a drawer of another kind does not close the dialog behind it', () => {
  const onDismiss = jest.fn();
  render(
    <>
      <aside
        role="dialog"
        aria-modal="true"
      >
        <button>In the drawer</button>
      </aside>
      <Modal
        isOpen={true}
        onDismiss={onDismiss}
      />
    </>
  );
  escape(screen.getByText('In the drawer'));
  expect(onDismiss).not.toHaveBeenCalled();
});

test('Escape that a widget of the content uses does not close the dialog', () => {
  const onDismiss = jest.fn();
  render(
    <Modal
      isOpen={true}
      onDismiss={onDismiss}
    >
      <input
        aria-label="handled"
        onKeyDown={event => event.preventDefault()}
      />
      <button
        aria-haspopup="menu"
        aria-expanded="true"
      >
        Menu
      </button>
      <ul role="listbox">
        <li role="option">Option</li>
      </ul>
    </Modal>
  );
  escape(screen.getByLabelText('handled'));
  escape(screen.getByText('Menu'));
  escape(screen.getByText('Option'));
  expect(onDismiss).not.toHaveBeenCalled();
});

test('Tab and Shift+Tab stay inside the dialog', () => {
  const content = (
    <>
      <input
        type="file"
        hidden
      />
      <button>First</button>
      <button disabled>Disabled</button>
      <input
        type="radio"
        name="choice"
        aria-label="chosen"
        defaultChecked
      />
      <input
        type="radio"
        name="choice"
        aria-label="other"
      />
    </>
  );
  render(page(true, content));
  const first = screen.getByText('First');
  const last = screen.getByLabelText('chosen');
  // Whether the dialog moved the focus itself; else the browser does, inside it.
  const tab = (shiftKey = false) =>
    !fireEvent.keyDown(document.activeElement ?? document, { key: 'Tab', shiftKey });

  expect(document.activeElement).toBe(screen.getByRole('dialog'));
  expect(tab()).toBe(false);
  expect(tab(true)).toBe(true);
  expect(document.activeElement).toBe(last);
  expect(tab()).toBe(true);
  expect(document.activeElement).toBe(first);
  expect(tab()).toBe(false);
  expect(tab(true)).toBe(true);
  expect(document.activeElement).toBe(last);

  // The focused button was removed or disabled: the page behind gets nothing.
  last.blur();
  expect(document.activeElement).toBe(document.body);
  expect(tab()).toBe(true);
  expect(document.activeElement).toBe(first);
});

test('Tab stays on a dialog without controls', () => {
  render(page(true, 'Please wait'));
  expect(fireEvent.keyDown(document.activeElement as Element, { key: 'Tab' })).toBe(false);
  expect(document.activeElement).toBe(screen.getByRole('dialog'));
});
