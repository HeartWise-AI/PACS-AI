import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import Modal from './Modal';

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
