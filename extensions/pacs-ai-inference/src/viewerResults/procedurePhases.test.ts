import fs from 'fs';
import path from 'path';
import type { UpstreamInputsDeclaration } from '@pacs-ai/extension-core/src/api/inferenceDTO';
import { upstreamRunsByRole } from '../upstreamInputs/upstreamInputs';
import {
  groupPhaseResults,
  mapPhasePlan,
  menuPhaseLines,
  missingPhase,
  phaseLabel,
  phaseName,
  phaseOnlyResults,
  planWarningText,
  resultPhase,
} from './procedurePhases';
import {
  describeResultRun,
  findLatestResultForModel,
  findRunResult,
  isSameResultRun,
  viewerResultKey,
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

  test('switch off: a result of another phase that a backend sends is dropped, not read as diagnostic', async () => {
    const http = phaseHttp();
    http.get.mockResolvedValue({ data: twoPhasePayload });
    const off = await load(http);

    expect(JSON.stringify(off)).not.toMatch(/runPhase|phasePlan|phaseResults/);
    expect(off.map(result => result.studyServiceJobId)).toEqual(['job-diag']);
    expect(off[0].runs?.map(run => run.studyServiceJobId)).toEqual(['job-diag']);
    expect(JSON.stringify(off)).not.toContain('job-post');
    // The answer of an api-pacs that knows no phase is read the same.
    expect(off).toEqual(await load(phaseHttp(diagnosticOnlyPayload)));
  });

  test('switch off: the phase is read from the plan too, and from the listed runs', async () => {
    const [postPci, diagnostic] = twoPhasePayload.results;
    const { runPhase: _runPhase, ...planOnly } = postPci;
    const http = phaseHttp();
    http.get.mockResolvedValue({
      data: {
        results: [
          planOnly,
          { ...diagnostic, runs: [...diagnostic.runs, { ...postPci.runs[0], bestRun: false }] },
        ],
      },
    });
    const off = await load(http);

    expect(off.map(result => result.studyServiceJobId)).toEqual(['job-diag']);
    expect(off[0].runs?.map(run => run.studyServiceJobId)).toEqual(['job-diag']);
  });

  test('switch off, a post-PCI result alone: the exam has no result', async () => {
    const http = phaseHttp();
    http.get.mockResolvedValue({ data: phasePayload({ diagnostic: null }) });

    expect(await load(http)).toEqual([]);
  });

  test('a post-PCI result is its job, also when a backend gives it the diagnostic execution', async () => {
    setPhasesSwitch(true);
    const [postPci, diagnostic] = twoPhasePayload.results;
    const shared = { runId: 'run-diag', executionId: 'execution-diag' };
    const http = phaseHttp({
      results: [
        { ...postPci, ...shared, runs: postPci.runs.map(run => ({ ...run, ...shared })) },
        diagnostic,
      ],
    });
    const [result] = await load(http);
    const [other] = result.phaseResults!;

    expect([other.runId, other.executionId, other.studyServiceJobId]).toEqual([
      null,
      null,
      'job-post',
    ]);
    expect(other.runs?.map(run => [run.runId, run.executionId])).toEqual([[null, null]]);
    expect(isSameResultRun(result, other)).toBe(false);
    expect(viewerResultKey(result)).not.toBe(viewerResultKey(other));
    // Even unmapped ids never make the two phases one run, nor one report.
    const sameIds = { ...other, ...shared };
    expect(isSameResultRun(result, sameIds)).toBe(false);
    expect(viewerResultKey({ ...result, studyServiceJobId: null, completedAt: null })).not.toBe(
      viewerResultKey({ ...sameIds, studyServiceJobId: null, completedAt: null })
    );
    await createViewerResultsRepository(http).loadReport(sameIds, 'en');
    expect(http.get.mock.calls.at(-1)?.[0]).toBe(
      `/v1/inference/worklist/studies/${PHASE_STUDY}/jobs/job-post/report?language=en`,
      { timeout: 60_000 }
    );
  });

  // A backend that names the phase on the result only: its listed runs name none.
  const unphasedRuns = (ids: Record<string, unknown> = {}) => {
    const [postPci, diagnostic] = twoPhasePayload.results;
    const { runPhase: _phase, phasePlan: _plan, ...run } = postPci.runs[0];
    return {
      results: [
        {
          ...postPci,
          ...ids,
          runs: [
            { ...run, ...ids, bestRun: true },
            {
              ...run,
              ...ids,
              bestRun: false,
              studyServiceJobId: 'job-post-earlier',
              completedAt: '2026-12-28T15:11:00Z',
            },
          ],
        },
        diagnostic,
      ],
    };
  };

  test.each([
    ['without ids', {}],
    [
      'with the ids of the diagnostic execution',
      { runId: 'run-diag', executionId: 'execution-diag' },
    ],
  ])(
    'the listed runs of a post-PCI result that name no phase are post-PCI runs (%s)',
    async (_name, ids) => {
      setPhasesSwitch(true);
      const [result] = await load(phaseHttp(unphasedRuns(ids)));
      const [other] = result.phaseResults!;

      expect(other.runs?.map(run => run.studyServiceJobId)).toEqual([
        'job-post',
        'job-post-earlier',
      ]);
      for (const run of [other, ...other.runs!]) {
        expect(run.runPhase).toBe('post_pci');
        expect(resultPhase(run)).toBe('post_pci');
        expect([run.runId, run.executionId]).toEqual([null, null]);
        expect(describeResultRun(run, other.runs!).trigger).toBe('auto');
      }
      expect(isSameResultRun(other.runs![0], other)).toBe(true);
      // None of them is a run of the diagnostic result.
      expect(listResultRuns(result).map(run => run.studyServiceJobId)).toEqual(['job-diag']);
    }
  );

  test('a listed run that names another phase than its result is not one of its runs', async () => {
    setPhasesSwitch(true);
    const [postPci, diagnostic] = twoPhasePayload.results;
    const [result] = await load(
      phaseHttp({
        results: [{ ...postPci, runs: [...postPci.runs, diagnostic.runs[0]] }, diagnostic],
      })
    );

    expect(result.phaseResults![0].runs?.map(run => run.studyServiceJobId)).toEqual(['job-post']);
  });

  test('a diagnostic result and its unphased runs are read as before the phases', async () => {
    const off = await load(phaseHttp(diagnosticOnlyPayload));
    setPhasesSwitch(true);
    const on = await load(phaseHttp(diagnosticOnlyPayload));

    expect(on).toEqual(off);
    expect(JSON.stringify(on)).not.toContain('runPhase');
  });

  test('a post-PCI result without a job has no report to open, never the diagnostic execution', async () => {
    setPhasesSwitch(true);
    const [postPci, diagnostic] = twoPhasePayload.results;
    const http = phaseHttp({
      results: [
        {
          ...postPci,
          studyServiceJobId: null,
          runId: 'run-diag',
          executionId: 'execution-diag',
          runs: [],
        },
        diagnostic,
      ],
    });
    const [result] = await load(http);
    const [other] = result.phaseResults!;

    expect([other.runId, other.executionId, other.studyServiceJobId]).toEqual([null, null, null]);
    // Even unmapped, with the ids of the execution: the report is not asked from it.
    await createViewerResultsRepository(http)
      .loadReport({ ...other, runId: 'run-diag', executionId: 'execution-diag' }, 'en')
      .catch(() => undefined);
    expect(http.get.mock.calls.some(([url]) => String(url).includes('/processing/runs/'))).toBe(
      false
    );
  });

  test('the result of a phase is the one on the whole exam, whichever finished last', () => {
    const [postPci, diagnostic] = twoPhasePayload.results.map(
      entry => mapViewerModelResult(entry, PHASE_STUDY, false, true)!
    );
    const whole = {
      ...postPci,
      studyServiceJobId: 'job-whole',
      completedAt: '2026-12-28T15:11:00Z',
    };
    // On a part of the exam, and finished after the run on the whole exam.
    const early = {
      ...postPci,
      studyServiceJobId: 'job-early',
      completedAt: '2026-12-28T15:13:00Z',
      examCoverage: { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' },
    };
    for (const others of [
      [whole, early],
      [early, whole],
    ]) {
      expect(
        groupPhaseResults([...others, diagnostic])[0].phaseResults?.map(
          result => result.studyServiceJobId
        )
      ).toEqual(['job-whole']);
      expect(phaseOnlyResults(others).map(result => result.studyServiceJobId)).toEqual([
        'job-whole',
      ]);
    }
    // Two of the same kind: the newest, as before.
    expect(
      phaseOnlyResults([whole, { ...early, examCoverage: undefined }]).map(
        result => result.studyServiceJobId
      )
    ).toEqual(['job-early']);
  });

  test('one model named "XA" and "angiogram": its post-PCI result is not taken for another model', () => {
    const [postPci, diagnostic] = twoPhasePayload.results.map(
      entry => mapViewerModelResult(entry, PHASE_STUDY, false, true)!
    );
    const results = [
      { ...postPci, modality: 'XA' },
      { ...diagnostic, modelName: 'DeepCORO-JEPA' },
    ];

    expect(phaseOnlyResults(results)).toEqual([]);
    expect(
      groupPhaseResults(results)[0].phaseResults?.map(result => result.studyServiceJobId)
    ).toEqual(['job-post']);
    // Another modality is another model.
    expect(
      phaseOnlyResults([{ ...postPci, modality: 'US' }, diagnostic]).map(
        result => result.studyServiceJobId
      )
    ).toEqual(['job-post']);
  });

  test('a post-PCI job has no trigger: an automatic run, not an old one', async () => {
    setPhasesSwitch(true);
    const [result] = await load();
    const [other] = result.phaseResults!;

    expect(other.trigger).toBeNull();
    expect(describeResultRun(other, [other]).trigger).toBe('auto');
    // A diagnostic job without a trigger is still one of before the runs.
    expect(describeResultRun({ ...result, trigger: null, phasePlan: null }, [result]).trigger).toBe(
      'legacy'
    );
    // One that study-service planned for a phase is a run of today.
    const planned = { ...result, trigger: null, phasePlan: mapPhasePlan({ phase: 'diagnostic' }) };
    expect(describeResultRun(planned, [planned]).trigger).toBe('planned');
  });

  test('the plan of a run whose phase the user declared says so', () => {
    const declared = mapPhasePlan({
      phase: 'post_pci',
      reason: 'user_declared',
      declaredDisagreesWithEvidence: true,
    })!;
    expect(declared.declared).toBe(true);
    expect(declared.declaredDisagreesWithEvidence).toBe(true);

    const planned = mapPhasePlan({ phase: 'post_pci', reason: 'after_pci_on_treated_side' })!;
    expect(planned.declared).toBeUndefined();
    expect(planned.declaredDisagreesWithEvidence).toBeUndefined();
    // Only the boolean true counts.
    expect(
      mapPhasePlan({ phase: 'post_pci', declaredDisagreesWithEvidence: 'true' })!
        .declaredDisagreesWithEvidence
    ).toBeUndefined();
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

  test('a side that does not say whether it was treated says nothing of it', () => {
    const plan = mapPhasePlan({
      sides: { left: { videos: 4 }, right: { videos: 1, treated: false } },
    })!;

    expect(plan.sides.left?.treated).toBeNull();
    expect(plan.sides.right?.treated).toBe(false);
  });

  test('in another language than French or English, the viewer names the phase', () => {
    const plan = mapPhasePlan({ label: { fr: 'Post-ICP', en: 'Post-PCI' } });
    const t = (key: string) => `<${key}>`;

    expect(phaseName('post_pci', plan, 'fr', t)).toBe('Post-ICP');
    expect(phaseName('post_pci', plan, 'en-US', t)).toBe('Post-PCI');
    expect(phaseName('post_pci', plan, 'es', t)).toBe('<ViewerPhasePostPci>');
    expect(phaseName('diagnostic', plan, 'zh', t)).toBe('<ViewerPhaseDiagnostic>');
    expect(phaseName('staged', null, 'es', t)).toBe('<ViewerPhaseOther>');
  });

  test('every language of the viewer has the words of the phases', () => {
    const locales = path.resolve(__dirname, '../../../pacs-ai-core/src/locales');
    const keys = (language: string) =>
      Object.keys(
        JSON.parse(fs.readFileSync(path.join(locales, language, 'AIModelButton.json'), 'utf-8'))
      )
        .filter(key => key.startsWith('ViewerPhase'))
        .sort();

    expect(keys('en-US')).toContain('ViewerPhasePostPci');
    for (const language of ['fr', 'de', 'es', 'ar', 'zh']) {
      expect(keys(language)).toEqual(keys('en-US'));
    }
  });

  test('a sentence without its language is English: not shown in French', () => {
    const plan = mapPhasePlan({ warning: 'Read after stenting.' });

    expect(planWarningText(plan, 'en')).toBe('Read after stenting.');
    expect(planWarningText(plan, 'fr')).toBeNull();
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

describe('menu lines of provisional results', () => {
  test('the line of a provisional result says so, the others do not', async () => {
    setPhasesSwitch(true);
    const [diagnostic] = await load();
    const [postPci] = diagnostic.phaseResults ?? [];
    const lines = JSON.parse(
      menuPhaseLines({
        ...diagnostic,
        phaseResults: [
          {
            ...postPci,
            examCoverage: { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' },
          },
        ],
      })!
    );

    expect(lines.map((line: { provisional?: boolean }) => line.provisional)).toEqual([
      undefined,
      true,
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
