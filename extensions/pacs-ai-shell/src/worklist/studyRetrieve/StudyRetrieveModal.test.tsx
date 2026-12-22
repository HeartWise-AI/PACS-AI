import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import english from '@pacs-ai/extension-core/src/locales/en-US/StudyList.json';
import french from '@pacs-ai/extension-core/src/locales/fr/StudyList.json';
import type { RetrievePhase } from './retrievePhase';
import StudyRetrieveModal from './StudyRetrieveModal';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@pacs-ai/ui', () => ({
  Button: ({ children, onClick }) => <button onClick={onClick}>{children}</button>,
}));

const REASON_KEYS = {
  noSource: 'OpenStudyNoSource',
  retrieveFailed: 'OpenStudyRetrieveFailed',
  unavailable: 'OpenStudyUnavailable',
  timedOut: 'OpenStudyTimedOut',
} as const;

function show(phase: RetrievePhase) {
  const onCancel = jest.fn();
  const onClose = jest.fn();
  const view = render(
    <StudyRetrieveModal
      phase={phase}
      onCancel={onCancel}
      onClose={onClose}
    />
  );
  return { onCancel, onClose, ...view };
}

const backdrop = () => document.querySelector('[data-cy="modal-backdrop"]') as HTMLElement;

describe('StudyRetrieveModal', () => {
  test('is not shown while idle', () => {
    show({ status: 'idle' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test.each([null, 0, 40])('offers Cancel while working (percent %s)', percent => {
    const { onCancel, onClose } = show({ status: 'working', percent });
    // Escape and the backdrop do not stop a retrieve by accident.
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(backdrop());
    expect(onCancel).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'RetrieveStudyCancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test.each(Object.entries(REASON_KEYS))('%s: a message and three ways to close', (reason, key) => {
    const { onClose } = show({ status: 'failed', reason: reason as keyof typeof REASON_KEYS });
    expect(screen.getByRole('alert').textContent).toBe(key);
    expect(screen.queryByRole('progressbar')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'RetrieveStudyClose' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(backdrop());
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  test('every text exists in English and French', () => {
    const keys = [
      ...Object.values(REASON_KEYS),
      'OrthancServiceProgress',
      'OrthancServiceInfo',
      'RetrieveStudyFailed',
      'RetrieveStudyCancel',
      'RetrieveStudyClose',
    ];
    for (const key of keys) {
      expect(english[key]).toBeTruthy();
      expect(french[key]).toBeTruthy();
      expect(french[key]).not.toBe(english[key]);
    }
  });
});
