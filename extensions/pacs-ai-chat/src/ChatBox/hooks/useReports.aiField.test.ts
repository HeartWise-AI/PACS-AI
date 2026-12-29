import { act, renderHook, waitFor } from '@testing-library/react';
import repository from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import type {
  AiFieldResult,
  FilledReport,
  ReportTemplate,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import { useReports } from './useReports';

// The request for an AI field: what is sent, and what becomes of the answer. The repository is
// faked: no server and no language model.

jest.mock('@pacs-ai/extension-core/src/api/reportTemplatesRepository', () => ({
  __esModule: true,
  default: { Render: jest.fn(), GenerateAiField: jest.fn() },
}));
const api = repository as jest.Mocked<typeof repository>;

const STUDY = '2.25.4242';
const template = { id: 't1', dotPhrase: '.c', languages: ['fr'] } as ReportTemplate;
const report = {
  template: { id: 't1', name: { fr: 'Coro', en: 'Angio' }, dotPhrase: '.c', version: 1 },
  studyInstanceUID: STUDY,
  renderedAt: '',
  sections: [],
  pending: [],
  omitted: [],
} as FilledReport;
const written: AiFieldResult = {
  field: 'conclusion',
  language: 'fr',
  state: 'written',
  text: 'Maladie coronarienne de 3 vaisseaux.',
  missing: [],
  sources: [],
};

async function opened() {
  api.Render.mockResolvedValue(report);
  const hook = renderHook(() => useReports(() => STUDY));
  let id = '';
  await act(async () => {
    id = hook.result.current.start(template);
  });
  await waitFor(() => expect(hook.result.current.reports[id].status).toBe('ready'));
  return { hook, id, state: () => hook.result.current.reports[id] };
}

beforeEach(() => {
  jest.resetAllMocks();
  (window as any).config = { reportTemplates: { enabled: true, aiFields: true } };
});
afterEach(() => {
  (window as any).config = undefined;
});

it('sends the template, the field, the exam and the language, and nothing else', async () => {
  api.GenerateAiField.mockResolvedValue(written);
  const { hook, state } = await opened();
  await act(async () => {
    await hook.result.current.generate(state(), 'conclusion');
  });
  // The report has no line for the field: no basis. The answers of the report travel with it.
  expect(api.GenerateAiField.mock.calls).toEqual([['t1', 'conclusion', STUDY, 'fr', '', {}]]);
  expect(state().ai.conclusion.fr).toMatchObject({
    status: 'written',
    text: 'Maladie coronarienne de 3 vaisseaux.',
    accepted: false,
  });
});

it('asking for a new text makes a confirmed report a draft again', async () => {
  api.GenerateAiField.mockResolvedValue(written);
  const { hook, id, state } = await opened();
  act(() => hook.result.current.update(id, { confirmed: true }));
  await act(async () => {
    await hook.result.current.generate(state(), 'conclusion');
  });
  expect(state().confirmed).toBe(false);
});

it('shows "generating", then why there is no text when the request fails', async () => {
  let fail: (error: unknown) => void = () => undefined;
  api.GenerateAiField.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)));
  const { hook, state } = await opened();
  let done: Promise<void> = Promise.resolve();
  act(() => {
    done = hook.result.current.generate(state(), 'conclusion');
  });
  expect(state().ai.conclusion.fr?.status).toBe('generating');
  await act(async () => {
    fail({ status: 503 });
    await done;
  });
  expect(state().ai.conclusion.fr).toMatchObject({ status: 'unavailable', text: '' });
});

it('drops an answer for another field or another language, and a late one', async () => {
  const { hook, state } = await opened();
  for (const wrong of [{ field: 'other' }, { language: 'en' as const }]) {
    api.GenerateAiField.mockResolvedValueOnce({ ...written, ...wrong });
    await act(async () => {
      await hook.result.current.generate(state(), 'conclusion');
    });
    expect(state().ai.conclusion.fr).toMatchObject({ status: 'unavailable', text: '' });
  }
  // Two requests: the first answers last, with another text.
  let first: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (first = resolve)));
  api.GenerateAiField.mockResolvedValueOnce({ ...written, text: 'Second texte.' });
  let early: Promise<void> = Promise.resolve();
  act(() => {
    early = hook.result.current.generate(state(), 'conclusion');
  });
  await act(async () => {
    await hook.result.current.generate(state(), 'conclusion');
  });
  await act(async () => {
    first({ ...written, text: 'Premier texte, en retard.' });
    await early;
  });
  expect(state().ai.conclusion.fr?.text).toBe('Second texte.');
});

it('with the switch off sends nothing', async () => {
  (window as any).config = { reportTemplates: { enabled: true } };
  const { hook, state } = await opened();
  await act(async () => {
    await hook.result.current.generate(state(), 'conclusion');
  });
  expect(api.GenerateAiField).not.toHaveBeenCalled();
  expect(state().ai).toEqual({});
});

it('a late answer does not make a confirmed report a draft again', async () => {
  const { hook, id, state } = await opened();
  let first: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (first = resolve)));
  api.GenerateAiField.mockResolvedValueOnce({ ...written, text: 'Second texte.' });
  let early: Promise<void> = Promise.resolve();
  act(() => {
    early = hook.result.current.generate(state(), 'conclusion');
  });
  await act(async () => {
    await hook.result.current.generate(state(), 'conclusion');
  });
  act(() => hook.result.current.update(id, { confirmed: true }));
  await act(async () => {
    first({ ...written, text: 'Premier texte, en retard.' });
    await early;
  });
  expect(state().confirmed).toBe(true);
  expect(state().ai.conclusion.fr?.text).toBe('Second texte.');
});

it('an answer under words the user wrote and confirmed meanwhile leaves the report confirmed', async () => {
  const { hook, id, state } = await opened();
  let answer: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
  let asked: Promise<void> = Promise.resolve();
  act(() => {
    asked = hook.result.current.generate(state(), 'conclusion');
  });
  act(() =>
    hook.result.current.update(id, {
      edits: { 'conclusion/conclusion.1': 'Mon texte.' },
      confirmed: true,
    })
  );
  await act(async () => {
    answer(written);
    await asked;
  });
  expect(state().confirmed).toBe(true);
  expect(state().edits).toEqual({ 'conclusion/conclusion.1': 'Mon texte.' });
});

it('asking in the other language keeps the text of the first, accepted or not', async () => {
  const { hook, id, state } = await opened();
  api.GenerateAiField.mockResolvedValueOnce(written);
  await act(async () => {
    await hook.result.current.generate(state(), 'conclusion');
  });
  act(() =>
    hook.result.current.update(id, {
      language: 'en',
      ai: { conclusion: { fr: { ...state().ai.conclusion.fr!, accepted: true } } },
    })
  );
  api.GenerateAiField.mockResolvedValueOnce({
    ...written,
    language: 'en',
    text: 'Three-vessel coronary artery disease.',
  });
  await act(async () => {
    await hook.result.current.generate(state(), 'conclusion');
  });
  expect(api.GenerateAiField.mock.calls[1]).toEqual(['t1', 'conclusion', STUDY, 'en', '', {}]);
  expect(state().ai.conclusion.en).toMatchObject({ status: 'written', accepted: false });
  expect(state().ai.conclusion.fr).toMatchObject({
    text: 'Maladie coronarienne de 3 vaisseaux.',
    accepted: true,
  });
});

it('a limit of the service is a state with its reason, not a text', async () => {
  const { hook, state } = await opened();
  const reason = { fr: 'Trop de champs IA demandés à la fois.', en: 'Too many AI fields.' };
  api.GenerateAiField.mockResolvedValueOnce({ ...written, state: 'limited', text: '', reason });
  await act(async () => {
    await hook.result.current.generate(state(), 'conclusion');
  });
  expect(state().ai.conclusion.fr).toMatchObject({ status: 'limited', text: '', reason });
});

// The second review: a text was shown beside results it was not written from.
const withField = (basis: string): FilledReport => ({
  ...report,
  sections: [
    {
      id: 'c',
      title: { fr: 'Conclusion', en: 'Conclusion' },
      sentences: [
        {
          id: 'c.1',
          text: { fr: '', en: '' },
          state: 'ai_field',
          aiField: 'conclusion',
          aiBasis: basis,
          source: { kind: 'ai' },
          sources: [{ kind: 'ai' }],
        },
      ],
    },
  ],
});

it('asks for the report on screen: the basis of the line and the answers of the report', async () => {
  api.Render.mockResolvedValue(withField('b1'));
  api.GenerateAiField.mockResolvedValue({ ...written, basis: 'b1' });
  const hook = renderHook(() => useReports(() => STUDY));
  let id = '';
  await act(async () => {
    id = hook.result.current.start(template);
  });
  await waitFor(() => expect(hook.result.current.reports[id].status).toBe('ready'));
  const state = () => hook.result.current.reports[id];
  await act(async () => {
    await hook.result.current.generate(
      { ...state(), answers: { access: { option: 'radial' } } },
      'conclusion'
    );
  });
  expect(api.GenerateAiField.mock.calls[0]).toEqual([
    't1',
    'conclusion',
    STUDY,
    'fr',
    'b1',
    { access: { option: 'radial' } },
  ]);
  expect(state().ai.conclusion.fr).toMatchObject({ status: 'written', basis: 'b1' });
});

it.each([
  ['a text written from another basis', { ...written, basis: 'b0' }, 'out_of_date'],
  ['a text that names no basis', { ...written }, 'out_of_date'],
  [
    'the service says the report is old',
    { ...written, state: 'out_of_date', text: '' },
    'out_of_date',
  ],
  ['a state this viewer does not know', { ...written, state: 'approved' }, 'unavailable'],
])('%s is never the text of the field', async (_name, answer, status) => {
  api.Render.mockResolvedValue(withField('b1'));
  api.GenerateAiField.mockResolvedValue(answer as AiFieldResult);
  const hook = renderHook(() => useReports(() => STUDY));
  let id = '';
  await act(async () => {
    id = hook.result.current.start(template);
  });
  await waitFor(() => expect(hook.result.current.reports[id].status).toBe('ready'));
  await act(async () => {
    await hook.result.current.generate(hook.result.current.reports[id], 'conclusion');
  });
  expect(hook.result.current.reports[id].ai.conclusion.fr).toMatchObject({ status, text: '' });
});

it('too many requests is a state of its own, any other failure is unavailable', async () => {
  const { hook, state } = await opened();
  api.GenerateAiField.mockRejectedValueOnce({ status: 429 });
  await act(async () => {
    await hook.result.current.generate(state(), 'conclusion');
  });
  expect(state().ai.conclusion.fr).toMatchObject({ status: 'limited', text: '' });
  api.GenerateAiField.mockRejectedValueOnce({ status: 500 });
  await act(async () => {
    await hook.result.current.generate(state(), 'conclusion');
  });
  expect(state().ai.conclusion.fr).toMatchObject({ status: 'unavailable', text: '' });
});
