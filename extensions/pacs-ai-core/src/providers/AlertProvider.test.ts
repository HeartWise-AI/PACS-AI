import React, { useContext } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { ALERT_AUTO_HIDE_MS, AlertContext, AlertProvider } from './AlertProvider';

describe('AlertProvider', () => {
  test('keeps the alert callback stable when alert state changes', () => {
    const observedCallbacks: unknown[] = [];

    function Consumer() {
      const showAlert = useContext(AlertContext);
      observedCallbacks.push(showAlert);
      return React.createElement('button', {
        onClick: () => showAlert('Member updated.', 'success'),
      });
    }

    const { container } = render(
      React.createElement(AlertProvider, null, React.createElement(Consumer))
    );
    const initialCallback = observedCallbacks.at(-1);

    const buttons = container.querySelectorAll('button');
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);

    expect(observedCallbacks.at(-1)).toBe(initialCallback);
  });

  function mount(variant: string, options?: { stays: boolean }) {
    function Consumer() {
      const showAlert = useContext(AlertContext);
      return React.createElement(
        'button',
        { 'data-testid': 'trigger', onClick: () => showAlert('Done.', variant, options) },
        'go'
      );
    }
    return render(React.createElement(AlertProvider, null, React.createElement(Consumer)));
  }

  test('shows a readable bottom-right toast (dark text on lime) that leaves after a few seconds', () => {
    jest.useFakeTimers();
    const view = mount('success');
    fireEvent.click(view.getByTestId('trigger'));
    const toast = view.getByTestId('pacs-ai-alert');
    expect(toast.className).toContain('bottom-4');
    expect(toast.className).toContain('right-4');
    expect(toast.className).toContain('text-[#0B0D0C]');
    expect(toast.className).not.toContain('text-white');
    act(() => {
      jest.advanceTimersByTime(ALERT_AUTO_HIDE_MS + 10);
    });
    expect(view.queryByTestId('pacs-ai-alert')).toBeNull();
    jest.useRealTimers();
  });

  test('errors stay until closed', () => {
    jest.useFakeTimers();
    const view = mount('error');
    fireEvent.click(view.getByTestId('trigger'));
    act(() => {
      jest.advanceTimersByTime(ALERT_AUTO_HIDE_MS * 3);
    });
    const toast = view.getByTestId('pacs-ai-alert');
    expect(toast.getAttribute('role')).toBe('alert');
    fireEvent.click(view.getByLabelText('Close'));
    expect(view.queryByTestId('pacs-ai-alert')).toBeNull();
    jest.useRealTimers();
  });

  test('a notice asked to stay is shown until closed, still as information', () => {
    jest.useFakeTimers();
    const view = mount('info', { stays: true });
    fireEvent.click(view.getByTestId('trigger'));
    act(() => {
      jest.advanceTimersByTime(ALERT_AUTO_HIDE_MS * 3);
    });
    const toast = view.getByTestId('pacs-ai-alert');
    expect(toast.getAttribute('data-variant')).toBe('info');
    expect(toast.getAttribute('role')).toBe('status');
    fireEvent.click(view.getByLabelText('Close'));
    expect(view.queryByTestId('pacs-ai-alert')).toBeNull();
    jest.useRealTimers();
  });

  test('closing it leaves the focus where it was', () => {
    const view = mount('error');
    const trigger = view.getByTestId('trigger');
    fireEvent.click(trigger);
    trigger.focus();
    // The mouse does not take the focus.
    expect(fireEvent.mouseDown(view.getByLabelText('Close'))).toBe(false);
    // The keyboard does, and gives it back.
    view.getByLabelText('Close').focus();
    fireEvent.click(view.getByLabelText('Close'));
    expect(view.queryByTestId('pacs-ai-alert')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
