import {
  isActiveRunStatus,
  MODEL_ROW_EVENTS,
  MODEL_ROW_STATES,
  modelRowAllows,
  modelRowSection,
  modelRowState,
  modelRowTargets,
  RUN_STATUSES,
  runStatusFromExecution,
  type ModelRowEvent,
  type ModelRowInput,
  type ModelRowState,
} from './index';

const awake: ModelRowInput = {
  power: 'running',
  wakingHere: false,
  viewerRun: null,
  serverRun: null,
  hasResult: false,
};
const asleep: ModelRowInput = { ...awake, power: 'sleeping' };

describe('row transitions', () => {
  // Written out by hand: the table must match the plan, not itself.
  const LEGAL: Record<string, ModelRowState[]> = {
    'sleeping wake': ['waking'],
    'sleeping run': ['waking'],
    'waking woken': ['runnable', 'done', 'failed'],
    'waking wakeFailed': ['sleeping', 'done', 'failed'],
    'runnable run': ['queued'],
    'queued started': ['running'],
    'queued completed': ['done'],
    'queued failed': ['failed'],
    'queued released': ['runnable', 'done'],
    'running completed': ['done'],
    'running failed': ['failed'],
    'running released': ['runnable', 'done'],
    'done run': ['queued', 'waking'],
    'failed run': ['queued', 'waking'],
  };
  const pairs = MODEL_ROW_STATES.flatMap(state =>
    MODEL_ROW_EVENTS.map(event => [state, event] as [ModelRowState, ModelRowEvent])
  );

  test('covers every state and event', () => {
    expect(pairs).toHaveLength(7 * 8);
  });

  test.each(pairs)('%s + %s', (state, event) => {
    const expected = LEGAL[`${state} ${event}`] ?? [];
    expect(modelRowTargets(state, event)).toEqual(expected);
    expect(modelRowAllows(state, event)).toBe(expected.length > 0);
  });

  // What each event does to the stores, applied to rows in every legal shape:
  // the derived state must land on a target of the table.
  const STORE_EFFECT: Record<ModelRowEvent, (input: ModelRowInput) => ModelRowInput> = {
    wake: input => ({ ...input, wakingHere: true }),
    woken: input => ({ ...input, wakingHere: false, power: 'running' }),
    wakeFailed: input => ({ ...input, wakingHere: false, power: 'sleeping' }),
    run: input =>
      input.power === 'sleeping'
        ? { ...input, wakingHere: true }
        : { ...input, viewerRun: 'queued' },
    started: input => ({ ...input, viewerRun: 'running' }),
    completed: input => ({ ...input, viewerRun: null, hasResult: true }),
    failed: input => ({ ...input, viewerRun: 'failed' }),
    released: input => ({ ...input, viewerRun: 'cancelled' }),
  };
  const shapes = (['running', 'sleeping'] as const).flatMap(power =>
    [true, false].flatMap(wakingHere =>
      [null, ...RUN_STATUSES].flatMap(viewerRun =>
        [true, false].map(hasResult => ({
          power,
          wakingHere,
          viewerRun,
          serverRun: null,
          hasResult,
        }))
      )
    )
  );

  test.each(pairs.filter(([state, event]) => LEGAL[`${state} ${event}`]))(
    'the stores follow the table: %s + %s',
    (state, event) => {
      const rows = shapes.filter(
        input =>
          modelRowState(input) === state &&
          // A run and a wake of the same model do not overlap in this tab,
          // and a model that computes is not asleep.
          !(
            isActiveRunStatus(input.viewerRun) &&
            (input.wakingHere || input.power !== 'running')
          ) &&
          !(input.wakingHere && input.power === 'running')
      );
      expect(rows.length).toBeGreaterThan(0);
      rows.forEach(input => {
        expect(LEGAL[`${state} ${event}`]).toContain(modelRowState(STORE_EFFECT[event](input)));
      });
    }
  );
});

describe('modelRowState', () => {
  test('one state per combination of stores', () => {
    expect(modelRowState(awake)).toBe('runnable');
    expect(modelRowState(asleep)).toBe('sleeping');
    expect(modelRowState({ ...asleep, wakingHere: true })).toBe('waking');
    // Another tab or user is waking it.
    expect(modelRowState({ ...awake, power: 'waking' })).toBe('waking');
    expect(modelRowState({ ...awake, viewerRun: 'queued' })).toBe('queued');
    expect(modelRowState({ ...awake, serverRun: 'running' })).toBe('running');
    expect(modelRowState({ ...awake, hasResult: true })).toBe('done');
    expect(modelRowState({ ...awake, viewerRun: 'failed' })).toBe('failed');
    expect(modelRowState({ ...awake, serverRun: 'failed' })).toBe('failed');
  });

  test('an active run wins over an earlier result, and a wake over both ends', () => {
    expect(modelRowState({ ...awake, hasResult: true, serverRun: 'queued' })).toBe('queued');
    expect(modelRowState({ ...asleep, hasResult: true, wakingHere: true })).toBe('waking');
    // Its result stays reachable while the container sleeps.
    expect(modelRowState({ ...asleep, hasResult: true })).toBe('done');
  });

  test('a skipped or cancelled run leaves the model runnable', () => {
    expect(modelRowState({ ...awake, viewerRun: 'cancelled' })).toBe('runnable');
    expect(modelRowState({ ...awake, serverRun: 'skipped' })).toBe('runnable');
    expect(modelRowState({ ...awake, viewerRun: 'cancelled', hasResult: true })).toBe('done');
  });

  test('a row with a result stays in the results; others follow their state', () => {
    const sections = MODEL_ROW_STATES.map(state => modelRowSection(state, false));
    expect(sections).toEqual(['run', 'run', 'run', 'running', 'running', 'results', 'run']);
    MODEL_ROW_STATES.forEach(state => expect(modelRowSection(state, true)).toBe('results'));
  });
});

test('runStatusFromExecution maps every backend status, and nothing else', () => {
  expect(
    ['pending', 'queued', 'RUNNING', 'completed', 'failed', 'skipped', 'cancelled'].map(
      runStatusFromExecution
    )
  ).toEqual(['queued', 'queued', 'running', 'done', 'failed', 'skipped', 'cancelled']);
  expect(runStatusFromExecution('other')).toBeNull();
  expect(runStatusFromExecution(null)).toBeNull();
});
