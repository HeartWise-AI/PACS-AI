import React from 'react';
import i18n from 'i18next';
import { render, screen } from '@testing-library/react';
import { PacsOnlyStudyList } from './PacsOnlyStudyList';
import type { PacsStudy } from './pacsStudies';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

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
