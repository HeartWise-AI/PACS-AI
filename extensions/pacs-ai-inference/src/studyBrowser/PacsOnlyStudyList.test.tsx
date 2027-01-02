import React from 'react';
import i18n from 'i18next';
import { fireEvent, render, screen } from '@testing-library/react';
import { PacsOnlyStudyList } from './PacsOnlyStudyList';
import type { PacsRetrievalState, PacsStudy } from './pacsStudies';
import {
  expectNoIdentifiers,
  MESSAGE_CASES,
  TEST_STUDY_UID,
} from '../studyRefresh/pacsRetrieveFailure.testSupport';

let mockLanguage: 'en-US' | 'fr' = 'en-US';
// The shared retrieval-failure sentences are real; the other strings are their keys.
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      jest
        .requireActual('../studyRefresh/pacsRetrieveFailure.testSupport')
        .pacsRetrieveTranslator(mockLanguage)(key, options),
  }),
}));

afterEach(() => {
  mockLanguage = 'en-US';
});

test.each(MESSAGE_CASES)(
  'a failed retrieval says why under the exam, with the retry: %s',
  (_name, failure, english, french, detailEnglish, detailFrench) => {
    const study = {
      studyInstanceUid: TEST_STUDY_UID,
      rawDate: '20001205',
      description: 'Coronarographie',
      modalities: 'XA',
    } as PacsStudy;
    const retrievals = new Map<string, PacsRetrievalState>([
      [
        TEST_STUDY_UID,
        { phase: 'failed', completed: 0, total: 0, progress: 0, ...(failure ? { failure } : {}) },
      ],
    ]);
    const onRetrieve = jest.fn();
    const list = (
      <PacsOnlyStudyList
        studies={[study]}
        retrievals={retrievals}
        onRetrieve={onRetrieve}
      />
    );
    const view = render(list);
    const row = screen.getByTestId('pacs-only-study');
    expect(screen.getByRole('alert').textContent).toBe(english);
    expect(row.getAttribute('title')).toBe(
      detailEnglish ? `${english}\n${detailEnglish}` : english
    );
    expect(screen.getByTestId('pacs-only-study-action').textContent).toBe('PacsOnlyRetry');
    expectNoIdentifiers(view.container);
    fireEvent.click(row);
    expect(onRetrieve).toHaveBeenCalledWith(TEST_STUDY_UID);

    mockLanguage = 'fr';
    view.rerender(<div key="other" />);
    view.rerender(list);
    expect(screen.getByRole('alert').textContent).toBe(french);
    expect(screen.getByTestId('pacs-only-study').getAttribute('title')).toBe(
      detailFrench ? `${french}\n${detailFrench}` : french
    );
    expectNoIdentifiers(view.container);
  }
);

test('no failure message before a retrieval, during one, or after a retry started', () => {
  const study = {
    studyInstanceUid: 'study-1',
    rawDate: '20001205',
    description: '',
    modalities: 'XA',
  };
  const view = render(
    <PacsOnlyStudyList
      studies={[study as PacsStudy]}
      retrievals={new Map()}
      onRetrieve={jest.fn()}
    />
  );
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByTestId('pacs-only-study').getAttribute('title')).toBe('PacsOnlyRetrieveHint');
  view.rerender(
    <PacsOnlyStudyList
      studies={[study as PacsStudy]}
      retrievals={
        new Map([['study-1', { phase: 'retrieving', completed: 0, total: 0, progress: 0 }]])
      }
      onRetrieve={jest.fn()}
    />
  );
  expect(screen.queryByRole('alert')).toBeNull();
});

test.each([
  ['fr', '5 déc. 2000'],
  ['en-US', 'Dec 5, 2000'],
])('an exam on the PACS has its date in the language of the viewer: %s', (viewer, expected) => {
  const { language } = i18n;
  i18n.language = viewer;
  try {
    const study = {
      studyInstanceUid: 'study-1',
      rawDate: '20001205',
      description: '',
      modalities: 'XA',
    } as PacsStudy;
    render(
      <PacsOnlyStudyList
        studies={[study]}
        retrievals={new Map()}
        onRetrieve={jest.fn()}
      />
    );
    expect(screen.getByTestId('pacs-only-study').textContent).toContain(expected);
  } finally {
    i18n.language = language;
  }
});
