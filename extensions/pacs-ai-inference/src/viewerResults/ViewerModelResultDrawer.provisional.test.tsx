import React from 'react';
import { TextDecoder } from 'util';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { act, cleanup, render as rtlRender, screen } from '@testing-library/react';
import english from '@pacs-ai/extension-core/src/locales/en-US/AIModelButton.json';
import french from '@pacs-ai/extension-core/src/locales/fr/AIModelButton.json';
import { ViewerModelResultDrawer } from './ViewerModelResultDrawer';
import { resolveResultInput, resolveResultSeriesScope } from './viewerResultsModel';
import type { ViewerResultsRepository } from './viewerResultsRepository';
import type { ViewerModelResult } from './types';

Object.assign(globalThis, { TextDecoder: globalThis.TextDecoder ?? TextDecoder });

let mockState: Record<string, unknown>;
jest.mock('@pacs-ai/ui', () => ({
  StoreFileButton: ({ blockedBy }: { blockedBy?: string | null }) => (
    <button
      data-testid="test-store"
      data-blocked-by={blockedBy ?? ''}
    />
  ),
}));
jest.mock('../writeToStudy/useWriteToStudy', () => ({
  useWriteToStudy: () => ({
    destinations: [{ modalityId: 'STORE', aet: 'DEST' }],
    blockedBy: null,
  }),
}));
jest.mock('./ViewerModelResultFeedback', () => ({
  __esModule: true,
  default: () => <div data-testid="viewer-model-result-feedback" />,
}));
jest.mock('../studyProcessing/modelResults/ModelResultRenderer', () => ({
  ModelResultRenderer: () => <div data-testid="structured-result" />,
}));
jest.mock('../studyProcessing/useModelExecutionResultViewer', () => ({
  useModelExecutionResultViewer: () => ({
    state: mockState,
    open: jest.fn(),
    close: jest.fn(),
    retry: jest.fn(),
  }),
}));

// Invented identifiers: an exam of six XA series, all loaded in the viewer.
const STUDY = '1.2.826.0.1.3680043.8.498.999900010001';
const displaySets = Array.from({ length: 6 }, (_, index) => ({
  displaySetInstanceUID: `ds-${index}`,
  StudyInstanceUID: STUDY,
  SeriesInstanceUID: `${STUDY}.${index + 1}`,
  Modality: 'XA',
  SeriesNumber: index + 1,
  numImageFrames: 60,
  isMultiFrame: true,
  instances: [{ SOPInstanceUID: `sop-${index}`, NumberOfFrames: 60 }],
}));

const PARTIAL = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
const WHOLE = { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: 'complete_exam' };

// An automatic run: it lists no series, which reads as "all series" for a final result.
const automatic: ViewerModelResult = {
  studyInstanceUID: STUDY,
  modelName: 'DeepCORO-JEPA',
  modelVersion: '2.3.0',
  modality: 'angiogram',
  modelId: null,
  artifactModelId: null,
  containerId: null,
  runId: 'run-1',
  executionId: 'execution-1',
  studyServiceJobId: 'job-1',
  completedAt: '2026-12-25T10:00:00Z',
  trigger: 'AUTO',
  selectedViews: null,
  reportAvailable: true,
  dispatchSeriesInstanceUIDs: null,
  bestRun: true,
};

// An earlier run of the model on the exam: with it the drawer lists the runs.
const older: ViewerModelResult = {
  ...automatic,
  runId: 'run-0',
  executionId: 'execution-0',
  completedAt: '2026-12-25T09:00:00Z',
  bestRun: false,
};

const idle = { key: null, selection: null, status: 'idle', result: null, failure: null };

async function render(
  result: ViewerModelResult,
  language: 'fr' | 'en-US' = 'en-US',
  runs: ViewerModelResult[] = [result]
) {
  URL.createObjectURL = jest.fn(() => 'blob:report');
  URL.revokeObjectURL = jest.fn();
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
          seriesScope={resolveResultSeriesScope(result, displaySets as never)}
          input={resolveResultInput(result, displaySets as never)}
          runs={runs}
          repository={
            {
              // A PDF report: the one a result can be written to the study from.
              loadReport: jest.fn().mockResolvedValue({ htmlBase64: btoa('%PDF-1.7 synthetic') }),
            } as unknown as ViewerResultsRepository
          }
          onClose={jest.fn()}
          onMinimize={jest.fn()}
          onSelectView={jest.fn(() => true)}
        />
      </I18nextProvider>
    );
  });
}

const drawerText = () => screen.getByTestId('viewer-model-result-drawer').textContent ?? '';
const scope = () => screen.getByTestId('viewer-model-result-series-scope').firstChild?.textContent;

describe('a provisional result in the result drawer of the viewer', () => {
  beforeEach(() => {
    mockState = idle;
  });
  afterEach(cleanup);

  test('a final result reads as before: all series, best run, writable, with feedback', async () => {
    for (const result of [automatic, { ...automatic, examCoverage: WHOLE }]) {
      await render(result, 'en-US', [result, older]);

      expect(screen.queryByTestId('viewer-model-result-provisional-notice')).toBeNull();
      expect(screen.queryByTestId('viewer-model-result-run-provisional')).toBeNull();
      expect(scope()).toBe('Submitted: All series');
      expect(screen.getByTestId('viewer-model-result-input').textContent).toContain(
        'All XA series (6)'
      );
      expect(screen.getAllByTestId('viewer-model-result-run-best')).toHaveLength(1);
      expect(screen.getByTestId('test-store').getAttribute('data-blocked-by')).toBe('');
      expect(screen.getByTestId('viewer-model-result-feedback')).toBeTruthy();
      cleanup();
    }
  });

  test('says provisional above the report, and nowhere "All series" or "Best run"', async () => {
    const shown = { ...automatic, examCoverage: PARTIAL };
    await render(shown, 'en-US', [shown, { ...older, examCoverage: PARTIAL }]);

    const notice = screen.getByTestId('viewer-model-result-provisional-notice');
    expect(screen.getByTestId('viewer-model-result-provisional').getAttribute('role')).toBe(
      'status'
    );
    expect(screen.getByTestId('viewer-model-result-provisional').textContent).toBe(
      'Provisional — exam still arriving (4 of 6 series)'
    );
    // Above the report: before the body of the drawer.
    const report = screen.getByTestId('viewer-model-result-report');
    expect(notice.compareDocumentPosition(report) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(scope()).toBe('Submitted: 4 of 6 series');
    expect(drawerText()).not.toContain('All series');
    expect(drawerText()).not.toMatch(/All XA series/);
    // The list says "best run" of this run: it is not shown as one while provisional.
    expect(screen.queryByTestId('viewer-model-result-run-best')).toBeNull();
    expect(drawerText()).not.toContain('Best run');
    expect(screen.getAllByTestId('viewer-model-result-run-provisional')).toHaveLength(2);
  });

  test('cannot be written to the study, and takes no feedback', async () => {
    await render({ ...automatic, examCoverage: PARTIAL });

    expect(screen.getByTestId('test-store').getAttribute('data-blocked-by')).toBe('provisional');
    expect(screen.queryByTestId('viewer-model-result-feedback')).toBeNull();
  });

  test('is provisional by its stored result alone, when the list did not say it', async () => {
    mockState = {
      ...idle,
      status: 'ready',
      selection: { runId: 'run-1', executionId: 'execution-1' },
      result: { runId: 'run-1', executionId: 'execution-1', result: {}, examCoverage: PARTIAL },
    };
    // The list calls this run the best one: the stored result says it is provisional.
    await render(automatic, 'en-US', [automatic, older]);

    expect(screen.getAllByTestId('viewer-model-result-run-provisional')).toHaveLength(1);
    expect(screen.getByTestId('viewer-model-result-provisional').textContent).toBe(
      'Provisional — exam still arriving (4 of 6 series)'
    );
    expect(scope()).toBe('Submitted: 4 of 6 series');
    // The earlier run, a final one, still reads "All series": the run shown does not.
    expect(screen.getAllByTestId('viewer-model-result-run')[0].textContent).not.toContain(
      'All series'
    );
    expect(screen.queryByTestId('viewer-model-result-run-best')).toBeNull();
    expect(screen.getByTestId('test-store').getAttribute('data-blocked-by')).toBe('provisional');
    expect(screen.queryByTestId('viewer-model-result-feedback')).toBeNull();
  });

  test.each([
    ['no counts', { kind: 'partial', seriesRead: null, seriesAnnounced: null, reason: 'unknown' }],
    ['no series read', { ...PARTIAL, seriesRead: 0 }],
    ['as many read as announced', { ...PARTIAL, seriesRead: 6 }],
    [
      'a kind it does not know',
      { kind: 'complete', seriesRead: 6, seriesAnnounced: 6, reason: null },
    ],
    [
      'a coverage that is no object',
      { kind: null, seriesRead: null, seriesAnnounced: null, reason: null },
    ],
  ])(
    'with %s it is provisional without numbers, never "All series"',
    async (_name, examCoverage) => {
      await render({ ...automatic, examCoverage });

      expect(screen.getByTestId('viewer-model-result-provisional').textContent).toBe(
        'Provisional — exam still arriving'
      );
      expect(scope()).toBe('Provisional');
      expect(drawerText()).not.toContain('All series');
      expect(drawerText()).not.toMatch(/All XA series/);
      expect(screen.queryByTestId('viewer-model-result-run-best')).toBeNull();
      expect(screen.getByTestId('test-store').getAttribute('data-blocked-by')).toBe('provisional');
      expect(screen.queryByTestId('viewer-model-result-feedback')).toBeNull();
    }
  );

  test('says it in French, with the noun in the singular for one series', async () => {
    await render({ ...automatic, examCoverage: { ...PARTIAL, seriesRead: 1 } }, 'fr');
    expect(screen.getByTestId('viewer-model-result-provisional').textContent).toBe(
      'Provisoire — examen en cours de réception (1 série sur 6)'
    );
    expect(drawerText()).not.toContain('Toutes les séries');
  });

  test('a provisional run in the list of a final result is marked, and the final one keeps "best run"', async () => {
    const final = { ...automatic, examCoverage: WHOLE };
    const early = {
      ...automatic,
      runId: 'partial-exam-1',
      executionId: 'execution-early',
      bestRun: true,
      examCoverage: PARTIAL,
    };
    await render(final, 'en-US', [final, early]);

    const [finalRun, earlyRun] = screen.getAllByTestId('viewer-model-result-run');
    expect(finalRun.querySelector('[data-testid="viewer-model-result-run-best"]')).toBeTruthy();
    expect(
      finalRun.querySelector('[data-testid="viewer-model-result-run-provisional"]')
    ).toBeNull();
    expect(earlyRun.querySelector('[data-testid="viewer-model-result-run-best"]')).toBeNull();
    expect(
      earlyRun.querySelector('[data-testid="viewer-model-result-run-provisional"]')
    ).toBeTruthy();
    expect(earlyRun.textContent).not.toContain('All series');
    expect(screen.queryByTestId('viewer-model-result-provisional-notice')).toBeNull();
  });
});
