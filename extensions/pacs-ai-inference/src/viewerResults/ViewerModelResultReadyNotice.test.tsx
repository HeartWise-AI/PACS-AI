import React from 'react';
import { act, render } from '@testing-library/react';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import {
  RESULT_READY_AUTO_DISMISS_MS,
  ViewerModelResultReadyNotice,
} from './ViewerModelResultReadyNotice';

const result = {
  studyInstanceUID: 'study',
  modelName: 'PanEcho',
  modelVersion: '1.1.4',
  executionId: 'exec-1',
} as never;

describe('ViewerModelResultReadyNotice', () => {
  test('sits bottom right with a readable View button and leaves after a while', () => {
    jest.useFakeTimers();
    const onDismiss = jest.fn();
    const view = render(
      <ViewerModelResultReadyNotice
        results={[result]}
        onView={jest.fn()}
        onDismiss={onDismiss}
      />
    );
    const button = view.getByTestId('viewer-model-result-ready-view');
    expect(button.className).toContain('text-[#0B0D0C]');
    expect(button.className).not.toContain('text-white');
    act(() => {
      jest.advanceTimersByTime(RESULT_READY_AUTO_DISMISS_MS + 10);
    });
    expect(onDismiss).toHaveBeenCalledWith(result);
    jest.useRealTimers();
  });

  test('autoDismissMs 0 keeps the notice', () => {
    jest.useFakeTimers();
    const onDismiss = jest.fn();
    render(
      <ViewerModelResultReadyNotice
        results={[result]}
        onView={jest.fn()}
        onDismiss={onDismiss}
        autoDismissMs={0}
      />
    );
    act(() => {
      jest.advanceTimersByTime(RESULT_READY_AUTO_DISMISS_MS * 2);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    jest.useRealTimers();
  });
});
