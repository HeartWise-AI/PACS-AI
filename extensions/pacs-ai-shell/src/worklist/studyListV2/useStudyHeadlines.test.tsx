import { act, renderHook } from '@testing-library/react';
import type { StudyHeadlines } from '@pacs-ai/extension-core/src/studyList/headlines';
import type { StudyProcessingSummary } from '@pacs-ai/extension-core/src/studyProcessing/types';
import { FINISHED_STUDIES_DELAY, useStudyHeadlines } from './useStudyHeadlines';

jest.mock('@pacs-ai/extension-core/src/pacsAPIAxios', () => () => ({}));

interface Request {
  uids: readonly string[];
  signal: AbortSignal;
  answer: (text: string) => Promise<void>;
  fail: (status?: number) => Promise<void>;
}

const study = (text: string) => ({
  headline: { fr: text, en: text },
  level: 'none' as const,
  provisional: false,
  modelName: '',
  lines: [],
});

let owners = 0;
function open(studyInstanceUIDs = ['a', 'b', 'c']) {
  const requests: Request[] = [];
  const load = (uids: readonly string[], signal: AbortSignal) =>
    new Promise<StudyHeadlines>((resolve, reject) => {
      requests.push({
        uids,
        signal,
        answer: text =>
          act(async () => resolve(Object.fromEntries(uids.map(uid => [uid, study(text)])))),
        fail: status => act(async () => reject({ response: { status } })),
      });
    });
  const lifecycles: Record<string, string> = {};
  // A refusal holds for a user until the page is reloaded.
  owners += 1;
  const props = {
    enabled: true,
    authenticatedIdentity: `user-${owners}`,
    studyInstanceUIDs,
    statusesLoaded: false,
    getStudySummary: (uid: string) =>
      (lifecycles[uid]
        ? { runId: `run-${uid}`, lifecycle: lifecycles[uid] }
        : null) as StudyProcessingSummary | null,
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
    available: () => hook.result.current.available,
    /** The first statuses of the page have come. */
    loaded: (statuses: Record<string, string>) => {
      Object.assign(lifecycles, statuses);
      hook.rerender(Object.assign(props, { statusesLoaded: true }));
    },
    set: (changes: Partial<typeof props>) => hook.rerender(Object.assign(props, changes)),
    status: (changes: Record<string, string>) => {
      Object.assign(lifecycles, changes);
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
