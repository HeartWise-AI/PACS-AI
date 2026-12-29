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
  missing: [],
  sources: [model],
});

function Chat() {
  const reports = useReports(() => STUDY);
  const [id, setId] = React.useState('');
  const state = reports.reports[id];
  return (
    <>
      <button onClick={() => setId(reports.start(template))}>open</button>
      {state && (
        <ReportCard
          state={state}
          onAnswer={() => undefined}
          onChange={change => reports.update(state.id, change)}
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
  expect(api.GenerateAiField.mock.calls).toEqual([['t1', 'conclusion', STUDY, 'fr']]);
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
  expect(api.GenerateAiField.mock.calls[1]).toEqual(['t1', 'conclusion', STUDY, 'en']);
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
  // Nothing of it is in the report: it can be confirmed without the field.
  expect(button('Tout confirmer')).toHaveProperty('disabled', false);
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
