import {
  isActiveRunStatus,
  latestRun,
  MODEL_POWERS,
  MODEL_ROW_EVENTS,
  MODEL_ROW_STATES,
  modelPowerOf,
  modelRowAllows,
  modelRowSection,
  modelRowState,
  modelRowTargets,
  RUN_STATUSES,
  runStatusFromExecution,
  type KnownRun,
  type ModelPower,
  type ModelRowEvent,
  type ModelRowInput,
  type ModelRowState,
} from './index';

const awake: ModelRowInput = { power: 'running', wakingHere: false, run: null, hasResult: false };
const asleep: ModelRowInput = { ...awake, power: 'sleeping' };

describe('row transitions', () => {
  // What a row is read from: the model's power, this tab's wakes, this
  // viewer's run, the exam's server run and the stored results.
  interface Stores {
    power: ModelPower;
    wakingHere: boolean;
    viewerRun: KnownRun | null;
    serverRun: KnownRun | null;
    hasResult: boolean;
  }
  const stateOf = ({ viewerRun, serverRun, ...rest }: Stores) =>
    modelRowState({ ...rest, run: latestRun(viewerRun, serverRun) });

  const runsEndedAt = (endedAt: number): (KnownRun | null)[] => [
    null,
    ...RUN_STATUSES.map(status => ({
      status,
      endedAt: isActiveRunStatus(status) ? null : endedAt,
    })),
  ];
  const everyStore: Stores[] = MODEL_POWERS.flatMap(power =>
    [true, false].flatMap(wakingHere =>
      runsEndedAt(1).flatMap(viewerRun =>
        runsEndedAt(2).flatMap(serverRun =>
          [true, false].map(hasResult => ({ power, wakingHere, viewerRun, serverRun, hasResult }))
        )
      )
    )
  );

  const isActive = (run: KnownRun | null) => isActiveRunStatus(run?.status);
  const hasActiveRun = ({ viewerRun, serverRun }: Stores) =>
    isActive(viewerRun) || isActive(serverRun);
  // Both stores can follow the same run, so they see its changes alike.
  const activeRunsBecome = (stores: Stores, run: KnownRun): Stores => ({
    ...stores,
    viewerRun: isActive(stores.viewerRun) ? run : stores.viewerRun,
    serverRun: isActive(stores.serverRun) ? run : stores.serverRun,
  });
  const NOW = 3;
  const activeRuns: KnownRun[] = [
    { status: 'queued', endedAt: null },
    { status: 'running', endedAt: null },
  ];

  // What each event does to the stores; nothing when it cannot happen there.
  const EFFECTS: Record<ModelRowEvent, (stores: Stores) => Stores[]> = {
    wake: stores => (stateOf(stores) === 'sleeping' ? [{ ...stores, wakingHere: true }] : []),
    run: stores => {
      if (hasActiveRun(stores) || stores.wakingHere) {
        return [];
      }
      if (stores.power === 'sleeping') {
        return [{ ...stores, wakingHere: true }];
      }
      // 'running' at once: the backend refused it as already active (409).
      return stores.power === 'running'
        ? activeRuns.map(viewerRun => ({ ...stores, viewerRun }))
        : [];
    },
    woken: stores =>
      stores.wakingHere && !hasActiveRun(stores)
        ? [{ ...stores, wakingHere: false, power: 'running' }]
        : [],
    wakeFailed: stores =>
      stores.wakingHere && !hasActiveRun(stores)
        ? (['sleeping', 'idle_stopping', 'unavailable'] as const).map(power => ({
            ...stores,
            wakingHere: false,
            power,
          }))
        : [],
    powerSeen: stores => MODEL_POWERS.map(power => ({ ...stores, power })),
    runSeen: stores =>
      hasActiveRun(stores) ? [] : activeRuns.map(serverRun => ({ ...stores, serverRun })),
    started: stores =>
      stateOf(stores) === 'queued' ? [activeRunsBecome(stores, activeRuns[1])] : [],
    completed: stores =>
      hasActiveRun(stores)
        ? [true, stores.hasResult].map(hasResult => ({
            ...activeRunsBecome(stores, { status: 'done', endedAt: NOW }),
            hasResult,
          }))
        : [],
    failed: stores =>
      hasActiveRun(stores) ? [activeRunsBecome(stores, { status: 'failed', endedAt: NOW })] : [],
    released: stores =>
      hasActiveRun(stores)
        ? (['skipped', 'cancelled'] as const).map(status =>
            activeRunsBecome(stores, { status, endedAt: NOW })
          )
        : [],
  };

  const pairs = MODEL_ROW_STATES.flatMap(state =>
    MODEL_ROW_EVENTS.map(event => [state, event] as [ModelRowState, ModelRowEvent])
  );

  test('covers every state and event', () => {
    expect(pairs).toHaveLength(9 * 10);
    expect(new Set(everyStore.map(stateOf))).toEqual(new Set(MODEL_ROW_STATES));
  });

  test.each(pairs)('%s + %s leads exactly where the stores can take it', (state, event) => {
    const reached = new Set(
      everyStore
        .filter(stores => stateOf(stores) === state)
        .flatMap(EFFECTS[event])
        .map(stateOf)
    );
    reached.delete(state);
    expect([...modelRowTargets(state, event)].sort()).toEqual([...reached].sort());
    expect(modelRowAllows(state, event)).toBe(reached.size > 0);
  });

  test('only a model that can run now, or be woken first, offers Run', () => {
    expect(MODEL_ROW_STATES.filter(state => modelRowAllows(state, 'run'))).toEqual([
      'sleeping',
      'runnable',
      'done',
      'failed',
    ]);
    expect(MODEL_ROW_STATES.filter(state => modelRowAllows(state, 'wake'))).toEqual(['sleeping']);
  });

  test('no state is a dead end', () => {
    MODEL_ROW_STATES.forEach(state =>
      expect(MODEL_ROW_EVENTS.some(event => modelRowAllows(state, event))).toBe(true)
    );
  });
});

describe('modelPowerOf', () => {
  test('reads power first, then the older state, then assumes a running container', () => {
    expect(modelPowerOf({ state: 'running', power: 'idle_stopping' })).toBe('idle_stopping');
    expect(modelPowerOf({ state: 'running', power: 'waking' })).toBe('waking');
    expect(modelPowerOf({ state: 'sleeping', power: 'unavailable' })).toBe('unavailable');
    expect(modelPowerOf({ state: 'sleeping' })).toBe('sleeping');
    expect(modelPowerOf({})).toBe('running');
    // A power a later backend adds does not break the menu.
    expect(modelPowerOf({ state: 'sleeping', power: 'other' })).toBe('sleeping');
  });
});

describe('latestRun', () => {
  const failed = (endedAt: KnownRun['endedAt']): KnownRun => ({ status: 'failed', endedAt });
  const done = (endedAt: KnownRun['endedAt']): KnownRun => ({ status: 'done', endedAt });

  test('an active run counts first, then the one that ended last', () => {
    expect(latestRun(null, null)).toBeNull();
    expect(latestRun(failed(5), { status: 'running', endedAt: null })).toBe('running');
    expect(
      latestRun(failed(Date.parse('2026-11-10T10:00:00Z')), done('2026-11-10T10:01:00Z'))
    ).toBe('done');
    expect(
      latestRun(failed(Date.parse('2026-11-10T10:02:00Z')), done('2026-11-10T10:01:00Z'))
    ).toBe('failed');
    expect(latestRun(failed(null), done(null))).toBe('failed');
    expect(latestRun(failed('not a date'), done(1))).toBe('done');
  });
});

describe('modelRowState', () => {
  test('one state per combination of stores', () => {
    expect(modelRowState(awake)).toBe('runnable');
    expect(modelRowState(asleep)).toBe('sleeping');
    expect(modelRowState({ ...asleep, wakingHere: true })).toBe('waking');
    // Another tab or user is waking it.
    expect(modelRowState({ ...awake, power: 'waking' })).toBe('waking');
    expect(modelRowState({ ...awake, power: 'idle_stopping' })).toBe('idle_stopping');
    expect(modelRowState({ ...awake, power: 'unavailable' })).toBe('unavailable');
    expect(modelRowState({ ...awake, run: 'queued' })).toBe('queued');
    expect(modelRowState({ ...awake, hasResult: true })).toBe('done');
    expect(modelRowState({ ...awake, run: 'failed' })).toBe('failed');
  });

  test('an active run wins over an earlier result, and a wake over both ends', () => {
    expect(modelRowState({ ...awake, hasResult: true, run: 'queued' })).toBe('queued');
    expect(modelRowState({ ...asleep, hasResult: true, wakingHere: true })).toBe('waking');
    // Its result stays reachable while the container sleeps.
    expect(modelRowState({ ...asleep, hasResult: true })).toBe('done');
  });

  test('a skipped or cancelled run leaves the model runnable', () => {
    expect(modelRowState({ ...awake, run: 'cancelled' })).toBe('runnable');
    expect(modelRowState({ ...awake, run: 'skipped' })).toBe('runnable');
    expect(modelRowState({ ...awake, run: 'cancelled', hasResult: true })).toBe('done');
  });

  test('a row with a result stays in the results; others follow their state', () => {
    expect(
      Object.fromEntries(MODEL_ROW_STATES.map(state => [state, modelRowSection(state, false)]))
    ).toEqual({
      sleeping: 'run',
      waking: 'run',
      idle_stopping: 'run',
      unavailable: 'run',
      runnable: 'run',
      queued: 'running',
      running: 'running',
      done: 'results',
      failed: 'run',
    });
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
