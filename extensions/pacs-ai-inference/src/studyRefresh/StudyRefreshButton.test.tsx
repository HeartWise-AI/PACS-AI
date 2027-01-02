import React from 'react';
import { act, fireEvent, render as rtlRender, type RenderResult } from '@testing-library/react';
import english from '@pacs-ai/extension-core/src/locales/en-US/StudyBrowser.json';
import french from '@pacs-ai/extension-core/src/locales/fr/StudyBrowser.json';
import { StudyRefreshButton, type StudyRefreshButtonProps } from './StudyRefreshButton';
import type { StudyRefreshState } from './useStudyRefresh';

import englishCommon from '@pacs-ai/extension-core/src/locales/en-US/Common.json';
import frenchCommon from '@pacs-ai/extension-core/src/locales/fr/Common.json';
import {
  expectNoIdentifiers,
  MESSAGE_CASES,
  PARTIAL,
  REFUSED,
  STATUS_DETAIL_EN,
  TIMED_OUT,
  UNKNOWN,
  UNREACHABLE,
} from './pacsRetrieveFailure.testSupport';
import type { PacsRetrieveFailure } from './pacsRetrieveFailure';

// The shared strings are asked as "Common:Key".
const withCommon = (own: Record<string, string>, common: Record<string, string>) => ({
  ...own,
  ...Object.fromEntries(Object.entries(common).map(([key, text]) => [`Common:${key}`, text])),
});
const ENGLISH = withCommon(english, englishCommon);
const FRENCH = withCommon(french, frenchCommon);

let mockStrings: Record<string, string> = ENGLISH;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) =>
      (mockStrings[key] ?? String(options.defaultValue ?? key)).replace(
        /{{(\w+)}}/g,
        (_match: string, name: string) => String(options[name])
      ),
  }),
}));

const IDLE: StudyRefreshState = { phase: 'idle', progress: null, result: null, error: null };

function text(node: Element): string {
  return node.textContent ?? '';
}

describe('StudyRefreshButton', () => {
  let renderer: RenderResult | null = null;
  const onRefresh = jest.fn();

  function render(
    state: Partial<StudyRefreshState> = {},
    props: Partial<StudyRefreshButtonProps> = {}
  ) {
    renderer = rtlRender(
      <StudyRefreshButton
        state={{ ...IDLE, ...state }}
        onRefresh={onRefresh}
        {...props}
      />
    );
    return renderer.container;
  }

  const byTestId = (root: HTMLElement, id: string) =>
    Array.from(root.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));
  // Exactly one matching element.
  const oneByTestId = (root: HTMLElement, id: string) => {
    const found = byTestId(root, id);
    expect(found).toHaveLength(1);
    return found[0];
  };
  const button = (root: HTMLElement) =>
    oneByTestId(root, 'study-refresh-button') as HTMLButtonElement;
  const status = (root: HTMLElement) => byTestId(root, 'study-refresh-status')[0] ?? null;

  beforeEach(() => {
    mockStrings = ENGLISH;
    onRefresh.mockReset();
  });

  afterEach(() => {
    renderer?.unmount();
    renderer = null;
  });

  it('is an icon button with a tooltip that starts the refresh', () => {
    const root = render();

    expect(button(root).getAttribute('aria-label')).toBe('Refresh study from PACS');
    expect(button(root).getAttribute('title')).toBe('Refresh study from PACS');
    expect(button(root).disabled).toBe(false);
    expect(status(root)).toBeNull();
    expect(byTestId(root, 'study-refresh-growing')).toHaveLength(0);

    act(() => {
      fireEvent.click(button(root));
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('shows the retrieval progress, or an indeterminate state, and is disabled meanwhile', () => {
    let root = render({ phase: 'retrieving', progress: 42 });
    expect(text(status(root))).toBe('Retrieving… 42%');
    expect(status(root).getAttribute('role')).toBe('status');
    expect(button(root).disabled).toBe(true);
    expect(button(root).getAttribute('aria-busy')).toBe('true');

    root = render({ phase: 'retrieving', progress: null });
    expect(text(status(root))).toBe('Retrieving…');
    root = render({ phase: 'resolving' });
    expect(text(status(root))).toBe('Retrieving…');
    root = render({ phase: 'reloading' });
    expect(text(status(root))).toBe('Loading series…');
    expect(button(root).disabled).toBe(true);
  });

  it('says what the refresh changed', () => {
    const done = (newSeries: number, newImages: number, retrievedFromPACS = true) =>
      text(status(render({ phase: 'done', result: { newSeries, newImages, retrievedFromPACS } })));

    expect(done(3, 3)).toBe('3 new series');
    expect(done(1, 4)).toBe('1 new series');
    expect(done(0, 2)).toBe('2 new images');
    expect(done(0, 1)).toBe('1 new image');
    expect(done(0, 0)).toBe('Up to date');
    expect(done(0, 0, false)).toBe('Up to date · local copy only (PACS source unknown)');
    expect(done(2, 2, false)).toBe('2 new series · local copy only (PACS source unknown)');
  });

  it('shows a clear error when the retrieval or the reload fails', () => {
    let root = render({ phase: 'error', error: 'retrieveFailed' });
    expect(status(root).getAttribute('role')).toBe('alert');
    expect(text(status(root))).toBe('The exam could not be retrieved from the PACS');
    expect(button(root).disabled).toBe(false);

    root = render({
      phase: 'error',
      error: 'retrieveFailed',
      result: { newSeries: 2, newImages: 2, retrievedFromPACS: false },
    });
    expect(text(status(root))).toBe('The exam could not be retrieved from the PACS · 2 new series');

    root = render({ phase: 'error', error: 'retrieveTimedOut' });
    expect(text(status(root))).toBe('The transfer from the PACS is taking too long');
    root = render({ phase: 'error', error: 'reloadFailed' });
    expect(text(status(root))).toBe('The series could not be reloaded');
  });

  const ADVICE_EN = 'Try again later. If it persists, contact the PACS team.';
  const ADVICE_FR = "Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.";
  const SHOWN_EN = 'The exam on screen was not updated.';
  const SHOWN_FR = "L'examen affiché n'a pas été mis à jour.";

  it.each<
    [string, 'retrieveFailed' | 'retrieveTimedOut', PacsRetrieveFailure | undefined, string, string]
  >([
    [
      'refused',
      'retrieveFailed',
      REFUSED,
      'The PACS refused the transfer',
      'Le PACS a refusé le transfert',
    ],
    [
      'unreachable',
      'retrieveFailed',
      UNREACHABLE,
      'The PACS is not responding',
      'Le PACS ne répond pas',
    ],
    [
      'partial',
      'retrieveFailed',
      PARTIAL,
      'Only 2 of 5 series were retrieved from the PACS',
      'Seules 2 des 5 séries ont été récupérées depuis le PACS',
    ],
    [
      'timed out',
      'retrieveTimedOut',
      TIMED_OUT,
      'The transfer from the PACS is taking too long',
      'Le transfert depuis le PACS prend trop de temps',
    ],
    [
      'timed out, not said why',
      'retrieveTimedOut',
      undefined,
      'The transfer from the PACS is taking too long',
      'Le transfert depuis le PACS prend trop de temps',
    ],
    [
      'unknown',
      'retrieveFailed',
      UNKNOWN,
      'The exam could not be retrieved from the PACS',
      "L'examen n'a pas pu être récupéré depuis le PACS",
    ],
  ])(
    'says why the retrieval failed, the whole message in the title: %s',
    (_name, error, failure, english_, french_) => {
      const state = { phase: 'error' as const, error, ...(failure ? { failure } : {}) };
      const [, , , , detailEnglish, detailFrench] = MESSAGE_CASES.find(
        ([, known]) => known === failure
      ) as (typeof MESSAGE_CASES)[number];

      let root = render(state);
      expect(status(root).getAttribute('role')).toBe('alert');
      expect(text(status(root))).toBe(english_);
      expect(status(root).getAttribute('title')).toBe(
        `${english_}. ${SHOWN_EN} ${ADVICE_EN}${detailEnglish ? `\n${detailEnglish}` : ''}`
      );
      expectNoIdentifiers(root);
      // Still a button to try again.
      expect(button(root).disabled).toBe(false);
      renderer?.unmount();

      mockStrings = FRENCH;
      root = render(state);
      expect(text(status(root))).toBe(french_);
      expect(status(root).getAttribute('title')).toBe(
        `${french_}. ${SHOWN_FR} ${ADVICE_FR}${detailFrench ? `\n${detailFrench}` : ''}`
      );
    }
  );

  it('a failed retrieval whose reload still brought series says so in the title too', () => {
    const state = {
      phase: 'error' as const,
      error: 'retrieveFailed' as const,
      failure: REFUSED,
      result: { newSeries: 2, newImages: 2, retrievedFromPACS: false },
    };
    let root = render(state);
    expect(text(status(root))).toBe('The PACS refused the transfer · 2 new series');
    expect(status(root).getAttribute('title')).toBe(
      `The PACS refused the transfer · 2 new series. ${ADVICE_EN}\n${STATUS_DETAIL_EN}`
    );
    expect(status(root).getAttribute('title')).not.toContain(SHOWN_EN);
    renderer?.unmount();

    mockStrings = FRENCH;
    root = render({ ...state, failure: TIMED_OUT, error: 'retrieveTimedOut' });
    expect(text(status(root))).toBe(
      'Le transfert depuis le PACS prend trop de temps · 2 nouvelles séries'
    );
    expect(status(root).getAttribute('title')).toBe(
      `Le transfert depuis le PACS prend trop de temps · 2 nouvelles séries. ${ADVICE_FR}`
    );
    renderer?.unmount();

    // Nothing new: the exam on screen was indeed not updated.
    root = render({ ...state, result: { newSeries: 0, newImages: 0, retrievedFromPACS: false } });
    expect(status(root).getAttribute('title')).toContain(SHOWN_FR);
  });

  it('hints that the exam is still in progress', () => {
    let root = render({}, { growing: true });
    const dot = oneByTestId(root, 'study-refresh-growing');
    expect(dot.getAttribute('title')).toBe(
      'The exam is still in progress; new images may be available'
    );
    expect(button(root).getAttribute('title')).toBe(
      'Refresh study from PACS — The exam is still in progress; new images may be available'
    );

    root = render({ phase: 'retrieving' }, { growing: true });
    expect(byTestId(root, 'study-refresh-growing')).toHaveLength(0);
  });

  it('is translated to French', () => {
    mockStrings = FRENCH;

    let root = render({}, { growing: true });
    expect(button(root).getAttribute('aria-label')).toBe("Actualiser l'examen depuis le PACS");
    expect(oneByTestId(root, 'study-refresh-growing').getAttribute('title')).toBe(
      "L'examen est toujours en cours ; de nouvelles images peuvent être disponibles"
    );
    root = render({ phase: 'retrieving', progress: 42 });
    expect(text(status(root))).toBe('Récupération… 42 %');
    root = render({
      phase: 'done',
      result: { newSeries: 3, newImages: 3, retrievedFromPACS: true },
    });
    expect(text(status(root))).toBe('3 nouvelles séries');
    root = render({
      phase: 'done',
      result: { newSeries: 0, newImages: 0, retrievedFromPACS: true },
    });
    expect(text(status(root))).toBe('À jour');
    root = render({ phase: 'error', error: 'retrieveFailed' });
    expect(text(status(root))).toBe("L'examen n'a pas pu être récupéré depuis le PACS");
  });

  it('has every string in English and French', () => {
    const keys = Object.keys(english).filter(key => key.startsWith('RefreshStudy'));
    expect(keys).toHaveLength(14);
    keys.forEach(key => expect((french as Record<string, string>)[key]).toBeTruthy());
  });
});
