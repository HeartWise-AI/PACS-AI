import React from 'react';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import templatesRepository from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { setUpReportStrings } from '@pacs-ai/extension-core/src/reportTemplates/testUtils/i18n';
import pci from '@pacs-ai/extension-core/src/reportTemplates/testUtils/coroPci.json';
import coro from '@pacs-ai/extension-core/src/reportTemplates/testUtils/coro.json';
import type {
  FilledReport,
  ReportTemplate,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import { toAnswers, useReports, type ReportState } from '../hooks/useReports';
import { QuestionCard } from './QuestionCard';
import { ReportCard } from './ReportCard';

// The choices of a PCI report: stented vessels, several, and the antithrombotic treatment, one.
// The reports were made by api-pacs from invented results (testUtils/coroPci.json).

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@pacs-ai/extension-core/src/api/reportTemplatesRepository', () => ({
  __esModule: true,
  default: { Render: jest.fn() },
}));

const reports = pci as unknown as Record<
  'asked' | 'vesselsAsked' | 'unanswered' | 'filled' | 'noStent' | 'skipped',
  FilledReport
>;
const state = (report: FilledReport, change: Partial<ReportState> = {}): ReportState => ({
  id: 'r1',
  templateId: 'builtin-coro',
  dotPhrase: '.coro',
  studyInstanceUID: '2.25.1111',
  language: 'fr',
  status: 'ready',
  answers: {},
  left: [],
  report,
  editing: false,
  edits: {},
  confirmed: false,
  ai: {},
  ...change,
});
const show = (of: ReportState) => {
  const onAnswer = jest.fn();
  const onChange = jest.fn();
  const view = render(
    <ReportCard
      state={of}
      onAnswer={onAnswer}
      onChange={onChange}
      onRetry={jest.fn()}
      onButtonLeaves={jest.fn()}
    />
  );
  return { ...view, onAnswer, onChange };
};
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const pressed = () =>
  screen.getAllByRole('button').filter(item => item.getAttribute('aria-pressed') === 'true');

beforeEach(() => {
  jest.clearAllMocks();
  setUpReportStrings('fr');
});

describe('the choices of a PCI report', () => {
  it('ticks several vessels, none before the user does, whatever the models found', () => {
    const { onAnswer } = show(state(reports.vesselsAsked));
    expect(
      screen.getByText('Vaisseaux traités par stent (plusieurs choix possibles)')
    ).toBeTruthy();
    expect(pressed()).toHaveLength(0);
    expect(button('Continuer').disabled).toBe(true);
    ['CD', 'IVA', 'Cx', 'Cx'].forEach(name => fireEvent.click(button(name)));
    expect(pressed().map(item => item.textContent)).toEqual(['IVA', 'CD']);
    fireEvent.click(button('Continuer'));
    const [responses, skipRest] = onAnswer.mock.calls[0];
    expect(toAnswers(reports.vesselsAsked, responses, skipRest)).toEqual({
      'stented-vessels': { options: ['lad', 'rca'] },
    });
  });

  it('takes one antithrombotic treatment, none preselected', () => {
    const { onAnswer } = show(state(reports.asked));
    expect(pressed()).toHaveLength(0);
    const first = 'AAS (aspirine) + clopidogrel (Plavix) pendant 12 mois';
    const second = 'AAS (aspirine) à vie + prasugrel pendant 12 mois';
    fireEvent.click(button(first));
    fireEvent.click(button(second));
    expect(pressed().map(item => item.textContent)).toEqual([second]);
    fireEvent.click(button('Continuer'));
    expect(toAnswers(reports.asked, onAnswer.mock.calls[0][0], false)).toEqual({
      antithrombotic: { option: 'asa-prasugrel-12m' },
    });
  });

  it('offers the treatments in both languages, that of atrial fibrillation by its name', () => {
    const offered = (language: 'fr' | 'en', legend: string) => {
      const { unmount } = show(state(reports.asked, { language }));
      const group = screen.getByRole('group', { name: legend });
      const labels = within(group)
        .getAllByRole('button')
        .map(item => item.textContent);
      unmount();
      return labels;
    };
    expect(offered('fr', 'Traitement antithrombotique')).toEqual([
      'AAS (aspirine) + clopidogrel (Plavix) pendant 12 mois',
      'AAS (aspirine) à vie + ticagrélor pendant 12 mois',
      'AAS (aspirine) à vie + prasugrel pendant 12 mois',
      'Fibrillation auriculaire : AOD (anticoagulant oral direct), avec AAS (aspirine) pendant 3 à 7 jours et clopidogrel pendant 12 mois',
      'AAS seul en attendant',
      'Traitement antiplaquettaire inchangé',
      'Autre…',
    ]);
    expect(offered('en', 'Antithrombotic treatment')).toEqual([
      'Aspirin + clopidogrel (Plavix) for 12 months',
      'Aspirin for life + ticagrelor for 12 months',
      'Aspirin for life + prasugrel for 12 months',
      'Atrial fibrillation: DOAC (direct oral anticoagulant), with aspirin for 3 to 7 days and clopidogrel for 12 months',
      'ASA alone for now',
      'Antiplatelet treatment unchanged',
      'Other…',
    ]);
  });

  it('prints an answer that is no longer offered as it was', () => {
    // A report of the first version of .coro (testUtils/coro.json).
    const before = coro.singleVessel as unknown as FilledReport;
    const french = show(state(before));
    expect(french.container.textContent).toContain('AAS et clopidogrel');
    expect(button('Tout confirmer').disabled).toBe(false);
    french.unmount();
    const english = show(state(before, { language: 'en' }));
    expect(english.container.textContent).toContain('ASA and clopidogrel');
  });

  it('sends the ticks with the own words of the user, and only to a question that takes several', () => {
    const answers = (report: FilledReport, id: string, selected: string[], other: string | null) =>
      toAnswers(report, { [id]: { selected, other } }, false);
    const ask = (selected: string[], other: string | null) =>
      answers(reports.vesselsAsked, 'stented-vessels', selected, other);
    expect(ask(['lad'], ' septal ')).toEqual({
      'stented-vessels': { options: ['lad'], text: 'septal' },
    });
    expect(ask([], 'septal')).toEqual({ 'stented-vessels': { text: 'septal' } });
    expect(ask([], null)).toEqual({});
    // The questions of an api-pacs without several options are answered as before.
    expect(answers(coro.asked as unknown as FilledReport, 'treatment', ['medical'], null)).toEqual({
      treatment: { option: 'medical' },
    });
    // One answer to a question that takes one: the own words, or the first choice.
    const one = (selected: string[], other: string | null) =>
      answers(reports.asked, 'antithrombotic', selected, other);
    expect(one(['asa'], 'note')).toEqual({ antithrombotic: { text: 'note' } });
    expect(one(['unchanged', 'asa'], null)).toEqual({ antithrombotic: { option: 'asa' } });
    // Skip keeps the ticks, and skips a question without one.
    const skip = (selected: string[]) =>
      toAnswers(reports.vesselsAsked, { 'stented-vessels': { selected, other: null } }, true);
    expect(skip([])).toEqual({ 'stented-vessels': { skipped: true } });
    expect(skip(['rca'])).toEqual({ 'stented-vessels': { options: ['rca'] } });
  });

  it('keeps a choice nobody made to complete, and the report cannot be confirmed', () => {
    const left = reports.unanswered.pending.map(question => question.id);
    expect(left).toEqual(['stented-vessels', 'antithrombotic']);
    const { container } = show(state(reports.unanswered, { left }));
    const text = container.textContent ?? '';
    expect(text).toMatch(/Implantation de stent\s: à préciser/);
    expect(text).not.toMatch(/clopidogrel|ticagrélor|prasugrel|AOD/);
    expect(button('Tout confirmer').disabled).toBe(true);
    expect(button('Répondre')).toBeTruthy();
  });

  it('writes what was chosen in both languages, and the text can be edited', () => {
    const { container, unmount, onChange } = show(state(reports.filled));
    const said = () => (container.textContent ?? '').replace(/\u00a0/g, ' ');
    expect(said()).toContain('Implantation de stent : IVA et CD');
    expect(said()).toContain('AAS (aspirine) à vie + ticagrélor pendant 12 mois');
    expect(button('Tout confirmer').disabled).toBe(false);
    fireEvent.click(button('Modifier'));
    expect(onChange).toHaveBeenCalledWith(
      { editing: true, typedAi: [], editedFrom: {} },
      expect.anything()
    );
    unmount();
    const editing = show(state(reports.filled, { editing: true }));
    const fields = within(editing.container).getAllByRole('textbox') as HTMLTextAreaElement[];
    expect(fields.map(field => field.value)).toContain(
      'AAS (aspirine) à vie + ticagrélor pendant 12 mois'
    );
    editing.unmount();
    const english = show(state(reports.filled, { language: 'en' }));
    expect(english.container.textContent).toContain('Stent implantation: LAD and RCA');
    expect(english.container.textContent).toContain('Aspirin for life + ticagrelor for 12 months');
  });

  it('asks the server to fill the report again with the ticks', async () => {
    const Render = templatesRepository.Render as jest.Mock;
    Render.mockResolvedValue(reports.filled);
    const { result } = renderHook(() => useReports(() => '2.25.1111'));
    let id = '';
    act(() => {
      id = result.current.start(pci.template as unknown as ReportTemplate);
    });
    await act(async () => undefined);
    await act(async () => {
      result.current.answer(
        { ...result.current.reports[id], report: reports.vesselsAsked },
        { 'stented-vessels': { selected: ['rca', 'lad'], other: null } },
        false
      );
    });
    expect(Render).toHaveBeenLastCalledWith('builtin-coro', '2.25.1111', {
      'stented-vessels': { options: ['lad', 'rca'] },
    });
  });

  it('keeps "no stent" apart from the vessels, both ways', () => {
    const { onAnswer } = show(state(reports.vesselsAsked));
    const chosen = () => pressed().map(item => item.textContent);
    ['IVA', 'CD', 'Autre…'].forEach(name => fireEvent.click(button(name)));
    fireEvent.click(button('aucun stent'));
    expect(chosen()).toEqual(['aucun stent']);
    fireEvent.click(button('CD'));
    expect(chosen()).toEqual(['CD']);
    fireEvent.click(button('aucun stent'));
    fireEvent.click(button('Autre…'));
    expect(chosen()).toEqual(['Autre…']);
    fireEvent.click(button('aucun stent'));
    fireEvent.click(button('Continuer'));
    expect(toAnswers(reports.vesselsAsked, onAnswer.mock.calls[0][0], false)).toEqual({
      'stented-vessels': { options: ['no-stent'] },
    });
  });

  it.each([
    ['noStent', 'fr', 'ICP sans implantation de stent'],
    ['noStent', 'en', 'PCI without stent implantation'],
    ['skipped', 'fr', 'Implantation de stent non précisée'],
    ['skipped', 'en', 'Stent implantation not specified'],
  ] as const)(
    'says no stent was implanted when none was said to be: %s, %s',
    (of, language, said) => {
      show(state(reports[of], { language }));
      expect(screen.getByText(said)).toBeTruthy();
    }
  );

  it('takes one choice when two read the same in a language', () => {
    const report = JSON.parse(JSON.stringify(reports.vesselsAsked)) as FilledReport;
    report.pending[0].options[2].label.en = 'LAD';
    const { onAnswer } = show(state(report, { language: 'en' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'LAD' })[0]);
    expect(pressed()).toHaveLength(1);
    fireEvent.click(button('Continue'));
    expect(toAnswers(report, onAnswer.mock.calls[0][0], false)).toEqual({
      'stented-vessels': { options: ['lad'] },
    });
  });

  it('gives the choices of a question one width in a report, not in the chat', () => {
    const layouts = (container: HTMLElement) =>
      [...container.querySelectorAll('.chat-question-options')].map(item =>
        item.getAttribute('data-layout')
      );
    const first = show(state(reports.asked));
    expect(layouts(first.container)).toEqual(['columns', 'columns', 'rows', 'rows']);
    first.unmount();
    const question = { id: 'q', header: '', question: 'Q', multiSelect: false, allowOther: true };
    const chat = render(
      <QuestionCard
        open
        card={{ id: 'c', questions: [{ ...question, options: [{ label: 'a' }] }] }}
        onReply={jest.fn()}
      />
    );
    expect(layouts(chat.container)).toEqual([null]);
  });

  it.each([
    { status: 422, errorCode: 'REPORT_TEMPLATE_INVALID' },
    { status: 400, errorCode: 'INVALID_PAYLOAD' },
  ])('keeps the draft when the server refuses the answers ($status)', async refusal => {
    const Render = templatesRepository.Render as jest.Mock;
    Render.mockResolvedValueOnce(reports.vesselsAsked).mockRejectedValueOnce(refusal);
    const { result } = renderHook(() => useReports(() => '2.25.1111'));
    let id = '';
    act(() => {
      id = result.current.start(pci.template as unknown as ReportTemplate);
    });
    await act(async () => undefined);
    const ticks = { 'stented-vessels': { selected: ['lad'], other: null } };
    await act(async () => {
      result.current.answer(result.current.reports[id], ticks, false);
    });
    const kept = result.current.reports[id];
    // What was refused is not sent again.
    expect(kept).toMatchObject({ status: 'ready', answers: {}, left: ['stented-vessels'] });
    expect(kept.report).toBe(reports.vesselsAsked);
    const { container } = show(kept);
    expect(screen.getByRole('alert').textContent?.trim()).toBe(
      "Ce modèle a changé : vos dernières réponses n'ont pas été ajoutées. Retapez .coro pour l'ouvrir de nouveau."
    );
    expect(container.textContent).toContain('AAS (aspirine) à vie + ticagrélor pendant 12 mois');
    expect(container.textContent).not.toContain("Le serveur n'a pas répondu");
    ['Réessayer', 'Répondre'].forEach(name =>
      expect(screen.queryByRole('button', { name })).toBeNull()
    );
    expect(button('Tout confirmer').disabled).toBe(true);
    expect(button('Copier').disabled).toBe(false);
  });

  it('still offers to try again when the server did not answer', async () => {
    const Render = templatesRepository.Render as jest.Mock;
    Render.mockResolvedValueOnce(reports.vesselsAsked).mockRejectedValueOnce({});
    const { result } = renderHook(() => useReports(() => '2.25.1111'));
    let id = '';
    act(() => {
      id = result.current.start(pci.template as unknown as ReportTemplate);
    });
    await act(async () => undefined);
    await act(async () => {
      result.current.answer(result.current.reports[id], {}, true);
    });
    show(result.current.reports[id]);
    expect(button('Réessayer')).toBeTruthy();
  });
});
