import {
  buildSelectedViewBadges,
  findDisplaySetsForSelectedView,
  bestRunWithLabel,
  describeResultRun,
  findFinalResultFor,
  findLatestResultForModel,
  isBetterResult,
  isSameResultPlace,
  resultFromPendingRun,
  withoutReplacedNotices,
  findPendingRunFailure,
  findResultForPendingRun,
  isResultForPendingRun,
  formatDicomTime,
  resolveFeedbackModel,
  resolveResultInput,
  resolveResultSeriesScope,
} from './viewerResultsModel';
import type { PendingViewerModelRun, SelectedView, ViewerModelResult } from './types';

function result(overrides: Partial<ViewerModelResult>): ViewerModelResult {
  return {
    studyInstanceUID: '1.2.3',
    modelName: 'DeepCORO-JEPA',
    modelVersion: '1.3.0',
    modality: 'angiogram',
    modelId: null,
    artifactModelId: null,
    containerId: null,
    runId: null,
    executionId: null,
    studyServiceJobId: null,
    completedAt: '2026-11-10T10:00:00Z',
    trigger: 'AUTO',
    selectedViews: null,
    reportAvailable: false,
    ...overrides,
  };
}

function view(overrides: Partial<SelectedView>): SelectedView {
  return {
    sopInstanceUID: null,
    seriesInstanceUID: null,
    viewLabel: null,
    order: 0,
    role: null,
    extra: null,
    ...overrides,
  };
}

describe('findLatestResultForModel', () => {
  test('matches by container id, then by the model-info id', () => {
    const byContainer = result({ containerId: 'container-1', runId: 'container' });
    const byArtifact = result({ artifactModelId: 'deepcoro-jepa', runId: 'artifact' });
    const model = {
      modelId: 'deepcoro-jepa',
      containerId: 'container-1',
      modelName: 'DeepCORO-JEPA',
      version: '1.3.0',
    };

    expect(findLatestResultForModel(model, [byArtifact, byContainer])).toBe(byContainer);
    expect(findLatestResultForModel({ ...model, containerId: 'other' }, [byArtifact])).toBe(
      byArtifact
    );
  });

  const byId = result({ modelId: 'model-1', modelVersion: '1.2.0', runId: 'by-id' });
  const byNameAndVersion = result({ runId: 'name-version' });
  const byNameOnly = result({ modelVersion: '0.9.0', runId: 'name-only' });

  test('prefers the registered model id', () => {
    expect(
      findLatestResultForModel(
        { modelId: 'model-1', modelName: 'DeepCORO-JEPA', version: '1.3.0' },
        [byNameAndVersion, byId]
      )
    ).toBe(byId);
  });

  test('falls back to name and version, then to name only', () => {
    const model = { modelId: 'other', modelName: 'DeepCORO-JEPA', version: '1.3.0' };
    expect(findLatestResultForModel(model, [byNameOnly, byNameAndVersion])).toBe(byNameAndVersion);
    expect(findLatestResultForModel({ ...model, version: '2.0.0' }, [byNameOnly])).toBe(byNameOnly);
    expect(findLatestResultForModel({ modelName: 'EchoPrime' }, [byNameOnly])).toBeNull();
  });

  test('ignores the study-service modality string and picks the newest match', () => {
    const older = result({ modality: 'angiogram', completedAt: '2026-11-01T00:00:00Z' });
    const newer = result({ modality: 'XA', completedAt: '2026-11-12T00:00:00Z' });
    expect(findLatestResultForModel({ modelName: 'DeepCORO-JEPA' }, [older, newer])).toBe(newer);
  });
});

describe('isResultForPendingRun', () => {
  const pending: PendingViewerModelRun = {
    key: 'model-1',
    studyInstanceUID: '1.2.3',
    modelId: 'model-1',
    containerId: 'container-1',
    modelName: 'DeepCORO-JEPA',
    modelVersion: '1.3.0',
    runId: 'run-2',
    executionId: 'execution-2',
    requestedAt: Date.parse('2026-11-13T10:00:00Z'),
    baselineCompletedAt: '2026-11-10T10:00:00Z',
  };

  test('a different execution from the same run is not our report', () => {
    const other = result({
      runId: pending.runId,
      executionId: 'other',
      completedAt: '2026-11-14T10:00:00Z',
    });
    expect(findResultForPendingRun(pending, [other])).toBeNull();
    expect(isResultForPendingRun({ ...other, runId: null }, pending)).toBe(false);
  });

  test('recognizes the run by execution or run id', () => {
    expect(isResultForPendingRun(result({ executionId: 'execution-2' }), pending)).toBe(true);
    expect(isResultForPendingRun(result({ runId: 'run-2' }), pending)).toBe(true);
    expect(
      isResultForPendingRun(
        result({ runId: 'run-1', executionId: 'execution-1', completedAt: '2026-11-13T11:00:00Z' }),
        pending
      )
    ).toBe(false);
  });

  test('recognizes any newer result for an already active run with unknown ids', () => {
    const unknownRun = { ...pending, runId: null, executionId: null };
    expect(
      isResultForPendingRun(
        result({ runId: 'run-9', completedAt: '2026-11-13T11:00:00Z' }),
        unknownRun
      )
    ).toBe(true);
    expect(isResultForPendingRun(result({ runId: 'run-1' }), unknownRun)).toBe(false);
  });

  test('uses completion time for rows without run identifiers', () => {
    expect(isResultForPendingRun(result({ completedAt: '2026-11-10T10:00:00Z' }), pending)).toBe(
      false
    );
    expect(isResultForPendingRun(result({ completedAt: '2026-11-13T10:05:00Z' }), pending)).toBe(
      true
    );
  });
});

describe('findPendingRunFailure', () => {
  const pending = {
    runId: 'run-2',
    executionId: 'execution-2',
  } as PendingViewerModelRun;
  const status = (
    executionStatus: string | null,
    phase = 'PROCESSING',
    outcome: string | null = null
  ) => ({
    phase,
    outcome,
    executions: [
      { executionId: 'execution-1', status: 'completed' },
      ...(executionStatus ? [{ executionId: 'execution-2', status: executionStatus }] : []),
    ],
  });

  test('reports the failed, cancelled or skipped execution of the run', () => {
    expect(findPendingRunFailure(status('failed'), pending)).toBe('failed');
    expect(findPendingRunFailure(status('cancelled'), pending)).toBe('cancelled');
    expect(findPendingRunFailure(status('skipped'), pending)).toBe('skipped');
  });

  test('keeps waiting while the execution is active or its result is being stored', () => {
    expect(findPendingRunFailure(status('queued'), pending)).toBeNull();
    expect(findPendingRunFailure(status('running'), pending)).toBeNull();
    expect(findPendingRunFailure(status('completed', 'TERMINAL', 'NO_RESULT'), pending)).toBeNull();
  });

  test('uses the terminal run outcome when the execution is not identified', () => {
    expect(findPendingRunFailure(status(null, 'TERMINAL', 'FAILED'), pending)).toBe('failed');
    expect(findPendingRunFailure(status(null, 'TERMINAL', 'SUCCESS'), pending)).toBeNull();
    expect(findPendingRunFailure(status(null, 'PROCESSING', null), pending)).toBeNull();
  });

  test('uses the only execution when the run request returned no execution id', () => {
    expect(
      findPendingRunFailure(
        {
          phase: 'TERMINAL',
          outcome: 'FAILED',
          executions: [{ executionId: 'x', status: 'skipped' }],
        },
        { ...pending, executionId: null }
      )
    ).toBe('skipped');
  });
});

describe('selected view badges', () => {
  const displaySets = [
    {
      displaySetInstanceUID: 'ds-1',
      SeriesInstanceUID: 'series-1',
      instances: [{ SOPInstanceUID: 'sop-1' }],
    },
    {
      displaySetInstanceUID: 'ds-2',
      SeriesInstanceUID: 'series-1',
      instances: [{ SOPInstanceUID: 'sop-2' }],
    },
    {
      displaySetInstanceUID: 'ds-3',
      SeriesInstanceUID: 'series-2',
      instances: [{ SOPInstanceUID: 'sop-3' }],
    },
  ];

  test('matches the first instance SOP UID of each multiframe display set', () => {
    expect(
      findDisplaySetsForSelectedView(
        view({ sopInstanceUID: 'sop-2', seriesInstanceUID: 'series-1' }),
        displaySets
      ).map(ds => ds.displaySetInstanceUID)
    ).toEqual(['ds-2']);
  });

  test('falls back to the series UID only when no SOP UID matches', () => {
    expect(
      findDisplaySetsForSelectedView(
        view({ sopInstanceUID: 'missing', seriesInstanceUID: 'series-2' }),
        displaySets
      ).map(ds => ds.displaySetInstanceUID)
    ).toEqual(['ds-3']);
    expect(
      findDisplaySetsForSelectedView(view({ sopInstanceUID: 'missing' }), displaySets)
    ).toEqual([]);
  });

  test('numbers badges in selection order and keeps null labels', () => {
    expect(
      buildSelectedViewBadges(
        [
          view({ sopInstanceUID: 'sop-3', viewLabel: 'RAO caudal' }),
          view({ sopInstanceUID: 'sop-1' }),
        ],
        displaySets
      )
    ).toEqual({
      'ds-3': { number: 1, viewLabel: 'RAO caudal' },
      'ds-1': { number: 2, viewLabel: null },
    });
    expect(buildSelectedViewBadges(null, displaySets)).toEqual({});
  });
});

describe('resolveResultSeriesScope', () => {
  const cine = (series: string, number: number, extra: Record<string, unknown> = {}) => ({
    StudyInstanceUID: '1.2.3',
    SeriesInstanceUID: series,
    Modality: 'XA',
    SeriesNumber: number,
    SeriesDescription: `Run ${number}`,
    numImageFrames: 60,
    isMultiFrame: true,
    ...extra,
  });
  const loaded = [
    cine('series-1', 1),
    // A second display set of the same series counts once.
    cine('series-1', 1),
    cine('series-2', 2),
    cine('series-3', 3),
    cine('series-4', 4, { SeriesDescription: '' }),
    // Not counted: another modality, a report, a still, another study.
    cine('ecg-1', 9, { Modality: 'ECG' }),
    cine('report-1', 10, { SeriesDescription: 'Rapport final' }),
    cine('still-1', 11, { numImageFrames: 1, isMultiFrame: false }),
    cine('other-study', 12, { StudyInstanceUID: '9.9.9' }),
  ];
  const scope = (dispatchSeriesInstanceUIDs: string[] | null | undefined, displaySets = loaded) =>
    resolveResultSeriesScope(
      { studyInstanceUID: '1.2.3', dispatchSeriesInstanceUIDs },
      displaySets
    );

  test('is unknown when the backend does not report the dispatched series', () => {
    expect(scope(undefined)).toBeNull();
  });

  test('repeated dispatch identifiers count only once', () => {
    expect(scope(['series-1', 'series-1'])).toEqual(scope(['series-1']));
  });

  test('a run without a recorded list covers all series', () => {
    expect(scope(null)).toEqual({ kind: 'all', series: [] });
    expect(scope([])).toEqual({ kind: 'all', series: [] });
  });

  test('a run on fewer series than the viewer offers is a subset', () => {
    expect(scope(['series-2', 'series-4'])).toEqual({
      kind: 'subset',
      used: 2,
      total: 4,
      series: [
        { seriesInstanceUID: 'series-2', seriesNumber: '2', description: 'Run 2' },
        { seriesInstanceUID: 'series-4', seriesNumber: '4', description: null },
      ],
    });
  });

  test('a run requested from the viewer on every series is not a subset', () => {
    // study-service also dispatches series the pop-up would not offer.
    const all = scope(['series-1', 'series-2', 'series-3', 'series-4', 'still-1', 'report-1']);
    expect(all?.kind).toBe('all');
    expect(all?.series).toHaveLength(6);
    expect(scope(['series-1', 'series-2', 'series-3', 'series-4'])?.kind).toBe('all');
  });

  test('counts used series the viewer has not loaded in the total', () => {
    expect(scope(['series-1', 'not-loaded'])).toMatchObject({ kind: 'subset', used: 2, total: 5 });
  });

  test('only reports the count when none of the used series is loaded', () => {
    expect(scope(['a', 'b'])).toEqual({ kind: 'count', used: 2, series: [] });
    expect(scope(['series-1'], [])).toEqual({ kind: 'count', used: 1, series: [] });
  });
});

describe('resolveFeedbackModel', () => {
  const question = {
    type: 'TEXT',
    questionEn: 'Why?',
    questionFr: 'Pourquoi ?',
    answerOptionsEn: null,
    answerOptionsFr: null,
  };
  const approve = [{ ...question, id: 'q-approve' }];
  const reject = [{ ...question, id: 'q-reject' }];
  const models = [
    {
      modelId: 'deepcoro-info',
      containerId: 'container-1',
      modelName: 'DeepCORO-JEPA',
      version: '1.3.0',
      approveFeedbackQuestionnaires: approve,
      rejectFeedbackQuestionnaires: reject,
    },
    {
      modelId: 'echo-info',
      containerId: 'container-2',
      modelName: 'EchoPrime',
      version: '2.0.0',
      approveFeedbackQuestionnaires: [],
      rejectFeedbackQuestionnaires: [],
    },
  ];

  test('uses the artifact model id and the result version, the legacy feedback key', () => {
    const model = resolveFeedbackModel(
      result({ artifactModelId: 'deepcoro-info', modelId: 'firestore-id' }),
      models
    );

    expect(model).toMatchObject({
      modelId: 'deepcoro-info',
      version: '1.3.0',
      containerId: 'container-1',
      rejectFeedbackQuestionnaires: reject,
    });
    expect(`${model!.modelId}-${model!.version}`).toBe('deepcoro-info-1.3.0');
  });

  test('falls back to the container match when the result has no artifact model id', () => {
    const model = resolveFeedbackModel(
      result({ modelName: 'Renamed', containerId: 'container-2', modelVersion: null }),
      models
    );

    expect(model).toMatchObject({ modelId: 'echo-info', version: '2.0.0' });
  });

  test('falls back to the model name match', () => {
    const model = resolveFeedbackModel(result({ modelName: 'EchoPrime', modelVersion: '9' }), [
      ...models,
      { ...models[1], modelId: 'echo-info-v9', version: '9' },
    ]);

    expect(model).toMatchObject({ modelId: 'echo-info-v9', version: '9' });
  });

  test('returns null when no model id is known', () => {
    expect(resolveFeedbackModel(result({ modelName: 'Unknown' }), models)).toBeNull();
    expect(resolveFeedbackModel(result({ modelName: 'Unknown' }), [])).toBeNull();
  });

  test('without a matching available model, keeps the thumbs and drops the questionnaires', () => {
    const model = resolveFeedbackModel(
      result({ modelName: 'Unknown', artifactModelId: 'retired-info' }),
      models
    );

    expect(model).toEqual({
      modelId: 'retired-info',
      version: '1.3.0',
      approveFeedbackQuestionnaires: [],
      rejectFeedbackQuestionnaires: [],
    });
  });

  test("keeps the result's version when the available model is newer", () => {
    const model = resolveFeedbackModel(
      result({ artifactModelId: 'deepcoro-info', modelVersion: '1.2.0' }),
      models
    );

    expect(model).toMatchObject({
      modelId: 'deepcoro-info',
      version: '1.2.0',
      rejectFeedbackQuestionnaires: [],
    });
    expect(
      resolveFeedbackModel(result({ artifactModelId: 'different' }), models)
        ?.approveFeedbackQuestionnaires
    ).toEqual([]);
  });
});

describe('resolveResultInput', () => {
  const cine = (
    series: string,
    number: number,
    time: string,
    extra: Record<string, unknown> = {}
  ) => ({
    StudyInstanceUID: '1.2.3',
    SeriesInstanceUID: series,
    Modality: 'XA',
    SeriesNumber: number,
    SeriesDescription: `Run ${number}`,
    numImageFrames: 60,
    isMultiFrame: true,
    instances: [
      {
        StudyDate: '20230123',
        AcquisitionDate: '20230123',
        AcquisitionTime: time,
        SeriesTime: '235959',
      },
    ],
    ...extra,
  });
  const loaded = [
    cine('series-5', 5, '102047.000000'),
    cine('series-2', 2, '100221.000000'),
    cine('series-9', 9, '104512'),
    cine('ivus-1', 1, '090000', { Modality: 'IVUS' }),
    cine('report-1', 10, '110000', { SeriesDescription: 'Rapport final' }),
    cine('other-study', 11, '090000', { StudyInstanceUID: '9.9.9' }),
  ];

  test('describes a single selected view series with study date and acquisition time', () => {
    const input = resolveResultInput(
      result({
        selectedViews: [view({ seriesInstanceUID: 'series-5' })],
        dispatchSeriesInstanceUIDs: ['series-2', 'series-5'],
      }),
      loaded
    );
    expect(input).toEqual({
      source: 'views',
      series: [
        {
          seriesInstanceUID: 'series-5',
          seriesNumber: '5',
          description: 'Run 5',
          acquiredAt: '2023-01-23 10:20',
        },
      ],
      seriesCount: 1,
      modality: 'XA',
      studyDate: '2023-01-23',
      acquiredFrom: '2023-01-23 10:20',
      acquiredTo: '2023-01-23 10:20',
    });
  });

  test('uses the dispatched series, ordered by number, when no views are recorded', () => {
    const input = resolveResultInput(
      result({ dispatchSeriesInstanceUIDs: ['series-9', 'series-2', 'unloaded'] }),
      loaded
    );
    expect(input?.source).toBe('dispatched');
    expect(input?.seriesCount).toBe(3);
    expect(input?.series.map(series => series.seriesNumber)).toEqual(['2', '9']);
    expect([input?.acquiredFrom, input?.acquiredTo]).toEqual([
      '2023-01-23 10:02',
      '2023-01-23 10:45',
    ]);
  });

  test('falls back to every eligible series of the model modality', () => {
    const input = resolveResultInput(result({ dispatchSeriesInstanceUIDs: null }), loaded);
    expect(input?.source).toBe('all');
    expect(input?.series.map(series => series.seriesNumber)).toEqual(['2', '5', '9']);
    expect(input?.modality).toBe('XA');
  });

  test('times the selected clip, matched by SOP, not the first clip of its series', () => {
    const clip = (sop: string, time: string) =>
      cine('series-7', 7, time, {
        instances: [
          {
            SOPInstanceUID: sop,
            StudyDate: '20230123',
            AcquisitionDate: '20230123',
            AcquisitionTime: time,
          },
        ],
      });
    const input = resolveResultInput(
      // The view records only its SOP.
      result({ selectedViews: [view({ sopInstanceUID: 'sop-b' })] }),
      [clip('sop-a', '100000'), clip('sop-b', '110000')]
    );
    expect(input?.source).toBe('views');
    expect(input?.series.map(series => [series.seriesNumber, series.acquiredAt])).toEqual([
      ['7', '2023-01-23 11:00'],
    ]);

    const all = resolveResultInput(result({}), [clip('sop-a', '100000'), clip('sop-b', '110000')]);
    expect([all?.acquiredFrom, all?.acquiredTo]).toEqual(['2023-01-23 10:00', '2023-01-23 11:00']);
  });

  test('describes ECG waveforms, which have no image frames', () => {
    const ecg = cine('ecg-1', 3, '080000', {
      Modality: 'ECG',
      numImageFrames: 0,
      isMultiFrame: false,
    });
    const input = resolveResultInput(result({ modality: 'ecg' }), [ecg, ...loaded]);
    expect(input?.series.map(series => series.seriesNumber)).toEqual(['3']);
    expect(input?.modality).toBe('ECG');
  });

  test('is null when nothing of the study is loaded', () => {
    expect(resolveResultInput(result({}), [])).toBeNull();
  });

  test('reads DICOM times with or without separators and rejects junk', () => {
    expect(formatDicomTime('102047.000000')).toBe('10:20');
    expect(formatDicomTime('10:20:47')).toBe('10:20');
    expect(formatDicomTime('10')).toBe('10:00');
    expect(formatDicomTime('9999')).toBeNull();
    expect(formatDicomTime(undefined)).toBeNull();
  });
});

describe('model not configured on the server', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { isModelNotConfiguredReason } = require('./viewerResultsModel');
  test('the study-service 422 is recognised, other reasons are not', () => {
    expect(
      isModelNotConfiguredReason(
        'study-service dispatch failed with status 422: {"detail":"Model MedGemma_1.5 is not configured"}'
      )
    ).toBe(true);
    expect(isModelNotConfiguredReason('Inference runtime was not available')).toBe(false);
    expect(isModelNotConfiguredReason(null)).toBe(false);
  });
});

describe('a provisional result and the result of the whole exam that replaces it', () => {
  const PARTIAL = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
  const WHOLE = { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: 'complete_exam' };
  const provisional = result({
    runId: 'partial-exam-1',
    executionId: 'execution-early',
    completedAt: '2026-11-10T10:00:00Z',
    examCoverage: PARTIAL,
  });
  const final = result({
    runId: 'run-2',
    executionId: 'execution-whole',
    completedAt: '2026-11-10T10:06:00Z',
    examCoverage: WHOLE,
  });

  test('the result of the whole exam of the same study, model, modality and phase replaces it', () => {
    expect(findFinalResultFor(provisional, [final])).toBe(final);
    // Listed among the runs of the reported result.
    const reported = { ...final, runs: [final, provisional] };
    expect(findFinalResultFor(provisional, [reported])).toBe(reported);
    // A result without coverage (the switch was turned off meanwhile) is final too.
    const plain = result({ executionId: 'execution-plain', completedAt: '2026-11-10T10:07:00Z' });
    expect(findFinalResultFor(provisional, [plain])).toBe(plain);
  });

  test('nothing replaces it while the exam has no other result than provisional ones', () => {
    const later = {
      ...provisional,
      executionId: 'execution-later',
      completedAt: '2026-11-10T10:03:00Z',
    };
    expect(findFinalResultFor(provisional, [])).toBeNull();
    expect(findFinalResultFor(provisional, [provisional])).toBeNull();
    expect(findFinalResultFor(provisional, [later])).toBeNull();
    expect(findFinalResultFor(provisional, [{ ...later, runs: [later, provisional] }])).toBeNull();
  });

  test.each([
    ['another study', { studyInstanceUID: '9.9.9' }],
    ['another model', { modelName: 'CathEF-CLIP' }],
    ['another modality', { modality: 'echo' }],
    ['another procedure phase', { runPhase: 'post_pci', studyServiceJobId: 'job-9' }],
  ])('a whole result of %s does not replace it', (_name, change) => {
    const other = { ...final, ...change };
    expect(findFinalResultFor(provisional, [other])).toBeNull();
    expect(isSameResultPlace(provisional, other)).toBe(false);
  });

  test('the whole result api-pacs reports replaces it although it finished first', () => {
    // Two runs overlapped: the one on the whole exam ended before the one on a part of it.
    const first = { ...final, completedAt: '2026-11-10T09:59:50Z' };
    expect(findFinalResultFor(provisional, [first])).toBe(first);
    const reported = { ...first, runs: [provisional, first] };
    expect(findFinalResultFor(provisional, [reported])).toBe(reported);
    // An older whole run that is only listed under a provisional reported result is not
    // the result of the exam: nothing replaces the provisional one.
    expect(
      findFinalResultFor(provisional, [{ ...provisional, runs: [provisional, first] }])
    ).toBeNull();
  });

  test('a result of the whole exam is the result of a model, whichever finished last', () => {
    const model = {
      modelId: null,
      containerId: null,
      modelName: 'DeepCORO-JEPA',
      version: '1.3.0',
    };
    const first = { ...final, completedAt: '2026-11-10T09:59:50Z' };
    expect(findLatestResultForModel(model, [provisional, first])).toBe(first);
    expect(findLatestResultForModel(model, [first, provisional])).toBe(first);
    expect(isBetterResult(first, provisional)).toBe(true);
    expect(isBetterResult(provisional, first)).toBe(false);
    // Between two of the same kind, the newest, as before.
    const later = { ...provisional, executionId: 'later', completedAt: '2026-11-10T10:03:00Z' };
    expect(findLatestResultForModel(model, [provisional, later])).toBe(later);
    expect(findLatestResultForModel(model, [final, first])).toBe(final);
  });

  test('a final result is replaced by nothing', () => {
    expect(findFinalResultFor(final, [{ ...final, executionId: 'execution-newer' }])).toBeNull();
    expect(findFinalResultFor(result({}), [final])).toBeNull();
  });

  test('the provisional result of another phase is replaced by the whole result of that phase', () => {
    const postPci = { runPhase: 'post_pci' };
    const early = { ...provisional, ...postPci, studyServiceJobId: 'job-early' };
    const whole = { ...final, ...postPci, studyServiceJobId: 'job-whole' };
    expect(findFinalResultFor(early, [{ ...final, phaseResults: [whole] }])).toBe(whole);
    expect(findFinalResultFor(early, [], [whole])).toBe(whole);
  });

  test('the notice of a newer result of the place evicts the provisional notice', () => {
    const other = result({ modelName: 'CathEF-CLIP', executionId: 'execution-cathef' });
    expect(withoutReplacedNotices([provisional, other], [final])).toEqual([other]);
    // A later provisional result of the place evicts the earlier one too.
    const later = { ...provisional, executionId: 'execution-later' };
    expect(withoutReplacedNotices([provisional], [later])).toEqual([]);
  });

  test('the notices of two final results of one place are both kept, as before', () => {
    const earlier = result({ executionId: 'execution-a' });
    const newer = result({ executionId: 'execution-b', completedAt: '2026-11-10T11:00:00Z' });
    expect(withoutReplacedNotices([earlier], [newer])).toEqual([earlier]);
    expect(withoutReplacedNotices([earlier], [earlier])).toEqual([]);
  });

  test('a provisional run is never described as the best run', () => {
    expect(describeResultRun({ ...provisional, bestRun: true }, [provisional]).best).toBe(false);
    expect(describeResultRun(provisional, [provisional]).best).toBe(false);
    expect(describeResultRun({ ...final, bestRun: true }, [final]).best).toBe(true);
    expect(describeResultRun(result({}), []).best).toBe(true);
  });

  test('the default run of a label is a run on the whole exam, whatever the counts and dates', () => {
    const early = {
      ...provisional,
      labels: ['DIAGNOSTIC'],
      eligibleVideoCount: 9,
      completedAt: '2026-11-10T12:00:00Z',
    };
    const whole = { ...final, labels: ['DIAGNOSTIC'], eligibleVideoCount: 4 };
    expect(bestRunWithLabel([early, whole], 'DIAGNOSTIC')).toBe(whole);
    // Only provisional runs carry the label: one of them is still its run.
    expect(bestRunWithLabel([early], 'DIAGNOSTIC')).toBe(early);
  });

  test('a run that has just completed keeps the coverage its run detail gives', () => {
    const pending = {
      key: 'k',
      studyInstanceUID: '1.2.3',
      modelId: null,
      containerId: null,
      modelName: 'DeepCORO-JEPA',
      modelVersion: '1.3.0',
      runId: 'run-1',
      executionId: 'execution-1',
      requestedAt: 0,
      baselineCompletedAt: null,
    };
    expect(resultFromPendingRun(pending, null, null, PARTIAL)?.examCoverage).toEqual(PARTIAL);
    expect(resultFromPendingRun(pending, null, null)).not.toHaveProperty('examCoverage');
  });
});
