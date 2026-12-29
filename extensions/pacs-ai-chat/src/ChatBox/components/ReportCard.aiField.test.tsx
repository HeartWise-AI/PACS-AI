import React, { useState } from 'react';
import { act, configure, fireEvent, render, screen } from '@testing-library/react';
import {
  generating,
  withAiResult,
  type AiFieldState,
} from '@pacs-ai/extension-core/src/reportTemplates/aiFields';
import { setUpReportStrings } from '@pacs-ai/extension-core/src/reportTemplates/testUtils/i18n';
import type {
  AiFieldResult,
  FilledReport,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import type { ReportState } from '../hooks/useReports';
import { ReportCard } from './ReportCard';

// An AI field on the report card: its states, its mark, and generating again. Invented results;
// the language model is not called: the answers are those api-pacs would give.

const ai = { kind: 'ai' as const };
const rule = {
  kind: 'rule' as const,
  element: 'diseased_vessel_count',
  modelName: 'DeepCORO-JEPA',
  modelVersion: '2.2.14',
};
const report: FilledReport = {
  template: {
    id: 't1',
    name: { fr: 'Coronarographie', en: 'Angiogram' },
    dotPhrase: '.c',
    version: 2,
  },
  studyInstanceUID: '2.25.4242',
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
          source: { kind: 'model', modelName: 'DeepCORO-JEPA', modelVersion: '2.2.14' },
          sources: [{ kind: 'model', modelName: 'DeepCORO-JEPA', modelVersion: '2.2.14' }],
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
const FR = 'Maladie coronarienne de 3 vaisseaux, sévère. Score SYNTAX élevé (46,1 points).';
const EN = 'Three-vessel coronary disease, severe. High SYNTAX score (46.1 points).';
const answer = (change: Partial<AiFieldResult> = {}): AiFieldResult => ({
  field: 'conclusion',
  language: 'fr',
  state: 'written',
  text: FR,
  missing: [],
  sources: [rule, { kind: 'model', modelName: 'DeepCORO-SYNTAX', modelVersion: '6.2.0' }],
  ...change,
});
const after = (result: AiFieldResult | null, language: 'fr' | 'en' = 'fr') =>
  withAiResult(generating(language, 1), 1, result) as AiFieldState;

const start = (change: Partial<ReportState> = {}): ReportState => ({
  id: 'r1',
  templateId: 't1',
  dotPhrase: '.c',
  studyInstanceUID: '2.25.4242',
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

let current: ReportState;
const onGenerate = jest.fn();

/** The card with the state a chat would keep; `onGenerate` only records the request. */
function Card({ initial, generate = true }: { initial: ReportState; generate?: boolean }) {
  const [state, setState] = useState(initial);
  current = state;
  return (
    <ReportCard
      state={state}
      onAnswer={() => undefined}
      onChange={change => setState(now => ({ ...now, ...change }))}
      onRetry={() => undefined}
      onGenerate={generate ? onGenerate : undefined}
      onButtonLeaves={() => undefined}
    />
  );
}

const field = () => screen.getByTestId('chat-report-ai');
const lines = () => screen.getAllByTestId('chat-report-line');
const button = (name: string) => screen.getByRole('button', { name });
const setFlags = (aiFields: boolean) => {
  (window as any).config = { reportTemplates: { enabled: true, aiFields } };
};

beforeAll(() => {
  // data-cy is the test id of this repository.
  configure({ testIdAttribute: 'data-cy' });
});
beforeEach(() => {
  jest.clearAllMocks();
  setUpReportStrings('fr');
  setFlags(true);
});
afterEach(() => {
  (window as any).config = undefined;
});

describe('with the switch off', () => {
  it('shows nothing of an AI field and asks for nothing', () => {
    setFlags(false);
    render(<Card initial={start({ ai: { conclusion: after(answer()) } })} />);
    expect(lines()).toHaveLength(1);
    expect(screen.queryByTestId('chat-report-ai')).toBeNull();
    expect(screen.queryByText(FR)).toBeNull();
    expect(screen.queryByText('Conclusion')).toBeNull();
    expect(onGenerate).not.toHaveBeenCalled();
  });
});

describe('an AI field', () => {
  it('is asked for by itself when the report is on screen, once', () => {
    const { rerender } = render(<Card initial={start()} />);
    expect(onGenerate).toHaveBeenCalledTimes(1);
    expect(onGenerate).toHaveBeenCalledWith('conclusion');
    rerender(<Card initial={start()} />);
    expect(onGenerate).toHaveBeenCalledTimes(1);
    expect(field().getAttribute('data-status')).toBe('empty');
  });

  it('is not asked for while the questions of the template are open', () => {
    const pending = [{ id: 'access', label: { fr: 'Voie', en: 'Access' }, options: [] }];
    render(<Card initial={start({ report: { ...report, pending } })} />);
    expect(onGenerate).not.toHaveBeenCalled();
  });

  it('says that AI is writing, and the report cannot be confirmed meanwhile', () => {
    render(<Card initial={start({ ai: { conclusion: generating('fr', 1) } })} />);
    expect(field().getAttribute('data-status')).toBe('generating');
    expect(screen.getByText('Rédaction par IA')).toBeTruthy();
    expect(button('Tout confirmer')).toHaveProperty('disabled', true);
    expect(screen.getByText('Un champ IA est en cours de rédaction.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Générer' })).toBeNull();
    expect(onGenerate).not.toHaveBeenCalled();
  });

  it('shows the text marked as written by AI, with what it was written from', () => {
    render(<Card initial={start({ ai: { conclusion: after(answer()) } })} />);
    expect(screen.getByText(FR)).toBeTruthy();
    expect(lines()[1].getAttribute('data-kind')).toBe('ai');
    expect(lines()[1].getAttribute('data-state')).toBe('written');
    expect(screen.getByTestId('chat-report-ai-mark')?.textContent).toContain('Rédigé par IA');
    expect(lines()[1].querySelector('.chat-report-source')?.textContent).toContain(
      'Rédigé par IA à partir de : DeepCORO-JEPA 2.2.14 ; DeepCORO-SYNTAX 6.2.0'
    );
    expect(button('Tout confirmer')).toHaveProperty('disabled', false);
  });

  it('is in English when the report is, and is asked again for the other language', () => {
    const state = start({
      language: 'en',
      ai: { conclusion: after(answer({ language: 'en', text: EN }), 'en') },
    });
    render(<Card initial={state} />);
    expect(screen.getByText(EN)).toBeTruthy();
    expect(screen.getByTestId('chat-report-ai-mark')?.textContent).toContain('Written by AI');
    expect(onGenerate).not.toHaveBeenCalled();
    fireEvent.click(button('Français'));
    // The English text is not shown as French: the field is asked for in French.
    expect(screen.queryByText(EN)).toBeNull();
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });

  it('loses its mark when the user accepts it, and the text stays', () => {
    render(<Card initial={start({ ai: { conclusion: after(answer()) } })} />);
    fireEvent.click(button('Accepter'));
    expect(screen.queryByTestId('chat-report-ai-mark')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Accepter' })).toBeNull();
    expect(screen.getByText(FR)).toBeTruthy();
    expect(current.ai.conclusion.accepted).toBe(true);
    expect(lines()[1].querySelector('.chat-report-source')?.textContent).toContain(
      'Rédigé par IA, accepté par vous'
    );
  });

  it('is accepted with the report when the user confirms all', () => {
    render(<Card initial={start({ ai: { conclusion: after(answer()) } })} />);
    fireEvent.click(button('Tout confirmer'));
    expect(current.confirmed).toBe(true);
    expect(current.ai.conclusion.accepted).toBe(true);
    expect(screen.queryByTestId('chat-report-ai-mark')).toBeNull();
  });

  it.each([
    ['refused', 'Texte refusé : il contenait une valeur absente des résultats.'],
    ['unavailable', 'Rédaction par IA indisponible. Réessayez, ou écrivez le champ.'],
  ] as const)('%s: stays empty with the reason, and can be generated', (state, reason) => {
    const refused = answer({
      state,
      text: 'Maladie de 2 vaisseaux.',
      reason: { fr: reason, en: 'x' },
    });
    render(<Card initial={start({ ai: { conclusion: after(refused) } })} />);
    expect(screen.getByTestId('chat-report-ai-reason')?.textContent).toContain(reason);
    expect(screen.queryByText(/2 vaisseaux/)).toBeNull();
    expect(screen.queryByTestId('chat-report-ai-mark')).toBeNull();
    expect(lines()[1].getAttribute('data-state')).toBe('ai_field');
    fireEvent.click(button('Générer'));
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });

  it('says which result is missing, also beside a text written from the others', () => {
    const missing = [
      {
        element: 'syntax_band',
        label: { fr: 'Score SYNTAX et dépistage', en: 'SYNTAX score and screening' },
        reason: {
          fr: 'aucun résultat de DeepCORO-SYNTAX pour cet examen',
          en: 'no DeepCORO-SYNTAX result for this exam',
        },
      },
    ];
    const none = answer({
      state: 'missing_inputs',
      text: '',
      missing,
      reason: { fr: 'Aucun résultat de cet examen pour ce champ.', en: 'x' },
    });
    const { unmount } = render(<Card initial={start({ ai: { conclusion: after(none) } })} />);
    expect(screen.getByTestId('chat-report-ai-reason')?.textContent).toContain(
      'Aucun résultat de cet examen pour ce champ.'
    );
    expect(screen.getByTestId('chat-report-ai-missing').textContent?.replace(/\u00a0/g, ' ')).toBe(
      'Sans résultat : Score SYNTAX et dépistage (aucun résultat de DeepCORO-SYNTAX pour cet examen)'
    );
    unmount();
    render(
      <Card
        initial={start({
          ai: {
            conclusion: after(answer({ text: 'Maladie coronarienne de 3 vaisseaux.', missing })),
          },
        })}
      />
    );
    expect(screen.getByText('Maladie coronarienne de 3 vaisseaux.')).toBeTruthy();
    expect(screen.getByTestId('chat-report-ai-missing')?.textContent).toContain(
      'Score SYNTAX et dépistage'
    );
  });

  it('without a way to generate has no button and stays empty', () => {
    render(
      <Card
        initial={start()}
        generate={false}
      />
    );
    expect(field()?.textContent).toContain('Champ IA vide');
    expect(screen.queryByRole('button', { name: 'Générer' })).toBeNull();
  });
});

describe('generating again', () => {
  it("replaces the model's own text at once", () => {
    render(<Card initial={start({ ai: { conclusion: after(answer()) } })} />);
    fireEvent.click(button('Régénérer'));
    expect(onGenerate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('asks before it replaces a text the user edited; keeping it asks for nothing', () => {
    const edits = {
      'conclusion/conclusion.1': 'Atteinte de 3 vaisseaux, à discuter en Heart Team.',
    };
    render(<Card initial={start({ edits, ai: { conclusion: after(answer()) } })} />);
    expect(screen.getByText(edits['conclusion/conclusion.1'])).toBeTruthy();
    expect(lines()[1].getAttribute('data-kind')).toBe('you');
    expect(screen.queryByTestId('chat-report-ai-mark')).toBeNull();
    expect(onGenerate).not.toHaveBeenCalled();

    fireEvent.click(button('Régénérer'));
    expect(onGenerate).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')?.textContent).toContain(
      "Remplacer votre texte par un nouveau texte de l'IA ?"
    );
    fireEvent.click(button('Garder mon texte'));
    expect(onGenerate).not.toHaveBeenCalled();
    expect(screen.getByText(edits['conclusion/conclusion.1'])).toBeTruthy();
    expect(current.edits).toEqual(edits);

    fireEvent.click(button('Régénérer'));
    fireEvent.click(button('Remplacer'));
    expect(onGenerate).toHaveBeenCalledTimes(1);
    expect(current.edits).toEqual({});
    expect(current.confirmed).toBe(false);
  });

  it('asks before it replaces a text the user accepted', () => {
    render(
      <Card initial={start({ ai: { conclusion: { ...after(answer()), accepted: true } } })} />
    );
    fireEvent.click(button('Régénérer'));
    expect(onGenerate).not.toHaveBeenCalled();
    fireEvent.click(button('Remplacer'));
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });

  it('a text the user typed in the field while editing is theirs, without any request', () => {
    render(
      <Card
        initial={start({ ai: { conclusion: after(answer({ state: 'refused', text: '' })) } })}
      />
    );
    fireEvent.click(button('Modifier'));
    const box = screen.getByRole('textbox', { name: /Conclusion/ });
    fireEvent.change(box, { target: { value: 'Maladie de 3 vaisseaux.' } });
    fireEvent.click(button('Terminé'));
    expect(current.edits).toEqual({ 'conclusion/conclusion.1': 'Maladie de 3 vaisseaux.' });
    expect(lines()[1].getAttribute('data-kind')).toBe('you');
    expect(onGenerate).not.toHaveBeenCalled();
  });
});

describe('the copied text', () => {
  const copied = async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    await act(async () => {
      fireEvent.click(button('Copier'));
    });
    return writeText.mock.calls[0][0] as string;
  };

  it('says which field AI wrote and that it is not accepted, under the draft mark', async () => {
    render(<Card initial={start({ ai: { conclusion: after(answer()) } })} />);
    const text = await copied();
    expect(text.startsWith('BROUILLON, non confirmé')).toBe(true);
    expect(text).toContain(`Conclusion : ${FR}`);
    expect(text).toContain('Rédigé par IA : Conclusion (non accepté).');
    expect(text).toContain('DeepCORO-SYNTAX 6.2.0');
  });

  it('has no line for a field without a text, and no note', async () => {
    render(
      <Card
        initial={start({ ai: { conclusion: after(answer({ state: 'refused', text: '' })) } })}
      />
    );
    const text = await copied();
    expect(text).not.toContain('Conclusion');
    expect(text).not.toContain('Rédigé par IA');
  });

  it('once accepted, names the field without "not accepted"; an edited one is not named', async () => {
    const { unmount } = render(
      <Card initial={start({ ai: { conclusion: { ...after(answer()), accepted: true } } })} />
    );
    expect(await copied()).toContain('Rédigé par IA : Conclusion.');
    unmount();
    render(
      <Card
        initial={start({
          edits: { 'conclusion/conclusion.1': 'Mon texte.' },
          ai: { conclusion: after(answer()) },
        })}
      />
    );
    expect(await copied()).not.toContain('Rédigé par IA');
  });
});
