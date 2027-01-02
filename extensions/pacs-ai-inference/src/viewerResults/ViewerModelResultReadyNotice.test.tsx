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

  test('a result of another procedure phase is announced with its phase and its warning', () => {
    const postPci = { ...(result as object), runPhase: 'post_pci', executionId: 'exec-2' } as never;
    const view = render(
      <ViewerModelResultReadyNotice
        results={[result, postPci]}
        onView={jest.fn()}
        onDismiss={jest.fn()}
        autoDismissMs={0}
      />
    );
    const notices = view.getAllByTestId('viewer-model-result-ready');

    expect(notices[0].querySelector('[data-testid="viewer-model-result-ready-phase"]')).toBeNull();
    expect(
      notices[1].querySelector('[data-testid="viewer-model-result-ready-phase"]')?.textContent
    ).toBe('ViewerPhasePostPci · ViewerPhaseLessReliable');
    view.unmount();
  });

  test('a provisional result is announced as provisional, a final one as before', () => {
    const provisional = {
      ...(result as object),
      executionId: 'exec-early',
      examCoverage: { kind: 'partial', seriesRead: 0, seriesAnnounced: 6, reason: 'early' },
    } as never;
    const whole = {
      ...(result as object),
      executionId: 'exec-whole',
      examCoverage: { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: 'complete_exam' },
    } as never;
    const view = render(
      <ViewerModelResultReadyNotice
        results={[provisional, whole, result]}
        onView={jest.fn()}
        onDismiss={jest.fn()}
        autoDismissMs={0}
      />
    );
    const notices = view.getAllByTestId('viewer-model-result-ready');
    const mark = '[data-testid="viewer-model-result-ready-provisional"]';

    expect(notices[0].querySelector(mark)?.textContent).toBe('ViewerProvisionalExam');
    expect(notices[1].querySelector(mark)).toBeNull();
    expect(notices[2].querySelector(mark)).toBeNull();
    view.unmount();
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
