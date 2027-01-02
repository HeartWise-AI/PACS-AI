import type { HeadlineLine } from '@pacs-ai/extension-core/src/studyList/headlines';
import type {
  ProcessingRunDetailDTO,
  WorklistStudyStatusDTO,
} from '@pacs-ai/extension-core/src/studyProcessing/restDTO';
import {
  mapProcessingRun,
  mapWorklistStudyStatus,
} from '@pacs-ai/extension-core/src/studyProcessing/restMapper';
import { byTopic, newestRun, readOn } from './newerRun';

const MODELS = ['DeepCORO-JEPA', 'CathEF-CLIP'];
const PARTIAL = { kind: 'partial', seriesRead: 8, seriesAnnounced: 14, reason: null };

/** What the status and the run routes both send of a run. */
const facts = (runNumber: number, outcome: ProcessingRunDetailDTO['outcome'], failed = 0) => ({
  runId: `run-${runNumber}`,
  studyInstanceUID: '1.2.3',
  runNumber,
  trigger: 'MANUAL_REPROCESS' as const,
  phase: outcome ? ('TERMINAL' as const) : ('PROCESSING' as const),
  outcome,
  attentionRequired: false,
  attentionReasons: [],
  expectedModels: 2,
  pendingModels: 0,
  queuedModels: 0,
  runningModels: outcome ? 0 : 2,
  completedModels: outcome ? 2 - failed : 0,
  failedModels: failed,
  skippedModels: 0,
  cancelledModels: 0,
  activeModels: outcome ? 0 : 2,
  version: 1,
  startedAt: '2026-12-30T10:00:00Z',
  completedAt: outcome ? `2026-12-30T1${runNumber}:00:00Z` : null,
  createdAt: '2026-12-30T10:00:00Z',
  updatedAt: `2026-12-30T1${runNumber}:00:00Z`,
});

/** A run as the viewer has it from the body of the run route. */
const run = (
  runNumber: number,
  outcome: ProcessingRunDetailDTO['outcome'],
  failed: string[] = [],
  examCoverage?: typeof PARTIAL,
  changes: Partial<ProcessingRunDetailDTO> = {}
) =>
  mapProcessingRun({
    ...facts(runNumber, outcome, failed.length),
    executions: MODELS.map((modelName, index) => ({
      executionId: `execution-${runNumber}-${index}`,
      modelName,
      modelVersion: '1.0.0',
      modality: 'XA',
      status: failed.includes(modelName) ? 'failed' : outcome ? 'completed' : 'running',
      errorMessage: null,
      skipReason: null,
      startedAt: '2026-12-30T10:00:00Z',
      completedAt: null,
      updatedAt: '2026-12-30T10:00:00Z',
      ...(examCoverage ? { examCoverage } : {}),
    })),
    ...changes,
  });
const status = (
  runNumber: number,
  outcome: WorklistStudyStatusDTO['outcome'],
  examCoverage?: typeof PARTIAL
) =>
  mapWorklistStudyStatus({
    ...facts(runNumber, outcome),
    ingestionStatus: 'RETRIEVED',
    retrievalState: null,
    retrievalError: null,
    ...(examCoverage ? { examCoverage } : {}),
  });

const linesOf = (...runIds: string[]) => runIds.map(runId => ({ runId }) as HeadlineLine);
const failedIn = ({ failedModels }: ReturnType<typeof newestRun>) =>
  failedModels.map(({ modelName }) => modelName);
const FIRST = new Date('2026-12-30T11:00:00Z');

test('results of the newest run: nothing but its failed models', () => {
  const said = newestRun(
    linesOf('run-2'),
    [run(1, 'SUCCESS'), run(2, 'PARTIAL_SUCCESS', ['DeepCORO-JEPA'])],
    null
  );
  expect(failedIn(said)).toEqual(['DeepCORO-JEPA']);
  expect(said).toMatchObject({ newer: null, isProvisional: false });
});

// The steps of the review: run 2 fails, whole or for one model, and run 1 has the results.
test('results of an earlier run: the failed models of the newest, and that it failed', () => {
  const all = newestRun(
    linesOf('run-1', 'run-1'),
    [run(2, 'FAILED', MODELS), run(1, 'SUCCESS')],
    null
  );
  expect(failedIn(all)).toEqual(MODELS);
  expect(all.newer).toEqual({ state: 'failed', some: false, since: FIRST, undated: false });

  const one = newestRun(
    linesOf('run-1', 'run-2'),
    [run(2, 'PARTIAL_SUCCESS', ['DeepCORO-JEPA']), run(1, 'SUCCESS')],
    null
  );
  expect(failedIn(one)).toEqual(['DeepCORO-JEPA']);
  expect(one.newer).toEqual({ state: 'partly_failed', some: true, since: FIRST, undated: false });
});

test('a newer run that the list knows and the history does not yet', () => {
  const first = [run(1, 'SUCCESS')];
  expect(newestRun(linesOf('run-1'), first, status(2, null)).newer).toEqual({
    state: 'running',
    some: false,
    since: FIRST,
    undated: false,
  });
  // Its results are not known here: it is not said to have ended.
  expect(newestRun(linesOf('run-1'), first, status(2, 'SUCCESS')).newer?.state).toBe('other');
  expect(newestRun(linesOf('run-1'), first, status(2, 'SUCCESS', PARTIAL))).toMatchObject({
    isProvisional: true,
    newer: { state: 'provisional' },
  });
  // Without the history the date is not known.
  expect(newestRun(linesOf('run-1'), [], status(2, null)).newer).toMatchObject({
    since: null,
    undated: true,
  });
});

test('a newer run is provisional by one of its models, or by the status of the list', () => {
  const provisional = { isProvisional: true, newer: { state: 'provisional' } };
  const byModel = run(2, 'SUCCESS', [], PARTIAL);
  // Where the run route says it.
  expect(byModel.examCoverage).toBeUndefined();
  expect(newestRun(linesOf('run-1'), [byModel, run(1, 'SUCCESS')], null)).toMatchObject(
    provisional
  );
  const runs = [run(2, 'SUCCESS'), run(1, 'SUCCESS')];
  expect(newestRun(linesOf('run-1'), runs, status(2, 'SUCCESS', PARTIAL))).toMatchObject(
    provisional
  );
  // The status of another run says nothing of this one.
  expect(newestRun(linesOf('run-1'), runs, status(1, 'SUCCESS', PARTIAL))).toMatchObject({
    isProvisional: false,
    newer: { state: 'ended' },
  });
  // One that failed in part is provisional too.
  const partly = run(2, 'PARTIAL_SUCCESS', ['DeepCORO-JEPA'], PARTIAL);
  expect(newestRun(linesOf('run-1'), [partly, run(1, 'SUCCESS')], null)).toMatchObject({
    isProvisional: true,
    newer: { state: 'partly_failed' },
  });
});

test('"has ended" is never said in doubt', () => {
  const state = (newest: ReturnType<typeof run>) =>
    newestRun(linesOf('run-1'), [newest, run(1, 'SUCCESS')], null).newer?.state;
  expect(state(run(2, 'SUCCESS'))).toBe('ended');
  expect(state(run(2, 'SUCCESS', [], undefined, { executions: [] }))).toBe('other');
  expect(state(run(2, 'NO_RESULT'))).toBe('no_result');
  expect(state(run(2, 'SUCCESS', [], undefined, { trigger: 'LEGACY_IMPORT' }))).toBe('other');
  const unknown = { phase: 'PAUSED' } as unknown as Partial<ProcessingRunDetailDTO>;
  expect(state(run(2, null, [], undefined, unknown))).toBe('other');
});

test('what cannot be placed', () => {
  const runs = [run(2, 'SUCCESS'), run(1, 'SUCCESS')];
  // A run that api-pacs did not start, and one that nothing is known of.
  expect(newestRun(linesOf(''), runs, null).newer).toBeNull();
  expect(newestRun(linesOf('run-9'), [run(1, 'SUCCESS')], null).newer).toBeNull();
  expect(newestRun([], runs, null).newer).toBeNull();
});

test('an earlier run that is older than those loaded: a notice without its date', () => {
  const said = newestRun(linesOf('run-1', 'run-9'), [run(9, 'SUCCESS'), run(8, 'SUCCESS')], null);
  expect(said.newer).toEqual({ state: 'ended', some: true, since: null, undated: true });
  // The date of another one is known: it is given, and that one has none.
  const both = newestRun(
    linesOf('run-8', 'run-1', 'run-9'),
    [run(9, 'SUCCESS'), run(8, 'SUCCESS')],
    null
  );
  expect(both.newer).toEqual({
    state: 'ended',
    some: true,
    since: new Date('2026-12-30T18:00:00Z'),
    undated: true,
  });
});

test('when the results were read: of one run, of several, and what is not known', () => {
  const runs = [run(3, 'SUCCESS'), run(2, 'SUCCESS'), run(1, 'SUCCESS')];
  const at = (runNumber: number) => new Date(`2026-12-30T1${runNumber}:00:00Z`);
  expect(readOn(linesOf('run-2', 'run-2'), runs)).toEqual({
    count: 1,
    run: runs[1],
    between: [at(2), at(2)],
    undated: 0,
  });
  expect(readOn(linesOf('run-3', 'run-1', 'run-2', 'run-1'), runs)).toEqual({
    count: 3,
    run: null,
    between: [at(1), at(3)],
    undated: 0,
  });
  expect(readOn(linesOf('run-3', 'run-0', 'run-1'), runs)).toEqual({
    count: 3,
    run: null,
    between: [at(1), at(3)],
    undated: 1,
  });
  expect(readOn(linesOf('run-0', 'run-9'), runs)).toMatchObject({ between: null, undated: 2 });
  expect(readOn(linesOf(''), runs)).toMatchObject({ count: 1, run: null, between: null });
  const imported = [run(1, 'SUCCESS', [], undefined, { trigger: 'LEGACY_IMPORT' })];
  expect(readOn(linesOf('run-1'), imported).between).toBeNull();
});

test('the lines of an organ are together, the abnormal first, and none is lost', () => {
  const line = (topic: string, text: string, level = 'none') =>
    ({ topic: { fr: topic, en: topic }, text: { fr: text, en: text }, level }) as HeadlineLine;
  const lines = [
    line('VG', '1'),
    line('AO', '2'),
    line('VD', '3', 'normal'),
    line('AO', '4', 'abnormal'),
    line('VG', '5'),
    line('AO', '2'),
  ];
  const shown = byTopic(lines).map(group => group.map(({ topic, text }) => topic.fr + text.fr));
  expect(shown).toEqual([['AO4', 'AO2', 'AO2'], ['VG1', 'VG5'], ['VD3']]);
});

test.each([null, '2026-12-29T08:00:00Z'])(
  'an imported result is of an earlier run, without a date: %s',
  completedAt => {
    const imported = run(1, 'SUCCESS', [], undefined, { trigger: 'LEGACY_IMPORT', completedAt });
    const runs = [run(2, 'SUCCESS'), imported];
    expect(newestRun(linesOf('run-1', 'run-2'), runs, null).newer).toEqual({
      state: 'ended',
      some: true,
      since: null,
      undated: true,
    });
    // The caption says the same: no date of import.
    const second = new Date('2026-12-30T12:00:00Z');
    expect(readOn(linesOf('run-1', 'run-2'), runs)).toMatchObject({
      between: [second, second],
      undated: 1,
    });
    // Also when the list knows a newer run than the history.
    expect(newestRun(linesOf('run-1'), [imported], status(2, 'SUCCESS')).newer).toEqual({
      state: 'other',
      some: false,
      since: null,
      undated: true,
    });
  }
);
