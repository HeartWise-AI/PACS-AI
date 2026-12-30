import { act, renderHook } from '@testing-library/react';
import repository from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { withAiState } from '@pacs-ai/extension-core/src/reportTemplates/aiFields';
import type {
  AiFieldResult,
  FilledReport,
  ReportTemplate,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import { useReports } from './useReports';

// The user agreed that a new text of the AI takes the place of theirs. What the report is when the
// answer comes decides: only as it was when they agreed does the new text go in. Invented results.

jest.mock('@pacs-ai/extension-core/src/api/reportTemplatesRepository', () => ({
  __esModule: true,
  default: { Render: jest.fn(), GenerateAiField: jest.fn() },
}));
const api = repository as jest.Mocked<typeof repository>;

const STUDY = '2.25.4242';
const KEY = 'conclusion/conclusion.1';
const [MINE, CHANGED, ACCEPTED, NEW] = [
  'Mon texte.',
  'Mon texte, revu.',
  'Texte accepté.',
  'Neuf.',
];
const filled = (aiBasis: string) =>
  ({
    template: { id: 't1', name: { fr: 'Coro', en: 'Coro' }, dotPhrase: '.c', version: 1 },
    studyInstanceUID: STUDY,
    renderedAt: '2026-12-29T10:00:00Z',
    sections: [
      {
        id: 'conclusion',
        title: { fr: 'Conclusion', en: 'Conclusion' },
        sentences: [
          {
            id: 'conclusion.1',
            text: { fr: '', en: '' },
            state: 'ai_field',
            aiField: 'conclusion',
            aiBasis,
            source: { kind: 'ai' },
            sources: [],
          },
        ],
      },
    ],
    pending: [],
    omitted: [],
  }) as FilledReport;
const answer = (state: AiFieldResult['state'], text = ''): AiFieldResult => ({
  field: 'conclusion',
  language: 'fr',
  state,
  text,
  basis: 'b1',
  missing: [],
  sources: [],
});

const yesNo = [false, true];
const cases = ['edited', 'accepted'].flatMap(theirs =>
  ['ready', 'loading'].flatMap(status =>
    yesNo.flatMap(confirmed =>
      yesNo.flatMap(languageChanged =>
        yesNo.flatMap(textChanged =>
          ['written', 'refused', 'error'].map(
            result => [theirs, status, confirmed, languageChanged, textChanged, result] as const
          )
        )
      )
    )
  )
);

beforeEach(() => {
  jest.resetAllMocks();
  (window as any).config = { reportTemplates: { enabled: true, aiFields: true } };
  api.Render.mockResolvedValue(filled('b1'));
});
afterEach(() => {
  (window as any).config = undefined;
});

it.each(cases)(
  'their text %s, report %s, confirmed %s, language changed %s, text changed %s: %s',
  async (theirs, status, confirmed, languageChanged, textChanged, result) => {
    const { result: hook } = renderHook(() => useReports(() => STUDY));
    let id = '';
    await act(async () => {
      id = hook.current.start({ id: 't1', dotPhrase: '.c', languages: ['fr'] } as ReportTemplate);
    });
    const now = () => hook.current.reports[id];
    api.GenerateAiField.mockResolvedValueOnce(answer('written', ACCEPTED));
    await act(async () => hook.current.generate(now(), 'conclusion'));
    act(() =>
      hook.current.update(
        id,
        theirs === 'edited'
          ? { edits: { [KEY]: MINE } }
          : {
              ai: withAiState(now().ai, 'conclusion', 'fr', {
                ...now().ai.conclusion.fr!,
                accepted: true,
              }),
            }
      )
    );

    let resolve: (value: AiFieldResult) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    api.GenerateAiField.mockReturnValueOnce(
      new Promise((yes, no) => ([resolve, reject] = [yes, no]))
    );
    act(() => void hook.current.generate(now(), 'conclusion'));
    let fill: (value: FilledReport) => void = () => undefined;
    if (status === 'loading') {
      api.Render.mockReturnValueOnce(new Promise(yes => (fill = yes)));
      act(() => void hook.current.retry(now()));
    }
    act(() =>
      hook.current.update(id, {
        confirmed,
        ...(languageChanged ? { language: 'en' } : {}),
        ...(textChanged ? { edits: { [KEY]: CHANGED } } : {}),
      })
    );
    const words = now().edits;
    await act(async () =>
      result === 'error'
        ? reject({ status: 503 })
        : resolve(answer(result as AiFieldResult['state'], result === 'written' ? NEW : ''))
    );

    const field = () => now().ai.conclusion.fr;
    const goesIn =
      result === 'written' && status === 'ready' && !confirmed && !languageChanged && !textChanged;
    if (goesIn) {
      expect(now().edits).toEqual({});
      expect(field()).toMatchObject({ status: 'written', text: NEW, accepted: false });
      expect(field()?.failed).toBeUndefined();
      return;
    }
    // Nothing changed: their text, the mark on it, the confirmation; and why is said.
    expect(now().edits).toEqual(words);
    expect(now().confirmed).toBe(confirmed);
    expect(field()).toMatchObject({
      text: ACCEPTED,
      accepted: theirs === 'accepted',
      failed: {
        status: { written: 'not_used', refused: 'refused', error: 'unavailable' }[result],
      },
    });
    if (status === 'loading') {
      // The report of other results: their text is held or out of date, never an empty field.
      await act(async () => fill(filled('b2')));
      expect(now().status).toBe('ready');
      expect(now().edits).toEqual(words);
      expect(now().held).toEqual(Object.keys(words));
      expect(field()).toMatchObject({ status: 'written', text: ACCEPTED, basis: 'b1' });
    }
  }
);

it('a decision on a report that changed since it was on screen does nothing', async () => {
  const { result: hook } = renderHook(() => useReports(() => STUDY));
  let id = '';
  await act(async () => {
    id = hook.current.start({ id: 't1', dotPhrase: '.c', languages: ['fr'] } as ReportTemplate);
  });
  const seen = hook.current.reports[id];
  act(() => {
    hook.current.update(id, { outOfDate: true });
    hook.current.update(id, { confirmed: true }, seen);
  });
  expect(hook.current.reports[id]).toMatchObject({ outOfDate: true, confirmed: false });
  act(() => hook.current.update(id, { confirmed: true }, hook.current.reports[id]));
  expect(hook.current.reports[id].confirmed).toBe(true);
});
