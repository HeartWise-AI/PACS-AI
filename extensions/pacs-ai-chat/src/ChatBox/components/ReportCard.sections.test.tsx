import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  generating,
  withAiResult,
  type AiFieldState,
} from '@pacs-ai/extension-core/src/reportTemplates/aiFields';
import coro from '@pacs-ai/extension-core/src/reportTemplates/testUtils/coro.json';
import { setUpReportStrings } from '@pacs-ai/extension-core/src/reportTemplates/testUtils/i18n';
import { oneLineReport } from '@pacs-ai/extension-core/src/reportTemplates/testUtils/oneLineSections';
import type { FilledReport } from '@pacs-ai/extension-core/src/reportTemplates/types';
import type { ReportState } from '../hooks/useReports';
import { ReportCard } from './ReportCard';

// Invented values only.
const written = withAiResult(generating(1), 1, {
  field: 'conclusion',
  language: 'fr',
  state: 'written',
  text: 'Atteinte significative.',
  missing: [],
  sources: [],
}) as AiFieldState;
const state = (change: Partial<ReportState> = {}): ReportState => ({
  id: 'r1',
  dotPhrase: '.ma',
  templateId: 'm8',
  studyInstanceUID: '2.25.4242',
  language: 'fr',
  status: 'ready',
  report: oneLineReport(),
  answers: {},
  left: [],
  edits: {},
  editing: false,
  confirmed: false,
  ai: { conclusion: { fr: written } },
  ...change,
});
function Card({ initial }: { initial: ReportState }) {
  const [current, setCurrent] = React.useState(initial);
  return (
    <ReportCard
      state={current}
      onAnswer={jest.fn()}
      onChange={change => setCurrent(before => ({ ...before, ...change }))}
      onRetry={jest.fn()}
      onButtonLeaves={jest.fn()}
    />
  );
}
const show = (change?: Partial<ReportState>) => render(<Card initial={state(change)} />);
const headings = () => screen.queryAllByRole('heading', { level: 4 }).map(item => item.textContent);
const lines = () =>
  [...document.querySelectorAll('.chat-report-pair, .chat-report-line > div:not([class])')].map(
    item => item.textContent?.replace(/\u00a0/g, ' ')
  );
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  setUpReportStrings('fr');
  (window as any).config = { reportTemplates: { enabled: true, aiFields: true } };
});
afterAll(() => delete (window as any).config);

describe('a report of one result in each section', () => {
  it('has the title of the conclusion only, and one line for each result', () => {
    show();
    expect(headings()).toEqual(['Conclusion']);
    expect(lines()).toEqual([
      'Tronc commun : pas de maladie significative',
      'IVA : moyenne sévère ~80 %',
      'Cx : atteinte légère',
      'CD : proximale modérée ~50 %',
      'Score SYNTAX estimé (gauche + droite) : ~12 points',
      "Fonction systolique du VD estimée par IA à l'angiographie : aucune anomalie signalée",
      "FEVG estimée à l'angiographie : 30 %",
      'Atteinte significative.',
    ]);
    expect(document.querySelectorAll('.chat-report-section[data-joined]')).toHaveLength(6);
  });

  it('copies what it shows', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    show();
    await act(async () => {
      fireEvent.click(button('Copier'));
    });
    expect(writeText.mock.calls[0][0]).toContain(
      '\nCD : proximale modérée ~50 %\nScore SYNTAX estimé (gauche + droite) : ~12 points\n'
    );
  });

  it('is edited line by line as before', () => {
    show();
    fireEvent.click(button('Modifier'));
    fireEvent.change(screen.getByRole('textbox', { name: /IVA/ }), {
      target: { value: 'occluse' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: /Cx/ }), { target: { value: '' } });
    expect(screen.getByRole('textbox', { name: /Conclusion/ })).toBeTruthy();
    fireEvent.click(button('Terminé'));
    expect(headings()).toEqual(['Conclusion']);
    expect(lines().slice(0, 3)).toEqual([
      'Tronc commun : pas de maladie significative',
      'IVA : occluse',
      'CD : proximale modérée ~50 %',
    ]);
  });
});

it('a line beside another keeps its label, on the card and in the copy', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  show({ report: { ...(coro.asked as unknown as FilledReport), pending: [] }, ai: {} });
  expect(lines().slice(-2)).toEqual([
    'Recommandation : à préciser',
    'Traitement antiplaquettaire : à préciser',
  ]);
  await act(async () => {
    fireEvent.click(button('Copier'));
  });
  expect(writeText.mock.calls[0][0]).toMatch(
    /\nRecommandation\nRecommandation : .+\nTraitement antiplaquettaire : /
  );
});

it('a report with categories keeps its titles', () => {
  show({ report: coro.filled as unknown as FilledReport, ai: {} });
  expect(headings()).toEqual(['Procédure', 'Résultats', 'Conclusion', 'Recommandation']);
  expect(document.querySelector('.chat-report-section[data-untitled]')).toBeNull();
});
