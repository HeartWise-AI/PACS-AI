import React from 'react';
import type { ExamCoverage } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  storedDeepCoroSyntaxV604,
  storedDeepCoroSyntaxV620,
} from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/deepCoroSyntaxFixtures';
import { storedJepa } from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/coronaryReadingFixtures';
import { AiPredictionsPage, type AiPredictionsDependencies } from './AiPredictions';
import { CompareDialog, RawDataDialog } from './PredictionDialogs';
import type { PredictionsRepository } from './predictionsRepository';
import { exam, model, NOW } from './testSupport';
import { ACTIVE_REFRESH_MS } from './usePredictionsPage';
import type { PredictionExecution, PredictionsPage } from './types';
import type { PredictionStudyResolver } from './studyLabels';
import { createExamRetriever, ExamRetrievalError, type ExamRetriever } from './examRetrieval';
import {
  arrivedJob,
  expectNoIdentifiers,
  PARTIAL_EN,
  REFUSED_EN,
  refusedJob,
  STATUS_DETAIL_EN,
  CONNECTION_DETAIL_EN,
  consoleText,
  UNREACHABLE_EN,
  unreachableJob,
  TIMED_OUT_EN,
  UNKNOWN_EN,
} from '@pacs-ai/extension-inference/src/studyRefresh/pacsRetrieveFailure.testSupport';

// The namespace each component asks for is the one its keys are read from:
// a key asked in the wrong namespace shows as the key, and a test fails.
jest.mock('react-i18next', () => ({
  useTranslation: (namespace?: unknown) => ({
    t: jest.requireActual('./testSupport').translateIn(namespace ?? 'AiPredictions'),
  }),
}));

jest.mock('../../components/TopNavigation', () => ({
  __esModule: true,
  default: () => null,
}));

const STUDY = '1.2.826.0.1.3680043.10.1';

function page(overrides: Partial<PredictionsPage> = {}): PredictionsPage {
  return {
    view: 'mine',
    exams: [
      exam({
        models: [
          model({ earlierRuns: 1 }),
          model({
            modelName: 'CathEF-CLIP',
            state: 'waiting',
            cancellable: true,
            runId: 'run-2',
            completedAt: null,
          }),
          model({
            modelName: 'DeepRV-CLIP',
            state: 'failed',
            errorMessage: 'CUDA out of memory in /app/synthetic.py',
            completedAt: null,
          }),
        ],
      }),
    ],
    limit: 25,
    offset: 0,
    total: 1,
    hasMore: false,
    canViewAll: false,
    ...overrides,
  };
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function notStoredResolver(): PredictionStudyResolver {
  return {
    clear: jest.fn(),
    peek: jest.fn(() => null),
    resolve: jest.fn(async () => null),
    isNotStored: jest.fn(() => true),
  };
}

function fakeRetriever(overrides: Partial<ExamRetriever> = {}): jest.Mocked<ExamRetriever> {
  return {
    source: jest.fn(async () => 'PACS1'),
    retrieve: jest.fn(async () => true),
    ...overrides,
  } as jest.Mocked<ExamRetriever>;
}

function resolver(): PredictionStudyResolver {
  const metadata = {
    studyInstanceUID: STUDY,
    patientName: 'SYNTHETIC^PATIENT',
    patientId: 'SYN-MRN-1',
    accessionNumber: 'SYN-ACC-1',
    modalitiesInStudy: 'XA',
    studyDescription: 'Synthetic angiography',
  };
  return {
    clear: jest.fn(),
    peek: jest.fn(() => null),
    resolve: jest.fn(async () => metadata),
  };
}

const JEPA_LATEST = storedJepa('calcified, thrombus');
const JEPA_EARLIER = storedJepa('unflagged 50% mid LAD');

function setup(overrides: Partial<AiPredictionsDependencies> = {}, role = 'USER') {
  const repository: jest.Mocked<PredictionsRepository> = {
    listPredictions: jest.fn(async params =>
      page({ view: params.view as PredictionsPage['view'] })
    ),
    loadModelHistory: jest.fn(async () => ({
      studyInstanceUID: STUDY,
      modelName: 'DeepCORO-JEPA',
      hasMore: false,
      executions: [
        model({ earlierRuns: 1 }),
        model({
          executionId: 'execution-earlier',
          runId: 'run-0',
          completedAt: '2026-11-15T09:05:00Z',
        }),
      ],
    })),
    exportCSV: jest.fn(async () => ({
      text:
        '﻿Run time,Study Instance UID,Accession number,MRN,Patient name,Modality,Model,Model version,Trigger,Launched by,Status,Duration (s),Key result,Failure or skip reason,Run ID,Execution ID\r\n' +
        `2026-11-16T09:00:00Z,${STUDY},SYN-ACC-1,SYN-MRN-1,,XA,DeepCORO-JEPA,2.1.0,Automatic,Automatic,completed,240.0,,,run-1,execution-DeepCORO-JEPA\r\n` +
        `2026-11-16T09:00:00Z,${STUDY},SYN-ACC-1,SYN-MRN-1,,XA,DeepCORO-SYNTAX,6.2.0,Automatic,Automatic,completed,240.0,,,run-1,execution-DeepCORO-SYNTAX\r\n`,
      fileName: 'ai-predictions-20261116-100000.csv',
      truncated: false,
    })),
  };
  const resultClient = {
    loadExecutionResult: jest.fn(
      async ({ runId, executionId }: { runId: string; executionId: string }) => ({
        runId,
        executionId,
        studyInstanceUID: STUDY,
        modelName: 'DeepCORO-JEPA',
        modelVersion: '2.1.0',
        status: 'completed' as const,
        completedAt: '2026-11-16T09:05:00Z',
        result: executionId === 'execution-earlier' ? JEPA_EARLIER : JEPA_LATEST,
      })
    ),
  };
  const dependencies: AiPredictionsDependencies = {
    repository,
    resolver: resolver(),
    resultClient,
    loadCurrentUser: async () => ({ id: 'user-a', role }),
    loadAvailableModels: async () => [{ modelName: 'DeepRV-CLIP', containerId: 'container-rv' }],
    loadUsers: async () => [{ id: 'user-b', name: 'Dr Synthetic' }],
    cancelRun: jest.fn(async () => undefined),
    runModel: jest.fn(async () => undefined),
    saveFile: jest.fn(),
    retriever: fakeRetriever(),
    loadUploads: async () => [],
    reupload: jest.fn(async () => ({ stored: 1, failed: 0 })),
    now: () => NOW,
    ...overrides,
  };
  render(
    <MemoryRouter initialEntries={['/ai-predictions']}>
      <AiPredictionsPage {...dependencies} />
      <LocationProbe />
    </MemoryRouter>
  );
  return { repository, dependencies, resultClient };
}

describe('AI Predictions page', () => {
  test('a user sees My runs and Automatic runs; switching view queries the server', async () => {
    const { repository } = setup();
    await screen.findByText('SYNTHETIC PATIENT');
    expect(repository.listPredictions).toHaveBeenLastCalledWith(
      expect.objectContaining({ view: 'mine', limit: '25', offset: '0' })
    );
    const group = screen.getByRole('group', { name: 'Whose runs' });
    expect(
      within(group)
        .getAllByRole('button')
        .map(button => button.textContent)
    ).toEqual(['My runs', 'Automatic runs']);
    expect(
      within(group).getByRole('button', { name: 'My runs' }).getAttribute('aria-pressed')
    ).toBe('true');

    fireEvent.click(within(group).getByRole('button', { name: 'Automatic runs' }));
    await waitFor(() =>
      expect(repository.listPredictions).toHaveBeenLastCalledWith(
        expect.objectContaining({ view: 'automatic' })
      )
    );
    expect(screen.queryByLabelText('Launched by')).toBeNull();
  });

  test('an administrator also gets All runs and the Launched by filter', async () => {
    const { repository } = setup({}, 'ADMIN');
    await screen.findByText('SYNTHETIC PATIENT');
    fireEvent.click(screen.getByRole('button', { name: /All runs/ }));
    const launchedBy = await screen.findByLabelText('Launched by');
    await screen.findByRole('option', { name: 'Dr Synthetic' });
    fireEvent.change(launchedBy, { target: { value: 'user:user-b' } });
    await waitFor(() =>
      expect(repository.listPredictions).toHaveBeenLastCalledWith(
        expect.objectContaining({ view: 'all', launchedBy: 'user:user-b' })
      )
    );
  });

  test('filters become query parameters and return to the first page', async () => {
    const { repository } = setup();
    await screen.findByText('SYNTHETIC PATIENT');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'attention' } });
    fireEvent.change(screen.getByLabelText('Modality'), { target: { value: 'US' } });
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: 'any' } });
    const search = screen.getByLabelText('Patient, MRN or accession');
    fireEvent.change(search, { target: { value: 'SYN-ACC' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() =>
      expect(repository.listPredictions).toHaveBeenLastCalledWith({
        view: 'mine',
        status: 'attention',
        modality: 'US',
        q: 'SYN-ACC',
        limit: '25',
        offset: '0',
      })
    );
  });

  test('rows show the patient, one chip per model and the counts', async () => {
    setup();
    const row = (await screen.findByText('SYNTHETIC PATIENT')).closest('tr') as HTMLElement;
    expect(within(row).getByText('MRN SYN-MRN-1 · XA · Synthetic angiography')).toBeTruthy();
    const chips = within(row).getAllByTestId('ai-predictions-chip');
    expect(chips.map(chip => chip.getAttribute('data-state'))).toEqual([
      'completed',
      'waiting',
      'failed',
    ]);
    expect(chips.map(chip => chip.textContent)).toEqual([
      'JEPA ✓DeepCORO-JEPA: Completed',
      'CathEF waitingCathEF-CLIP: Waiting',
      'DeepRV failedDeepRV-CLIP: Failed',
    ]);
    expect(within(row).getByText('1 completed · 1 waiting · 1 failed')).toBeTruthy();
    expect(within(row).getByText('in progress')).toBeTruthy();
    expect(within(row).getByText('Automatic')).toBeTruthy();
    expect(within(row).getByRole('link', { name: 'Open exam' }).getAttribute('href')).toBe(
      `/open-study?StudyInstanceUIDs=${encodeURIComponent(STUDY)}`
    );
  });

  test('expanding an exam lists its models with key result, Why, Cancel and Run again', async () => {
    const { dependencies } = setup();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Expand exam of SYNTHETIC PATIENT' })
    );
    const jepa = screen.getByTestId('ai-predictions-model-DeepCORO-JEPA');
    await waitFor(() =>
      expect(within(jepa).getByTestId('ai-predictions-key-result').textContent).toBe(
        'LAD: prox LAD severe ~80% (calcified, thrombus)'
      )
    );
    expect(within(jepa).getByRole('button', { name: 'Result' })).toBeTruthy();
    expect(within(jepa).getByRole('button', { name: 'Raw data' })).toBeTruthy();

    const cathEF = screen.getByTestId('ai-predictions-model-CathEF-CLIP');
    expect(within(cathEF).getByTestId('ai-predictions-key-result').textContent).toBe(
      'Exam still receiving images'
    );
    fireEvent.click(within(cathEF).getByRole('button', { name: 'Cancel' }));
    expect(
      within(cathEF).getByText(
        'This cancels every model of this run that has not started: CathEF-CLIP.'
      )
    ).toBeTruthy();
    fireEvent.click(within(cathEF).getByRole('button', { name: 'Cancel these models' }));
    await waitFor(() => expect(dependencies.cancelRun).toHaveBeenCalledWith('run-2'));

    const deepRV = screen.getByTestId('ai-predictions-model-DeepRV-CLIP');
    const why = within(deepRV).getByRole('button', { name: 'Why' });
    expect(why.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(why);
    expect(within(deepRV).getByText('The model ran out of memory', { selector: 'p' })).toBeTruthy();
    fireEvent.click(within(deepRV).getByRole('button', { name: 'Run again' }));
    await waitFor(() => expect(dependencies.runModel).toHaveBeenCalledWith(STUDY, 'container-rv'));
    await screen.findByText('A new run was started.');
  });

  test.each([
    // The sentences of the namespace AIModelButton, as the user reads them:
    // one per cause, and a retrieval from the PACS only when one is moving.
    [
      'STUDY_STILL_BEING_RETRIEVED',
      'The study is still being retrieved from the PACS. Try again in a moment.',
    ],
    ['STUDY_NOT_AVAILABLE_LOCALLY', "Study isn't available on this PACS-AI server."],
    ['STUDY_STILL_BEING_UPLOADED', 'The study is still being uploaded. Try again in a moment.'],
    [
      'STUDY_NOT_COMPLETE_LOCALLY',
      'The study or the selected series are not completely stored on this PACS-AI server. Try again in a moment.',
    ],
    [
      'STUDY_CANNOT_BE_VERIFIED',
      'The study could not be checked against the PACS. Try again in a moment.',
    ],
    ['toString', 'The model could not be started.'],
    [undefined, 'The model could not be started.'],
  ])('Run again refused with %p says why', async (errorCode, shown) => {
    const { dependencies } = setup();
    (dependencies.runModel as jest.Mock).mockRejectedValue(
      Object.assign(new Error('The exam is still being retrieved. Try again in a moment.'), {
        status: 409,
        errorCode,
      })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Expand exam of SYNTHETIC PATIENT' })
    );
    const deepRV = screen.getByTestId('ai-predictions-model-DeepRV-CLIP');
    fireEvent.click(within(deepRV).getByRole('button', { name: 'Run again' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(shown);
  });

  test.each([
    // The sentences of the namespace AIModelButton, with the numbers of the refusal.
    [
      { needed: 4, stored: 3 },
      'The exam is not fully stored yet. Complete series stored: 3; needed by this model: 4. Try again in a moment.',
    ],
    [{ needed: 4, stored: 4 }, 'not completely stored on this PACS-AI server'],
    [undefined, 'not completely stored on this PACS-AI server'],
  ])('Run again refused for want of stored series (%p) says so', async (details, shown) => {
    const { dependencies } = setup();
    (dependencies.runModel as jest.Mock).mockRejectedValue(
      Object.assign(new Error('The exam is not complete.'), {
        status: 409,
        errorCode: 'NOT_ENOUGH_SERIES_STORED',
        details,
      })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Expand exam of SYNTHETIC PATIENT' })
    );
    const deepRV = screen.getByTestId('ai-predictions-model-DeepRV-CLIP');
    fireEvent.click(within(deepRV).getByRole('button', { name: 'Run again' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(shown);
  });

  test('a long model name wraps in its column and is complete in the tooltip', async () => {
    const modelName = 'DeepCoro_CLIP_generic';
    setup({
      repository: {
        listPredictions: jest.fn(async () =>
          page({ exams: [exam({ models: [model({ modelName })] })] })
        ),
        loadModelHistory: jest.fn(),
        exportCSV: jest.fn(),
      },
    });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Expand exam of SYNTHETIC PATIENT' })
    );
    const name = screen.getByTitle(modelName);
    expect(name.textContent).toBe(modelName);
    expect(name.className).toContain('break-words');
    expect(name.querySelectorAll('wbr')).toHaveLength(2);
  });

  test.each([
    [403, 'You are not allowed to cancel this analysis.'],
    [409, 'This analysis can no longer be cancelled.'],
    [503, 'The models could not be cancelled.'],
  ])('a cancellation refused with %s says: %s', async (status, message) => {
    setup({ cancelRun: jest.fn(() => Promise.reject(Object.assign(new Error('x'), { status }))) });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Expand exam of SYNTHETIC PATIENT' })
    );
    const cathEF = screen.getByTestId('ai-predictions-model-CathEF-CLIP');
    fireEvent.click(within(cathEF).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(cathEF).getByRole('button', { name: 'Cancel these models' }));
    expect((await within(cathEF).findByRole('alert')).textContent).toBe(message);
  });

  test('the raw data of an earlier result has no flag of the model', async () => {
    const loadResult = async () => ({ line: 'D1 ~20% (flagged by the model, to verify)' });
    render(
      <RawDataDialog
        execution={{ modelName: 'DeepCORO-JEPA' } as PredictionExecution}
        loadResult={loadResult}
        onClose={jest.fn()}
      />
    );
    expect(await screen.findByText(/"line": "D1 ~20%"/)).toBeTruthy();
  });

  test('earlier runs fold out and compare with the latest', async () => {
    const { repository } = setup();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Expand exam of SYNTHETIC PATIENT' })
    );
    const jepa = screen.getByTestId('ai-predictions-model-DeepCORO-JEPA');
    const toggle = within(jepa).getByRole('button', { name: /1 earlier run/ });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const list = await within(jepa).findByRole('list', { name: 'Earlier runs of DeepCORO-JEPA' });
    expect(repository.loadModelHistory).toHaveBeenCalledWith(STUDY, 'DeepCORO-JEPA');
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    await within(jepa).findByText('Differs from the previous run');

    fireEvent.click(within(list).getByRole('button', { name: 'Compare with latest' }));
    const dialog = await screen.findByRole('dialog', { name: 'Compare with latest' });
    // Nested results: two raw JSON panes.
    await within(dialog).findByRole('region', { name: 'Latest run' });
    expect(within(dialog).getByRole('region', { name: 'Earlier run' }).textContent).toContain(
      '"display_pct": 50'
    );
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test.each([
    [storedDeepCoroSyntaxV604(22.9, 'Low (1-22)', 1), null],
    [
      storedDeepCoroSyntaxV604(12, 'Low (1-22)', 1),
      'The screening call changed since the previous run',
    ],
  ])('a DeepCORO-SYNTAX 6.2.0 run is compared with 6.0.6 by its call %#', async (stored, note) => {
    const syntax = { modelName: 'DeepCORO-SYNTAX', modelVersion: '6.2.0', earlierRuns: 1 };
    const { repository, resultClient } = setup();
    repository.listPredictions.mockImplementation(async params => ({
      ...page({ view: params.view as PredictionsPage['view'] }),
      exams: [exam({ studyInstanceUID: STUDY, models: [model(syntax)] })],
    }));
    repository.loadModelHistory.mockResolvedValue({
      studyInstanceUID: STUDY,
      modelName: 'DeepCORO-SYNTAX',
      hasMore: false,
      executions: [model({ ...syntax, modelVersion: '6.0.6', executionId: 'execution-earlier' })],
    });
    const load = resultClient.loadExecutionResult.getMockImplementation()!;
    resultClient.loadExecutionResult.mockImplementation(async selection => ({
      ...(await load(selection)),
      result: (selection.executionId === 'execution-earlier'
        ? stored
        : storedDeepCoroSyntaxV620['20.0']) as never,
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Automatic runs' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Expand exam/ }));
    const row = await screen.findByTestId('ai-predictions-model-DeepCORO-SYNTAX');
    fireEvent.click(within(row).getByRole('button', { name: /1 earlier run/ }));
    await within(row).findByText(/22\.9|SYNTAX 12/);
    expect(within(row).getByTestId('ai-predictions-key-result').textContent).toContain('26.7');
    expect(within(row).queryByText('Differs from the previous run')).toBeNull();
    const shown = within(row).queryByText('The screening call changed since the previous run');
    expect(shown?.textContent ?? null).toBe(note);
  });

  test('Export CSV respects the filters and fills patient names and key results', async () => {
    const { repository, dependencies } = setup();
    await screen.findByText('SYNTHETIC PATIENT');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'completed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV (one line per model run)' }));
    await waitFor(() => expect(dependencies.saveFile).toHaveBeenCalled());
    expect(repository.exportCSV).toHaveBeenCalledWith({
      view: 'mine',
      status: 'completed',
      from: new Date(NOW.getTime() - 7 * 24 * 3600 * 1000).toISOString(),
    });
    const [fileName, text] = (dependencies.saveFile as jest.Mock).mock.calls[0];
    expect(fileName).toBe('ai-predictions-20261116-100000.csv');
    expect(text).toContain('SYN-MRN-1,SYNTHETIC PATIENT,XA,DeepCORO-JEPA');
    expect(text).toContain('LAD: prox LAD severe ~80% (calcified, thrombus)');
    // The version of the row is known; what is stored is not a SYNTAX result.
    expect(text).toContain('SYNTAX · result could not be read');
    expect(screen.getByText('Export saved.')).toBeTruthy();
  });

  describe('a provisional result', () => {
    // Without numbers that can be shown: the sentence is the plain one.
    const PARTIAL = { kind: 'partial', seriesRead: null, seriesAnnounced: null, reason: 'early' };
    const SAID = 'Provisional — exam still arriving';
    const provisionalPage = (examCoverage: ExamCoverage | undefined = PARTIAL) => ({
      listPredictions: jest.fn(async (params: { view?: string }) =>
        page({
          view: params.view as PredictionsPage['view'],
          exams: [
            exam({
              models: [
                model({ earlierRuns: 1, ...(examCoverage ? { examCoverage } : {}) }),
                model({ modelName: 'CathEF-CLIP' }),
              ],
            }),
          ],
        })
      ),
    });
    const setupProvisional = (examCoverage?: ExamCoverage) => {
      const context = setup();
      context.repository.listPredictions.mockImplementation(
        provisionalPage(examCoverage).listPredictions as never
      );
      // The list of "My runs" was asked for before the answer changed: ask again.
      fireEvent.click(screen.getByRole('button', { name: 'Automatic runs' }));
      return context;
    };

    test('is never shown as completed: chip, counts, badge and key result say provisional', async () => {
      setupProvisional();
      const row = (await screen.findByText('SYNTHETIC PATIENT')).closest('tr') as HTMLElement;
      const chips = within(row).getAllByTestId('ai-predictions-chip');

      // Two completed models, one of them provisional: never "2 of 2 ✓".
      expect(chips.map(chip => chip.getAttribute('data-state'))).toEqual([
        'provisional',
        'completed',
      ]);
      expect(chips.map(chip => chip.textContent)).toEqual([
        'JEPA provisionalDeepCORO-JEPA: Provisional',
        'CathEF ✓CathEF-CLIP: Completed',
      ]);
      expect(row.textContent).not.toContain('2 of 2');
      expect(within(row).getByText('1 completed · Provisional (1)')).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Expand exam of SYNTHETIC PATIENT' }));
      const jepa = screen.getByTestId('ai-predictions-model-DeepCORO-JEPA');
      const badge = within(jepa).getByTestId('ai-predictions-state');
      expect(badge.textContent).toBe('Provisional');
      expect(badge.getAttribute('data-provisional')).toBe('true');
      expect(badge.getAttribute('title')).toBe(SAID);
      // Said at once, before the result is read, and with the key result once it is.
      expect(within(jepa).getByTestId('ai-predictions-key-result').textContent).toContain(SAID);
      await waitFor(() =>
        expect(within(jepa).getByTestId('ai-predictions-key-result').textContent).toBe(
          `${SAID} · LAD: prox LAD severe ~80% (calcified, thrombus)`
        )
      );
      const cathEF = screen.getByTestId('ai-predictions-model-CathEF-CLIP');
      expect(within(cathEF).getByTestId('ai-predictions-state').textContent).toBe('Completed');
      expect(
        within(cathEF).getByTestId('ai-predictions-state').getAttribute('data-provisional')
      ).toBeNull();
    });

    test('says so in the result, raw data and comparison dialogs', async () => {
      setupProvisional();
      fireEvent.click(
        await screen.findByRole('button', { name: 'Expand exam of SYNTHETIC PATIENT' })
      );
      const jepa = screen.getByTestId('ai-predictions-model-DeepCORO-JEPA');

      fireEvent.click(within(jepa).getByRole('button', { name: 'Raw data' }));
      const raw = await screen.findByRole('dialog');
      expect(within(raw).getByTestId('ai-predictions-provisional').textContent).toBe(SAID);
      fireEvent.keyDown(raw, { key: 'Escape' });

      fireEvent.click(within(jepa).getByRole('button', { name: /1 earlier run/ }));
      const list = await within(jepa).findByRole('list', {
        name: 'Earlier runs of DeepCORO-JEPA',
      });
      fireEvent.click(within(list).getByRole('button', { name: 'Compare with latest' }));
      const compare = await screen.findByRole('dialog', { name: 'Compare with latest' });
      // The latest run is the provisional one; the earlier run is not.
      expect(
        within(compare)
          .getAllByTestId('ai-predictions-provisional')
          .map(note => note.textContent)
      ).toEqual([`Latest run: ${SAID}`]);
      fireEvent.keyDown(compare, { key: 'Escape' });

      // The first is the latest run's, the provisional one.
      fireEvent.click(within(jepa).getAllByRole('button', { name: 'Result' })[0]);
      expect((await screen.findByTestId('model-execution-result-provisional')).textContent).toBe(
        SAID
      );
    });

    test('is marked in the exported CSV, beside "completed"', async () => {
      const { dependencies } = setupProvisional();
      await screen.findByText('SYNTHETIC PATIENT');
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV (one line per model run)' }));
      await waitFor(() => expect(dependencies.saveFile).toHaveBeenCalled());
      const [, text] = (dependencies.saveFile as jest.Mock).mock.calls[0];
      expect(text).toContain(`${SAID} · LAD: prox LAD severe ~80% (calcified, thrombus)`);
    });

    test('is marked in the exported CSV by its stored result, for an exam not on the page', async () => {
      const { dependencies, resultClient } = setup();
      const load = resultClient.loadExecutionResult.getMockImplementation()!;
      resultClient.loadExecutionResult.mockImplementation(async selection => ({
        ...(await load(selection)),
        examCoverage: PARTIAL,
      }));
      await screen.findByText('SYNTHETIC PATIENT');
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV (one line per model run)' }));
      await waitFor(() => expect(dependencies.saveFile).toHaveBeenCalled());
      const [, text] = (dependencies.saveFile as jest.Mock).mock.calls[0];
      expect(text).toContain(`${SAID} · LAD: prox LAD severe ~80% (calcified, thrombus)`);
    });

    test('is marked in the exported CSV by the status the gateway wrote, when nothing else says it', async () => {
      // Neither the page nor the stored result says that it is provisional.
      const { dependencies, repository } = setup();
      const exported = await repository.exportCSV({});
      repository.exportCSV.mockResolvedValue({
        ...exported,
        text:
          exported.text.replace(/,completed,/g, ',completed (provisional: partial exam),') +
          // A model without a key result, on an exam that is not on the page.
          '2026-11-16T09:00:00Z,1.2.826.0.1.3680043.8.498.999900010001,SYN-ACC-2,SYN-MRN-2,,XA,Other-Model,1.0.0,Automatic,Automatic,completed (provisional: partial exam),240.0,,,run-9,execution-other\r\n',
      });
      await screen.findByText('SYNTHETIC PATIENT');
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV (one line per model run)' }));
      await waitFor(() => expect(dependencies.saveFile).toHaveBeenCalled());
      const [, text] = (dependencies.saveFile as jest.Mock).mock.calls[0];
      expect(text).toContain(
        `completed (provisional: partial exam),240.0,"${SAID} · LAD: prox LAD severe ~80% (calcified, thrombus)"`
      );
      expect(text).toContain(`completed (provisional: partial exam),240.0,${SAID} · SYNTAX`);
      expect(text).toContain(`completed (provisional: partial exam),240.0,${SAID},,run-9`);
      expect(text).not.toContain('completed (provisional: partial exam),240.0,,');
    });

    test('is provisional by its stored result alone, when the list does not say it', async () => {
      // The list says nothing (it is older than the result, or its gateway is).
      const { resultClient } = setup();
      const load = resultClient.loadExecutionResult.getMockImplementation()!;
      resultClient.loadExecutionResult.mockImplementation(async selection => ({
        ...(await load(selection)),
        ...(selection.executionId === 'execution-earlier' ? {} : { examCoverage: PARTIAL }),
      }));
      fireEvent.click(
        await screen.findByRole('button', { name: 'Expand exam of SYNTHETIC PATIENT' })
      );
      const jepa = screen.getByTestId('ai-predictions-model-DeepCORO-JEPA');

      // The key result and the badge, once the result is read.
      await waitFor(() =>
        expect(within(jepa).getByTestId('ai-predictions-key-result').textContent).toBe(
          `${SAID} · LAD: prox LAD severe ~80% (calcified, thrombus)`
        )
      );
      expect(within(jepa).getByTestId('ai-predictions-state').textContent).toBe('Provisional');

      fireEvent.click(within(jepa).getByRole('button', { name: /1 earlier run/ }));
      const list = await within(jepa).findByRole('list', {
        name: 'Earlier runs of DeepCORO-JEPA',
      });
      fireEvent.click(within(list).getByRole('button', { name: 'Compare with latest' }));
      const compare = await screen.findByRole('dialog', { name: 'Compare with latest' });
      expect(
        within(compare)
          .getAllByTestId('ai-predictions-provisional')
          .map(note => note.textContent)
      ).toEqual([`Latest run: ${SAID}`]);
    });

    test('the raw data of a model without a key result says it by its stored result', async () => {
      // Nothing was read for the row: the dialog reads what api-pacs says beside the result.
      const listPredictions = jest.fn(async () =>
        page({ exams: [exam({ models: [model({ modelName: 'Other-Model' })] })] })
      );
      setup({
        repository: { listPredictions, loadModelHistory: jest.fn(), exportCSV: jest.fn() },
        resultClient: {
          loadExecutionResult: jest.fn(async ({ runId, executionId }) => ({
            runId,
            executionId,
            studyInstanceUID: STUDY,
            modelName: 'Other-Model',
            modelVersion: '1.0.0',
            status: 'completed' as const,
            completedAt: '2026-11-16T09:05:00Z',
            result: { value: 1 },
            examCoverage: PARTIAL,
          })),
        },
      });
      fireEvent.click(
        await screen.findByRole('button', { name: 'Expand exam of SYNTHETIC PATIENT' })
      );
      const other = screen.getByTestId('ai-predictions-model-Other-Model');
      expect(within(other).getByTestId('ai-predictions-state').textContent).not.toBe('Provisional');
      fireEvent.click(within(other).getByRole('button', { name: 'Raw data' }));
      const raw = await screen.findByRole('dialog');
      expect((await within(raw).findByTestId('ai-predictions-provisional')).textContent).toBe(SAID);
    });

    test('the raw data and comparison dialogs read what api-pacs says beside the result', async () => {
      const listed = model();
      const coverage = async () => PARTIAL;
      const raw = render(
        <RawDataDialog
          execution={listed}
          loadResult={async () => ({ value: 1 })}
          loadCoverage={coverage}
          onClose={jest.fn()}
        />
      );
      expect((await raw.findByTestId('ai-predictions-provisional')).textContent).toBe(SAID);
      raw.unmount();

      const compare = render(
        <CompareDialog
          latest={listed}
          earlier={model({ executionId: 'execution-earlier' })}
          loadResult={async () => ({ value: 1 })}
          loadCoverage={async execution =>
            execution.executionId === 'execution-earlier' ? PARTIAL : undefined
          }
          onClose={jest.fn()}
        />
      );
      expect((await compare.findByTestId('ai-predictions-provisional')).textContent).toBe(
        `Earlier run: ${SAID}`
      );
      compare.unmount();

      // Without it, and with a list that says nothing, a result is final as before.
      const final = render(
        <RawDataDialog
          execution={listed}
          loadResult={async () => ({ value: 1 })}
          onClose={jest.fn()}
        />
      );
      await final.findByText(/"value": 1/);
      expect(final.queryByTestId('ai-predictions-provisional')).toBeNull();
    });

    test('the page is read again until the result of the whole exam is there', async () => {
      jest.useFakeTimers();
      try {
        const { repository } = setupProvisional({ ...PARTIAL });
        // The provisional result has just been made.
        repository.listPredictions.mockImplementation(async params =>
          page({
            view: params.view as PredictionsPage['view'],
            exams: [
              exam({
                models: [model({ examCoverage: PARTIAL, completedAt: NOW.toISOString() })],
              }),
            ],
          })
        );
        jest.setSystemTime(NOW);
        fireEvent.click(screen.getByRole('button', { name: 'My runs' }));
        await act(async () => {
          await Promise.resolve();
        });
        const chip = () => screen.getByTestId('ai-predictions-chip').getAttribute('data-state');
        await waitFor(() => expect(chip()).toBe('provisional'));

        repository.listPredictions.mockImplementation(async params =>
          page({
            view: params.view as PredictionsPage['view'],
            exams: [
              exam({
                models: [
                  model({
                    executionId: 'execution-whole',
                    examCoverage: {
                      kind: 'whole',
                      seriesRead: 6,
                      seriesAnnounced: 6,
                      reason: null,
                    },
                  }),
                ],
              }),
            ],
          })
        );
        const asked = repository.listPredictions.mock.calls.length;
        await act(async () => {
          jest.advanceTimersByTime(ACTIVE_REFRESH_MS + 100);
        });
        await waitFor(() => expect(chip()).toBe('completed'));
        expect(repository.listPredictions.mock.calls.length).toBe(asked + 1);

        // Every result is final: the page is not read again on its own.
        await act(async () => {
          jest.advanceTimersByTime(ACTIVE_REFRESH_MS * 3);
        });
        expect(repository.listPredictions.mock.calls.length).toBe(asked + 1);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  test('empty state', async () => {
    const listPredictions = jest.fn(async () => page({ exams: [], total: 0 }));
    setup({ repository: { listPredictions, loadModelHistory: jest.fn(), exportCSV: jest.fn() } });
    expect((await screen.findByTestId('ai-predictions-empty')).textContent).toBe(
      'No exam with a run you launched matches these filters.'
    );
    expect(listPredictions).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Showing 0–0 of 0 exams')).toBeTruthy();
  });

  test('an invalid custom range is explained and not requested', async () => {
    const { repository } = setup();
    await screen.findByText('SYNTHETIC PATIENT');
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-01' } });
    await waitFor(() =>
      expect(repository.listPredictions).toHaveBeenLastCalledWith(
        expect.objectContaining({ to: new Date(2026, 10, 2).toISOString() })
      )
    );
    const calls = repository.listPredictions.mock.calls.length;
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-10' } });
    expect(
      (
        await screen.findByText(
          'Choose a start or end date; the end date cannot be before the start date.'
        )
      ).getAttribute('role')
    ).toBe('alert');
    expect(screen.getByLabelText('To').getAttribute('aria-invalid')).toBe('true');
    expect(repository.listPredictions.mock.calls.length).toBe(calls);
    expect(
      (
        screen.getByRole('button', {
          name: 'Export CSV (one line per model run)',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });

  test('a failed load offers to try again', async () => {
    const listPredictions = jest
      .fn()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValue(page());
    setup({ repository: { listPredictions, loadModelHistory: jest.fn(), exportCSV: jest.fn() } });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('AI predictions could not be loaded.');
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    });
    await screen.findByText('SYNTHETIC PATIENT');
    expect(listPredictions).toHaveBeenCalledTimes(2);
  });

  test('pagination moves by one page', async () => {
    const listPredictions = jest.fn(async (params: Record<string, string>) =>
      page({ total: 60, hasMore: params.offset !== '50', offset: Number(params.offset) })
    );
    setup({ repository: { listPredictions, loadModelHistory: jest.fn(), exportCSV: jest.fn() } });
    await screen.findByText('Showing 1–1 of 60 exams');
    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(
      true
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() =>
      expect(listPredictions).toHaveBeenLastCalledWith(expect.objectContaining({ offset: '25' }))
    );
  });

  test('a stalled model shows "never ran", the row its date, and Close cancels the run', async () => {
    const stalledPage = page({
      exams: [
        exam({
          active: false,
          lastActivityAt: '2026-08-14T09:05:00Z',
          models: [
            model(),
            model({
              modelName: 'CathEF-CLIP',
              state: 'stalled',
              status: 'pending',
              cancellable: true,
              runId: 'run-old',
              startedAt: null,
              completedAt: null,
              runCreatedAt: '2026-08-14T09:00:00Z',
              // Touched by reconciliation after a restart: not activity.
              updatedAt: '2026-11-16T22:17:00Z',
            }),
          ],
        }),
      ],
    });
    const { dependencies } = setup({
      repository: {
        listPredictions: jest.fn(async () => stalledPage),
        loadModelHistory: jest.fn(),
        exportCSV: jest.fn(),
      },
    });
    const row = (await screen.findByText('SYNTHETIC PATIENT')).closest('tr') as HTMLElement;
    const chips = within(row).getAllByTestId('ai-predictions-chip');
    expect(chips.map(chip => chip.getAttribute('data-state'))).toEqual(['completed', 'stalled']);
    expect(chips[1].textContent).toBe('CathEF never ranCathEF-CLIP: did not run');
    expect(within(row).getByText('1 completed · 1 never ran')).toBeTruthy();
    expect(within(row).queryByText('in progress')).toBeNull();
    expect(
      within(row).getByText(new Date('2026-08-14T09:05:00Z').toLocaleDateString('en-US'))
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Expand exam of SYNTHETIC PATIENT' }));
    const cathEF = screen.getByTestId('ai-predictions-model-CathEF-CLIP');
    expect(within(cathEF).getByTestId('ai-predictions-key-result').textContent).toBe(
      'No result. It never ran.'
    );
    expect(within(cathEF).queryByRole('button', { name: 'Cancel' })).toBeNull();
    const timeOf = (value: string) =>
      new Date(value).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    expect(cathEF.textContent).toContain(timeOf('2026-08-14T09:00:00Z'));
    expect(cathEF.textContent).not.toContain(timeOf('2026-11-16T22:17:00Z'));
    fireEvent.click(within(cathEF).getByRole('button', { name: 'Close' }));
    const confirm = within(cathEF).getByRole('group', { name: 'Confirm closing' });
    expect(confirm.textContent).toContain(
      'This run never started and will not start by itself. Closing it marks the run as cancelled; models that have not started are closed: CathEF-CLIP.'
    );
    fireEvent.click(within(confirm).getByRole('button', { name: 'Close the run' }));
    await waitFor(() => expect(dependencies.cancelRun).toHaveBeenCalledWith('run-old'));
    await within(cathEF).findByText('Closed. The run is marked as cancelled.');
  });

  test('an exam whose images were removed keeps its MRN, results and offers to retrieve it', async () => {
    let finish: (completed: boolean) => void = () => undefined;
    const retriever = fakeRetriever({
      retrieve: jest.fn(
        (_uid: string, _modality: string, onProgress: (percent: number | null) => void) =>
          new Promise<boolean>(resolve => {
            onProgress(40);
            finish = resolve;
          })
      ),
    });
    setup({ resolver: notStoredResolver(), retriever });
    const name = await screen.findByText('Patient name unavailable (images removed)');
    const row = name.closest('tr') as HTMLElement;
    expect(within(row).queryByText('Unknown patient')).toBeNull();
    expect(within(row).getByText('Images removed after 24 h')).toBeTruthy();
    expect(within(row).getByText('MRN SYN-MRN-1 · XA')).toBeTruthy();
    expect(within(row).queryByRole('link', { name: 'Open exam' })).toBeNull();

    // Results come from the stored AI results, not from the images.
    fireEvent.click(screen.getByRole('button', { name: 'Expand exam of SYN-MRN-1' }));
    const jepa = screen.getByTestId('ai-predictions-model-DeepCORO-JEPA');
    await waitFor(() =>
      expect(within(jepa).getByTestId('ai-predictions-key-result').textContent).toBe(
        'LAD: prox LAD severe ~80% (calcified, thrombus)'
      )
    );
    expect(within(jepa).getByRole('button', { name: 'Result' })).toBeTruthy();
    expect(within(jepa).getByRole('button', { name: 'Raw data' })).toBeTruthy();

    const retrieve = await within(row).findByRole('button', {
      name: 'Retrieve from PACS and open',
    });
    expect(retrieve.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(retrieve);
    expect(retriever.retrieve).toHaveBeenCalledWith(
      STUDY,
      'PACS1',
      expect.any(Function),
      expect.any(Function)
    );
    expect((await within(row).findByRole('status')).textContent).toBe('Retrieving from PACS… 40%');
    expect(screen.getByTestId('location').textContent).toBe('/ai-predictions');
    await act(async () => finish(true));
    expect(screen.getByTestId('location').textContent).toBe(
      `/open-study?StudyInstanceUIDs=${encodeURIComponent(STUDY)}`
    );
  });

  test('a failed retrieval is shown in the row and can be tried again', async () => {
    const retriever = fakeRetriever({
      retrieve: jest.fn(async () => {
        throw new ExamRetrievalError('timedOut');
      }),
    });
    setup({ resolver: notStoredResolver(), retriever });
    const row = (await screen.findByText('Patient name unavailable (images removed)')).closest(
      'tr'
    ) as HTMLElement;
    fireEvent.click(
      await within(row).findByRole('button', { name: 'Retrieve from PACS and open' })
    );
    expect((await within(row).findByRole('alert')).textContent).toBe(TIMED_OUT_EN);
    expect(within(row).getByRole('button', { name: 'Try the retrieval again' })).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/ai-predictions');
  });

  test.each<[string, () => Promise<unknown[]>, string, string | null]>([
    [
      'every job failed: the PACS refused',
      async () => [refusedJob('a'), refusedJob('b'), refusedJob('c')],
      REFUSED_EN,
      STATUS_DETAIL_EN,
    ],
    [
      'the PACS refuses the connection',
      async () => [unreachableJob('a'), unreachableJob('b'), unreachableJob('c')],
      UNREACHABLE_EN,
      CONNECTION_DETAIL_EN,
    ],
    [
      'some series arrived, others were refused',
      async () => [
        arrivedJob('a'),
        refusedJob('b'),
        arrivedJob('c'),
        refusedJob('d'),
        refusedJob('e'),
      ],
      PARTIAL_EN,
      STATUS_DETAIL_EN,
    ],
    [
      'the progress cannot be read',
      async () => {
        throw { errorCode: 'ORTHANC_ERROR' };
      },
      UNKNOWN_EN,
      null,
    ],
  ])(
    'the row says why the retrieval failed and keeps saying it: %s',
    async (_name, loadJobs, message, detail) => {
      const consoles = (['log', 'info', 'warn', 'error'] as const).map(method =>
        jest.spyOn(console, method).mockImplementation(() => undefined)
      );
      const retriever = createExamRetriever(
        {
          loadModalities: async () => ({ PACS1: { allowMove: true } }),
          retrieveStudy: jest.fn(async () => ['a', 'b', 'c', 'd', 'e']),
          loadJobs,
        },
        {
          sessionStorage: null,
          localStorage: null,
          wait: async () => undefined,
          loadUploadedStudyUIDs: async () => new Set(),
        }
      );
      setup({ resolver: notStoredResolver(), retriever });
      const row = (await screen.findByText('Patient name unavailable (images removed)')).closest(
        'tr'
      ) as HTMLElement;
      fireEvent.click(
        await within(row).findByRole('button', { name: 'Retrieve from PACS and open' })
      );
      const alert = await within(row).findByRole('alert');
      expect(alert.textContent).toBe(message);
      expect(alert.getAttribute('title')).toBe(detail ? `${message}\n${detail}` : message);
      expectNoIdentifiers(row);
      expectNoIdentifiers(consoleText(...consoles));
      consoles.forEach(spy => spy.mockRestore());
      // Not a toast: it is still there later, with the retry.
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
      });
      expect(within(row).getByRole('alert').textContent).toBe(message);
      expect(within(row).getByRole('button', { name: 'Try the retrieval again' })).toBeTruthy();
    }
  );

  test('a PACS that could not be reached can be asked again from the row', async () => {
    const retriever = createExamRetriever(
      {
        loadModalities: async () => ({ A: { allowMove: false }, B: { allowMove: false } }),
        retrieveStudy: jest
          .fn()
          .mockRejectedValueOnce({ errorCode: 'ORTHANC_ERROR' })
          .mockResolvedValue([]),
        loadJobs: async () => [],
      },
      { sessionStorage: null, localStorage: null, loadUploadedStudyUIDs: async () => new Set() }
    );
    setup({ resolver: notStoredResolver(), retriever });
    const row = (await screen.findByText('Patient name unavailable (images removed)')).closest(
      'tr'
    ) as HTMLElement;
    fireEvent.click(
      await within(row).findByRole('button', { name: 'Retrieve from PACS and open' })
    );
    fireEvent.click(await within(row).findByRole('button', { name: 'Try the retrieval again' }));
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toContain('/open-study?')
    );
  });

  test('when no PACS delivers the exam the row says to choose a source', async () => {
    const retriever = fakeRetriever({
      retrieve: jest.fn(async () => {
        throw new ExamRetrievalError('noSource');
      }),
    });
    setup({ resolver: notStoredResolver(), retriever });
    const row = (await screen.findByText('Patient name unavailable (images removed)')).closest(
      'tr'
    ) as HTMLElement;
    fireEvent.click(
      await within(row).findByRole('button', { name: 'Retrieve from PACS and open' })
    );
    expect((await within(row).findByRole('alert')).textContent).toContain(
      'Choose a DICOM modality in the study list'
    );
    expect(within(row).queryByRole('button', { name: 'Try the retrieval again' })).toBeNull();
  });

  test("the user's own deleted upload offers to upload it again into the same exam", async () => {
    const retriever = fakeRetriever();
    const reupload = jest.fn(
      async (_uid: string, _files: File[], onProgress: (percent: number) => void) => {
        onProgress(100);
        return { stored: 1, failed: 0 };
      }
    );
    setup({
      resolver: notStoredResolver(),
      retriever,
      reupload,
      loadUploads: async () => [{ studyInstanceUID: STUDY, uploaderId: 'user-a' }],
    });
    const row = (await screen.findByText('Patient name unavailable (images removed)')).closest(
      'tr'
    ) as HTMLElement;
    await within(row).findByText('Uploaded exam, images deleted');
    expect(within(row).queryByText('Images removed after 24 h')).toBeNull();
    expect(within(row).getByRole('button', { name: 'Upload the exam again' })).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Retrieve from PACS and open' })).toBeNull();
    const file = new File([new Uint8Array([1, 2, 3])], 'original.dcm');
    fireEvent.change(within(row).getByTestId('ai-predictions-reupload-input'), {
      target: { files: [file] },
    });
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe(
        `/open-study?StudyInstanceUIDs=${encodeURIComponent(STUDY)}`
      )
    );
    expect(reupload).toHaveBeenCalledWith(STUDY, [file], expect.any(Function));
    expect(retriever.retrieve).not.toHaveBeenCalled();
  });

  test('a failed re-upload is shown in the row and the exam stays closed', async () => {
    setup({
      resolver: notStoredResolver(),
      reupload: jest.fn(async () => ({ stored: 0, failed: 1 })),
      loadUploads: async () => [{ studyInstanceUID: STUDY, uploaderId: 'user-a' }],
    });
    const row = (await screen.findByText('Patient name unavailable (images removed)')).closest(
      'tr'
    ) as HTMLElement;
    await within(row).findByRole('button', { name: 'Upload the exam again' });
    fireEvent.change(within(row).getByTestId('ai-predictions-reupload-input'), {
      target: { files: [new File(['x'], 'photo.txt')] },
    });
    expect((await within(row).findByRole('alert')).textContent).toBe(
      'The exam could not be uploaded. Try again with the original files.'
    );
    expect(screen.getByTestId('location').textContent).toBe('/ai-predictions');
  });

  test("someone else's upload keeps the PACS retrieval", async () => {
    setup({
      resolver: notStoredResolver(),
      loadUploads: async () => [{ studyInstanceUID: STUDY, uploaderId: 'user-b' }],
    });
    const row = (await screen.findByText('Patient name unavailable (images removed)')).closest(
      'tr'
    ) as HTMLElement;
    expect(
      await within(row).findByRole('button', { name: 'Retrieve from PACS and open' })
    ).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Upload the exam again' })).toBeNull();
  });

  test('without a PACS source "Open exam" stays focusable but cannot be activated', async () => {
    const retriever = fakeRetriever({ source: jest.fn(async () => null) });
    setup({ resolver: notStoredResolver(), retriever });
    const row = (await screen.findByText('Patient name unavailable (images removed)')).closest(
      'tr'
    ) as HTMLElement;
    const open = await within(row).findByRole('button', {
      name: 'Open exam',
      description: 'This exam is no longer stored on this server',
    });
    expect(open.getAttribute('aria-disabled')).toBe('true');
    expect(open.getAttribute('title')).toBe('This exam is no longer stored on this server');
    expect((open as HTMLButtonElement).disabled).toBe(false);
    open.focus();
    expect(document.activeElement).toBe(open);
    fireEvent.click(open);
    expect(retriever.retrieve).not.toHaveBeenCalled();
    expect(screen.getByTestId('location').textContent).toBe('/ai-predictions');
  });

  test('"Unknown patient" only when the stored study has no name', async () => {
    const withoutName: PredictionStudyResolver = {
      clear: jest.fn(),
      peek: jest.fn(() => null),
      resolve: jest.fn(async () => ({
        studyInstanceUID: STUDY,
        patientName: null,
        patientId: 'SYN-MRN-1',
        accessionNumber: 'SYN-ACC-1',
        modalitiesInStudy: 'XA',
      })),
    };
    setup({ resolver: withoutName });
    const row = (await screen.findByText('Unknown patient')).closest('tr') as HTMLElement;
    expect(within(row).getByRole('link', { name: 'Open exam' })).toBeTruthy();
    expect(within(row).queryByText('Images removed after 24 h')).toBeNull();
  });

  test('a failed lookup is not mistaken for removed images', async () => {
    const failing: PredictionStudyResolver = {
      clear: jest.fn(),
      peek: jest.fn(() => null),
      resolve: jest.fn(async () => null),
      isNotStored: jest.fn(() => false),
    };
    setup({ resolver: failing });
    const row = (await screen.findByText('Patient name unavailable')).closest('tr') as HTMLElement;
    expect(within(row).getByRole('link', { name: 'Open exam' })).toBeTruthy();
    expect(within(row).queryByText('Images removed after 24 h')).toBeNull();
  });
});
