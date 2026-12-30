import type { HeadlineLine } from '@pacs-ai/extension-core/src/studyList/headlines';
import type {
  ProcessingRun,
  StudyProcessingSummary,
} from '@pacs-ai/extension-core/src/studyProcessing/types';
import { newestRun } from './newerRun';

const run = (runNumber: number, outcome: string | null, failed: string[] = [], more = {}) =>
  ({
    id: `run-${runNumber}`,
    runNumber,
    phase: outcome ? 'TERMINAL' : 'PROCESSING',
    outcome,
    completedAt: outcome ? `2026-12-30T1${runNumber}:00:00Z` : null,
    modelExecutions: ['DeepCORO-JEPA', 'CathEF-CLIP'].map(modelName => ({
      modelName,
      status: failed.includes(modelName) ? 'failed' : 'completed',
    })),
    ...more,
  }) as unknown as ProcessingRun;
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
  expect(said.newer).toBeNull();
});

// The steps of the review: run 2 fails, whole or for one model, and run 1 has the results.
test('results of an earlier run: the failed models of the newest, and that it failed', () => {
  const all = newestRun(
    linesOf('run-1', 'run-1'),
    [run(2, 'FAILED', ['DeepCORO-JEPA', 'CathEF-CLIP']), run(1, 'SUCCESS')],
    null
  );
  expect(failedIn(all)).toEqual(['DeepCORO-JEPA', 'CathEF-CLIP']);
  expect(all.newer).toEqual({ state: 'failed', some: false, since: FIRST });

  const one = newestRun(
    linesOf('run-1', 'run-2'),
    [run(2, 'PARTIAL_SUCCESS', ['DeepCORO-JEPA']), run(1, 'SUCCESS')],
    null
  );
  expect(failedIn(one)).toEqual(['DeepCORO-JEPA']);
  expect(one.newer).toEqual({ state: 'partly_failed', some: true, since: FIRST });
});

test('a newer run that the list knows and the history does not yet', () => {
  const summary = { runId: 'run-2', runNumber: 2, phase: 'PROCESSING' } as StudyProcessingSummary;
  expect(newestRun(linesOf('run-1'), [run(1, 'SUCCESS')], summary).newer).toEqual({
    state: 'running',
    some: false,
    since: FIRST,
  });
  // Without the history the date is not known.
  expect(newestRun(linesOf('run-1'), [], summary).newer).toMatchObject({ since: null });
});

test('a provisional run, and what cannot be placed', () => {
  const partial = { examCoverage: { kind: 'partial' } };
  const runs = [run(2, 'SUCCESS', [], partial), run(1, 'SUCCESS')];
  expect(newestRun(linesOf('run-1'), runs, null).newer?.state).toBe('provisional');
  // A run that api-pacs did not start, and one that nothing is known of.
  expect(newestRun(linesOf(''), runs, null).newer).toBeNull();
  expect(newestRun(linesOf('run-9'), [run(1, 'SUCCESS')], null).newer).toBeNull();
  expect(newestRun([], runs, null).newer).toBeNull();
});
