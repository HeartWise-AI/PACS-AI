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
  expect(mapStudyHeadlines(['a', 'b', 'missing'], { success: true, data: { studies } })).toEqual(
    read
  );
  expect(mapStudyHeadlines(['a', 'b', 'missing'], { studies })).toEqual(read);
});

test('never makes a level, a text or a provisional mark up', () => {
  const answer = {
    studies: {
      odd: {
        headline: { fr: ' Résultat ' },
        level: 'fine',
        provisional: 'yes',
        lines: [{ ...line, level: undefined }, { ...line, text: { fr: '', en: ' ' } }, null, 4],
      },
      empty: { headline: { fr: 3 }, lines: 'x' },
    },
  };
  expect(mapStudyHeadlines(['odd', 'empty'], answer)).toEqual({
    odd: {
      headline: { fr: 'Résultat', en: 'Résultat' },
      level: 'none',
      provisional: false,
      modelName: '',
      lines: [line],
    },
    empty: null,
  });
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
