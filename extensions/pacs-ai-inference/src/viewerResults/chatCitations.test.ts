import {
  findResultForCitation,
  resolveCitationResultActions,
  type ModelResultCitation,
} from './chatCitations';
import type { ViewerModelResult } from './types';

const STUDY_UID = '2.25.900000000000000000000000000000000000001';

function result(overrides: Partial<ViewerModelResult> = {}): ViewerModelResult {
  return {
    studyInstanceUID: STUDY_UID,
    modelName: 'DeepCORO-JEPA',
    modelVersion: '2.0.0',
    modality: 'angiogram',
    modelId: 'model-1',
    artifactModelId: 'deepcoro-jepa',
    containerId: 'container-1',
    runId: 'run-1',
    executionId: 'execution-1',
    studyServiceJobId: 'job-1',
    completedAt: '2026-11-13T09:00:00-05:00',
    trigger: 'AUTO',
    selectedViews: null,
    reportAvailable: true,
    ...overrides,
  };
}

function citation(overrides: Partial<ModelResultCitation> = {}): ModelResultCitation {
  return {
    modelName: 'DeepCORO-JEPA',
    modelVersion: '2.0.0',
    studyInstanceUID: STUDY_UID,
    studyServiceJobId: 'job-1',
    completedAt: '2026-11-13T09:00:00-05:00',
    ...overrides,
  };
}

describe('findResultForCitation', () => {
  it('matches on study, model name and study-service job', () => {
    const jepa = result();
    const cto = result({ modelName: 'DeepCORO-CTO', studyServiceJobId: 'job-2' });

    expect(findResultForCitation(citation(), [cto, jepa])).toBe(jepa);
    expect(
      findResultForCitation(citation({ modelName: 'DeepCORO-CTO', studyServiceJobId: 'job-2' }), [
        cto,
        jepa,
      ])
    ).toBe(cto);
  });

  it('goes by the job and never by the completion time', () => {
    const byTime = result({ studyServiceJobId: 'job-0' });
    const byJob = result({ completedAt: '2026-11-14T10:00:00-05:00' });

    expect(findResultForCitation(citation(), [byTime, byJob])).toBe(byJob);
    expect(findResultForCitation(citation(), [byTime])).toBeNull();
    expect(findResultForCitation(citation({ completedAt: null }), [byJob])).toBe(byJob);
  });

  it('does not match another model, another job or another study', () => {
    const stored = result();

    expect(findResultForCitation(citation({ modelName: 'DeepCORO-CTO' }), [stored])).toBeNull();
    expect(findResultForCitation(citation({ studyServiceJobId: 'job-9' }), [stored])).toBeNull();
    expect(findResultForCitation(citation({ studyInstanceUID: '1.2.3' }), [stored])).toBeNull();
    expect(findResultForCitation(citation(), [])).toBeNull();
  });
});

describe('findResultForCitation never opens a near match', () => {
  it.each(['modelName', 'studyInstanceUID', 'studyServiceJobId'] as const)(
    'needs %s on both sides',
    field => {
      for (const missing of ['', ' ']) {
        const blank = { [field]: missing };
        expect(findResultForCitation(citation(blank), [result()])).toBeNull();
        expect(findResultForCitation(citation(), [result(blank)])).toBeNull();
        expect(findResultForCitation(citation(blank), [result(blank)])).toBeNull();
      }
    }
  );

  it('refuses the job of a citation that does not say its exam', () => {
    // The job may be the one of another exam, which the viewer does not hold.
    expect(findResultForCitation(citation({ studyInstanceUID: null }), [result()])).toBeNull();
  });

  it.each([
    ['without a zone', '2026-11-13T09:00:00', '2026-11-13 09:00:00'],
    ['in the hour that comes twice', '2026-11-01 01:30:00', '2026-11-01 01:30:00'],
    ['never set', '0000-00-00T00:00:00', '0000-00-00 00:00:00'],
    ['of one instant', '2026-11-13T09:00:00-05:00', '2026-11-13T14:00:00Z'],
  ])('refuses a run without a job whatever its time: %s', (_, stored, cited) => {
    const noJob = { studyServiceJobId: null };
    expect(
      findResultForCitation(citation({ ...noJob, completedAt: cited }), [
        result({ ...noJob, completedAt: stored }),
      ])
    ).toBeNull();
  });

  it('refuses another version, not one that is missing', () => {
    const stored = result();
    const unversioned = result({ modelVersion: null });
    expect(findResultForCitation(citation({ modelVersion: '2.1.0' }), [stored])).toBeNull();
    expect(findResultForCitation(citation({ modelVersion: 'v2.0.0' }), [stored])).toBe(stored);
    expect(findResultForCitation(citation({ modelVersion: null }), [stored])).toBe(stored);
    expect(findResultForCitation(citation(), [unversioned])).toBe(unversioned);
  });

  it('finds a run that is not the default one', () => {
    const second = result({ studyServiceJobId: 'job-2', executionId: 'execution-2' });
    const reported = result({ runs: [result(), second] });
    expect(findResultForCitation(citation({ studyServiceJobId: 'job-2' }), [reported])).toBe(
      second
    );
    // The default run is the result itself, which holds the list of the others.
    expect(findResultForCitation(citation(), [reported])).toBe(reported);
  });

  it('refuses two modalities of one processing run', () => {
    for (const studyServiceJobId of [null, 'job-1']) {
      const run = { executionId: null, studyServiceJobId };
      const runs = [result(run), result({ ...run, modality: 'echo' })];
      expect(findResultForCitation(citation({ studyServiceJobId }), runs)).toBeNull();
    }
  });

  it('refuses two runs of one job when one has no execution', () => {
    const other = result({
      runId: 'run-2',
      executionId: null,
      modelVersion: '2.1.0',
      completedAt: '2026-11-14T09:00:00Z',
    });
    expect(findResultForCitation(citation({ modelVersion: null }), [result(), other])).toBeNull();
  });

  it.each([
    ['executionId', 'execution-2'],
    ['executionId', null],
    ['runId', 'run-2'],
    ['modelVersion', null],
    ['modality', 'echo'],
    ['completedAt', '2026-11-13T14:00:00Z'],
  ])('refuses two results of one job that differ by %s (%s)', (field, value) => {
    const other = result({ [field]: value });
    expect(findResultForCitation(citation(), [result(), other])).toBeNull();
    expect(findResultForCitation(citation(), [result({ runs: [other] })])).toBeNull();
  });
});

describe('resolveCitationResultActions', () => {
  const openResult = jest.fn();
  const loadExecutionResult = jest.fn().mockResolvedValue({ result: { syntax_score: 8 } });

  beforeEach(() => {
    openResult.mockClear();
    loadExecutionResult.mockClear();
  });

  it('opens the matched result and loads the raw data of its execution', async () => {
    const stored = result();
    const actions = resolveCitationResultActions(citation(), {
      canViewResults: true,
      results: [stored],
      openResult,
      loadExecutionResult,
    });

    actions.open?.();
    expect(openResult).toHaveBeenCalledWith(stored);
    await expect(actions.loadRawResult?.()).resolves.toEqual({ result: { syntax_score: 8 } });
    expect(loadExecutionResult).toHaveBeenCalledWith({
      runId: 'run-1',
      executionId: 'execution-1',
    });
  });

  it('offers no raw data for a result without a model execution', () => {
    const actions = resolveCitationResultActions(citation(), {
      canViewResults: true,
      results: [result({ runId: null, executionId: null })],
      openResult,
      loadExecutionResult,
    });

    expect(actions.open).not.toBeNull();
    expect(actions.loadRawResult).toBeNull();
  });

  it('offers nothing for a result the viewer does not hold', () => {
    expect(
      resolveCitationResultActions(citation({ modelName: 'DeepCORO-CTO' }), {
        canViewResults: true,
        results: [result()],
        openResult,
        loadExecutionResult,
      })
    ).toEqual({ open: null, loadRawResult: null, loading: false });

    expect(
      resolveCitationResultActions(citation(), {
        canViewResults: true,
        results: [],
        resultsLoading: true,
        openResult,
      })
    ).toEqual({ open: null, loadRawResult: null, loading: true });
  });

  it('offers nothing to a user who may not view stored results', () => {
    expect(
      resolveCitationResultActions(citation(), {
        canViewResults: false,
        results: [result()],
        resultsLoading: true,
        openResult,
        loadExecutionResult,
      })
    ).toEqual({ open: null, loadRawResult: null });
  });
});

describe('the coverage of the cited run', () => {
  const actionsFor = (cited: ViewerModelResult) =>
    resolveCitationResultActions(citation(), {
      canViewResults: true,
      results: [cited],
      openResult: jest.fn(),
    });

  it('says what the run was read on, as the viewer holds it', () => {
    const examCoverage = { kind: 'partial', seriesRead: 6, seriesAnnounced: 14, reason: 'viewer' };
    expect(actionsFor(result({ examCoverage })).examCoverage).toEqual(examCoverage);
  });

  it('says nothing for a run without the rule', () => {
    expect(actionsFor(result())).not.toHaveProperty('examCoverage');
  });
});
