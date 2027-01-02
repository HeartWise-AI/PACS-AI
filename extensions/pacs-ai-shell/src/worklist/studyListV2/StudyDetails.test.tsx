import React from 'react';
import { render, screen } from '@testing-library/react';
import type { ProcessingRun } from '@pacs-ai/extension-core/src/studyProcessing/types';
import type { HeadlineLine, StudyHeadline } from '@pacs-ai/extension-core/src/studyList/headlines';
import { StudyDetails } from './StudyDetails';

const mockLanguage = { current: 'fr' };
const mockRuns = { current: [] as ProcessingRun[] };

jest.mock('react-i18next', () => ({
  useTranslation: () => {
    const language = mockLanguage.current;
    const texts = jest.requireActual(
      `@pacs-ai/extension-core/src/locales/${language === 'fr' ? 'fr' : 'en-US'}/StudyList.json`
    );
    const t = (key: string, options: Record<string, unknown> = {}) =>
      String(
        texts[key] ??
          texts[`${key}_${options.count === 1 ? 'one' : 'other'}`] ??
          options.defaultValue ??
          key
      ).replace(/\{\{(\w+)\}\}/g, (_, name) => String(options[name]));
    return { t, i18n: { language } };
  },
}));
jest.mock('@pacs-ai/extension-core/src/utils/viewerDate', () => ({
  ...jest.requireActual('@pacs-ai/extension-core/src/utils/viewerDate'),
  formatViewerDate: (date: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(mockLanguage.current, options).format(date),
}));
jest.mock('@pacs-ai/extension-inference/src/studyProcessing', () => ({
  createModelExecutionResultSelection: () => null,
  StudyProcessingAttention: () => null,
  StudyProcessingRunHistoryPanel: () => null,
  StudyReprocessAction: () => null,
  useStudyProcessing: () => ({
    getRunHistoryEntry: () => ({ history: { runs: mockRuns.current }, status: 'ready' }),
    getStudySummary: () => null,
  }),
}));
jest.mock('./StudyTable', () => ({ headlineIn: (text: { fr: string }) => text.fr }));

const YEAR = new Date().getFullYear();
/** Local times, as the page shows them. */
const run = (runNumber: number, end: [number, number] | null, trigger = 'AUTO') =>
  ({
    id: `run-${runNumber}`,
    runNumber,
    trigger,
    phase: 'TERMINAL',
    outcome: 'SUCCESS',
    completedAt: end && new Date(YEAR, end[0] - 1, end[1], 10, 12).toISOString(),
    modelExecutions: [{ id: `execution-${runNumber}`, status: 'completed' }],
  }) as unknown as ProcessingRun;
const line = (runId: string, topic = { fr: 'VG', en: 'LV' }) =>
  ({
    topic,
    text: { fr: 'FEVG ~57 %', en: 'LVEF ~57%' },
    level: 'none',
    runId,
    executionId: 'execution',
  }) as HeadlineLine;

const show = (runs: ProcessingRun[], lines: HeadlineLine[], language = 'fr') => {
  mockLanguage.current = language;
  mockRuns.current = runs;
  render(
    <StudyDetails
      studyInstanceUID="1.2.3"
      headline={{ headline: null, lines } as StudyHeadline}
      showProcessing={true}
      showRunHistory={true}
      onOpenResult={() => undefined}
      onOpenViewer={() => undefined}
      onOpenSegmentation={() => undefined}
      className=""
    />
  );
  return {
    readOn: screen.getByText(/(à confirmer|to be confirmed)/).textContent,
    newer: screen.queryByTestId('study-newer-run')?.textContent,
  };
};
const linesOf = (...runNumbers: number[]) => runNumbers.map(number => line(`run-${number}`));
const CAUTION = 'Résultats IA, à confirmer sur les images.';

test('six runs, one without a known end: the dates that are known, and that one is not', () => {
  const runs = [7, 6, 5, 4, 3].map(number => run(number, [12, number === 7 ? 28 : number]));
  // Run 1 is older than the runs that are loaded.
  expect(show(runs, linesOf(7, 6, 5, 4, 3, 1))).toEqual({
    readOn: `Résultats de 6 exécutions (du 3 au 28 déc., une sans date). ${CAUTION}`,
    newer:
      'Une exécution plus récente est terminée ; certains résultats sont du 3 déc., 10:12, d’autres sans date.',
  });
});

test('the date of an import is not given', () => {
  const runs = [
    run(3, [12, 28]),
    run(2, [12, 27], 'LEGACY_IMPORT'),
    run(1, [12, 26], 'LEGACY_IMPORT'),
  ];
  expect(show(runs, linesOf(3, 2, 1))).toEqual({
    readOn: `Résultats de 3 exécutions (28 déc., 2 sans date). ${CAUTION}`,
    newer:
      'Une exécution plus récente est terminée ; certains résultats sont d’une exécution antérieure.',
  });
});

test('no date is known: said too', () => {
  expect(show([run(3, null), run(2, null)], linesOf(3, 2)).readOn).toBe(
    `Résultats de 2 exécutions (sans date). ${CAUTION}`
  );
});

test('all dates are known: as before, and the month twice when there are two', () => {
  expect(show([run(2, [12, 3]), run(1, [11, 28])], linesOf(2, 1))).toEqual({
    readOn: `Résultats de 2 exécutions (du 28 nov. au 3 déc.). ${CAUTION}`,
    newer: 'Une exécution plus récente est terminée ; certains résultats sont du 28 nov., 10:12.',
  });
});

test('in English the month comes first, and stays', () => {
  const runs = [run(4, [12, 28]), run(3, [12, 3])];
  expect(show(runs, linesOf(4, 3, 1), 'en-US').readOn).toMatch(
    /^Results of 3 runs \(Dec 3 to Dec 28, one without a date\)\./
  );
});

test('two organs of the same name in one language: every line has its own key', () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  show(
    [run(1, [12, 28])],
    [line('run-1', { fr: 'VG', en: 'Ventricle' }), line('run-1', { fr: 'VD', en: 'Ventricle' })]
  );
  expect(screen.getByTestId('study-result-lines').children).toHaveLength(2);
  expect(error).not.toHaveBeenCalled();
  error.mockRestore();
});
