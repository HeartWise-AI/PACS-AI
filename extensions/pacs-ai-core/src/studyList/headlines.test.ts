import { isHeadlinesRefusal, mapStudyHeadlines } from './headlines';
import { studyListV2Enabled } from './flag';

jest.mock('../pacsAPIAxios', () => () => ({ post: jest.fn() }));

const line = {
  topic: { fr: 'Artère droite', en: 'Right artery' },
  text: { fr: 'Non lue', en: 'Not read' },
  level: 'none',
  modelName: 'Invented',
  modelVersion: '1.0.0',
  runId: 'run-1',
  executionId: 'execution-1',
};
const study = {
  headline: { fr: 'Résultat', en: 'Result' },
  level: 'abnormal',
  provisional: true,
  modelName: 'Invented',
  lines: [line],
};

test('reads the answer with and without its envelope, for the studies asked for only', () => {
  const studies = { a: study, b: null, other: study };
  const read = { a: study, b: null, missing: null };
  const asked = ['a', 'b', 'missing'];
  const expected = { studies: read, notRead: [] };
  expect(mapStudyHeadlines(asked, { success: true, data: { studies } })).toEqual(expected);
  expect(mapStudyHeadlines(asked, { studies })).toEqual(expected);
});

test('a study that was not read has no answer; one that was, has', () => {
  const answer = { data: { studies: { a: study }, notRead: ['a', 'b', 'other', 4] } };
  expect(mapStudyHeadlines(['a', 'b', 'c'], answer)).toEqual({
    studies: { a: study, c: null },
    notRead: ['b'],
  });
  expect(mapStudyHeadlines(['a'], { studies: {}, notRead: null }).studies).toEqual({ a: null });
});

test('a provisional study without a result is one', () => {
  const provisional = {
    headline: null,
    level: 'none',
    provisional: true,
    modelName: '',
    lines: [],
  };
  expect(mapStudyHeadlines(['a'], { studies: { a: provisional } }).studies.a).toEqual(provisional);
});

test('never makes a level, a text or a provisional mark up', () => {
  const odd = {
    headline: { fr: ' Résultat ' },
    level: 'fine',
    provisional: 'yes',
    lines: [{ ...line, level: undefined }],
  };
  expect(mapStudyHeadlines(['odd'], { studies: { odd } }).studies).toEqual({
    odd: {
      headline: { fr: 'Résultat', en: 'Résultat' },
      level: 'none',
      provisional: false,
      modelName: '',
      lines: [line],
    },
  });
});

test('a study with a part that is not understood is not read: it may have a result', () => {
  const odd = {
    headline: { ...study, headline: { fr: 3 } },
    lines: { ...study, lines: 'x' },
    line: { ...study, lines: [line, { ...line, text: { fr: '', en: ' ' } }] },
    text: 'x',
    list: [],
  };
  const uids = Object.keys(odd);
  expect(mapStudyHeadlines(uids, { studies: odd })).toEqual({ studies: {}, notRead: uids });
  // It has results, and nothing to say of them.
  const none = { headline: null, level: 'none', provisional: false, modelName: '', lines: [] };
  expect(mapStudyHeadlines(['a'], { studies: { a: none } }).studies).toEqual({ a: none });
});

test('something else is not an answer', () => {
  for (const answer of [null, '<html>', { data: null }, { studies: [] }]) {
    expect(() => mapStudyHeadlines(['a'], answer)).toThrow();
  }
});

test('a refusal is an old server or a missing permission', () => {
  const failed = (status?: number) => ({ response: { status } });
  expect([404, 403, 500, undefined].map(status => isHeadlinesRefusal(failed(status)))).toEqual([
    true,
    true,
    false,
    false,
  ]);
  expect(isHeadlinesRefusal(new Error('network'))).toBe(false);
});

test('the list is off unless the configuration says so', () => {
  const page = window as unknown as { config?: unknown };
  const before = page.config;
  const enabled = (config: unknown) => {
    page.config = config;
    return studyListV2Enabled();
  };
  expect(
    [undefined, {}, { studyListV2: {} }, { studyListV2: { enabled: 1 } }].map(enabled)
  ).toEqual([false, false, false, false]);
  expect(enabled({ studyListV2: { enabled: true } })).toBe(true);
  page.config = before;
});
