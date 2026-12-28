import fs from 'fs';
import path from 'path';
import type { UpstreamInputsDeclaration } from '@pacs-ai/extension-core/src/api/inferenceDTO';
import { upstreamRunsByRole } from '../upstreamInputs/upstreamInputs';
import {
  feedbackReportRef,
  groupPhaseResults,
  mapPhasePlan,
  menuPhaseLines,
  missingPhase,
  phaseLabel,
  phaseOnlyResults,
  planWarningText,
  resultPhase,
} from './procedurePhases';
import {
  findLatestResultForModel,
  findRunResult,
  listResultRuns,
  withRunLabels,
} from './viewerResultsModel';
import { createViewerResultsRepository, mapViewerModelResult } from './viewerResultsRepository';
import {
  diagnosticOnlyPayload,
  LATEST_RESULTS_URL,
  phaseHttp,
  phaseModel,
  phasePayload,
  PHASE_STUDY,
  postPciPlan,
  setPhasesSwitch,
  twoPhasePayload,
} from './procedurePhasesTestSupport';

afterEach(() => setPhasesSwitch(undefined));

const load = (http = phaseHttp()) =>
  createViewerResultsRepository(http).loadLatestResults(PHASE_STUDY);

describe('latest results and the procedure phases switch', () => {
  test.each([
    [undefined, LATEST_RESULTS_URL],
    [false, LATEST_RESULTS_URL],
    ['false', LATEST_RESULTS_URL],
    [true, `${LATEST_RESULTS_URL}?phases=all`],
    ['true', `${LATEST_RESULTS_URL}?phases=all`],
  ])('switch %s asks for %s', async (enabled, url) => {
    setPhasesSwitch(enabled);
    const http = phaseHttp();
    await load(http);

    expect(http.get.mock.calls.map(([asked]) => asked)).toEqual([url]);
  });

  test('switch off: phase fields a backend would send are not read', async () => {
    const http = phaseHttp();
    http.get.mockResolvedValue({ data: twoPhasePayload });
    const off = await load(http);

    expect(JSON.stringify(off)).not.toMatch(/runPhase|phasePlan|phaseResults/);
  });

  test('switch on, payload without phase fields: the results of the switch off', async () => {
    const off = await load(phaseHttp(diagnosticOnlyPayload));
    setPhasesSwitch(true);
    const on = await load(phaseHttp(twoPhasePayload, { older: true }));

    expect(on).toEqual(off);
  });

  test('two phases: the diagnostic result is the result, the post-PCI one is kept beside it', async () => {
    setPhasesSwitch(true);
    const results = await load();

    expect(results).toHaveLength(1);
    const [diagnostic] = results;
    expect(resultPhase(diagnostic)).toBe('diagnostic');
    expect(diagnostic.executionId).toBe('execution-diag');
    expect(listResultRuns(diagnostic).map(run => run.studyServiceJobId)).toEqual(['job-diag']);
    expect(diagnostic.phaseResults).toHaveLength(1);
    const [postPci] = diagnostic.phaseResults!;
    expect(postPci).toMatchObject({
      runPhase: 'post_pci',
      runId: null,
      executionId: null,
      studyServiceJobId: 'job-post',
    });
    expect(postPci.phasePlan?.sides.right).toEqual({
      videos: 1,
      treated: false,
      reason: 'few_videos',
    });
  });

  test('a post-PCI result changes nothing for the readers of the result of the model', async () => {
    const before = await load(phaseHttp(diagnosticOnlyPayload));
    setPhasesSwitch(true);
    const after = await load();
    const run = ({
      executionId,
      runId,
      studyServiceJobId,
      completedAt,
    }: (typeof after)[number]) => ({
      executionId,
      runId,
      studyServiceJobId,
      completedAt,
    });

    // The model's result (menu, auto-open, best run) and its runs.
    expect(run(findLatestResultForModel(phaseModel, after)!)).toEqual(
      run(findLatestResultForModel(phaseModel, before)!)
    );
    expect(after.flatMap(listResultRuns).map(run)).toEqual(before.flatMap(listResultRuns).map(run));
    // The result of a run that has just ended, looked up by its model.
    expect(
      findRunResult(after, { runId: 'run-diag', modelName: 'DeepCORO-JEPA' })?.executionId
    ).toBe('execution-diag');
    // How many models have a result.
    expect(after).toHaveLength(before.length);
  });

  test('the runs of a result are those of its own phase', () => {
    const [postPci, diagnostic] = twoPhasePayload.results;
    const mixed = { ...diagnostic, runs: [...diagnostic.runs, ...postPci.runs] };
    const mapped = [mixed, postPci].map(
      entry => mapViewerModelResult(entry, PHASE_STUDY, false, true)!
    );
    const [grouped] = groupPhaseResults(mapped);

    expect(grouped.runs?.map(item => item.studyServiceJobId)).toEqual(['job-diag']);
    expect(grouped.phaseResults?.[0].runs?.map(item => item.studyServiceJobId)).toEqual([
      'job-post',
    ]);
  });

  test('a post-PCI result without a diagnostic one is not taken for the result of the model', () => {
    const [postPci] = twoPhasePayload.results;
    const mapped = [mapViewerModelResult(postPci, PHASE_STUDY, false, true)!];

    expect(groupPhaseResults(mapped)).toEqual([]);
    expect(phaseOnlyResults(mapped).map(item => item.studyServiceJobId)).toEqual(['job-post']);
  });

  test('an exam with a post-PCI result only: no result for the readers, the post-PCI one beside', async () => {
    setPhasesSwitch(true);
    const http = phaseHttp(phasePayload({ diagnostic: null }));
    const repository = createViewerResultsRepository(http);

    expect(await repository.loadLatestResults(PHASE_STUDY)).toEqual([]);
    const byPhase = await repository.loadLatestResultsByPhase!(PHASE_STUDY);
    expect(byPhase.results).toEqual([]);
    expect(byPhase.phaseOnly.map(item => item.studyServiceJobId)).toEqual(['job-post']);
    // The picker of VENTRIC-AI reads the results: it offers nothing.
    expect(
      upstreamRunsByRole(
        {
          modality: 'XA',
          roles: [{ role: 'jepa', modelIds: ['DeepCORO_JEPA'], label: 'JEPA', fields: [] }],
        } as unknown as UpstreamInputsDeclaration,
        byPhase.results
      )
    ).toEqual({ jepa: [] });
  });

  test('a model with both phases has no phase-only result; the switch off has none', async () => {
    setPhasesSwitch(true);
    expect(
      (await createViewerResultsRepository(phaseHttp()).loadLatestResultsByPhase!(PHASE_STUDY))
        .phaseOnly
    ).toEqual([]);
    setPhasesSwitch(false);
    const http = phaseHttp();
    http.get.mockResolvedValue({ data: phasePayload({ diagnostic: null }) });
    const off = await createViewerResultsRepository(http).loadLatestResultsByPhase!(PHASE_STUDY);
    expect(off.phaseOnly).toEqual([]);
  });

  test('the labels of a post-PCI run are changed where it is kept', async () => {
    setPhasesSwitch(true);
    const results = await load();
    const [postPci] = results[0].phaseResults!;
    const [relabelled] = withRunLabels(results, postPci, ['POST-PCI']);

    expect(relabelled.labels).toEqual([]);
    expect(relabelled.phaseResults![0].labels).toEqual(['POST-PCI']);
    expect(relabelled.phaseResults![0].runs![0].labels).toEqual(['POST-PCI']);
  });
});

describe('VENTRIC-AI upstream runs', () => {
  const declaration = {
    modality: 'XA',
    roles: [
      { role: 'jepa', modelIds: ['DeepCORO_JEPA'], label: 'DeepCORO-JEPA', fields: ['ai_calcif'] },
    ],
  } as unknown as UpstreamInputsDeclaration;

  test('a post-PCI run is never offered nor preselected', async () => {
    const before = upstreamRunsByRole(declaration, await load(phaseHttp(diagnosticOnlyPayload)));
    setPhasesSwitch(true);
    const grouped = await load();

    expect(upstreamRunsByRole(declaration, grouped)).toEqual(before);
    expect(before.jepa.map(run => run.jobId)).toEqual(['job-diag']);

    // Even from a list that was not grouped (every phase as its own entry, the newest first).
    const raw = twoPhasePayload.results.map(
      entry => mapViewerModelResult(entry, PHASE_STUDY, false, true)!
    );
    expect(upstreamRunsByRole(declaration, raw)).toEqual(before);
  });
});

describe('phase plan', () => {
  test('is read without its identifiers', () => {
    const plan = mapPhasePlan({ ...postPciPlan, deviceViews: [3, 4] })!;

    expect(Object.keys(plan).sort()).toEqual(
      ['label', 'otherPhases', 'phase', 'planned', 'reason', 'sides', 'warning'].sort()
    );
    expect(mapPhasePlan(null)).toBeNull();
    expect(mapPhasePlan('post_pci')).toBeNull();
    expect(mapPhasePlan({ otherPhases: ['post_pci'] })?.otherPhases).toEqual([
      { phase: 'post_pci', planned: null, reason: null },
    ]);
  });

  test('names a phase: the plan first, then the viewer', () => {
    const plan = mapPhasePlan({ label: { fr: 'Après ICP', en: 'After PCI' } });

    expect(phaseLabel('post_pci', plan, 'fr')).toBe('Après ICP');
    expect(phaseLabel('post_pci', null, 'fr')).toBe('Post-ICP');
    expect(phaseLabel('post_pci', null, 'en')).toBe('Post-PCI');
    expect(phaseLabel('diagnostic', null, 'fr')).toBe('Diagnostic');
    expect(phaseLabel('diagnostic', null, 'en')).toBe('Diagnostic');
    expect(phaseLabel('staged', null, 'en')).toBeNull();
  });

  test('a warning code is never shown; a sentence is', () => {
    const warning = (value: unknown, language: 'en' | 'fr' = 'en') =>
      planWarningText(mapPhasePlan({ warning: value }), language);

    expect(warning('model_not_validated_after_stenting')).toBeNull();
    expect(warning(null)).toBeNull();
    expect(warning('Read after stenting.')).toBe('Read after stenting.');
    expect(warning({ fr: 'Lecture après stent.', en: 'Read after stenting.' }, 'fr')).toBe(
      'Lecture après stent.'
    );
  });

  test('says which phase was skipped, unless it has a result', () => {
    const skipped = mapPhasePlan({
      planned: true,
      otherPhases: [{ phase: 'post_pci', planned: false, reason: 'no_video' }],
    });

    expect(missingPhase(skipped, ['diagnostic'])).toEqual({
      phase: 'post_pci',
      reason: 'no_video',
    });
    expect(missingPhase(skipped, ['diagnostic', 'post_pci'])).toBeNull();
    expect(
      missingPhase(mapPhasePlan({ planned: true, otherPhases: [] }), ['diagnostic'])
    ).toBeNull();
    expect(missingPhase(null, ['diagnostic'])).toBeNull();
    // No diagnostic report among those shown: said, with the reason when the plan has it.
    const noDiagnostic = mapPhasePlan({
      phase: 'post_pci',
      planned: true,
      otherPhases: [{ phase: 'diagnostic', planned: false, reason: 'no_video' }],
    });
    expect(missingPhase(noDiagnostic, ['post_pci'])).toEqual({
      phase: 'diagnostic',
      reason: 'no_video',
    });
    expect(missingPhase(null, ['post_pci'])).toEqual({ phase: 'diagnostic', reason: null });
  });
});

describe('feedback on a phase report', () => {
  test('a post-PCI job is voted on under its own job; a diagnostic result as before', async () => {
    setPhasesSwitch(true);
    const [diagnostic] = await load();
    const [postPci] = diagnostic.phaseResults!;

    expect(feedbackReportRef(diagnostic)).toEqual({
      runId: 'run-diag',
      executionId: 'execution-diag',
      studyServiceJobId: 'job-diag',
    });
    expect(feedbackReportRef(postPci)).toEqual({
      runId: null,
      executionId: 'ss:job-post',
      studyServiceJobId: 'job-post',
    });
    // A diagnostic job without an execution has no thumbs, as before.
    expect(feedbackReportRef({ ...diagnostic, runId: null, executionId: null })).toBeNull();
  });
});

describe('menu lines', () => {
  test('none for one phase; the diagnostic line first for two', async () => {
    setPhasesSwitch(true);
    const [diagnostic] = await load();

    expect(menuPhaseLines({ ...diagnostic, phaseResults: undefined })).toBeNull();
    expect(menuPhaseLines(null)).toBeNull();
    expect(JSON.parse(menuPhaseLines(diagnostic)!)).toEqual([
      {
        phase: 'diagnostic',
        label: { fr: 'Diagnostic', en: 'Diagnostic' },
        completedAt: '2026-12-28T15:10:00Z',
      },
      {
        phase: 'post_pci',
        label: { fr: 'Post-ICP', en: 'Post-PCI' },
        completedAt: '2026-12-28T15:12:00Z',
      },
    ]);
  });
});

describe('nothing else asks for every phase', () => {
  // Study list badges, AI Predictions, run comparison, the chat, report templates and feedback
  // summaries read other routes of api-pacs, which answer with the diagnostic result.
  test('"phases=all" is written in one place of the viewer', () => {
    const extensions = path.resolve(__dirname, '../../..');
    const sources: string[] = [];
    const walk = (directory: string) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'node_modules' && entry.name !== 'dist') walk(full);
        } else if (
          /\.(ts|tsx|js|jsx)$/.test(entry.name) &&
          !/\.test\.|TestSupport/.test(entry.name)
        ) {
          sources.push(full);
        }
      }
    };
    fs.readdirSync(extensions)
      .filter(name => name.startsWith('pacs-ai-'))
      .forEach(name => walk(path.join(extensions, name, 'src')));

    const asking = sources
      .filter(file => /phases=all|phases:\s*'all'/.test(fs.readFileSync(file, 'utf-8')))
      .map(file => path.relative(extensions, file));
    expect(asking).toEqual(['pacs-ai-inference/src/viewerResults/viewerResultsRepository.ts']);
  });
});
