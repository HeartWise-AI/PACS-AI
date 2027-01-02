import type { GetInferenceAvailableModelsResponse } from '@pacs-ai/extension-core/src/api/inferenceDTO';
import type { ViewerModelResult } from '../viewerResults/types';
import {
  createUpstreamInputsSource,
  mapDerivedUpstreamInputs,
  upstreamInputsOf,
  upstreamRunsByRole,
} from './upstreamInputs';

jest.mock('@pacs-ai/extension-core/src/pacsAPIAxios', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('../viewerResults/viewerResultsRepository', () => ({
  createViewerResultsRepository: jest.fn(),
}));

const declaration = {
  modality: 'XA',
  roles: [
    { role: 'cathef', modelIds: ['CathEF_CLIP'], label: 'CathEF-CLIP', fields: ['ai_lvef_pct'] },
    {
      role: 'jepa',
      modelIds: ['DeepCORO_JEPA'],
      label: 'DeepCORO-JEPA',
      fields: ['ai_calcif_burden'],
    },
  ],
};
const result = (overrides: Partial<ViewerModelResult>): ViewerModelResult =>
  ({
    studyInstanceUID: 'study-1',
    modelName: 'CathEF-CLIP',
    modelVersion: '1.2.0',
    modality: 'XA',
    artifactModelId: 'CathEF_CLIP',
    studyServiceJobId: 'job-1',
    completedAt: '2026-12-14T12:00:00Z',
    ...overrides,
  }) as ViewerModelResult;
const model = (upstreamInputs: unknown) =>
  ({
    modelId: 'ventric angiogram',
    upstreamInputs,
  }) as unknown as GetInferenceAvailableModelsResponse;

describe('upstream model inputs', () => {
  it('never offers a provisional run as an upstream input', () => {
    const runs = upstreamRunsByRole(declaration, [
      result({
        studyServiceJobId: 'job-early',
        examCoverage: { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' },
      }),
      result({
        studyServiceJobId: 'job-unknown',
        examCoverage: {
          kind: 'partial',
          seriesRead: null,
          seriesAnnounced: null,
          reason: 'unknown',
        },
      }),
      result({
        studyServiceJobId: 'job-whole',
        completedAt: '2026-12-14T11:00:00Z',
        examCoverage: { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: 'complete_exam' },
      }),
      result({ studyServiceJobId: 'job-before', completedAt: '2026-12-14T10:00:00Z' }),
    ]);
    // The provisional runs are the newest: they are not the default either.
    expect(runs.cathef.map(run => run.jobId)).toEqual(['job-whole', 'job-before']);
  });

  it('reads a declaration and ignores a missing or malformed one', () => {
    expect(upstreamInputsOf(model(declaration))?.roles).toHaveLength(2);
    expect(upstreamInputsOf(model(undefined))).toBeNull();
    expect(upstreamInputsOf(model({ roles: [{ role: 'x' }] }))).toBeNull();
    expect(upstreamInputsOf(null)).toBeNull();
  });

  it('lists per role the completed whitelisted runs of the modality, newest first', () => {
    const older = result({
      studyServiceJobId: 'job-old',
      completedAt: '2026-12-01T12:00:00Z',
      modelVersion: '1.1.0',
    });
    // latest-results names the modality as the result does.
    const newer = result({ studyServiceJobId: 'job-new', modality: 'angiogram' });
    const runs = upstreamRunsByRole(declaration, [
      // The default ("best") run is not always the newest one.
      { ...older, runs: [older, newer] },
      result({ artifactModelId: 'DeepCORO_JEPA', studyServiceJobId: 'jepa-us', modality: 'echo' }),
      result({ artifactModelId: 'DeepCORO_JEPA', studyServiceJobId: null }),
      result({
        artifactModelId: 'DeepCORO_JEPA',
        studyServiceJobId: 'jepa-open',
        completedAt: null,
      }),
      result({ artifactModelId: 'DeepRV_CLIP', studyServiceJobId: 'not-whitelisted' }),
    ]);

    expect(runs.cathef.map(run => run.jobId)).toEqual(['job-new', 'job-old']);
    expect(runs.cathef[1]).toEqual({
      jobId: 'job-old',
      modelName: 'CathEF-CLIP',
      modelVersion: '1.1.0',
      completedAt: '2026-12-01T12:00:00Z',
    });
    expect(runs.jepa).toEqual([]);
  });

  it('keeps the values, sources and warnings of a preview answer', () => {
    const answer = {
      fields: {
        ai_lvef_pct: { value: 54.2, source: 'cathef', sameForAllModels: true },
        ai_calcif_burden: {
          value: 0.0401,
          source: 'jepa',
          sameForAllModels: false,
          columns: { AKI: 0.0401, 'MACE/HF': 0.0391 },
        },
        ai_occlusion_any: {
          value: 1.0,
          source: 'jepa',
          display: { en: 'Yes (probability 0.63)', fr: 'Oui (probabilité 0.63)', de: 'x' },
        },
        ai_mi: {
          value: 0,
          source: 'jepa',
          display: { en: 'D1 mild ~20% (flagged by the model, to verify)', fr: '' },
        },
        ai_flag_only: {
          value: 1,
          source: 'jepa',
          display: { en: '(flagged by the model, to verify)', fr: '' },
        },
        broken: 'x',
        nested: { value: { a: 1 }, display: 'text' },
      },
      warnings: ['one', 2],
    };
    const expected = {
      fields: {
        // Not a line of the models: as it is stored.
        ai_flag_only: {
          value: 1,
          source: 'jepa',
          sameForAllModels: true,
          columns: {},
          display: { en: '(flagged by the model, to verify)' },
        },
        ai_lvef_pct: { value: 54.2, source: 'cathef', sameForAllModels: true, columns: {} },
        ai_calcif_burden: {
          value: 0.0401,
          source: 'jepa',
          sameForAllModels: false,
          columns: { AKI: 0.0401, 'MACE/HF': 0.0391 },
        },
        ai_occlusion_any: {
          value: 1,
          source: 'jepa',
          sameForAllModels: true,
          columns: {},
          display: { en: 'Yes (probability 0.63)', fr: 'Oui (probabilité 0.63)' },
        },
        ai_mi: {
          value: 0,
          source: 'jepa',
          sameForAllModels: true,
          columns: {},
          display: { en: 'D1 mild ~20%' },
        },
        nested: { value: null, source: null, sameForAllModels: true, columns: {} },
      },
      warnings: ['one'],
    };

    expect(mapDerivedUpstreamInputs(answer)).toEqual(expected);
    expect(mapDerivedUpstreamInputs({ success: true, data: answer })).toEqual(expected);
    expect(mapDerivedUpstreamInputs(null)).toEqual({ fields: {}, warnings: [] });
  });

  it('asks the model for the values of the chosen runs', async () => {
    const post = jest.fn(async () => ({
      data: { success: true, data: { fields: {}, warnings: [] } },
    }));
    const loadLatestResults = jest.fn(async () => [result({})]);
    const source = createUpstreamInputsSource(model(declaration), {
      client: { post },
      loadLatestResults,
    });

    expect(await source?.loadRuns('study-1')).toEqual({
      cathef: [expect.objectContaining({ jobId: 'job-1' })],
      jepa: [],
    });
    await source?.derive('1.2/3', { cathef: 'job-1' });

    expect(post).toHaveBeenCalledWith(
      '/v1/inference/worklist/studies/1.2%2F3/models/ventric%20angiogram/derive-inputs',
      { upstreamRuns: { cathef: 'job-1' } }
    );
    expect(createUpstreamInputsSource(model(undefined))).toBeNull();
  });
});
