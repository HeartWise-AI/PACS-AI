import { isProvisional } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import {
  createViewerResultsRepository,
  isViewerResultsEndpointMissing,
  mapSelectedViews,
  mapViewerModelResult,
  ViewerResultsRequestError,
  type ViewerResultsHTTPClient,
} from './viewerResultsRepository';
import type { ViewerModelResult } from './types';

function client(overrides: Partial<ViewerResultsHTTPClient> = {}) {
  return {
    get: jest.fn(),
    post: jest.fn(),
    ...overrides,
  } as unknown as jest.Mocked<ViewerResultsHTTPClient>;
}

function httpError(status: number, errorCode?: string) {
  return { response: { status, data: errorCode ? { errorCode } : {} } };
}

const latestRow = {
  modelName: 'DeepCORO-JEPA',
  modelVersion: '1.3.0',
  modality: 'angiogram',
  modelId: 'model-1',
  artifactModelId: 'deepcoro-jepa',
  containerId: 'container-1',
  runId: 'run-1',
  executionId: 'execution-1',
  studyServiceJobId: 'job-1',
  completedAt: '2026-11-12T10:00:00Z',
  trigger: 'AUTO',
  selectedViews: [
    { sopInstanceUID: 'sop-2', seriesInstanceUID: null, viewLabel: null, order: 1 },
    {
      sopInstanceUID: 'sop-1',
      seriesInstanceUID: 'series-1',
      viewLabel: 'LAO cranial',
      order: 0,
      role: 'diagnostic',
      extra: { dominance: 'right' },
    },
  ],
  reportAvailable: true,
};

describe('viewer results repository', () => {
  test.each([
    ['a page of a proxy', '<!DOCTYPE html><html></html>'],
    ['no results', { success: true, message: '', data: {} }],
    ['no data', { success: true, message: '', data: null }],
    ['results that are no list', { results: { modelName: 'PanEcho' } }],
    ['a result without a model', { results: [latestRow, { modelName: null }] }],
  ])(
    'latest results that cannot be read are an error, not an empty list: %s',
    async (_name, data) => {
      const http = client();
      http.get.mockResolvedValue({ data });
      await expect(
        createViewerResultsRepository(http).loadLatestResults('1.2.3')
      ).rejects.toBeInstanceOf(ViewerResultsRequestError);
    }
  );

  test('a study without results has an empty list', async () => {
    const http = client();
    http.get.mockResolvedValue({ data: { success: true, message: '', data: { results: [] } } });
    await expect(createViewerResultsRepository(http).loadLatestResults('1.2.3')).resolves.toEqual(
      []
    );
  });

  test('a stalled stored result ends in an error', async () => {
    const http = client();
    http.get.mockImplementation(async (_url: string, options?: { timeout: number }) => {
      if (!options?.timeout) {
        return { data: { result: {} } };
      }
      throw new Error(`timeout of ${options.timeout}ms exceeded`);
    });
    const job = { studyInstanceUID: '1.2.3', studyServiceJobId: 'job-1' } as ViewerModelResult;
    await expect(createViewerResultsRepository(http).loadJobResult!(job)).rejects.toBeInstanceOf(
      ViewerResultsRequestError
    );
  });

  test('loads and normalizes the latest results of a study (bare payload)', async () => {
    const http = client();
    http.get.mockResolvedValue({ data: { studyInstanceUID: '1.2.3', results: [latestRow] } });

    const results = await createViewerResultsRepository(http).loadLatestResults(' 1.2.3 ');

    expect(http.get).toHaveBeenCalledWith('/v1/inference/worklist/studies/1.2.3/latest-results', {
      timeout: 30_000,
    });
    expect(results).toEqual([
      {
        studyInstanceUID: '1.2.3',
        modelName: 'DeepCORO-JEPA',
        modelVersion: '1.3.0',
        modality: 'angiogram',
        modelId: 'model-1',
        artifactModelId: 'deepcoro-jepa',
        containerId: 'container-1',
        runId: 'run-1',
        executionId: 'execution-1',
        studyServiceJobId: 'job-1',
        completedAt: '2026-11-12T10:00:00Z',
        trigger: 'AUTO',
        selectedViews: [
          {
            sopInstanceUID: 'sop-1',
            seriesInstanceUID: 'series-1',
            viewLabel: 'LAO cranial',
            order: 0,
            role: 'diagnostic',
            extra: { dominance: 'right' },
          },
          {
            sopInstanceUID: 'sop-2',
            seriesInstanceUID: null,
            viewLabel: null,
            order: 1,
            role: null,
            extra: null,
          },
        ],
        reportAvailable: true,
      },
    ]);
  });

  test('accepts the api-pacs envelope and tolerates missing optional fields', async () => {
    const http = client();
    http.get.mockResolvedValue({
      data: {
        success: true,
        message: 'ok',
        data: { results: [{ modelName: 'EchoPrime' }] },
      },
    });

    const [result, ...rest] = await createViewerResultsRepository(http).loadLatestResults('1.2.3');

    expect(rest).toEqual([]);
    expect(result).toMatchObject({
      modelName: 'EchoPrime',
      modelId: null,
      runId: null,
      selectedViews: null,
      reportAvailable: false,
    });
  });

  test('maps the dispatched series and keeps "all" distinct from "not reported"', async () => {
    const http = client();
    const row = (dispatchSeriesInstanceUIDs?: unknown) => ({
      modelName: 'CathEF',
      ...(dispatchSeriesInstanceUIDs === undefined ? {} : { dispatchSeriesInstanceUIDs }),
    });
    http.get.mockResolvedValue({
      data: {
        results: [
          row([' 1.2.3.4 ', '1.2.3.6', '1.2.3.4', 7, '']),
          row(null),
          row(),
          row('x'),
          row([]),
        ],
      },
    });

    const results = await createViewerResultsRepository(http).loadLatestResults('1.2.3');

    expect(results.map(result => result.dispatchSeriesInstanceUIDs)).toEqual([
      ['1.2.3.4', '1.2.3.6'],
      null,
      undefined,
      undefined,
      null,
    ]);
  });

  test('keeps a recorded empty selection distinct from an unrecorded one', () => {
    expect(mapSelectedViews([])).toEqual([]);
    expect(mapSelectedViews(null)).toBeNull();
    expect(mapSelectedViews(undefined)).toBeNull();
  });

  test.each([404, 405, 501])(
    'reports a missing endpoint (%s) so callers keep the old behaviour',
    async status => {
      const http = client();
      http.get.mockRejectedValue(httpError(status));

      const request = createViewerResultsRepository(http).loadLatestResults('1.2.3');

      await expect(request).rejects.toBeInstanceOf(ViewerResultsRequestError);
      expect(isViewerResultsEndpointMissing(await request.catch(error => error))).toBe(true);
    }
  );

  test('keeps the exam coverage of each latest result and of each of its runs', async () => {
    const http = client();
    const partial = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
    http.get.mockResolvedValue({
      data: {
        results: [
          {
            ...latestRow,
            examCoverage: partial,
            runs: [
              { ...latestRow, bestRun: true, examCoverage: partial },
              {
                ...latestRow,
                executionId: 'execution-0',
                examCoverage: {
                  kind: 'whole',
                  seriesRead: 6,
                  seriesAnnounced: 6,
                  reason: 'complete_exam',
                },
              },
              { ...latestRow, executionId: 'execution-old' },
              { ...latestRow, executionId: 'execution-odd', examCoverage: 'whole' },
            ],
          },
          { ...latestRow, modelName: 'CathEF-CLIP', examCoverage: null },
        ],
      },
    });

    const [jepa, cathEf] = await createViewerResultsRepository(http).loadLatestResults('1.2.3');

    expect(jepa.examCoverage).toEqual(partial);
    expect(isProvisional(jepa)).toBe(true);
    expect((jepa.runs ?? []).map(run => isProvisional(run))).toEqual([true, false, false, true]);
    // A run without the field is as a backend without the rule gives it.
    expect(jepa.runs?.[2]).not.toHaveProperty('examCoverage');
    expect(cathEf).not.toHaveProperty('examCoverage');
    expect(mapViewerModelResult(latestRow, '1.2.3')).not.toHaveProperty('examCoverage');
  });

  test('keeps the exam coverage of the executions of a run status and of the run history', async () => {
    const http = client();
    const partial = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
    http.get.mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          phase: 'TERMINAL',
          outcome: 'SUCCESS',
          executions: [
            { executionId: 'execution-1', status: 'completed', examCoverage: partial },
            { executionId: 'execution-2', status: 'completed' },
          ],
        },
      },
    });
    const repository = createViewerResultsRepository(http);
    const status = await repository.loadRunStatus('run-1');
    expect(status.executions[0].examCoverage).toEqual(partial);
    expect(status.executions[1]).not.toHaveProperty('examCoverage');

    http.get.mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          hasMore: false,
          runs: [
            {
              runId: 'partial-exam-1',
              trigger: 'AUTO',
              executions: [
                {
                  executionId: 'execution-early',
                  modelName: 'DeepCORO-JEPA',
                  status: 'completed',
                  examCoverage: partial,
                },
              ],
            },
            {
              runId: 'run-2',
              trigger: 'AUTO',
              executions: [
                { executionId: 'execution-whole', modelName: 'DeepCORO-JEPA', status: 'completed' },
              ],
            },
          ],
        },
      },
    });
    const { runs } = await repository.loadModelRuns!(
      mapViewerModelResult(latestRow, '1.2.3') as ViewerModelResult
    );
    expect(runs.map(run => [run.executionId, isProvisional(run)])).toEqual([
      ['execution-early', true],
      ['execution-whole', false],
    ]);
  });

  test('keeps the exam coverage api-pacs gives with the stored result of a job', async () => {
    const http = client();
    http.get.mockResolvedValue({
      data: {
        success: true,
        data: {
          result: { value: 1 },
          examCoverage: { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' },
        },
      },
    });
    const stored = await createViewerResultsRepository(http).loadJobResult!(
      mapViewerModelResult(latestRow, '1.2.3') as ViewerModelResult
    );
    expect(isProvisional(stored)).toBe(true);
  });

  test('the stored result of a job that says itself it is partial is provisional', async () => {
    const http = client();
    http.get.mockResolvedValue({
      data: {
        success: true,
        data: {
          result: {
            value: 1,
            examCoverage: {
              schema: 'pacs-ai-exam-coverage-v1',
              kind: 'partial',
              seriesRead: 4,
              seriesAnnounced: 6,
            },
          },
        },
      },
    });
    const stored = await createViewerResultsRepository(http).loadJobResult!(
      mapViewerModelResult(latestRow, '1.2.3') as ViewerModelResult
    );
    expect(isProvisional(stored)).toBe(true);
  });

  test('keeps the numbers of a refusal answered with a 200 and success false', async () => {
    const http = client();
    http.post.mockResolvedValue({
      data: {
        success: false,
        errorCode: 'NOT_ENOUGH_SERIES_STORED',
        message: 'The exam is not complete.',
        data: { needed: 4, stored: 3 },
      },
    });

    const error = await createViewerResultsRepository(http)
      .runModel({ studyInstanceUID: '1.2.3', modelRef: 'model-1' })
      .catch(caught => caught);

    expect(error).toMatchObject({
      errorCode: 'NOT_ENOUGH_SERIES_STORED',
      details: { needed: 4, stored: 3 },
    });
  });

  test('does not treat a coded 404 from the new endpoint as a missing route', async () => {
    const http = client();
    http.post.mockRejectedValue({
      response: { status: 404, data: { errorCode: 'MISSING_RECORD', message: 'Not found.' } },
    });

    const error = await createViewerResultsRepository(http)
      .runModel({ studyInstanceUID: '1.2.3', modelRef: 'container-1' })
      .catch(caught => caught);

    expect(error).toMatchObject({
      status: 404,
      errorCode: 'MISSING_RECORD',
      serverMessage: 'Not found.',
    });
    expect(isViewerResultsEndpointMissing(error)).toBe(false);
  });

  test('does not treat other failures as a missing endpoint', async () => {
    const http = client();
    http.get.mockRejectedValue(httpError(503));

    const error = await createViewerResultsRepository(http)
      .loadLatestResults('1.2.3')
      .catch(caught => caught);

    expect(error.status).toBe(503);
    expect(isViewerResultsEndpointMissing(error)).toBe(false);
  });

  test('loads the report by run and execution, or by study-service job for legacy rows', async () => {
    const http = client();
    http.get.mockResolvedValue({
      data: { htmlBase64: 'PGgxPkhpPC9oMT4=', contentType: 'text/html' },
    });
    const repository = createViewerResultsRepository(http);
    const result = {
      studyInstanceUID: '1.2.3',
      runId: 'run/1',
      executionId: 'execution-1',
      studyServiceJobId: 'job-1',
    } as ViewerModelResult;

    await expect(repository.loadReport(result, 'fr')).resolves.toEqual({
      htmlBase64: 'PGgxPkhpPC9oMT4=',
      contentType: 'text/html',
    });
    await repository.loadReport({ ...result, runId: null, executionId: null }, 'en');

    expect(http.get).toHaveBeenNthCalledWith(
      1,
      '/v1/inference/processing/runs/run%2F1/executions/execution-1/report?language=fr',
      { timeout: 60_000 }
    );
    expect(http.get).toHaveBeenNthCalledWith(
      2,
      '/v1/inference/worklist/studies/1.2.3/jobs/job-1/report?language=en',
      { timeout: 60_000 }
    );
  });

  test('surfaces REPORT_NOT_AVAILABLE', async () => {
    const http = client();
    http.get.mockRejectedValue(httpError(404, 'REPORT_NOT_AVAILABLE'));

    const error = await createViewerResultsRepository(http)
      .loadReport(
        { studyInstanceUID: '1', runId: 'r', executionId: 'e' } as ViewerModelResult,
        'fr'
      )
      .catch(caught => caught);

    expect(error).toMatchObject({ status: 404, errorCode: 'REPORT_NOT_AVAILABLE' });
  });

  test('marks a report request that got no response', async () => {
    const http = client();
    // axios network error: no response; a thrown non-object (the prop-types
    // shim seen in the console) is treated the same way.
    http.get.mockRejectedValueOnce({ message: 'Network Error', code: 'ERR_NETWORK' });
    http.get.mockRejectedValueOnce(function shim() {});
    http.get.mockRejectedValueOnce(httpError(503));
    const repository = createViewerResultsRepository(http);
    const result = { studyInstanceUID: '1', runId: 'r', executionId: 'e' } as ViewerModelResult;

    await expect(repository.loadReport(result, 'fr')).rejects.toMatchObject({
      status: null,
      noResponse: true,
    });
    await expect(repository.loadReport(result, 'fr')).rejects.toMatchObject({
      status: null,
      noResponse: true,
    });
    await expect(repository.loadReport(result, 'fr')).rejects.toMatchObject({
      status: 503,
      noResponse: false,
    });
  });

  test('starts a managed run without series when none are selected', async () => {
    const http = client();
    http.post.mockResolvedValue({
      data: {
        success: true,
        message: 'created',
        data: {
          runId: 'run-2',
          runNumber: 3,
          trigger: 'VIEWER_REQUEST',
          executionId: 'execution-2',
          modelName: 'DeepCORO-JEPA',
          modelVersion: '1.3.0',
        },
      },
    });

    const run = await createViewerResultsRepository(http).runModel({
      studyInstanceUID: '1.2.3',
      modelRef: 'container-1',
      modality: 'XA',
    });

    expect(http.post).toHaveBeenCalledWith(
      '/v1/inference/worklist/studies/1.2.3/models/container-1/run',
      { modality: 'XA' }
    );
    expect(run).toEqual({
      runId: 'run-2',
      runNumber: 3,
      trigger: 'VIEWER_REQUEST',
      executionId: 'execution-2',
      modelName: 'DeepCORO-JEPA',
      modelVersion: '1.3.0',
    });
  });

  test('sends what started the run, for the AI usage log', async () => {
    const http = client();
    http.post.mockResolvedValue({
      data: {
        success: true,
        message: 'created',
        data: { runId: 'run-3', executionId: 'execution-3' },
      },
    });

    await createViewerResultsRepository(http).runModel({
      studyInstanceUID: '1.2.3',
      modelRef: 'container-1',
      origin: 'upload-autorun',
    });

    expect(http.post).toHaveBeenCalledWith(
      '/v1/inference/worklist/studies/1.2.3/models/container-1/run',
      { origin: 'upload-autorun' }
    );
  });

  test('keeps RUN_ALREADY_ACTIVE on run conflicts', async () => {
    const http = client();
    http.post.mockRejectedValue(httpError(409, 'RUN_ALREADY_ACTIVE'));

    const error = await createViewerResultsRepository(http)
      .runModel({ studyInstanceUID: '1.2.3', modelRef: 'model-1' })
      .catch(caught => caught);

    expect(error).toMatchObject({ status: 409, errorCode: 'RUN_ALREADY_ACTIVE' });
    expect(http.post).toHaveBeenCalledWith(
      '/v1/inference/worklist/studies/1.2.3/models/model-1/run',
      {}
    );
  });

  test('keeps the two numbers of a run refused for want of stored series', async () => {
    const http = client();
    http.post.mockRejectedValue({
      response: {
        status: 409,
        data: {
          success: false,
          errorCode: 'NOT_ENOUGH_SERIES_STORED',
          message: 'The exam is not complete.',
          data: { needed: 4, stored: 3 },
        },
      },
    });

    const error = await createViewerResultsRepository(http)
      .runModel({ studyInstanceUID: '1.2.3', modelRef: 'model-1' })
      .catch(caught => caught);

    expect(error).toMatchObject({
      status: 409,
      errorCode: 'NOT_ENOUGH_SERIES_STORED',
      details: { needed: 4, stored: 3 },
    });
  });

  test('sends the selected series in the run request and omits an empty list', async () => {
    const http = client();
    http.post.mockResolvedValue({
      data: { success: true, message: 'created', data: { runId: 'r' } },
    });
    const repo = createViewerResultsRepository(http);

    await repo.runModel({
      studyInstanceUID: '1.2.3',
      modelRef: 'container-1',
      modality: 'XA',
      seriesInstanceUIDs: ['series-1', ' series-2 '],
    });
    expect(http.post).toHaveBeenLastCalledWith(
      '/v1/inference/worklist/studies/1.2.3/models/container-1/run',
      { modality: 'XA', seriesInstanceUIDs: ['series-1', 'series-2'] }
    );

    await repo.runModel({
      studyInstanceUID: '1.2.3',
      modelRef: 'container-1',
      seriesInstanceUIDs: [],
    });
    expect(http.post).toHaveBeenLastCalledWith(
      '/v1/inference/worklist/studies/1.2.3/models/container-1/run',
      {}
    );
  });

  test('loads the status of a run and its executions', async () => {
    const http = client();
    http.get.mockResolvedValue({
      data: {
        success: true,
        message: 'ok',
        data: {
          runId: 'run 2',
          phase: 'TERMINAL',
          outcome: 'FAILED',
          executions: [
            { executionId: 'execution-2', status: 'failed', errorMessage: 'boom' },
            {
              executionId: 'execution-3',
              status: 'skipped',
              skipReason: { code: 'NO_USABLE_DICOM', message: 'No diagnostic videos' },
              completedAt: '2026-11-26T09:09:42-05:00',
            },
            null,
          ],
        },
      },
    });

    const status = await createViewerResultsRepository(http).loadRunStatus('run 2');

    expect(http.get).toHaveBeenCalledWith('/v1/inference/processing/runs/run%202', {
      timeout: 30_000,
    });
    expect(status).toEqual({
      phase: 'TERMINAL',
      outcome: 'FAILED',
      executions: [
        {
          executionId: 'execution-2',
          status: 'failed',
          errorMessage: 'boom',
          skipReasonCode: null,
          skipReasonMessage: null,
          completedAt: null,
        },
        {
          executionId: 'execution-3',
          status: 'skipped',
          errorMessage: null,
          skipReasonCode: 'NO_USABLE_DICOM',
          skipReasonMessage: 'No diagnostic videos',
          completedAt: '2026-11-26T09:09:42-05:00',
        },
      ],
    });
  });

  test('reports whether a run can still be cancelled only when the backend says so', async () => {
    const http = client();
    const respond = (data: Record<string, unknown>) =>
      http.get.mockResolvedValue({ data: { success: true, message: 'ok', data } });
    const queued = { phase: 'QUEUED', outcome: null, executions: [] };

    respond({ ...queued, cancellable: true });
    expect(await createViewerResultsRepository(http).loadRunStatus('run-2')).toEqual({
      ...queued,
      cancellable: true,
    });

    respond({ ...queued, cancellable: false });
    expect((await createViewerResultsRepository(http).loadRunStatus('run-2')).cancellable).toBe(
      false
    );

    respond({ ...queued, cancellable: 'true' });
    expect(await createViewerResultsRepository(http).loadRunStatus('run-2')).not.toHaveProperty(
      'cancellable'
    );
  });

  test('finds the newest run of the study that computes each model', async () => {
    const http = client();
    const run = (runNumber: number, modelName: string) => ({
      runId: `run-${runNumber}`,
      runNumber,
      executions: [
        { executionId: `other-${runNumber}`, modelName: 'Other' },
        { executionId: `execution-${runNumber}`, modelName },
      ],
    });
    http.get.mockResolvedValue({
      data: {
        success: true,
        data: { runs: [run(1, 'DeepCORO'), run(3, 'DeepCORO'), run(4, 'PanEcho')] },
      },
    });
    const repository = createViewerResultsRepository(http);
    expect(await repository.findModelRuns!('1.2.3', ['DeepCORO', 'PanEcho', 'Unknown'])).toEqual(
      new Map([
        ['DeepCORO', { runId: 'run-3', executionId: 'execution-3' }],
        ['PanEcho', { runId: 'run-4', executionId: 'execution-4' }],
      ])
    );
    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.get).toHaveBeenCalledWith(
      '/v1/inference/worklist/studies/1.2.3/runs?limit=25&offset=0',
      { timeout: 30_000 }
    );
  });

  test('a run of another procedure phase is never the run that was already active', async () => {
    const http = client();
    http.get.mockResolvedValue({
      data: {
        success: true,
        data: {
          runs: [
            {
              runId: 'run-2',
              runNumber: 2,
              executions: [{ executionId: 'execution-2', modelName: 'JEPA', runPhase: 'post_pci' }],
            },
            {
              runId: 'run-1',
              runNumber: 1,
              executions: [{ executionId: 'execution-1', modelName: 'JEPA' }],
            },
          ],
        },
      },
    });

    expect(await createViewerResultsRepository(http).findModelRuns!('1.2.3', ['JEPA'])).toEqual(
      new Map([['JEPA', { runId: 'run-1', executionId: 'execution-1' }]])
    );
  });

  test('reads every completed run of a model from the run history, page after page', async () => {
    const http = client();
    const execution = (id: string, modelName: string, status = 'completed') => ({
      executionId: id,
      modelName,
      modelVersion: '0.1.7',
      status,
      completedAt: '2026-11-10T10:00:00Z',
    });
    const page = (runs: unknown[], hasMore: boolean) => ({
      data: { success: true, data: { runs, limit: 100, offset: 0, hasMore } },
    });
    http.get
      .mockResolvedValueOnce(
        page(
          [
            {
              runId: 'run-2',
              trigger: 'VIEWER_REQUEST',
              executions: [
                execution('execution-2', 'EchoAlign'),
                execution('other', 'PanEcho'),
                execution('failed', 'EchoAlign', 'failed'),
              ],
            },
          ],
          true
        )
      )
      .mockResolvedValueOnce(
        page(
          [
            {
              runId: 'run-1',
              trigger: 'AUTO',
              // Its name before it was renamed.
              executions: [execution('execution-1', 'EchoAlign (research use only)')],
            },
          ],
          false
        )
      );
    const reported = mapViewerModelResult(
      { modelName: 'EchoAlign', modelVersion: '0.1.14', containerId: 'c-1', reportAvailable: true },
      '1.2.3'
    )!;

    const { runs, isComplete } = await createViewerResultsRepository(http).loadModelRuns!(reported);

    expect(isComplete).toBe(true);
    expect(http.get.mock.calls.map(([url]) => url)).toEqual([
      '/v1/inference/worklist/studies/1.2.3/runs?limit=100&offset=0',
      '/v1/inference/worklist/studies/1.2.3/runs?limit=100&offset=1',
    ]);
    expect(runs.map(run => [run.runId, run.executionId, run.trigger])).toEqual([
      ['run-2', 'execution-2', 'VIEWER_REQUEST'],
      ['run-1', 'execution-1', 'AUTO'],
    ]);
    expect(runs[1]).toMatchObject({
      studyInstanceUID: '1.2.3',
      modelName: 'EchoAlign',
      modelVersion: '0.1.7',
      containerId: 'c-1',
      selectedViews: null,
      bestRun: false,
    });
    // Not recorded in the history: never said to be "all series" or without labels.
    expect(runs[1]).not.toHaveProperty('dispatchSeriesInstanceUIDs');
    expect(runs[1]).not.toHaveProperty('labels');

    http.get.mockReset().mockResolvedValue({ data: { success: true, data: {} } });
    await expect(createViewerResultsRepository(http).loadModelRuns!(reported)).rejects.toThrow(
      'The runs response is invalid.'
    );
  });

  describe('the runs of the history that are not those of the model for the exam', () => {
    const loadRuns = async (pages: unknown[], overrides: Record<string, unknown> = {}) => {
      const http = client();
      for (const data of pages) {
        http.get.mockResolvedValueOnce({ data: { success: true, data } });
      }
      const reported = mapViewerModelResult(
        { modelName: 'PanEcho', modality: 'echocardiogram', reportAvailable: true, ...overrides },
        '1.2.3'
      )!;
      const history = await createViewerResultsRepository(http).loadModelRuns!(reported);
      const offsets = http.get.mock.calls.map(([url]) => Number(/offset=(\d+)/.exec(url)![1]));
      return { ...history, ids: history.runs.map(item => item.executionId), offsets };
    };
    const historyRun = (
      number: number,
      run: Record<string, unknown> = {},
      execution: Record<string, unknown> = {}
    ) => ({
      runId: `run-${number}`,
      studyInstanceUID: '1.2.3',
      executions: [
        {
          executionId: `execution-${number}`,
          modelName: 'PanEcho',
          status: 'completed',
          ...execution,
        },
      ],
      ...run,
    });

    test('a run declared of another procedure phase is not an older diagnostic run', async () => {
      const { ids } = await loadRuns([
        {
          runs: [
            historyRun(1),
            historyRun(2, {}, { runPhase: 'post_pci' }),
            historyRun(3, {}, { runPhase: 'diagnostic' }),
            historyRun(4, {}, { phasePlan: { phase: 'post_pci', declared: true } }),
          ],
          hasMore: false,
        },
      ]);
      expect(ids).toEqual(['execution-1', 'execution-3']);
    });

    test('a run of another exam is never one of this exam', async () => {
      const { ids, isComplete } = await loadRuns([
        {
          runs: [
            historyRun(1),
            historyRun(2, { studyInstanceUID: '9.9.9' }),
            historyRun(3, { studyInstanceUID: ' 1.2.3 ' }),
            // An api-pacs that does not say it: asked for this exam.
            historyRun(4, { studyInstanceUID: undefined }),
          ],
          hasMore: false,
        },
      ]);
      expect(ids).toEqual(['execution-1', 'execution-3', 'execution-4']);
      expect(isComplete).toBe(true);
    });

    test('a run that moved to the next page is there once, and short pages skip none', async () => {
      const { ids, offsets, isComplete } = await loadRuns([
        { runs: [historyRun(5), historyRun(4)], hasMore: true },
        { runs: [historyRun(4), historyRun(3)], hasMore: true },
        { runs: [historyRun(2)], hasMore: false },
      ]);
      expect(ids).toEqual(['execution-5', 'execution-4', 'execution-3', 'execution-2']);
      expect(offsets).toEqual([0, 2, 4]);
      expect(isComplete).toBe(true);
    });

    test('an empty page ends the reading', async () => {
      const { ids, offsets, isComplete } = await loadRuns([
        { runs: [historyRun(1)], hasMore: true },
        { runs: [], hasMore: true },
        { runs: [historyRun(9)], hasMore: false },
      ]);
      expect([ids, offsets]).toEqual([['execution-1'], [0, 1]]);
      // The backend still says that there are more.
      expect(isComplete).toBe(false);
    });

    test('a history longer than what is read is not complete', async () => {
      const pages = Array.from({ length: 21 }, (_, page) => ({
        runs: [historyRun(page)],
        hasMore: true,
      }));
      const { offsets, isComplete } = await loadRuns(pages);
      expect(offsets).toHaveLength(20);
      expect(isComplete).toBe(false);
    });

    // As stored by study-service, or the DICOM modality of the request.
    test.each([
      ['echocardiogram', ['echocardiogram', 'US', 'us', null], ['MR', 'angiogram', 'unknown']],
      ['angiogram', ['XA', 'Angiogram'], ['US', 'CT']],
      ['chest_xray', ['chest_xray', 'CR', 'DX'], ['CT', 'unknown']],
      ['CT', ['ct', 'unknown'], ['MR', 'XA']],
      // study-service has one name for CT, MR, PT...
      ['unknown', ['unknown', 'CT', 'MR'], ['XA', 'US']],
      ['device-x', ['Device-X'], ['US']],
      [null, ['US', 'XA', null], []],
    ])('a model run on %s', async (modality, same, others) => {
      const runs = [...same, ...others].map((value, index) =>
        historyRun(index, {}, { modality: value })
      );
      const { ids } = await loadRuns([{ runs, hasMore: false }], { modality });
      expect(ids).toEqual(same.map((_, index) => `execution-${index}`));
    });
  });

  test('reports run status request failures with their status', async () => {
    const http = client();
    http.get.mockRejectedValue(httpError(404, 'MISSING_RECORD'));

    const error = await createViewerResultsRepository(http)
      .loadRunStatus('run-2')
      .catch(caught => caught);

    expect(error).toMatchObject({ status: 404, errorCode: 'MISSING_RECORD' });
  });

  test('declares the procedure phase of a run on picked series, and only then', async () => {
    const http = client();
    http.post.mockResolvedValue({ data: { success: true, data: { runId: 'run-2' } } });
    const repository = createViewerResultsRepository(http);

    await repository.runModel({
      studyInstanceUID: '1.2.3',
      modelRef: 'container-1',
      seriesInstanceUIDs: ['1.2.3.10'],
      runPhase: ' post_pci ',
    });
    expect(http.post).toHaveBeenLastCalledWith(
      '/v1/inference/worklist/studies/1.2.3/models/container-1/run',
      { seriesInstanceUIDs: ['1.2.3.10'], runPhase: 'post_pci' }
    );

    // Automatic selection: the server plans the phases; none is declared.
    await repository.runModel({
      studyInstanceUID: '1.2.3',
      modelRef: 'container-1',
      runPhase: 'post_pci',
    });
    expect(http.post).toHaveBeenLastCalledWith(
      '/v1/inference/worklist/studies/1.2.3/models/container-1/run',
      {}
    );

    await repository.runModel({
      studyInstanceUID: '1.2.3',
      modelRef: 'container-1',
      seriesInstanceUIDs: ['1.2.3.10'],
      runPhase: null,
    });
    expect(http.post).toHaveBeenLastCalledWith(
      '/v1/inference/worklist/studies/1.2.3/models/container-1/run',
      { seriesInstanceUIDs: ['1.2.3.10'] }
    );
  });

  test('a result of another phase keeps the ids of its request apart, and says when declared', async () => {
    const http = client();
    (window as unknown as { config?: Record<string, unknown> }).config = {
      phases: { enabled: true },
    };
    try {
      http.get.mockResolvedValue({
        data: {
          success: true,
          data: {
            studyInstanceUID: '1.2.3',
            results: [
              {
                modelName: 'DeepCORO-JEPA',
                modelVersion: '2.2.14',
                studyServiceJobId: 'job-post',
                runId: 'run-9',
                executionId: 'execution-9',
                completedAt: '2026-11-13T10:00:00Z',
                reportAvailable: true,
                runPhase: 'post_pci',
                dispatchSeriesInstanceUIDs: ['1.2.3.10'],
                phasePlan: { phase: 'post_pci', planned: true, declared: true },
              },
            ],
          },
        },
      });

      const { results, phaseOnly } =
        await createViewerResultsRepository(http).loadLatestResultsByPhase!('1.2.3');
      const [entry] = [...results.flatMap(item => item.phaseResults ?? []), ...phaseOnly];

      expect(entry).toMatchObject({
        runPhase: 'post_pci',
        runId: null,
        executionId: null,
        phaseRunId: 'run-9',
        phaseExecutionId: 'execution-9',
        phasePlan: { declared: true },
      });

      // api-pacs names the run of a declared post-PCI result and no execution (its execution
      // report is refused): the result is still its job, and its report the job's.
      const [row] = http.get.mock.calls[0] ? [http.get.mock.results[0]] : [];
      const listed = (await row.value).data.data.results[0];
      delete listed.executionId;
      const again = await createViewerResultsRepository(http).loadLatestResultsByPhase!('1.2.3');
      const [declared] = [
        ...again.results.flatMap(item => item.phaseResults ?? []),
        ...again.phaseOnly,
      ];
      expect(declared).toMatchObject({ runId: null, executionId: null, phaseRunId: 'run-9' });
      expect(declared).not.toHaveProperty('phaseExecutionId');
      http.get.mockResolvedValue({ data: { success: true, data: { htmlBase64: 'PGI+PC9iPg==' } } });
      await createViewerResultsRepository(http).loadReport(declared, 'fr');
      expect(http.get).toHaveBeenLastCalledWith(
        '/v1/inference/worklist/studies/1.2.3/jobs/job-post/report?language=fr',
        { timeout: 60_000 }
      );
    } finally {
      (window as unknown as { config?: Record<string, unknown> }).config = {};
    }
  });
});
