import {
  findResultForCitation,
  isSameCompletionTime,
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

  it('prefers the job over the completion time', () => {
    const byTime = result({ studyServiceJobId: 'job-0' });
    const byJob = result({ completedAt: '2026-11-14T10:00:00-05:00' });

    expect(findResultForCitation(citation(), [byTime, byJob])).toBe(byJob);
  });

  it('compares the completion time only when neither has a job', () => {
    const stored = result({ studyServiceJobId: null });
    const cited = citation({ studyServiceJobId: null });
    expect(findResultForCitation(cited, [stored])).toBe(stored);
    expect(findResultForCitation(citation(), [stored])).toBeNull();
    expect(findResultForCitation(cited, [result()])).toBeNull();
  });

  it('does not match another model, another time or another study', () => {
    const stored = result();

    expect(findResultForCitation(citation({ modelName: 'DeepCORO-CTO' }), [stored])).toBeNull();
    expect(
      findResultForCitation(
        citation({ studyServiceJobId: 'job-9', completedAt: '2026-11-12T09:00:00-05:00' }),
        [stored]
      )
    ).toBeNull();
    expect(findResultForCitation(citation({ studyInstanceUID: '1.2.3' }), [stored])).toBeNull();
    expect(
      findResultForCitation(citation({ studyServiceJobId: 'job-9', completedAt: null }), [stored])
    ).toBeNull();
    // Computed when the question was asked, or not the default run: neither a job nor a time.
    expect(
      findResultForCitation(citation({ studyServiceJobId: null, completedAt: null }), [stored])
    ).toBeNull();
    expect(findResultForCitation(citation(), [])).toBeNull();
    expect(findResultForCitation(citation({ modelName: ' ' }), [stored])).toBeNull();
  });
});

describe('findResultForCitation never opens a near match', () => {
  it('refuses the run of another job that seems to have ended at the same time', () => {
    // Five hours apart, as the time of the citation has no zone.
    const other = result({ completedAt: '2026-11-13T04:00:00-05:00' });
    const cited = citation({ studyServiceJobId: 'job-2', completedAt: '2026-11-13 09:00:00' });
    expect(findResultForCitation(cited, [other])).toBeNull();
  });

  it.each([
    ['a run without a job', { studyServiceJobId: null }, { studyServiceJobId: 'job-2' }],
    ['a citation without a job', { studyServiceJobId: 'job-1' }, { studyServiceJobId: null }],
    ['neither with a job', { studyServiceJobId: null }, { studyServiceJobId: null }],
  ])('refuses a run five hours away: %s', (_, stored, cited) => {
    const held = result({ ...stored, completedAt: '2026-11-13T04:00:00-05:00' });
    // The UTC wall clock of the run, then its local one: neither says which it is.
    for (const completedAt of ['2026-11-13 09:00:00', '2026-11-13 04:00:00']) {
      expect(findResultForCitation(citation({ ...cited, completedAt }), [held])).toBeNull();
    }
  });

  it('refuses another version, and one that is not known when there is no job', () => {
    const stored = result();
    expect(findResultForCitation(citation({ modelVersion: '2.1.0' }), [stored])).toBeNull();
    expect(findResultForCitation(citation({ modelVersion: 'v2.0.0' }), [stored])).toBe(stored);
    expect(findResultForCitation(citation({ modelVersion: null }), [stored])).toBe(stored);

    const noJob = { studyServiceJobId: null };
    const cited = (modelVersion: string | null) => citation({ ...noJob, modelVersion });
    expect(findResultForCitation(cited('2.1.0'), [result(noJob)])).toBeNull();
    expect(findResultForCitation(cited(null), [result(noJob)])).toBeNull();
    for (const version of ['2.0.0', null]) {
      expect(
        findResultForCitation(cited(version), [result({ ...noJob, modelVersion: null })])
      ).toBeNull();
    }
  });

  it('needs the job when the citation does not say its exam', () => {
    const cited = { studyInstanceUID: null };
    const stored = result();
    expect(findResultForCitation(citation(cited), [stored])).toBe(stored);
    // The same job in two exams: not one result.
    expect(
      findResultForCitation(citation(cited), [stored, result({ studyInstanceUID: '1.2.3' })])
    ).toBeNull();
    expect(
      findResultForCitation(citation({ ...cited, studyServiceJobId: null }), [
        result({ studyServiceJobId: null }),
      ])
    ).toBeNull();
  });

  it('finds a run that is not the default one', () => {
    const second = result({ studyServiceJobId: 'job-2', executionId: 'execution-2' });
    const reported = result({ runs: [result(), second] });
    expect(findResultForCitation(citation({ studyServiceJobId: 'job-2' }), [reported])).toBe(
      second
    );
    // The default run is the result itself, which holds the list of the others.
    expect(findResultForCitation(citation(), [reported])).toBe(reported);
    const noJob = { studyServiceJobId: null };
    const reportedNoJob = result({ ...noJob, runs: [result(noJob)] });
    expect(findResultForCitation(citation(noJob), [reportedNoJob])).toBe(reportedNoJob);
  });

  it.each([
    ['with their executions', { executionId: 'execution-2' }, {}],
    [
      'that nothing tells apart',
      { executionId: null, runId: null },
      { executionId: null, runId: null },
    ],
  ])('refuses to choose between two runs of one version and time %s', (_, one, other) => {
    const noJob = { studyServiceJobId: null };
    const runs = [result({ ...noJob, ...one }), result({ ...noJob, ...other })];
    expect(findResultForCitation(citation(noJob), runs)).toBeNull();
  });
});

describe('isSameCompletionTime', () => {
  it('compares two instants whatever their zones', () => {
    expect(isSameCompletionTime('2026-11-13T09:00:00-05:00', '2026-11-13T14:00:00Z')).toBe(true);
    expect(isSameCompletionTime('2026-11-13T09:00:00.250-0500', '2026-11-13 14:00:00.25Z')).toBe(
      true
    );
    expect(isSameCompletionTime('2026-11-13T09:00:00-05:00', '2026-11-13T09:00:00Z')).toBe(false);
    expect(isSameCompletionTime('2026-11-13T09:00:00.250Z', '2026-11-13T09:00:00Z')).toBe(false);
  });

  it('compares a time without a zone only with another one', () => {
    expect(isSameCompletionTime('2026-11-13 09:00:00', '2026-11-13T09:00:00')).toBe(true);
    expect(isSameCompletionTime('2026-11-13 09:00:00', '2026-11-13 09:00:01')).toBe(false);
    for (const zoned of ['2026-11-13T09:00:00-05:00', '2026-11-13T04:00:00-05:00']) {
      expect(isSameCompletionTime('2026-11-13 09:00:00', zoned)).toBe(false);
      expect(isSameCompletionTime(zoned, '2026-11-13 09:00:00')).toBe(false);
    }
  });

  it('never matches a missing or unreadable time', () => {
    expect(isSameCompletionTime(null, null)).toBe(false);
    expect(isSameCompletionTime('', '2026-11-13T09:00:00Z')).toBe(false);
    expect(isSameCompletionTime('yesterday', 'yesterday')).toBe(false);
    expect(isSameCompletionTime('2026-13-45T09:00:00Z', '2026-13-45T09:00:00Z')).toBe(false);
  });
});

describe('resolveCitationResultActions', () => {
  const openResult = jest.fn();
  const loadExecutionResult = jest.fn().mockResolvedValue({ syntax_score: 8 });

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
    await expect(actions.loadRawResult?.()).resolves.toEqual({ syntax_score: 8 });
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
