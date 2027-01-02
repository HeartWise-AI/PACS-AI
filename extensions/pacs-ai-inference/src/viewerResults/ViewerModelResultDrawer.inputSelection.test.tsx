import React from 'react';
import { TextDecoder } from 'util';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { act, cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import english from '@pacs-ai/extension-core/src/locales/en-US/AIModelButton.json';
import french from '@pacs-ai/extension-core/src/locales/fr/AIModelButton.json';
import { ViewerModelResultDrawer } from './ViewerModelResultDrawer';
import { cathEfRecord, deepRvRecord, maceRecord } from './inputSelectionFixtures';
import { resolveResultInput, resolveResultSeriesScope } from './viewerResultsModel';
import { ViewerResultsRequestError, type ViewerResultsRepository } from './viewerResultsRepository';
import type { ViewerModelResult } from './types';

Object.assign(globalThis, { TextDecoder: globalThis.TextDecoder ?? TextDecoder });

const mockOpen = jest.fn();
let mockState: Record<string, unknown>;
jest.mock('@pacs-ai/ui', () => ({ StoreFileButton: () => null }));
jest.mock('../writeToStudy/useWriteToStudy', () => ({ useWriteToStudy: () => ({}) }));
jest.mock('./ViewerModelResultFeedback', () => ({ __esModule: true, default: () => null }));
jest.mock('../studyProcessing/modelResults/ModelResultRenderer', () => ({
  ModelResultRenderer: () => <div data-testid="structured-result" />,
}));
jest.mock('../studyProcessing/useModelExecutionResultViewer', () => ({
  useModelExecutionResultViewer: () => ({
    state: mockState,
    open: mockOpen,
    close: jest.fn(),
    retry: jest.fn(),
  }),
}));

const uids = Array.from({ length: 9 }, (_, index) => `1.2.3.${index + 1}`);
const displaySets = uids.map((SeriesInstanceUID, index) => ({
  displaySetInstanceUID: `ds-${index}`,
  StudyInstanceUID: '1.2.3',
  SeriesInstanceUID,
  Modality: 'XA',
  SeriesNumber: index + 1,
  numImageFrames: 60,
  isMultiFrame: true,
  instances: [
    {
      SOPInstanceUID: `sop-${index}`,
      NumberOfFrames: 60,
      StudyDate: '20240506',
      AcquisitionDate: '20240506',
      AcquisitionTime: `100${index}00`,
    },
  ],
}));

const run: ViewerModelResult = {
  studyInstanceUID: '1.2.3',
  modelName: 'CathEF-CLIP',
  modelVersion: '1.0.7',
  modality: 'angiogram',
  modelId: null,
  artifactModelId: null,
  containerId: null,
  runId: 'run-1',
  executionId: 'execution-1',
  studyServiceJobId: 'job-1',
  completedAt: '2026-12-25T10:00:00Z',
  trigger: 'VIEWER_REQUEST',
  selectedViews: null,
  reportAvailable: true,
  dispatchSeriesInstanceUIDs: uids,
};

const idle = { key: null, selection: null, status: 'idle', result: null, failure: null };
const stored = (result: unknown, executionId = 'execution-1') => ({
  ...idle,
  status: 'ready',
  selection: { runId: 'run-1', executionId },
  result: { result },
});

const onSelectView = jest.fn(() => true);

async function render(
  language: 'fr' | 'en-US',
  result: ViewerModelResult = run,
  repo: Partial<ViewerResultsRepository> = {},
  loaded: unknown[] = displaySets
) {
  // The dates are in the language of the viewer's own instance.
  i18next.language = language;
  const i18n = i18next.createInstance();
  await i18n.init({
    lng: language,
    fallbackLng: 'en-US',
    keySeparator: false,
    interpolation: { escapeValue: false },
    resources: { fr: { AIModelButton: french }, 'en-US': { AIModelButton: english } },
  });
  await act(async () => {
    rtlRender(
      <I18nextProvider i18n={i18n as never}>
        <ViewerModelResultDrawer
          result={result}
          seriesScope={resolveResultSeriesScope(result, loaded as never)}
          input={resolveResultInput(result, loaded as never)}
          runs={[result, { ...result, executionId: 'execution-0', runId: 'run-0' }]}
          repository={
            {
              loadReport: jest.fn().mockResolvedValue({ htmlBase64: btoa('<p>x</p>') }),
              ...repo,
            } as ViewerResultsRepository
          }
          onClose={jest.fn()}
          onMinimize={jest.fn()}
          onSelectView={onSelectView}
        />
      </I18nextProvider>
    );
  });
}

const inputLine = () => screen.getByTestId('viewer-model-result-input').textContent;
const scope = () => screen.getByTestId('viewer-model-result-series-scope').firstChild?.textContent;
const viewsSection = () => screen.getByTestId('viewer-model-result-selected-views').textContent;

describe('which series the drawer says were sent to the model', () => {
  beforeEach(() => {
    mockState = idle;
    mockOpen.mockReset();
    onSelectView.mockClear();
  });
  afterEach(cleanup);

  test('loads the stored result next to the report, as the record is only there', async () => {
    await render('en-US');
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(mockOpen).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'run-1', executionId: 'execution-1' })
    );
    expect(screen.queryByTestId('structured-result')).toBeNull();
  });

  test('4 of 9: over the limit and another view (French)', async () => {
    mockState = stored({ qc: cathEfRecord });
    await render('fr');
    expect(inputLine()).toBe(
      'Envoyé au modèle : 4 séries sur 9 (limite du modèle : 4 ; les plus précoces sont conservées ; ' +
        '2 écartées : vue non utilisée par le modèle) · Séries 1, 2, 4, 6 · Examen du 6 mai 2024 · ' +
        'Acquis 10:00–10:05'
    );
    expect(scope()).toBe('4 sur 9 séries');
    expect(viewsSection()).toContain('Séries utilisées (4)');
    expect(viewsSection()).toContain('Série 4 · Left Coronary');
    expect(viewsSection()).not.toContain('non enregistrées');
  });

  test('4 of 9: over the limit and another view (English)', async () => {
    mockState = stored({ qc: cathEfRecord });
    await render('en-US');
    expect(inputLine()).toBe(
      'Sent to model: 4 of 9 series (model limit: 4; the earliest are kept; ' +
        '2 left out: view not used by the model) · Series 1, 2, 4, 6 · Study May 6, 2024 · ' +
        'Acquired 10:00 AM–10:05 AM'
    );
    expect(scope()).toBe('4 of 9 series');
    expect(screen.getByTestId('viewer-model-result-series-list').textContent).not.toContain('9');
  });

  test('6 of 9: over the limit only', async () => {
    mockState = stored({ qc: deepRvRecord });
    await render('fr', { ...run, modelName: 'DeepRV-CLIP' });
    expect(inputLine()).toContain(
      'Envoyé au modèle : 6 séries sur 9 (limite du modèle : 6 ; les plus précoces sont conservées) · ' +
        'Séries 1, 2, 3, 4, 5, 6 ·'
    );
  });

  test.each([
    ['fr', 'limite du modèle : 3 ; les plus précoces de chaque artère sont conservées'],
    ['en-US', 'model limit: 3; the earliest of each artery are kept'],
  ])('a number of series of each artery (%s)', async (language, sentence) => {
    mockState = stored({ qc: maceRecord });
    await render(language, { ...run, modelName: 'DeepCORO-MACE' });
    expect(inputLine()).toContain(sentence);
  });

  test('a single series kept is singular in French', async () => {
    mockState = stored({
      qc: {
        ...cathEfRecord,
        policy: { maxSeries: 1 },
        passed: 1,
        excluded: 8,
        series: cathEfRecord.series.map((series, index) => ({
          ...series,
          passed: index === 0,
          failedChecks: index === 0 ? undefined : ['maxSeries'],
        })),
      },
    });
    await render('fr');
    expect(inputLine()).toContain(
      'Envoyé au modèle : 1 série sur 9 (limite du modèle : 1 ; la plus précoce est conservée) · Série 1 ·'
    );
  });

  test('a series used opens its clip', async () => {
    mockState = stored({ qc: cathEfRecord });
    await render('en-US');
    fireEvent.click(screen.getAllByTestId('viewer-model-result-used-series')[2]);
    expect(onSelectView).toHaveBeenCalledWith(
      expect.objectContaining({ seriesInstanceUID: uids[3], sopInstanceUID: null })
    );
  });

  test('says all were sent when the record says so', async () => {
    const series = cathEfRecord.series.slice(0, 2);
    mockState = stored({ qc: { ...cathEfRecord, evaluated: 2, passed: 2, excluded: 0, series } });
    await render('en-US', { ...run, dispatchSeriesInstanceUIDs: uids.slice(0, 2) });
    expect(inputLine()).toContain('Sent to model: 2 series: 1, 2 ·');
    // 2 of the 9 series of the exam were picked, and both were used.
    expect(scope()).toBe('2 of 9 series');
  });

  test('describes the series from the record when none is loaded', async () => {
    mockState = stored({ qc: cathEfRecord });
    await render('en-US', run, {}, []);
    expect(inputLine()).toContain('Sent to model: 4 of 9 series');
    expect(inputLine()).toContain('Series 1, 2, 4, 6');
    expect(
      screen
        .getAllByTestId('viewer-model-result-used-series')
        .every(chip => chip.tagName === 'SPAN')
    ).toBe(true);
  });

  test.each([
    [
      'fr',
      'Soumis pour l’exécution : 9 séries : ',
      'Séries utilisées non enregistrées',
      'Soumis : Toutes les séries',
    ],
    [
      'en-US',
      'Submitted for the run: 9 series: ',
      'Series used not recorded',
      'Submitted: All series',
    ],
  ] as const)(
    'claims nothing when the result has no record (%s)',
    async (lang, start, end, pill) => {
      mockState = stored({ ejection_fraction: 50 });
      await render(lang);
      expect(inputLine()!.startsWith(start)).toBe(true);
      expect(inputLine()!.endsWith(` · ${end}`)).toBe(true);
      expect(inputLine()).not.toMatch(/Sent to model|Envoyé au modèle/);
      expect(scope()).toBe(pill);
    }
  );

  test('claims nothing while the result loads, nor from another run', async () => {
    mockState = { ...idle, status: 'loading' };
    await render('en-US');
    expect(inputLine()).toMatch(/^Submitted for the run: 9 series/);
    expect(inputLine()).not.toContain('not recorded');
    cleanup();
    mockState = stored({ qc: cathEfRecord }, 'execution-0');
    await render('en-US');
    expect(inputLine()).toMatch(/^Submitted for the run: 9 series/);
  });

  test('does not call a result it could not load "not recorded"', async () => {
    mockState = { ...idle, status: 'error', failure: { kind: 'service_unavailable' } };
    await render('fr');
    expect(inputLine()).toContain('Séries utilisées : chargement impossible');
    expect(inputLine()).not.toContain('non enregistrées');
  });

  test('a run given one series has used it', async () => {
    mockState = stored({ ejection_fraction: 50 });
    await render('fr', { ...run, dispatchSeriesInstanceUIDs: [uids[4]] });
    expect(inputLine()).toBe(
      'Envoyé au modèle : Série 5 · Examen du 6 mai 2024 · Acquis 6 mai 2024, 10:04'
    );
  });

  test('an automatic run, which lists no series, is described from its record', async () => {
    mockState = stored({ qc: cathEfRecord });
    await render('en-US', { ...run, trigger: 'AUTO', dispatchSeriesInstanceUIDs: null });
    expect(inputLine()).toContain('Sent to model: 4 of 9 series');
    expect(scope()).toBe('4 of 9 series');
  });

  // An automatic run made when the exam had 4 series; it now has 9.
  const fourOfFour = {
    ...cathEfRecord,
    evaluated: 4,
    passed: 4,
    excluded: 0,
    series: [0, 1, 2, 3].map(index => ({
      ...cathEfRecord.series[0],
      index,
      seriesNumber: String(index + 1),
    })),
  };

  test('an automatic run of an exam that grew does not read as all series', async () => {
    mockState = stored({ qc: fourOfFour });
    await render('en-US', { ...run, trigger: 'AUTO', dispatchSeriesInstanceUIDs: null });
    expect(inputLine()).toContain('Sent to model: 4 series: 1, 2, 3, 4');
    expect(scope()).toBe('4 of 9 series');
    cleanup();
    await render(
      'en-US',
      { ...run, trigger: 'AUTO', dispatchSeriesInstanceUIDs: null },
      {},
      displaySets.slice(0, 4)
    );
    expect(scope()).toBe('All series');
  });

  test('a record that contradicts itself is not a record', async () => {
    mockState = stored({ qc: { ...fourOfFour, evaluated: 9, excluded: 5 } });
    await render('fr', { ...run, trigger: 'AUTO', dispatchSeriesInstanceUIDs: null });
    expect(inputLine()).not.toContain('Envoyé au modèle');
    expect(inputLine()).toContain('Séries utilisées non enregistrées');
    expect(scope()).toBe('Soumis : Toutes les séries');
  });

  test('says that no series was sent', async () => {
    const series = [{ ...cathEfRecord.series[2], index: 0, seriesNumber: '5' }];
    mockState = stored({ qc: { ...cathEfRecord, evaluated: 1, passed: 0, excluded: 1, series } });
    await render('fr', { ...run, dispatchSeriesInstanceUIDs: [uids[4]] });
    expect(inputLine()).toBe(
      'Envoyé au modèle : 0 série sur 1 (1 écartée : vue non utilisée par le modèle) · Examen du 6 mai 2024'
    );
    expect(viewsSection()).toBe('Séries utilisées (0)');
  });

  test('one series without a number that is not loaded is still counted', async () => {
    const series = [{ ...cathEfRecord.series[0], seriesNumber: undefined }];
    mockState = stored({ qc: { ...cathEfRecord, evaluated: 1, passed: 1, excluded: 0, series } });
    await render('en-US', { ...run, dispatchSeriesInstanceUIDs: ['1.2.3.99'] });
    expect(inputLine()).toContain('Sent to model: 1 series');
  });

  test('a clip count does not tell which series were used', async () => {
    mockState = stored({ ejection_fraction: 50 });
    await render('en-US', { ...run, eligibleVideoCount: 4, inputVideoCount: 5 });
    expect(inputLine()).toMatch(/^Submitted for the run: 9 series.*Series used not recorded$/);
    expect(scope()).toBe('Submitted: All series');
    expect(screen.getAllByTestId('viewer-model-result-run')[0].textContent).toContain(
      'Submitted: 9 series · Videos used: 4 of 5'
    );
  });

  test('a model that selected no view says so, whatever passed the input check', async () => {
    mockState = stored({ qc: cathEfRecord });
    await render('en-US', { ...run, selectedViews: [] });
    expect(viewsSection()).toBe('Selected views (0)');
    expect(inputLine()).toMatch(/^Submitted for the run: 9 series/);
    expect(inputLine()).not.toContain('not recorded');
    expect(scope()).toBe('Submitted: All series');
  });

  test.each(['error', 'ready'])(
    'shows nothing of the run before when its result is %s',
    async status => {
      mockState = {
        ...stored({ qc: cathEfRecord }, 'execution-0'),
        status,
        failure: status === 'error' ? { kind: 'service_unavailable', retryable: true } : null,
      };
      await render('en-US', { ...run, reportAvailable: false });
      expect(inputLine()).not.toMatch(/could not be loaded|not recorded|Sent to model/);
      expect(screen.queryByTestId('structured-result')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByTestId('viewer-model-result-loading')).toBeTruthy();
    }
  );

  test('a job without an api-pacs run reads its record from the job result', async () => {
    const loadJobResult = jest.fn().mockResolvedValue({ result: { qc: cathEfRecord } });
    await render('en-US', { ...run, runId: null, executionId: null }, { loadJobResult });
    expect(loadJobResult).toHaveBeenCalledTimes(1);
    expect(inputLine()).toContain('Sent to model: 4 of 9 series');
    // The report is shown; the stored result is only read for its record.
    expect(screen.queryByTestId('viewer-model-result-job-result')).toBeNull();
  });

  test.each([
    ['fr', '2 écartées : vue non déterminée'],
    ['en-US', '2 left out: view not determined'],
  ] as const)('says that a view was not determined (%s)', async (lang, reason) => {
    const series = cathEfRecord.series.map(item =>
      item.viewLabel === 'Right Coronary' ? { ...item, viewLabel: undefined } : item
    );
    mockState = stored({ qc: { ...cathEfRecord, series } });
    await render(lang);
    expect(inputLine()).toContain(reason);
  });

  test('the line and the scope give the same total when not every series was submitted', async () => {
    mockState = stored({ qc: cathEfRecord });
    const tenth = {
      ...displaySets[8],
      displaySetInstanceUID: 'ds-9',
      SeriesInstanceUID: '1.2.3.10',
      SeriesNumber: 10,
    };
    await render('en-US', run, {}, [...displaySets, tenth]);
    expect(inputLine()).toContain('4 of 9 series');
    expect(scope()).toBe('4 of 9 series');
  });

  test('an automatic run of an exam with one series is not in doubt', async () => {
    mockState = stored({ ejection_fraction: 50 });
    await render(
      'en-US',
      { ...run, trigger: 'AUTO', dispatchSeriesInstanceUIDs: null },
      {},
      displaySets.slice(0, 1)
    );
    expect(inputLine()).toBe(
      'Eligible in viewer: All XA series (1) · Study May 6, 2024 · Acquired May 6, 2024, 10:00 AM'
    );
    expect(scope()).toBe('All series');
  });

  describe('a stored result that failed to load at first', () => {
    const jobRun = { ...run, runId: null, executionId: null };
    const failed = () => new ViewerResultsRequestError('no', 500);
    const noReport = () => new ViewerResultsRequestError('no', 422, 'REPORT_RENDER_FAILED');
    const retry = () =>
      act(async () => {
        fireEvent.click(screen.getByTestId('viewer-model-result-report-retry'));
      });

    test('is asked for again when the report fails too', async () => {
      let failReport: (error: Error) => void = () => undefined;
      const loadReport = jest.fn(
        () => new Promise<never>((_resolve, reject) => (failReport = reject))
      );
      const loadJobResult = jest
        .fn()
        .mockRejectedValueOnce(failed())
        .mockResolvedValue({ result: { qc: cathEfRecord } });
      await render('en-US', jobRun, { loadReport, loadJobResult });
      expect(loadJobResult).toHaveBeenCalledTimes(1);
      expect(inputLine()).toContain('Series used could not be loaded');

      await act(async () => failReport(noReport()));
      expect(loadJobResult).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('viewer-model-result-job-result')).toBeTruthy();
      expect(inputLine()).toContain('Sent to model: 4 of 9 series');
    });

    test('is asked for again by Retry, and not once it is loaded', async () => {
      const loadReport = jest.fn().mockRejectedValue(noReport());
      const loadJobResult = jest.fn().mockRejectedValue(failed());
      await render('en-US', jobRun, { loadReport, loadJobResult });
      expect(screen.queryByTestId('viewer-model-result-job-result')).toBeNull();
      const failures = loadJobResult.mock.calls.length;

      loadJobResult.mockResolvedValue({ result: { qc: cathEfRecord } });
      await retry();
      expect(screen.getByTestId('viewer-model-result-job-result')).toBeTruthy();
      expect(loadReport).toHaveBeenCalledTimes(2);
      // Retry, not the report that fails again after it.
      expect(loadJobResult).toHaveBeenCalledTimes(failures + 1);
    });

    test('is asked for once when it loads', async () => {
      const loadReport = jest.fn().mockRejectedValue(noReport());
      const loadJobResult = jest.fn().mockResolvedValue({ result: { qc: cathEfRecord } });
      await render('en-US', jobRun, { loadReport, loadJobResult });
      expect(screen.getByTestId('viewer-model-result-job-result')).toBeTruthy();
      expect(loadJobResult).toHaveBeenCalledTimes(1);
    });

    test.each([
      ['error', 2],
      ['ready', 1],
    ])('of a run with an execution (%s) is opened %i time(s)', async (status, times) => {
      mockState = {
        ...stored({ qc: cathEfRecord }),
        status,
        failure: status === 'error' ? { kind: 'service_unavailable' } : null,
      };
      let failReport: (error: Error) => void = () => undefined;
      const loadReport = jest.fn(
        () => new Promise<never>((_resolve, reject) => (failReport = reject))
      );
      await render('en-US', run, { loadReport });
      expect(mockOpen).toHaveBeenCalledTimes(1);
      await act(async () => failReport(noReport()));
      expect(mockOpen).toHaveBeenCalledTimes(times);
    });
  });

  test('the run list says what was used by the run shown, and submitted to the others', async () => {
    mockState = stored({ qc: cathEfRecord });
    await render('fr');
    expect(screen.getAllByTestId('viewer-model-result-run')[0].textContent).toContain(
      ' · 4 série(s)'
    );
    expect(screen.getAllByTestId('viewer-model-result-run')[1].textContent).toContain(
      'Soumis : 9 série(s)'
    );
  });
});
