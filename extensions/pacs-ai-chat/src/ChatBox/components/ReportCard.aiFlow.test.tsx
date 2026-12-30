import React from 'react';
import { act, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import repository from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { setUpReportStrings } from '@pacs-ai/extension-core/src/reportTemplates/testUtils/i18n';
import type {
  AiFieldResult,
  FilledReport,
  ReportTemplate,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import { useReports } from '../hooks/useReports';
import { ReportCard } from './ReportCard';

// The card and the hook of the chat together, as the chat mounts them: opening a report, the
// request of its AI field, both languages, edits and the confirmation. Only the repository is
// faked: no server and no language model. Invented results.

jest.mock('@pacs-ai/extension-core/src/api/reportTemplatesRepository', () => ({
  __esModule: true,
  default: { Render: jest.fn(), GenerateAiField: jest.fn() },
}));
const api = repository as jest.Mocked<typeof repository>;

const STUDY = '2.25.4242';
const template = { id: 't1', dotPhrase: '.c', languages: ['fr', 'en'] } as ReportTemplate;
const ai = { kind: 'ai' as const };
const model = { kind: 'model' as const, modelName: 'DeepCORO-JEPA', modelVersion: '2.2.14' };
const report: FilledReport = {
  template: {
    id: 't1',
    name: { fr: 'Coronarographie', en: 'Angiogram' },
    dotPhrase: '.c',
    version: 1,
  },
  studyInstanceUID: STUDY,
  renderedAt: '2026-12-29T10:00:00Z',
  sections: [
    {
      id: 'findings',
      title: { fr: 'Résultats', en: 'Findings' },
      sentences: [
        {
          id: 'findings.1',
          label: { fr: 'IVA', en: 'LAD' },
          text: { fr: 'proximale sévère ~80 %', en: 'prox severe ~80%' },
          state: 'written',
          source: model,
          sources: [model],
        },
      ],
    },
    {
      id: 'conclusion',
      title: { fr: 'Conclusion', en: 'Conclusion' },
      sentences: [
        {
          id: 'conclusion.1',
          label: { fr: 'Conclusion', en: 'Conclusion' },
          text: { fr: '', en: '' },
          state: 'ai_field',
          aiField: 'conclusion',
          aiBasis: 'b1',
          source: ai,
          sources: [ai],
        },
      ],
    },
  ],
  pending: [],
  omitted: [],
};
const FR = 'Maladie coronarienne de 3 vaisseaux avec IVA : proximale sévère ~80 %.';
const EN = 'Three-vessel coronary artery disease with LAD: prox severe ~80%.';
const written = (language: 'fr' | 'en' = 'fr'): AiFieldResult => ({
  field: 'conclusion',
  language,
  state: 'written',
  text: language === 'fr' ? FR : EN,
  basis: 'b1',
  missing: [],
  sources: [model],
});
/** The same report filled again after the exam changed: the field is written from other results. */
const filledAgain = (basis = 'b2'): FilledReport => ({
  ...report,
  renderedAt: '2026-12-29T11:00:00Z',
  sections: report.sections.map(section => ({
    ...section,
    sentences: section.sentences.map(sentence =>
      sentence.aiField
        ? { ...sentence, aiBasis: basis }
        : { ...sentence, text: { fr: 'proximale critique ~90 %', en: 'prox critical ~90%' } }
    ),
  })),
});

function Chat() {
  const reports = useReports(() => STUDY);
  const [id, setId] = React.useState('');
  const state = reports.reports[id];
  // The chat closed: the card is unmounted, the report stays in the hook.
  const [closed, setClosed] = React.useState(false);
  return (
    <>
      <button onClick={() => setId(reports.start(template))}>open</button>
      <button onClick={() => setClosed(!closed)}>toggle chat</button>
      {state && !closed && (
        <ReportCard
          state={state}
          onAnswer={() => undefined}
          onChange={(change, seen) => reports.update(state.id, change, seen)}
          onRetry={() => reports.retry(state)}
          onGenerate={fieldId => reports.generate(state, fieldId)}
          onButtonLeaves={() => undefined}
        />
      )}
    </>
  );
}

const button = (name: string) => screen.getByRole('button', { name });
const field = () => screen.getByTestId('chat-report-ai');
const mark = () => screen.getByTestId('chat-report-mark').textContent;
const open = async () => {
  render(<Chat />);
  await act(async () => {
    fireEvent.click(button('open'));
  });
  await waitFor(() => expect(screen.getByTestId('chat-report-card')).toBeTruthy());
};
const settle = () => act(async () => undefined);

beforeAll(() => configure({ testIdAttribute: 'data-cy' }));
beforeEach(() => {
  jest.resetAllMocks();
  setUpReportStrings('fr');
  (window as any).config = { reportTemplates: { enabled: true, aiFields: true } };
  api.Render.mockResolvedValue(report);
});
afterEach(() => {
  (window as any).config = undefined;
});

it('asks once on opening, and the report is confirmed only after the text is accepted', async () => {
  api.GenerateAiField.mockResolvedValue(written());
  await open();
  await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
  expect(api.GenerateAiField.mock.calls).toEqual([['t1', 'conclusion', STUDY, 'fr', 'b1', {}]]);
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  fireEvent.click(button('Accepter le texte du champ Conclusion'));
  fireEvent.click(button('Tout confirmer'));
  expect(mark()).toBe('Confirmé');
  expect(api.GenerateAiField).toHaveBeenCalledTimes(1);
});

it('language round trip: nothing is asked or replaced without the user, and the accepted text returns', async () => {
  api.GenerateAiField.mockResolvedValueOnce(written());
  await open();
  await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
  fireEvent.click(button('Accepter le texte du champ Conclusion'));

  fireEvent.click(button('English'));
  await settle();
  expect(api.GenerateAiField).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(FR)).toBeNull();
  expect(field().textContent).toContain('AI field not written in this language');

  api.GenerateAiField.mockResolvedValueOnce(written('en'));
  fireEvent.click(button('Generate the field Conclusion'));
  await waitFor(() => expect(screen.getByText(EN)).toBeTruthy());
  expect(api.GenerateAiField.mock.calls[1]).toEqual(['t1', 'conclusion', STUDY, 'en', 'b1', {}]);
  // The English text is the model's until accepted here, whatever was accepted in French.
  expect(screen.getByTestId('chat-report-ai-mark').textContent).toBe('Written by AI');
  expect(button('Confirm all')).toHaveProperty('disabled', true);

  fireEvent.click(button('Français'));
  await settle();
  expect(screen.getByText(FR)).toBeTruthy();
  expect(screen.queryByTestId('chat-report-ai-mark')).toBeNull();
  expect(button('Tout confirmer')).toHaveProperty('disabled', false);
  expect(api.GenerateAiField).toHaveBeenCalledTimes(2);
});

it('a request that fails says so on the card, and can be made again', async () => {
  api.GenerateAiField.mockRejectedValueOnce({ status: 503 });
  await open();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('unavailable'));
  expect(screen.getByRole('alert').textContent).toBe(
    'Rédaction par IA indisponible. Réessayez, ou écrivez le champ.'
  );
  // The user writes it, asks again, or leaves it empty: the report is not confirmed before.
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  api.GenerateAiField.mockResolvedValueOnce(written());
  fireEvent.click(button('Générer le champ Conclusion'));
  await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
});

it('words typed while the model writes stay, and its late answer changes nothing confirmed', async () => {
  let answer: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
  await open();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('generating'));
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);

  fireEvent.click(button('Modifier'));
  fireEvent.change(screen.getByRole('textbox', { name: /Conclusion/ }), {
    target: { value: 'Atteinte de 3 vaisseaux.' },
  });
  fireEvent.click(button('Terminé'));
  expect(screen.queryByText('Rédaction par IA')).toBeNull();
  fireEvent.click(button('Tout confirmer'));
  expect(mark()).toBe('Confirmé');

  await act(async () => {
    answer(written());
  });
  expect(mark()).toBe('Confirmé');
  expect(screen.getByText('Atteinte de 3 vaisseaux.')).toBeTruthy();
  expect(screen.queryByText(FR)).toBeNull();
  expect(screen.queryByTestId('chat-report-ai-mark')).toBeNull();
});

it('a slow first answer after "generate again" is dropped and does not unconfirm', async () => {
  let first: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (first = resolve)));
  await open();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('generating'));
  // The user writes, then asks again over their words.
  fireEvent.click(button('Modifier'));
  fireEvent.change(screen.getByRole('textbox', { name: /Conclusion/ }), {
    target: { value: 'Brouillon.' },
  });
  fireEvent.click(button('Terminé'));
  api.GenerateAiField.mockResolvedValueOnce({ ...written(), text: 'Second texte.' });
  fireEvent.click(button('Régénérer le champ Conclusion'));
  fireEvent.click(button('Remplacer'));
  await waitFor(() => expect(screen.getByText('Second texte.')).toBeTruthy());
  fireEvent.click(button('Accepter le texte du champ Conclusion'));
  fireEvent.click(button('Tout confirmer'));
  expect(mark()).toBe('Confirmé');
  await act(async () => {
    first({ ...written(), text: 'Premier texte, en retard.' });
  });
  expect(mark()).toBe('Confirmé');
  expect(screen.getByText('Second texte.')).toBeTruthy();
  expect(screen.queryByText('Premier texte, en retard.')).toBeNull();
});

// --- The second review: a text beside results it was not written from --------------------------

const refresh = async (next: FilledReport) => {
  api.Render.mockResolvedValue(next);
  // The report is filled again as "retry" and an answer to a question do.
  await act(async () => {
    fireEvent.click(button('fill again'));
  });
};

function ChatWithRefresh({ leavesQuestions = false }) {
  const reports = useReports(() => STUDY);
  const [id, setId] = React.useState('');
  const state = reports.reports[id];
  return (
    <>
      <button onClick={() => setId(reports.start(template))}>open</button>
      <button onClick={() => state && reports.retry(state)}>fill again</button>
      {leavesQuestions && (
        <button onClick={() => reports.update(id, { left: ['access'] })}>
          leave the questions
        </button>
      )}
      {state && (
        <ReportCard
          state={state}
          onAnswer={() => undefined}
          onChange={(change, seen) => reports.update(state.id, change, seen)}
          onRetry={() => reports.retry(state)}
          onGenerate={fieldId => reports.generate(state, fieldId)}
          onButtonLeaves={() => undefined}
        />
      )}
    </>
  );
}
const openWithRefresh = async () => {
  render(<ChatWithRefresh />);
  await act(async () => {
    fireEvent.click(button('open'));
  });
  await waitFor(() => expect(screen.getByTestId('chat-report-card')).toBeTruthy());
};

it('a text written from earlier results is not shown, holds the confirmation, and is asked for again', async () => {
  api.GenerateAiField.mockResolvedValue(written());
  await openWithRefresh();
  await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
  fireEvent.click(button('Accepter le texte du champ Conclusion'));
  fireEvent.click(button('Tout confirmer'));
  expect(mark()).toBe('Confirmé');

  // A new run ended: the line of the LAD now reads critical, the field was written from severe.
  await refresh(filledAgain());
  await waitFor(() => expect(screen.getByText('proximale critique ~90 %')).toBeTruthy());
  expect(screen.queryByText(FR)).toBeNull();
  expect(field().getAttribute('data-status')).toBe('out_of_date');
  expect(screen.getByRole('alert').textContent).toBe(
    'Les résultats de cet examen ou le modèle de rapport ont changé après la rédaction de ce texte. Générez-le de nouveau, ou écrivez le champ.'
  );
  expect(mark()).not.toBe('Confirmé');
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  expect(screen.getByTestId('chat-report-ai-out-of-date').textContent).toBe(
    'À générer de nouveau ou à écrire avant de confirmer : Conclusion'
  );
  // Nothing is asked by itself, and the copy holds no word of the old text.
  expect(api.GenerateAiField).toHaveBeenCalledTimes(1);

  const NEW = 'Maladie coronarienne de 3 vaisseaux. IVA : proximale critique ~90 %.';
  api.GenerateAiField.mockResolvedValue({ ...written(), text: NEW, basis: 'b2' });
  fireEvent.click(button('Générer le champ Conclusion'));
  await waitFor(() => expect(screen.getByText(NEW)).toBeTruthy());
  expect(api.GenerateAiField.mock.calls[1]).toEqual(['t1', 'conclusion', STUDY, 'fr', 'b2', {}]);
  // The new text is the model's: accepted again before the report is confirmed.
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  fireEvent.click(button('Accepter le texte du champ Conclusion'));
  expect(button('Tout confirmer')).toHaveProperty('disabled', false);
});

it('an answer that arrives after the report was filled again is not shown', async () => {
  let answer: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
  await openWithRefresh();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('generating'));
  await refresh(filledAgain());
  await waitFor(() => expect(screen.getByText('proximale critique ~90 %')).toBeTruthy());
  // Asked for the first report, answered for it: it is not the text of this one.
  await act(async () => {
    answer(written());
  });
  expect(screen.queryByText(FR)).toBeNull();
  // It never had a text here: an empty field, that can be asked for again and holds nothing.
  expect(field().getAttribute('data-status')).toBe('empty');
  expect(button('Générer le champ Conclusion')).toBeTruthy();
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  expect(api.GenerateAiField).toHaveBeenCalledTimes(1);
});

it('a late answer for earlier results leaves a report confirmed since as it was confirmed', async () => {
  let answer: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
  await openWithRefresh();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('generating'));
  await refresh(filledAgain());
  await waitFor(() => expect(screen.getByText('proximale critique ~90 %')).toBeTruthy());
  fireEvent.click(button('Laisser vide le champ Conclusion'));
  fireEvent.click(button('Tout confirmer'));
  const card = () => screen.getByTestId('chat-report-card').textContent;
  const confirmed = card();
  await act(async () => {
    answer(written());
  });
  // Never "confirmed" beside "the results have changed since this text was written".
  expect(mark()).toBe('Confirmé');
  expect(card()).toBe(confirmed);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('a text the user changed still names its model runs and the newer run that failed', async () => {
  const syntax = {
    ...model,
    modelName: 'DeepCORO-SYNTAX',
    modelVersion: '6.2.0',
    completedAt: '2026-12-28T10:00:00Z',
    newerRun: {
      status: 'failed' as const,
      modelVersion: '6.2.0',
      completedAt: '2026-12-29T09:00:00Z',
    },
  };
  api.GenerateAiField.mockResolvedValueOnce({ ...written(), sources: [syntax] });
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  await open();
  await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
  const notes = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Copi(er|é)$/ }));
    });
    const copied = writeText.mock.calls.at(-1)![0] as string;
    return copied.split('\n').filter(line => line.includes('DeepCORO-SYNTAX'));
  };
  const before = await notes();
  expect(before).toHaveLength(2);
  fireEvent.click(button('Modifier'));
  fireEvent.change(screen.getByRole('textbox', { name: /Conclusion/ }), {
    target: { value: `${FR} Revu.` },
  });
  fireEvent.click(button('Terminé'));
  expect(await notes()).toEqual(before);
  expect(screen.getByTestId('chat-report-card').textContent).toContain('DeepCORO-SYNTAX');
});

it('a late text under words the user wrote adds none of its models to the report', async () => {
  let answer: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  await open();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('generating'));
  fireEvent.click(button('Modifier'));
  fireEvent.change(screen.getByRole('textbox', { name: /Conclusion/ }), {
    target: { value: 'Coronarographie normale.' },
  });
  fireEvent.click(button('Terminé'));
  fireEvent.click(button('Tout confirmer'));
  const copied = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Copi(er|é)$/ }));
    });
    return writeText.mock.calls.at(-1)![0] as string;
  };
  const before = await copied();
  await act(async () => {
    answer({
      ...written(),
      sources: [
        {
          ...model,
          modelName: 'DeepCORO-SYNTAX',
          newerRun: {
            status: 'failed' as const,
            modelVersion: '6.2.0',
            completedAt: '2026-12-29T09:00:00Z',
          },
        },
      ],
    });
  });
  expect(mark()).toBe('Confirmé');
  expect(await copied()).toBe(before);
  expect(before).toContain('Coronarographie normale.');
  expect(screen.getByTestId('chat-report-card').textContent).not.toContain('DeepCORO-SYNTAX');
});

it('a report filled again from the same results keeps its text and what was accepted', async () => {
  api.GenerateAiField.mockResolvedValue(written());
  await openWithRefresh();
  await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
  fireEvent.click(button('Accepter le texte du champ Conclusion'));
  await refresh({ ...report, renderedAt: '2026-12-29T12:00:00Z' });
  await settle();
  expect(screen.getByText(FR)).toBeTruthy();
  expect(screen.queryByTestId('chat-report-ai-mark')).toBeNull();
  expect(button('Tout confirmer')).toHaveProperty('disabled', false);
  expect(api.GenerateAiField).toHaveBeenCalledTimes(1);
});

// --- The third review: the report on screen is old, whatever is on it ---------------------------

const OLD_FR =
  "Les résultats de cet examen ou le modèle de rapport ont changé depuis l'affichage de ce rapport. Actualisez-le avant de le confirmer.";
const OLD_EN =
  'The results of this exam or the report template have changed since this report was displayed. Refresh it before you confirm it.';
const oldReport = () => screen.getByTestId('chat-report-out-of-date');
const outOfDate = (language: 'fr' | 'en' = 'fr'): AiFieldResult => ({
  ...written(language),
  state: 'out_of_date',
  text: '',
  basis: 'b2',
});

it('an old report stays old in the other language, after an edit, and while the chat is closed', async () => {
  api.GenerateAiField.mockResolvedValue(outOfDate());
  await open();
  await waitFor(() => expect(oldReport().textContent).toContain(OLD_FR));
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  expect(screen.queryByRole('button', { name: 'Générer le champ Conclusion' })).toBeNull();

  // The other language shows the same old results: it cannot be confirmed either.
  fireEvent.click(button('English'));
  await settle();
  expect(oldReport().textContent).toContain(OLD_EN);
  expect(button('Confirm all')).toHaveProperty('disabled', true);
  fireEvent.click(button('Français'));

  // The user writes the field: the other lines are still those of before.
  fireEvent.click(button('Modifier'));
  fireEvent.change(screen.getByRole('textbox', { name: /Conclusion/ }), {
    target: { value: 'Atteinte de 3 vaisseaux.' },
  });
  expect(oldReport().textContent).toContain(OLD_FR);
  fireEvent.click(button('Terminé'));
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  await closeAndReopenChat();
  expect(oldReport().textContent).toContain(OLD_FR);
  expect(api.GenerateAiField).toHaveBeenCalledTimes(1);

  // A refresh that fails leaves it old; one that succeeds brings the results of now.
  api.Render.mockRejectedValueOnce({ status: 503 });
  await act(async () => {
    fireEvent.click(button('Actualiser le rapport'));
  });
  api.Render.mockResolvedValue(filledAgain());
  await act(async () => {
    fireEvent.click(button('Réessayer'));
  });
  await waitFor(() => expect(screen.getByText('proximale critique ~90 %')).toBeTruthy());
  expect(screen.queryByTestId('chat-report-out-of-date')).toBeNull();
});

it('a report that was confirmed is a draft again when it is found old', async () => {
  let answer: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
  await open();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('generating'));
  fireEvent.click(button('Modifier'));
  fireEvent.change(screen.getByRole('textbox', { name: /Conclusion/ }), {
    target: { value: 'Atteinte de 3 vaisseaux.' },
  });
  fireEvent.click(button('Terminé'));
  fireEvent.click(button('Tout confirmer'));
  expect(mark()).toBe('Confirmé');
  await act(async () => {
    answer(outOfDate());
  });
  expect(mark()).not.toBe('Confirmé');
  expect(oldReport().textContent).toContain(OLD_FR);
  // The words of the user stay.
  expect(screen.getByText('Atteinte de 3 vaisseaux.')).toBeTruthy();
});

it('an old answer says nothing of a report that was filled again meanwhile', async () => {
  let answer: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
  await openWithRefresh();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('generating'));
  await refresh(filledAgain());
  await act(async () => {
    answer(outOfDate());
  });
  expect(screen.queryByTestId('chat-report-out-of-date')).toBeNull();
  // The field is asked for again from the report on screen.
  expect(button('Générer le champ Conclusion')).toBeTruthy();
  // It never had a text: nothing "changed after this text was written". It is an empty field.
  expect(field().textContent).not.toContain('ont changé');
  expect(screen.getByTestId('chat-report-ai-empty')).toBeTruthy();
});

it('a text of the other language written from earlier results is not said to be there', async () => {
  api.GenerateAiField.mockResolvedValue(written());
  await openWithRefresh();
  await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
  await refresh(filledAgain());
  await waitFor(() => expect(screen.getByText('proximale critique ~90 %')).toBeTruthy());
  fireEvent.click(button('English'));
  await settle();
  expect(field().textContent).toContain('Empty AI field');
});

it('the copy says that the report is old, and what goes with a text of the model', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  const copied = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Copi(er|é)$/ }));
    });
    return (writeText.mock.calls.at(-1)[0] as string).replace(/[\u00a0\u202f]/g, ' ');
  };
  const caution = {
    fr: "Résultats de la phase diagnostique seulement, sans ceux d'après l'angioplastie.",
    en: 'Results of the diagnostic phase only, without those after angioplasty.',
  };
  const missing = [
    {
      element: 'syntax_band',
      label: { fr: 'Score SYNTAX estimé', en: 'Estimated SYNTAX score' },
      reason: { fr: 'aucun résultat pour cet examen', en: 'no result for this exam' },
    },
  ];
  api.GenerateAiField.mockResolvedValueOnce({
    ...written(),
    cautions: [caution],
    predicted: true,
    missing,
  });
  await openWithRefresh();
  await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
  expect(await copied()).toContain(
    "Conclusion : Contient une valeur prédite, non mesurée. Résultats de la phase diagnostique seulement, sans ceux d'après l'angioplastie. Sans résultat : Score SYNTAX estimé (aucun résultat pour cet examen)"
  );
  // A field without a text says what the exam does not have.
  api.GenerateAiField.mockResolvedValueOnce({
    ...written(),
    state: 'missing_inputs',
    text: '',
    missing,
  });
  await act(async () => {
    fireEvent.click(button('Régénérer le champ Conclusion'));
  });
  expect(await copied()).toContain(
    'Conclusion : Sans résultat : Score SYNTAX estimé (aucun résultat pour cet examen)'
  );
  api.GenerateAiField.mockResolvedValueOnce(outOfDate());
  await act(async () => {
    fireEvent.click(button('Générer le champ Conclusion'));
  });
  expect(await copied()).toContain(OLD_FR);
});

it('when the service finds the report on screen old, the report is filled again first', async () => {
  api.GenerateAiField.mockResolvedValue({
    ...written(),
    state: 'out_of_date',
    text: '',
    basis: 'b2',
    reason: { fr: 'Le rapport a changé depuis son affichage.', en: 'The report has changed.' },
  });
  await openWithRefresh();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('out_of_date'));
  expect(oldReport().textContent).toContain(OLD_FR);
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  expect(screen.queryByRole('button', { name: 'Générer le champ Conclusion' })).toBeNull();
  api.Render.mockResolvedValue(filledAgain());
  expect(api.Render).toHaveBeenCalledTimes(1);
  await act(async () => {
    fireEvent.click(button('Actualiser le rapport'));
  });
  expect(api.Render).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(screen.getByText('proximale critique ~90 %')).toBeTruthy());
  api.GenerateAiField.mockResolvedValue({ ...written(), basis: 'b2' });
  fireEvent.click(button('Générer le champ Conclusion'));
  await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
});

it('words of the user on the field stay when its results changed, and hold the confirmation', async () => {
  api.GenerateAiField.mockResolvedValue(written());
  await openWithRefresh();
  await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
  fireEvent.click(button('Modifier'));
  fireEvent.change(screen.getByRole('textbox', { name: /Conclusion/ }), {
    target: { value: 'Atteinte sévère de 3 vaisseaux.' },
  });
  fireEvent.click(button('Terminé'));
  await refresh(filledAgain());
  await waitFor(() => expect(screen.getByText('proximale critique ~90 %')).toBeTruthy());
  expect(screen.getByText('Atteinte sévère de 3 vaisseaux.')).toBeTruthy();
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
});

it('shows a text of the model without the flag of the model, and what the model left out', async () => {
  api.GenerateAiField.mockResolvedValue({
    ...written(),
    text: 'Cx : mid LCx mild to moderate ~40% (flagged by the model, to verify).',
    notIncluded: [
      {
        element: 'syntax_band',
        label: { fr: 'Score SYNTAX estimé', en: 'Estimated SYNTAX score' },
        reason: {
          fr: 'lu par le modèle, absent du texte',
          en: 'read by the model, not in the text',
        },
      },
    ],
    cautions: [
      { fr: 'Somme non évaluée.', en: 'Sum not evaluated.' },
      { fr: 'Somme non évaluée.', en: 'Sum not evaluated.' },
      { fr: '', en: '' },
    ],
  });
  await open();
  await waitFor(() => expect(screen.getByText('Cx : mid LCx mild to moderate ~40%.')).toBeTruthy());
  expect(screen.queryByText(/flagged by the model/)).toBeNull();
  expect(
    screen.getByTestId('chat-report-ai-not-included').textContent?.replace(/[\u00a0\u202f]/g, ' ')
  ).toBe('Lu, absent du texte : Score SYNTAX estimé');
  expect(screen.getAllByTestId('chat-report-ai-caution')).toHaveLength(1);
});

// --- The second review: closing the chat while editing ------------------------------------------

const closeAndReopenChat = async () => {
  fireEvent.click(button('toggle chat'));
  expect(screen.queryByTestId('chat-report-card')).toBeNull();
  fireEvent.click(button('toggle chat'));
  await waitFor(() => expect(screen.getByTestId('chat-report-card')).toBeTruthy());
};
const lineKinds = () =>
  screen.getAllByTestId('chat-report-line').map(line => line.getAttribute('data-kind'));

it.each([[false], [true]])(
  "a text of the model typed back as it was stays the model's (chat closed while editing: %s)",
  async closed => {
    api.GenerateAiField.mockResolvedValue(written());
    await open();
    await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
    fireEvent.click(button('Modifier'));
    const box = () => screen.getByRole('textbox', { name: /Conclusion/ });
    fireEvent.change(box(), { target: { value: `${FR} x` } });
    fireEvent.change(box(), { target: { value: `  ${FR}  ` } });
    if (closed) {
      await closeAndReopenChat();
    }
    fireEvent.click(button('Terminé'));
    // Not the user's words: still marked, and still to accept before the report is confirmed.
    expect(lineKinds()).toEqual(['model', 'ai']);
    expect(screen.getByTestId('chat-report-ai-mark').textContent).toBe('Rédigé par IA');
    expect(button('Tout confirmer')).toHaveProperty('disabled', true);
    expect(screen.getByTestId('chat-report-ai-review')).toBeTruthy();
  }
);

it.each([[false], [true]])(
  'the line of a field that the user removed stays removed (chat closed while editing: %s)',
  async closed => {
    api.GenerateAiField.mockResolvedValue(written());
    await open();
    await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
    // The user removes the line of the field.
    fireEvent.click(button('Modifier'));
    fireEvent.change(screen.getByRole('textbox', { name: /Conclusion/ }), {
      target: { value: '' },
    });
    fireEvent.click(button('Terminé'));
    expect(lineKinds()).toEqual(['model']);
    // In English the field has no text: its line reads empty, like the removed one. An edit of
    // another line there does not bring the removed line back.
    fireEvent.click(button('English'));
    await settle();
    expect(lineKinds()).toEqual(['model']);
    fireEvent.click(button('Edit'));
    fireEvent.change(screen.getByRole('textbox', { name: /LAD/ }), {
      target: { value: 'prox severe ~80%, calcified' },
    });
    if (closed) {
      await closeAndReopenChat();
    }
    fireEvent.click(button('Done'));
    expect(lineKinds()).toEqual(['you']);
  }
);

// The switch OFF is what runs today. A report without any AI field, edited exactly as before
// this feature: an edit is tidied, and a line typed back as it was is not the user's.
describe.each([
  ['off', false],
  ['on', true],
])('a report without an AI field, switch %s', (_name, aiFields) => {
  const plain: FilledReport = {
    ...report,
    sections: [
      {
        ...report.sections[0],
        sentences: [
          report.sections[0].sentences[0],
          {
            id: 'findings.2',
            label: { fr: 'Cx', en: 'LCx' },
            text: { fr: 'moyenne légère ~30 %', en: 'mid mild ~30%' },
            state: 'written',
            source: model,
            sources: [model],
          },
        ],
      },
    ],
  };
  // What "Done" kept before the feature (ReportCard.tsx at 7c48bdbca): every edit tidied, and
  // dropped when it reads like the line of the report.
  const before = (typed: Record<string, string>, originals: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(typed)
        .map(([key, value]) => [
          key,
          value
            .replace(/[^\S\n]+/g, ' ')
            .replace(/ ?\n ?/g, '\n')
            .trim(),
        ])
        .filter(([key, value]) => value !== originals[key])
    );

  it.each([[false], [true]])(
    'edits end as they did before (chat closed while editing: %s)',
    async closed => {
      (window as any).config = { reportTemplates: { enabled: true, aiFields } };
      api.Render.mockResolvedValue(plain);
      let edits: Record<string, string> = {};
      function Plain() {
        const reports = useReports(() => STUDY);
        const [id, setId] = React.useState('');
        const [shut, setShut] = React.useState(false);
        const state = reports.reports[id];
        edits = state?.edits ?? {};
        return (
          <>
            <button onClick={() => setId(reports.start(template))}>open</button>
            <button onClick={() => setShut(!shut)}>toggle chat</button>
            {state && !shut && (
              <ReportCard
                state={state}
                onAnswer={() => undefined}
                onChange={(change, seen) => reports.update(state.id, change, seen)}
                onRetry={() => reports.retry(state)}
                onGenerate={fieldId => reports.generate(state, fieldId)}
                onButtonLeaves={() => undefined}
              />
            )}
          </>
        );
      }
      render(<Plain />);
      await act(async () => {
        fireEvent.click(button('open'));
      });
      await waitFor(() => expect(screen.getByTestId('chat-report-card')).toBeTruthy());
      expect(api.GenerateAiField).not.toHaveBeenCalled();

      const typed = {
        // Typed back as it was, with stray spaces: not an edit.
        'findings/findings.1': '  proximale   sévère ~80 %  ',
        // A real edit, with stray spaces and a line break.
        'findings/findings.2': '  moyenne   modérée ~50 % \n  calcifiée ',
      };
      fireEvent.click(button('Modifier'));
      fireEvent.change(screen.getByRole('textbox', { name: /IVA/ }), {
        target: { value: typed['findings/findings.1'] },
      });
      fireEvent.change(screen.getByRole('textbox', { name: /Cx/ }), {
        target: { value: typed['findings/findings.2'] },
      });
      if (closed) {
        await closeAndReopenChat();
      }
      fireEvent.click(button('Terminé'));
      const expected = before(typed, {
        'findings/findings.1': 'proximale sévère ~80 %',
        'findings/findings.2': 'moyenne légère ~30 %',
      });
      expect(expected).toEqual({ 'findings/findings.2': 'moyenne modérée ~50 %\ncalcifiée' });
      expect(edits).toEqual(expected);
      expect(lineKinds()).toEqual(['model', 'you']);
      expect(button('Tout confirmer')).toHaveProperty('disabled', false);
    }
  );
});

it('a sparkle stands beside the text AI wrote, never beside a fixed line, and is not copied', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  let answer: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
  await open();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('generating'));
  // Nothing is written yet.
  expect(screen.queryByRole('img', { name: "Rédigé par l'IA" })).toBeNull();
  await act(async () => {
    answer(written());
  });
  const sparkle = () => screen.queryByRole('img', { name: "Rédigé par l'IA" });
  expect(sparkle()?.title).toBe("Rédigé par l'IA");
  const [fixed, byAi] = screen.getAllByTestId('chat-report-line');
  expect(fixed.querySelector('[data-cy="ai-sparkle"]')).toBeNull();
  expect(byAi.contains(sparkle())).toBe(true);
  // An icon without characters: a selection of the line on screen has the text alone.
  expect(sparkle()?.textContent).toBe('');
  // Accepted, the text is still one AI wrote.
  fireEvent.click(button('Accepter le texte du champ Conclusion'));
  expect(sparkle()).toBeTruthy();
  await act(async () => {
    fireEvent.click(button('Copier'));
  });
  const copied = writeText.mock.calls[0][0] as string;
  expect(copied).toContain(`Conclusion : ${FR}\n`);
  expect(copied).toContain('Rédigé par IA : Conclusion.');
  expect(copied).not.toMatch(/✨|Rédigé par l'IA/);
  // The words of the user are not AI's.
  fireEvent.click(button('Modifier'));
  fireEvent.change(screen.getByRole('textbox', { name: /Conclusion/ }), {
    target: { value: 'Atteinte de 3 vaisseaux.' },
  });
  fireEvent.click(button('Terminé'));
  expect(sparkle()).toBeNull();
});

it('a text made by rule says so, has no sparkle, and is accepted like the others', async () => {
  const byRule = (language: 'fr' | 'en'): AiFieldResult => ({
    ...written(language),
    writtenBy: 'rule',
  });
  api.GenerateAiField.mockResolvedValueOnce(byRule('fr'));
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  await open();
  await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
  const card = screen.getByTestId('chat-report-card');
  expect(card.querySelector('[data-cy="ai-sparkle"]')).toBeNull();
  expect(field().textContent).toContain(
    "Texte fait par règle à partir des résultats : l'IA n'a pas donné de réponse utilisable."
  );
  expect(card.textContent).toContain('Fait par règle à partir de : DeepCORO-JEPA 2.2.14');
  expect(card.textContent).not.toContain('Rédigé par');
  const copied = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Copi(er|é)$/ }));
    });
    return writeText.mock.calls.at(-1)![0] as string;
  };
  let text = await copied();
  expect(text).toContain(`${FR} [fait par règle, non accepté]`);
  expect(text).toContain("Fait par règle, non par l'IA : Conclusion (non accepté).");
  expect(text).not.toContain('édigé par');
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  fireEvent.click(button('Accepter le texte du champ Conclusion'));
  expect(card.textContent).toContain('Fait par règle, accepté par vous');
  expect(button('Tout confirmer')).toHaveProperty('disabled', false);
  text = await copied();
  expect(text).not.toContain('non accepté');

  // In English, and an answer that does not say who wrote it is marked as the AI's.
  api.GenerateAiField.mockResolvedValueOnce(byRule('en'));
  fireEvent.click(button('English'));
  await act(async () => {
    fireEvent.click(button('Generate the field Conclusion'));
  });
  expect(field().textContent).toContain(
    'Text made by rule from the results: the AI gave no answer that could be used.'
  );
  expect(card.querySelector('[data-cy="ai-sparkle"]')).toBeNull();
  api.GenerateAiField.mockResolvedValueOnce(written('en'));
  await act(async () => {
    fireEvent.click(button('Generate the field Conclusion again'));
  });
  expect(card.querySelector('[data-cy="ai-sparkle"]')).not.toBeNull();
});

it('an old report offers no text to accept, and refreshed, a field that never had a text is empty', async () => {
  const two: FilledReport = {
    ...report,
    sections: report.sections.map(section =>
      section.id === 'conclusion'
        ? {
            ...section,
            sentences: [
              ...section.sentences,
              {
                ...section.sentences[0],
                id: 'conclusion.2',
                label: { fr: 'Synthèse', en: 'Summary' },
                aiField: 'summary',
              },
            ],
          }
        : section
    ),
  };
  api.Render.mockResolvedValue(two);
  api.GenerateAiField.mockImplementation(async (_template, fieldId) =>
    fieldId === 'summary' ? { ...outOfDate(), field: 'summary' } : written()
  );
  await open();
  await waitFor(() => expect(oldReport()).toBeTruthy());
  expect(screen.getByText(FR)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Accepter/ })).toBeNull();
  expect(screen.queryByTestId('chat-report-ai-review')).toBeNull();
  await act(async () => {
    fireEvent.click(button('Actualiser le rapport'));
  });
  const fields = screen.getAllByTestId('chat-report-ai');
  expect(fields[1].getAttribute('data-status')).toBe('empty');
  expect(fields[1].textContent).not.toContain('ont changé');
  expect(button('Générer le champ Synthèse')).toBeTruthy();
  expect(api.GenerateAiField).toHaveBeenCalledTimes(2);
});

it('the copy names the missing results of a field without a text, and what a text leaves out, once', async () => {
  const item = (fr: string) => ({
    element: 'x',
    label: { fr, en: fr },
    reason: { fr: 'aucun résultat', en: 'no result' },
  });
  const caution = { fr: 'Somme non évaluée.', en: 'Sum not evaluated.' };
  api.GenerateAiField.mockResolvedValueOnce({
    ...written(),
    cautions: [caution, caution],
    notIncluded: [item('Score SYNTAX')],
  });
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  await open();
  await waitFor(() => expect(screen.getByText(FR)).toBeTruthy());
  const copied = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Copi(er|é)$/ }));
    });
    return writeText.mock.calls.at(-1)![0] as string;
  };
  expect(await copied()).toContain('Lu, absent du texte : Score SYNTAX');
  const source = document.querySelectorAll('.chat-report-source')[1].textContent!;
  // It is in sight under the text: the line that opens on the selected field does not repeat it.
  expect(screen.getAllByTestId('chat-report-ai-caution')).toHaveLength(1);
  expect(source).toContain('DeepCORO-JEPA');
  expect(source).not.toContain('Somme non évaluée');
  api.GenerateAiField.mockResolvedValueOnce({
    ...written(),
    state: 'refused',
    text: '',
    missing: [item('FEVG')],
  });
  await act(async () => {
    fireEvent.click(button('Régénérer le champ Conclusion'));
  });
  expect(await copied()).toContain('Sans résultat : FEVG (aucun résultat)');
});

it('a text for the report of before that arrives while it is filled again leaves an empty field', async () => {
  let answer: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
  await openWithRefresh();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('generating'));
  let filled: (value: FilledReport) => void = () => undefined;
  api.Render.mockReturnValueOnce(new Promise(resolve => (filled = resolve)));
  fireEvent.click(button('fill again'));
  await act(async () => {
    answer(written());
  });
  await act(async () => {
    filled(filledAgain());
  });
  expect(field().getAttribute('data-status')).toBe('empty');
  expect(screen.queryByText(FR)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
});

it.each([
  // The report could not be filled: its error is on screen when the text arrives.
  [{ status: 503 }, 'after', 'empty'],
  // The answers were refused: the report is on screen again, with the text that arrived meanwhile.
  [{ status: 422, errorCode: 'REPORT_TEMPLATE_INVALID' }, 'before', 'out_of_date'],
])('a text that arrives around a filling that fails (%j, %s it)', async (failure, when, then) => {
  let answer: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
  await openWithRefresh();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('generating'));
  let fail: (error: unknown) => void = () => undefined;
  api.Render.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
  fireEvent.click(button('fill again'));
  const steps = [() => act(async () => answer(written())), () => act(async () => fail(failure))];
  for (const step of when === 'before' ? steps : steps.reverse()) {
    await step();
  }
  if (when === 'before') {
    expect(screen.getByText(FR)).toBeTruthy();
  }
  await refresh(filledAgain());
  expect(screen.queryByText(FR)).toBeNull();
  expect(field().getAttribute('data-status')).toBe(then);
});

it('a text that arrives while the report is filled again is kept, never left "generating"', async () => {
  let answer: (value: AiFieldResult) => void = () => undefined;
  api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
  await openWithRefresh();
  await waitFor(() => expect(field().getAttribute('data-status')).toBe('generating'));
  let filled: (value: FilledReport) => void = () => undefined;
  api.Render.mockReturnValueOnce(new Promise(resolve => (filled = resolve)));
  fireEvent.click(button('fill again'));
  await act(async () => {
    answer(written());
  });
  await act(async () => {
    filled({ ...report, renderedAt: '2026-12-29T12:00:00Z' });
  });
  expect(field().getAttribute('data-status')).toBe('written');
  expect(screen.getByText(FR)).toBeTruthy();
  fireEvent.click(button('Accepter le texte du champ Conclusion'));
  expect(button('Tout confirmer')).toHaveProperty('disabled', false);
});

// --- What a person wrote is never removed by filling the report again ---------------------------

/** The template was saved again with one more line; the results of the exam are the same. */
const templateChanged = (): FilledReport => ({
  ...report,
  template: { ...report.template, version: 2 },
  sections: report.sections.map(section => ({
    ...section,
    sentences: section.sentences.flatMap(sentence =>
      sentence.aiField
        ? [
            {
              ...sentence,
              id: 'conclusion.1',
              label: undefined,
              text: { fr: 'Ligne ajoutée', en: 'Added line' },
              state: 'written' as const,
              aiField: undefined,
              aiBasis: undefined,
              source: { kind: 'text' as const },
              sources: [],
            },
            { ...sentence, id: 'conclusion.2', aiBasis: 'b2' },
          ]
        : [sentence]
    ),
  })),
});
const MINE = 'Maladie coronarienne à revoir en clinique.';
const say = {
  fr: {
    edit: 'Modifier',
    done: 'Terminé',
    confirm: 'Tout confirmer',
    again: 'Régénérer le champ Conclusion',
    replace: 'Remplacer',
    refresh: 'Actualiser le rapport',
    keep: 'Garder mon texte : Conclusion',
    changed:
      'Les résultats de cet examen ou le modèle de rapport ont changé depuis que vous avez écrit ce texte.',
    hold: 'Texte écrit avant un changement, à garder ou à remplacer : Conclusion',
  },
  en: {
    edit: 'Edit',
    done: 'Done',
    confirm: 'Confirm all',
    again: 'Generate the field Conclusion again',
    replace: 'Replace',
    refresh: 'Refresh the report',
    keep: 'Keep my text: Conclusion',
    changed:
      'The results of this exam or the report template have changed since you wrote this text.',
    hold: 'Text written before a change, to keep or replace: Conclusion',
  },
};
const click = (name: string) =>
  act(async () => {
    fireEvent.click(button(name));
  });
const write = async (words: (typeof say)['fr'], line: RegExp, text: string) => {
  await click(words.edit);
  fireEvent.change(screen.getByRole('textbox', { name: line }), { target: { value: text } });
  await click(words.done);
};
const closeAndOpen = async () => {
  await click('toggle chat');
  expect(screen.queryByTestId('chat-report-card')).toBeNull();
  await click('toggle chat');
};

describe.each([
  ['fr', 'template', templateChanged],
  ['en', 'template', templateChanged],
  ['fr', 'results', filledAgain],
  ['en', 'results', filledAgain],
] as const)('a text the user wrote (%s), another %s', (language, _what, next) => {
  const words = say[language];
  const isHeld = () => {
    expect(screen.getByText(MINE)).toBeTruthy();
    expect(screen.getByTestId('chat-report-held').textContent).toBe(words.changed);
    expect(screen.getByTestId('chat-report-held-lines').textContent).toBe(words.hold);
    expect(button(words.confirm)).toHaveProperty('disabled', true);
  };
  const NEW = 'Un nouveau texte.';
  /** The user agrees to a new text; the report on screen is old, and is filled again. */
  const refreshed = async () => {
    api.GenerateAiField.mockImplementation(async (_t, _f, _s, asked) => written(asked));
    await open();
    await settle();
    if (language === 'en') {
      await click('English');
      await click('Generate the field Conclusion');
    }
    await write(words, /Conclusion/, MINE);
    api.GenerateAiField.mockImplementation(async (_t, _f, _s, asked) => outOfDate(asked));
    await click(words.again);
    await click(words.replace);
    // No new text came: the words of the user are still there.
    expect(screen.getByText(MINE)).toBeTruthy();
    expect(button(words.confirm)).toHaveProperty('disabled', true);
    api.Render.mockResolvedValue(next());
    await click(words.refresh);
  };

  it('stays, is said to be of before, and is kept by the user', async () => {
    await refreshed();
    isHeld();
    await closeAndOpen();
    isHeld();
    // Looking at it in the editor and leaving changes nothing.
    await click(words.edit);
    await click(words.done);
    isHeld();
    // Nor does filling again, nor the other language and back.
    await click(language === 'fr' ? 'English' : 'Français');
    expect(screen.getByText(MINE)).toBeTruthy();
    expect(screen.getByTestId('chat-report-held')).toBeTruthy();
    await click(language === 'fr' ? 'Français' : 'English');
    isHeld();
    await click(words.keep);
    expect(screen.getByText(MINE)).toBeTruthy();
    expect(screen.queryByTestId('chat-report-held')).toBeNull();
    await click(words.confirm);
    expect(mark()).toBe(language === 'fr' ? 'Confirmé' : 'Confirmed');
  });

  it('leaves only for a new text, when that text is there', async () => {
    await refreshed();
    let answer: (value: AiFieldResult) => void = () => undefined;
    api.GenerateAiField.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
    await click(words.again);
    await click(words.replace);
    expect(screen.getByText(MINE)).toBeTruthy();
    expect(button(words.confirm)).toHaveProperty('disabled', true);
    await act(async () => answer({ ...written(language), state: 'unavailable', text: '' }));
    isHeld();
    expect(screen.getByTestId('chat-report-ai-failed').textContent).toMatch(/indispon|unavail/i);
    api.GenerateAiField.mockResolvedValueOnce({ ...written(language), text: NEW, basis: 'b2' });
    await click(words.again);
    await click(words.replace);
    expect(screen.getByText(NEW)).toBeTruthy();
    expect(screen.queryByText(MINE)).toBeNull();
    expect(screen.queryByTestId('chat-report-held')).toBeNull();
    // It is a text to accept.
    expect(button(words.confirm)).toHaveProperty('disabled', true);
  });
});

it.each([
  ['template', templateChanged],
  ['results', filledAgain],
] as const)(
  'a text the user accepted is never an empty field after another %s',
  async (_what, next) => {
    api.GenerateAiField.mockResolvedValueOnce(written());
    await open();
    await click('Accepter le texte du champ Conclusion');
    api.GenerateAiField.mockResolvedValue(outOfDate());
    await click('Régénérer le champ Conclusion');
    await click('Remplacer');
    expect(screen.getByText(FR)).toBeTruthy();
    api.Render.mockResolvedValue(next());
    await click('Actualiser le rapport');
    await closeAndOpen();
    expect(field().getAttribute('data-status')).toBe('out_of_date');
    expect(field().textContent).toContain('ont changé après la rédaction de ce texte');
    expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  }
);

it('words of the user on a line of a model stay beside what the line says now', async () => {
  api.GenerateAiField.mockResolvedValue(written());
  await openWithRefresh();
  await write(say.fr, /IVA/, 'IVA revue : ~70 %.');
  await refresh(filledAgain());
  expect(screen.getByText('IVA revue : ~70 %.')).toBeTruthy();
  expect(screen.getByTestId('chat-report-line-now').textContent?.replace(/\u00a0/g, ' ')).toBe(
    'Cette ligne dit maintenant : proximale critique ~90 %'
  );
  expect(screen.getByTestId('chat-report-held-lines').textContent).toContain('IVA');
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  await click('Prendre la nouvelle ligne : IVA');
  expect(screen.queryByText('IVA revue : ~70 %.')).toBeNull();
  expect(screen.getByText(/proximale critique/)).toBeTruthy();
  expect(screen.queryByTestId('chat-report-held')).toBeNull();
});

it('words of the user stay when their line is no longer in the template, until the user removes them', async () => {
  api.GenerateAiField.mockResolvedValue(written());
  await openWithRefresh();
  await write(say.fr, /Conclusion/, MINE);
  const without = { ...report, sections: report.sections.slice(0, 1) };
  await refresh(without);
  await refresh(without);
  expect(screen.getAllByText(MINE)).toHaveLength(1);
  expect(screen.getByText("Cette ligne n'est plus dans le rapport.")).toBeTruthy();
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  await click('Modifier');
  expect(screen.getByRole('textbox', { name: /Conclusion/ })).toHaveProperty('value', MINE);
  await click('Terminé');
  // The field is in the template again: the words are on its line again.
  await refresh(report);
  expect(screen.getAllByText(MINE)).toHaveLength(1);
  expect(screen.queryByText("Cette ligne n'est plus dans le rapport.")).toBeNull();
  await refresh(without);
  await click('Retirer la ligne : Conclusion');
  expect(screen.queryByText(MINE)).toBeNull();
  expect(button('Tout confirmer')).toHaveProperty('disabled', false);
});

it('the report stays on screen when its template is gone', async () => {
  api.GenerateAiField.mockResolvedValue(written());
  await openWithRefresh();
  await write(say.fr, /Conclusion/, MINE);
  api.Render.mockRejectedValueOnce({ status: 404 });
  await click('fill again');
  expect(screen.getByText(MINE)).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain("Ce modèle n'existe plus");
});

// --- A new text takes the place of a person's only in the report they agreed for ---------------

const NEW_TEXT = 'Un nouveau texte.';
const NOT_USED = /pas été utilisé|was not used/;
const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => ([resolve, reject] = [yes, no]));
  return { promise, resolve, reject };
};
/** The report with a question that has no answer. */
const withQuestion = (): FilledReport => ({
  ...report,
  pending: [
    {
      id: 'access',
      label: { fr: 'Accès', en: 'Access' },
      options: [{ id: 'radial', label: { fr: 'Radial', en: 'Radial' } }],
    } as unknown as FilledReport['pending'][number],
  ],
});

it.each(['edited', 'accepted'])(
  'the text of a person (%s) stays when the new one arrives while the report is filled again',
  async kind => {
    api.GenerateAiField.mockResolvedValueOnce(written());
    await openWithRefresh();
    if (kind === 'edited') {
      await write(say.fr, /Conclusion/, MINE);
    } else {
      await click('Accepter le texte du champ Conclusion');
    }
    const text = deferred<AiFieldResult>();
    api.GenerateAiField.mockReturnValueOnce(text.promise);
    await click('Régénérer le champ Conclusion');
    await click('Remplacer');
    const filling = deferred<FilledReport>();
    api.Render.mockReturnValueOnce(filling.promise);
    await click('fill again');
    await act(async () => text.resolve({ ...written(), text: NEW_TEXT }));
    await act(async () => filling.resolve(filledAgain()));
    expect(screen.queryByText(NEW_TEXT)).toBeNull();
    if (kind === 'edited') {
      expect(screen.getByText(MINE)).toBeTruthy();
      expect(screen.getByTestId('chat-report-held')).toBeTruthy();
    } else {
      expect(field().getAttribute('data-status')).toBe('out_of_date');
    }
    expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  }
);

it('the text of a person stays when the new one arrives after they changed the language', async () => {
  api.GenerateAiField.mockImplementation(async (_t, _f, _s, asked) => written(asked));
  await open();
  await click('English');
  await click('Generate the field Conclusion');
  await write(say.en, /Conclusion/, MINE);
  await click('Français');
  const text = deferred<AiFieldResult>();
  api.GenerateAiField.mockReturnValueOnce(text.promise);
  await click('Régénérer le champ Conclusion');
  await click('Remplacer');
  await click('English');
  // The request of the other language is about the same words.
  expect(button('Confirm all')).toHaveProperty('disabled', true);
  await act(async () => text.resolve({ ...written(), text: NEW_TEXT }));
  expect(screen.getByText(MINE)).toBeTruthy();
  expect(screen.queryByText(EN)).toBeNull();
  await click('Confirm all');
  expect(mark()).toBe('Confirmed');
  await click('Français');
  expect(screen.getByText(MINE)).toBeTruthy();
  expect(screen.getByTestId('chat-report-ai-failed').textContent).toMatch(NOT_USED);
});

it.each([
  [404, "Ce modèle n'existe plus"],
  [403, 'Votre rôle ne le permet pas'],
])(
  'the report is on screen again when an answer is refused (%s), with its question',
  async (status, said) => {
    api.GenerateAiField.mockResolvedValue(written());
    api.Render.mockResolvedValue(withQuestion());
    let reports: ReturnType<typeof useReports> | undefined;
    const Asking = () => {
      reports = useReports(() => STUDY);
      const [id, setId] = React.useState('');
      const state = reports.reports[id];
      return (
        <>
          <button onClick={() => setId(reports!.start(template))}>open</button>
          {state && (
            <ReportCard
              state={state}
              onAnswer={(responses, skip) => reports!.answer(state, responses, skip)}
              onChange={(change, seen) => reports!.update(state.id, change, seen)}
              onRetry={() => reports!.retry(state)}
              onGenerate={fieldId => reports!.generate(state, fieldId)}
              onButtonLeaves={() => undefined}
            />
          )}
        </>
      );
    };
    render(<Asking />);
    await click('open');
    const id = Object.keys(reports!.reports)[0];
    const left = () => reports!.reports[id].left;
    act(() => reports!.update(id, { left: ['access'] }));
    await write(say.fr, /Conclusion/, MINE);
    await click('Répondre');
    expect(screen.queryByText(MINE)).toBeNull();
    api.Render.mockRejectedValueOnce({ status });
    await act(async () =>
      reports!.answer(
        reports!.reports[id],
        { access: { selected: ['radial'] } } as unknown as Parameters<typeof reports.answer>[1],
        false
      )
    );
    expect(screen.getByText(MINE)).toBeTruthy();
    expect(screen.getByTestId('chat-report-card').textContent).toContain(said);
    expect(left()).toEqual(['access']);
    expect(reports!.reports[id].answers).toEqual({});
  }
);

it('a field without a text in the language on screen holds the confirmation, until it is left empty on purpose', async () => {
  api.GenerateAiField.mockImplementation(async (_t, _f, _s, language) => written(language));
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  await openWithRefresh();
  await click('Accepter le texte du champ Conclusion');
  expect(button('Tout confirmer')).toHaveProperty('disabled', false);
  await click('English');
  expect(field().textContent).toContain('AI field not written in this language');
  expect(button('Confirm all')).toHaveProperty('disabled', true);
  expect(screen.getByTestId('chat-report-ai-empty').textContent).toBe(
    'To generate, write or leave empty before confirming: Conclusion'
  );
  await click('Leave the field Conclusion empty');
  expect(field().textContent).toContain('Field left empty by you');
  expect(screen.getByTestId('chat-report-left-out').textContent).toContain(
    'Conclusion (left empty by you)'
  );
  await click('Confirm all');
  expect(mark()).toBe('Confirmed');
  await click('Copy');
  expect(writeText.mock.calls.at(-1)![0]).toContain('Conclusion (left empty by you)');
  // The text of the other language is untouched.
  await click('Français');
  expect(screen.getByText(FR)).toBeTruthy();
  expect(button('Tout confirmer')).toHaveProperty('disabled', false);
  await click('English');
  // Left empty for those results, not for others.
  await refresh(filledAgain());
  expect(button('Confirm all')).toHaveProperty('disabled', true);
  await click('Leave the field Conclusion empty');
  api.GenerateAiField.mockResolvedValueOnce({ ...written('en'), basis: 'b2' });
  await click('Generate the field Conclusion');
  expect(field().getAttribute('data-status')).toBe('written');
  expect(screen.getByText(EN)).toBeTruthy();
});

it('a field left empty still says, on the card and in the copy, which result the exam does not have', async () => {
  api.GenerateAiField.mockResolvedValueOnce({
    ...written(),
    state: 'missing_inputs',
    text: '',
    missing: [
      {
        element: 'syntax_band',
        label: { fr: 'Score SYNTAX estimé', en: 'Estimated SYNTAX score' },
        reason: { fr: 'aucun résultat pour cet examen', en: 'no result for this exam' },
      },
    ],
  });
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  await open();
  await click('Laisser vide le champ Conclusion');
  const missing = 'Sans résultat : Score SYNTAX estimé (aucun résultat pour cet examen)';
  expect(field().textContent?.replace(/\u00a0/g, ' ')).toContain(missing);
  await click('Tout confirmer');
  await click('Copier');
  expect(writeText.mock.calls.at(-1)![0]).toContain(missing);
  expect(writeText.mock.calls.at(-1)![0]).toContain('Conclusion (laissé vide par vous)');
});

it('the text of a person stays when the new one arrives while they answer a question', async () => {
  api.GenerateAiField.mockResolvedValue(written());
  api.Render.mockResolvedValue(withQuestion());
  render(<ChatWithRefresh leavesQuestions />);
  await click('open');
  await click('leave the questions');
  await write(say.fr, /Conclusion/, MINE);
  const text = deferred<AiFieldResult>();
  api.GenerateAiField.mockReturnValueOnce(text.promise);
  await click('Régénérer le champ Conclusion');
  await click('Remplacer');
  await click('Répondre');
  expect(screen.queryByText(MINE)).toBeNull();
  await act(async () => text.resolve({ ...written(), text: NEW_TEXT }));
  await refresh(filledAgain());
  expect(screen.getByText(MINE)).toBeTruthy();
  expect(screen.queryByText(NEW_TEXT)).toBeNull();
  expect(screen.getByTestId('chat-report-held')).toBeTruthy();
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
});

it.each([true, false])(
  'no text of the AI comes into the editor (words of the user there: %s)',
  async theirs => {
    const text = deferred<AiFieldResult>();
    if (theirs) {
      api.GenerateAiField.mockResolvedValueOnce(written());
    }
    api.GenerateAiField.mockReturnValueOnce(text.promise);
    await open();
    if (theirs) {
      await write(say.fr, /Conclusion/, MINE);
      await click('Régénérer le champ Conclusion');
      await click('Remplacer');
    }
    await click('Modifier');
    const box = () => screen.getByRole('textbox', { name: /Conclusion/ });
    await act(async () => text.resolve({ ...written(), text: NEW_TEXT }));
    expect(box()).toHaveProperty('value', theirs ? MINE : '');
    await click('Terminé');
    expect(screen.queryByText(NEW_TEXT)).toBeNull();
    expect(screen.queryAllByText(MINE)).toHaveLength(theirs ? 1 : 0);
    if (theirs) {
      expect(field().textContent).toContain(
        'Un nouveau texte est arrivé pendant que vous modifiiez le rapport ; le vôtre a été gardé.'
      );
      expect(field().textContent).not.toMatch(NOT_USED);
    } else {
      expect(field().textContent).toMatch(NOT_USED);
    }
    expect(field().textContent).not.toContain('indisponible');
    expect(button('Tout confirmer')).toHaveProperty('disabled', !theirs);
  }
);

it('leaving the question about a text of before decides nothing', async () => {
  api.GenerateAiField.mockResolvedValue(written());
  await openWithRefresh();
  await write(say.fr, /Conclusion/, MINE);
  await refresh(filledAgain());
  const isHeld = () => {
    expect(screen.getByTestId('chat-report-held')).toBeTruthy();
    expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  };
  await click('Régénérer le champ Conclusion');
  fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
  expect(screen.queryByRole('alertdialog')).toBeNull();
  isHeld();
  await click('Régénérer le champ Conclusion');
  fireEvent.mouseDown(document.body);
  fireEvent.click(document.body);
  isHeld();
  await click('Annuler');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  isHeld();
  // A key that is taken back in the editor is not a decision either; other words are.
  await click('Modifier');
  isHeldInEditor();
  const box = screen.getByRole('textbox', { name: /Conclusion/ });
  fireEvent.change(box, { target: { value: `${MINE}x` } });
  fireEvent.change(box, { target: { value: MINE } });
  await click('Terminé');
  isHeld();
  await write(say.fr, /Conclusion/, 'Relu : sténose critique.');
  expect(screen.queryByTestId('chat-report-held')).toBeNull();
  expect(button('Tout confirmer')).toHaveProperty('disabled', false);
});
const isHeldInEditor = () => expect(screen.getByTestId('chat-report-held')).toBeTruthy();

it('words typed before new results came into the open editor are words of before', async () => {
  api.GenerateAiField.mockResolvedValue(written());
  await openWithRefresh();
  await click('Modifier');
  const box = () => screen.getByRole('textbox', { name: /Conclusion/ });
  fireEvent.change(box(), { target: { value: MINE } });
  await refresh(filledAgain());
  await click('Terminé');
  expect(screen.getByText(MINE)).toBeTruthy();
  expect(screen.getByTestId('chat-report-held')).toBeTruthy();
  expect(button('Tout confirmer')).toHaveProperty('disabled', true);
  await write(say.fr, /Conclusion/, 'Relu : sténose critique.');
  expect(screen.queryByTestId('chat-report-held')).toBeNull();
});
