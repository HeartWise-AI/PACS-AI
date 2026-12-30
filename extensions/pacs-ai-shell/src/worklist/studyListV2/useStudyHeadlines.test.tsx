import { act, renderHook } from '@testing-library/react';
import type { StudyHeadlinesAnswer } from '@pacs-ai/extension-core/src/studyList/headlines';
import { mapWorklistStudyStatus } from '@pacs-ai/extension-core/src/studyProcessing/restMapper';
import { FINISHED_STUDIES_DELAY, NOT_READ_DELAY, useStudyHeadlines } from './useStudyHeadlines';

jest.mock('@pacs-ai/extension-core/src/pacsAPIAxios', () => () => ({}));

interface Request {
  uids: readonly string[];
  signal: AbortSignal;
  answer: (text: string | null, notRead?: string[]) => Promise<void>;
  fail: (status?: number) => Promise<void>;
}

const study = (text: string) => ({
  headline: { fr: text, en: text },
  level: 'none' as const,
  provisional: false,
  modelName: '',
  lines: [],
});

/** What api-pacs writes with a run: a version counted by the server, and two dates. */
interface Written {
  version: number;
  completedAt: string;
  updatedAt: string;
}
const OLD = '2026-01-01T00:00:00Z';

/** The status of a study as the viewer has it from the status route; WAITING: no run yet. */
const statusOf = (uid: string, lifecycle: string, { version, completedAt, updatedAt }: Written) => {
  const [state, runNumber = '1'] = lifecycle.split(' ');
  const hasRun = state !== 'WAITING';
  const completedModels = state === 'TERMINAL' || state === 'PROCESSING' ? 1 : 0;
  const failedModels = state === 'FAILED' ? 1 : 0;
  const runningModels = state === 'PROCESSING' || state === 'STARTED' ? 1 : 0;
  return mapWorklistStudyStatus({
    studyInstanceUID: uid,
    ingestionStatus: 'RETRIEVED',
    retrievalState: null,
    retrievalError: null,
    runId: hasRun ? `run-${uid}-${runNumber}` : null,
    runNumber: hasRun ? Number(runNumber) : null,
    trigger: hasRun ? 'AUTO' : null,
    phase: hasRun ? (runningModels ? 'PROCESSING' : 'TERMINAL') : null,
    outcome: !hasRun || runningModels ? null : failedModels ? 'FAILED' : 'SUCCESS',
    attentionRequired: false,
    attentionReasons: [],
    expectedModels: completedModels + failedModels + runningModels,
    pendingModels: 0,
    queuedModels: 0,
    runningModels,
    completedModels,
    failedModels,
    skippedModels: 0,
    cancelledModels: 0,
    activeModels: runningModels,
    version: hasRun ? version : null,
    startedAt: null,
    completedAt: state === 'TERMINAL' ? completedAt : null,
    updatedAt,
  });
};

let owners = 0;
function open(studyInstanceUIDs = ['a', 'b', 'c']) {
  const requests: Request[] = [];
  const load = (uids: readonly string[], signal: AbortSignal) =>
    new Promise<StudyHeadlinesAnswer>((resolve, reject) => {
      requests.push({
        uids,
        signal,
        answer: (text, notRead = []) =>
          act(async () =>
            resolve({
              studies: Object.fromEntries(
                uids
                  .filter(uid => !notRead.includes(uid))
                  .map(uid => [uid, text === null ? null : study(text)])
              ),
              notRead,
            })
          ),
        fail: status => act(async () => reject({ response: { status } })),
      });
    });
  const lifecycles: Record<string, string> = {};
  const written: Record<string, Written> = {};
  const of = (uid: string) => written[uid] ?? { version: 5, completedAt: OLD, updatedAt: OLD };
  /** The run is written: its version goes up by one. */
  const write = (uid: string, dates: Partial<Written> = {}) => {
    written[uid] = { ...of(uid), ...dates, version: of(uid).version + 1 };
  };
  const writeAll = (updates: Record<string, string>) =>
    Object.entries(updates).forEach(([uid, updatedAt]) => write(uid, { updatedAt }));
  // A refusal holds for a user until the page is reloaded.
  owners += 1;
  const props = {
    enabled: true,
    authenticatedIdentity: `user-${owners}`,
    studyInstanceUIDs,
    statusesLoaded: false,
    getStudySummary: (uid: string) =>
      lifecycles[uid] ? statusOf(uid, lifecycles[uid], of(uid)) : null,
    load,
  };
  const hook = renderHook(useStudyHeadlines, { initialProps: props });
  return {
    requests,
    texts: () =>
      Object.fromEntries(
        Object.entries(hook.result.current.studies).map(([uid, shown]) => [
          uid,
          shown?.headline?.fr,
        ])
      ),
    notLoaded: () => hook.result.current.notLoaded,
    retry: (uid: string) => act(() => hook.result.current.retry(uid)),
    /** The list is loaded again, with these studies updated since. */
    refresh: (updates: Record<string, string> = {}) => {
      hook.rerender(Object.assign(props, { studyInstanceUIDs: [...props.studyInstanceUIDs] }));
      hook.rerender(Object.assign(props, { statusesLoaded: false }));
      writeAll(updates);
      hook.rerender(Object.assign(props, { statusesLoaded: true }));
    },
    /** The server looks at the exam again: its run stays as it was. */
    look: (uid: string) => {
      written[uid] = { ...of(uid), updatedAt: new Date().toISOString() };
      hook.rerender({ ...props });
    },
    available: () => hook.result.current.available,
    /** The first statuses of the page have come. */
    loaded: (statuses: Record<string, string>, updates: Record<string, string> = {}) => {
      Object.assign(lifecycles, statuses);
      writeAll(updates);
      hook.rerender(Object.assign(props, { statusesLoaded: true }));
    },
    set: (changes: Partial<typeof props>) => hook.rerender(Object.assign(props, changes)),
    status: (changes: Record<string, string>) => {
      Object.assign(lifecycles, changes);
      Object.keys(changes).forEach(uid => write(uid));
      hook.rerender({ ...props });
    },
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.setItem('tenantId', 'one');
});
afterEach(() => jest.useRealTimers());

const later = (time = FINISHED_STUDIES_DELAY) => act(async () => jest.advanceTimersByTime(time));

test('one request for a page; none when the list is off', async () => {
  const list = open();
  expect(list.requests.map(({ uids }) => uids)).toEqual([['a', 'b', 'c']]);
  expect(list.texts()).toEqual({});
  await list.requests[0].answer('first');
  expect(list.texts()).toEqual({ a: 'first', b: 'first', c: 'first' });

  list.set({ enabled: false });
  list.set({ studyInstanceUIDs: ['d'] });
  expect(list.requests).toHaveLength(1);
  expect(list.available()).toBe(false);
});

test('studies that finish are asked for again, together and once', async () => {
  const list = open();
  await list.requests[0].answer('first');
  // What the first statuses say is no news.
  list.loaded({ a: 'TERMINAL', b: 'PROCESSING', c: 'PROCESSING' });
  await later();
  list.status({ a: 'PROCESSING' });
  await later();
  expect(list.requests).toHaveLength(1);
  list.status({ a: 'TERMINAL' });
  await later();
  await later();
  expect(list.requests).toHaveLength(2);
  expect(list.requests[1].uids).toEqual(['a']);
});

test('the first statuses of the next page are no news either', async () => {
  const list = open();
  list.loaded({ a: 'TERMINAL' });
  // The page changes first; that its statuses are asked for is known one render later.
  list.set({ studyInstanceUIDs: ['d', 'e'] });
  list.set({ statusesLoaded: false });
  list.loaded({ d: 'TERMINAL', e: 'PROCESSING' });
  await later();
  expect(list.requests.map(({ uids }) => uids)).toEqual([
    ['a', 'b', 'c'],
    ['d', 'e'],
  ]);
  list.status({ e: 'TERMINAL' });
  await later();
  expect(list.requests[2].uids).toEqual(['e']);
});

test('several in one request, and an answer that is overtaken is not shown', async () => {
  const list = open();
  list.loaded({ a: 'PROCESSING', b: 'PROCESSING', c: 'PROCESSING' });
  list.status({ a: 'TERMINAL' });
  await later(500);
  list.status({ b: 'TERMINAL' });
  await later();
  expect(list.requests.slice(1).map(({ uids }) => uids)).toEqual([['a', 'b']]);
  await list.requests[1].answer('finished');
  await list.requests[0].answer('first');
  expect(list.texts()).toEqual({ a: 'finished', b: 'finished', c: 'first' });
  // A failed update leaves what is shown.
  list.status({ c: 'TERMINAL' });
  await later();
  await list.requests[2].fail(500);
  expect(list.texts().c).toBe('first');
  expect(list.available()).toBe(true);
});

test('an answer for another page, user or hospital is dropped', async () => {
  const list = open();
  list.set({ studyInstanceUIDs: ['d'] });
  expect(list.requests[0].signal.aborted).toBe(true);
  await list.requests[0].answer('old page');
  expect(list.texts()).toEqual({});
  await list.requests[1].answer('page');
  expect(list.texts()).toEqual({ d: 'page' });

  list.set({ authenticatedIdentity: 'another' });
  expect(list.texts()).toEqual({});
  localStorage.setItem('tenantId', 'two');
  await list.requests[2].answer('other hospital');
  expect(list.texts()).toEqual({});
});

test('a refusal is for good, a failure until the next page', async () => {
  const refused = open();
  await refused.requests[0].fail(404);
  expect(refused.available()).toBe(false);
  refused.set({ studyInstanceUIDs: ['d'] });
  expect(refused.requests).toHaveLength(1);

  const failed = open();
  failed.loaded({ a: 'PROCESSING' });
  await failed.requests[0].fail(500);
  expect(failed.available()).toBe(false);
  failed.status({ a: 'TERMINAL' });
  await later();
  expect(failed.requests).toHaveLength(1);
  failed.set({ studyInstanceUIDs: ['d'] });
  expect(failed.available()).toBe(false);
  await failed.requests[1].answer('back');
  expect(failed.available()).toBe(true);
});

const ALL = { a: 'TERMINAL', b: 'TERMINAL', c: 'PROCESSING' };
const asked = (list: ReturnType<typeof open>) => list.requests.map(({ uids }) => uids.join(''));

test('studies that were not read are asked for twice more, then by the user', async () => {
  const list = open();
  list.loaded(ALL);
  await list.requests[0].answer('first', ['a', 'b']);
  expect(list.texts()).toEqual({ c: 'first' });
  expect(list.notLoaded()).toEqual([]);
  await later(NOT_READ_DELAY - 1);
  expect(asked(list)).toEqual(['abc']);
  await later(1);
  await list.requests[1].answer('second', ['a']);
  await later(NOT_READ_DELAY);
  // An error is a try too.
  await list.requests[2].fail(500);
  expect(list.notLoaded()).toEqual(['a']);
  expect(list.available()).toBe(true);
  await later(60_000);
  expect(asked(list)).toEqual(['abc', 'ab', 'a']);

  list.retry('a');
  expect(list.notLoaded()).toEqual([]);
  await list.requests[3].answer(null, ['a']);
  expect(list.notLoaded()).toEqual(['a']);
  list.retry('a');
  await list.requests[4].answer('at last');
  expect(list.notLoaded()).toEqual([]);
  expect(list.texts()).toEqual({ a: 'at last', b: 'second', c: 'first' });
});

test('nothing is asked for again after a page change', async () => {
  const list = open();
  list.loaded(ALL);
  await list.requests[0].answer('first', ['a']);
  list.set({ studyInstanceUIDs: ['d'] });
  await later(60_000);
  expect(asked(list)).toEqual(['abc', 'd']);
});

test('a result stays until the server answers; "no result" does not', async () => {
  const list = open(['a']);
  list.loaded({ a: 'PROCESSING' });
  await list.requests[0].answer('first');
  list.status({ a: 'TERMINAL' });
  await later();
  await list.requests[1].answer(null, ['a']);
  expect(list.texts()).toEqual({ a: 'first' });
  await later(NOT_READ_DELAY);
  await list.requests[2].answer(null);
  expect(list.texts()).toEqual({ a: undefined });

  const none = open(['a']);
  none.loaded({ a: 'PROCESSING' });
  await none.requests[0].answer(null);
  none.status({ a: 'TERMINAL' });
  await later();
  await none.requests[1].answer(null, ['a']);
  // Not known any more: loading, and not "no result".
  expect('a' in none.texts()).toBe(false);
});

test('a list that is loaded again asks once for all its studies, and shows the old meanwhile', async () => {
  const list = open();
  list.loaded(ALL);
  await list.requests[0].answer('first');
  list.refresh();
  expect(list.texts()).toEqual({ a: 'first', b: 'first', c: 'first' });
  await later(60_000);
  expect(asked(list)).toEqual(['abc', 'abc']);
  await list.requests[1].answer('second');
  expect(list.texts()).toEqual({ a: 'second', b: 'second', c: 'second' });
  // An error leaves the results of the studies whose status is the same.
  list.refresh({ c: '2026-01-02T00:00:00Z' });
  for (const request of [2, 3, 4]) {
    await list.requests[request].fail(500);
    await later(NOT_READ_DELAY);
  }
  expect(list.available()).toBe(true);
  expect(list.texts()).toEqual({ a: 'second', b: 'second' });
  expect(list.notLoaded()).toEqual(['c']);
  expect(asked(list)).toHaveLength(5);
});

// The steps of the review: study-service reads an exam again, or for the first time, and the run
// of api-pacs stays as it was, or there is none.
test.each(['TERMINAL', 'FAILED', 'WAITING'])(
  'another result with the same run and version is shown after a search: %s',
  async status => {
    const list = open(['a', 'b']);
    list.loaded({ a: status, b: 'TERMINAL' });
    await list.requests[0].answer(status === 'TERMINAL' ? 'old' : null);
    const old = list.texts();
    expect(Object.keys(old)).toEqual(['a', 'b']);
    list.refresh();
    // No flicker: neither "loading" nor "not loaded" before the answer, for "no result" too.
    expect(list.texts()).toEqual(old);
    expect(Object.keys(list.texts())).toEqual(['a', 'b']);
    expect(list.notLoaded()).toEqual([]);
    expect(asked(list)).toEqual(['ab', 'ab']);
    await list.requests[1].answer('second reading');
    expect(list.texts().a).toBe('second reading');
    await later(60_000);
    expect(asked(list)).toHaveLength(2);
  }
);

test('a late write to a run that ended long ago: its result may be of before', async () => {
  const list = open(['a']);
  // Version 6 is written while the results are read; `completedAt` stays.
  list.loaded({ a: 'TERMINAL' }, { a: new Date().toISOString() });
  await list.requests[0].answer('of version 5');
  list.refresh();
  expect(asked(list)).toEqual(['a', 'a']);
  for (const request of [1, 2, 3]) {
    await list.requests[request].answer(null, ['a']);
    await later(NOT_READ_DELAY);
  }
  // Never read since: not left as if it were the result.
  expect(list.texts()).toEqual({});
  expect(list.notLoaded()).toEqual(['a']);
});

test('a study that ended while the list was loaded is asked for again by the next one', async () => {
  const list = open(['a']);
  // Its results may have been read just before it ended.
  list.loaded({ a: 'TERMINAL' }, { a: new Date().toISOString() });
  await list.requests[0].answer('first');
  list.refresh();
  expect(asked(list)).toEqual(['a', 'a']);
  expect(list.texts()).toEqual({ a: 'first' });
});

test('a study that was not read and has no completed result by its status has none', async () => {
  const list = open();
  list.loaded({ a: 'TERMINAL', b: 'WAITING' });
  // Study c has no status at all.
  await list.requests[0].answer(null, ['a', 'b', 'c']);
  expect(list.texts()).toEqual({ b: undefined, c: undefined });
  expect(Object.keys(list.texts())).toEqual(['b', 'c']);
  await later(NOT_READ_DELAY);
  expect(asked(list)).toEqual(['abc', 'a']);
  // It has one now.
  list.status({ b: 'TERMINAL' });
  await later();
  expect(asked(list)).toEqual(['abc', 'a', 'b']);
});

test('a result of before a change goes with the last try, also when no model has ended', async () => {
  const list = open(['a']);
  list.loaded({ a: 'TERMINAL' });
  await list.requests[0].answer('first');
  list.refresh({ a: '2026-01-02T00:00:00Z' });
  list.status({ a: 'WAITING' });
  await list.requests[1].answer(null, ['a']);
  await later(NOT_READ_DELAY);
  await list.requests[2].answer(null, ['a']);
  expect(list.texts()).toEqual({ a: 'first' });
  await later(NOT_READ_DELAY);
  expect(list.texts()).toEqual({ a: 'first' });
  await list.requests[3].answer(null, ['a']);
  expect(list.texts()).toEqual({});
  expect(list.notLoaded()).toEqual(['a']);
  // The user asks, or the next loading of the list.
  list.retry('a');
  await list.requests[4].fail(500);
  expect(list.notLoaded()).toEqual(['a']);
  list.refresh();
  expect(asked(list)).toHaveLength(6);
  await list.requests[5].answer('second');
  expect(list.texts()).toEqual({ a: 'second' });
});

// The steps of the review: the first result is shown before any status is known, the list is
// loaded again, and the newer run cannot be read.
test.each(['notRead', 'error'])(
  'an old normal result does not stay for a newer run: %s',
  async how => {
    const list = open(['a']);
    await list.requests[0].answer('old');
    const again = { a: '2026-01-02T00:00:00Z' };
    list.set({ studyInstanceUIDs: ['a'] });
    const notRead = (request: number) =>
      how === 'error'
        ? list.requests[request].fail(500)
        : list.requests[request].answer(null, ['a']);
    await notRead(1);
    expect(list.texts()).toEqual({ a: 'old' });
    list.loaded({ a: 'TERMINAL' }, again);
    for (const request of [2, 3]) {
      await later(NOT_READ_DELAY);
      await notRead(request);
    }
    expect(list.texts()).toEqual({});
    expect(list.notLoaded()).toEqual(['a']);
    // Search: asked for again.
    list.refresh();
    expect(asked(list)).toHaveLength(5);
    await list.requests[4].answer('new');
    expect(list.texts()).toEqual({ a: 'new' });
  }
);

test('studies that were not read wait for their statuses', async () => {
  const list = open();
  await list.requests[0].answer(null, ['a', 'b', 'c']);
  expect(list.texts()).toEqual({});
  expect(list.notLoaded()).toEqual([]);
  // The statuses do not come: nothing is asked for on its own.
  await later(60_000);
  expect(asked(list)).toEqual(['abc']);
  expect(list.notLoaded()).toEqual(['a', 'b', 'c']);
  list.loaded({ a: 'TERMINAL', b: 'WAITING', c: 'WAITING' });
  expect(list.notLoaded()).toEqual([]);
  expect(Object.keys(list.texts())).toEqual(['b', 'c']);
  await later(NOT_READ_DELAY);
  expect(asked(list)).toEqual(['abc', 'a']);
});

test('a result kept while it was not read is asked for by the next loading', async () => {
  const list = open(['a']);
  await list.requests[0].answer('first');
  // Loaded again before any status was known, and not read.
  list.set({ studyInstanceUIDs: ['a'] });
  await list.requests[1].answer(null, ['a']);
  list.loaded({ a: 'WAITING' });
  list.refresh();
  expect(asked(list)).toEqual(['a', 'a', 'a']);
  expect(list.texts()).toEqual({ a: 'first' });
});

// The steps of the review: a fresh page, the newest run failed or runs, an earlier one has the
// result, and the server had no time to read it.
test.each(['FAILED 2', 'STARTED 2'])(
  'an exam with an earlier run may have a result: %s',
  async status => {
    const list = open(['a', 'b']);
    list.loaded({ a: status, b: status.replace('2', '1') });
    await list.requests[0].answer(null, ['a', 'b']);
    // The first run of study b has nothing yet.
    expect(Object.keys(list.texts())).toEqual(['b']);
    for (const request of [1, 2]) {
      await later(NOT_READ_DELAY);
      expect(list.requests[request].uids).toEqual(['a']);
      await list.requests[request].answer(null, ['a']);
    }
    expect(list.notLoaded()).toEqual(['a']);
    list.retry('a');
    await list.requests[3].answer('of run 1');
    expect(list.texts()).toEqual({ a: 'of run 1', b: undefined });
  }
);

test('"no result" is not said while the server is asked about a newer status', async () => {
  const list = open(['a']);
  list.loaded({ a: 'STARTED' });
  await list.requests[0].answer(null);
  expect(Object.keys(list.texts())).toEqual(['a']);
  list.status({ a: 'TERMINAL' });
  await later();
  expect(asked(list)).toEqual(['a', 'a']);
  expect(Object.keys(list.texts())).toEqual([]);
  await list.requests[1].answer('result');
  expect(list.texts()).toEqual({ a: 'result' });
});

test('a live event without another version of the run asks for nothing', async () => {
  const list = open(['a', 'b']);
  list.loaded({ a: 'TERMINAL', b: 'WAITING' });
  await list.requests[0].answer('result');
  list.look('a');
  list.look('b');
  await later();
  expect(asked(list)).toEqual(['ab']);
  list.status({ a: 'TERMINAL' });
  await later();
  expect(asked(list)).toEqual(['ab', 'a']);
});

test('without statuses the user can ask again, and again', async () => {
  const list = open(['a']);
  await list.requests[0].answer(null, ['a']);
  await later(NOT_READ_DELAY);
  expect(list.notLoaded()).toEqual(['a']);
  list.retry('a');
  await list.requests[1].answer(null, ['a']);
  expect(list.notLoaded()).toEqual([]);
  await later(NOT_READ_DELAY);
  expect(list.notLoaded()).toEqual(['a']);
});
