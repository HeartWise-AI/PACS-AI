import React, { useState } from 'react';
import { act, configure, fireEvent, render, screen } from '@testing-library/react';
import {
  generating,
  withAiResult,
  type AiFields,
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
const after = (result: AiFieldResult | null) =>
  withAiResult(generating(1), 1, result) as AiFieldState;
const one = (value: AiFieldState, language: 'fr' | 'en' = 'fr'): AiFields => ({
  conclusion: { [language]: value },
});
const ACCEPT = 'Accepter le texte du champ Conclusion';
const GENERATE = 'Générer le champ Conclusion';
const AGAIN = 'Régénérer le champ Conclusion';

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
    render(<Card initial={start({ ai: one(after(answer())) })} />);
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
    render(<Card initial={start({ ai: one(generating(1)) })} />);
    expect(field().getAttribute('data-status')).toBe('generating');
    expect(screen.getByText('Rédaction par IA')).toBeTruthy();
    expect(button('Tout confirmer')).toHaveProperty('disabled', true);
    expect(screen.getByText('Un champ IA est en cours de rédaction.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: GENERATE })).toBeNull();
    expect(onGenerate).not.toHaveBeenCalled();
  });

  it('shows the text marked as written by AI, with what it was written from', () => {
    render(<Card initial={start({ ai: one(after(answer())) })} />);
    expect(screen.getByText(FR)).toBeTruthy();
    expect(lines()[1].getAttribute('data-kind')).toBe('ai');
    expect(lines()[1].getAttribute('data-state')).toBe('written');
    expect(screen.getByTestId('chat-report-ai-mark')?.textContent).toContain('Rédigé par IA');
    expect(lines()[1].querySelector('.chat-report-source')?.textContent).toContain(
      'Rédigé par IA à partir de : DeepCORO-JEPA 2.2.14 ; DeepCORO-SYNTAX 6.2.0'
    );
  });

  it('in the other language is asked for by the user only, and each language keeps its text', () => {
    const state = start({
      language: 'en',
      ai: one({ ...after(answer({ language: 'en', text: EN })), accepted: true }, 'en'),
    });
    render(<Card initial={state} />);
    expect(screen.getByText(EN)).toBeTruthy();
    expect(lines()[1].querySelector('.chat-report-source')?.textContent).toBe(
      'Written by AI from: DeepCORO-JEPA 2.2.14; DeepCORO-SYNTAX 6.2.0. Written by AI, accepted by you'
    );
    fireEvent.click(button('Français'));
    // The English text is not shown as French, and nothing is asked for.
    expect(screen.queryByText(EN)).toBeNull();
    expect(onGenerate).not.toHaveBeenCalled();
    expect(field().textContent).toContain('Champ IA non rédigé dans cette langue');
    expect(current.ai.conclusion.en).toMatchObject({ text: EN, accepted: true });
    // The user asks: only then.
    fireEvent.click(button(GENERATE));
    expect(onGenerate).toHaveBeenCalledTimes(1);
    // Back in English: the accepted text is there as it was.
    fireEvent.click(button('English'));
    expect(screen.getByText(EN)).toBeTruthy();
    expect(screen.queryByTestId('chat-report-ai-mark')).toBeNull();
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });

  it('a question about replacing a text does not follow the report into the other language', () => {
    render(<Card initial={start({ ai: one({ ...after(answer()), accepted: true }) })} />);
    fireEvent.click(button(AGAIN));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(button('English'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onGenerate).not.toHaveBeenCalled();
  });

  it('loses its mark when the user accepts it, and the text stays', () => {
    render(<Card initial={start({ ai: one(after(answer())) })} />);
    fireEvent.click(button(ACCEPT));
    expect(screen.queryByTestId('chat-report-ai-mark')).toBeNull();
    expect(screen.queryByRole('button', { name: ACCEPT })).toBeNull();
    expect(screen.getByText(FR)).toBeTruthy();
    expect(current.ai.conclusion.fr?.accepted).toBe(true);
    expect(lines()[1].querySelector('.chat-report-source')?.textContent).toContain(
      'Rédigé par IA, accepté par vous'
    );
  });

  it('holds the confirmation until the user accepts it: confirming all never accepts it', () => {
    render(<Card initial={start({ ai: one(after(answer())) })} />);
    const confirm = button('Tout confirmer');
    expect(confirm).toHaveProperty('disabled', true);
    const note = screen.getByTestId('chat-report-ai-review');
    expect(note.textContent).toBe('À accepter ou à modifier avant de confirmer : Conclusion');
    expect(confirm.getAttribute('aria-describedby')).toBe(note.id);
    fireEvent.click(confirm);
    expect(current.confirmed).toBe(false);
    expect(current.ai.conclusion.fr?.accepted).toBe(false);
    expect(screen.getByTestId('chat-report-ai-mark')).toBeTruthy();

    fireEvent.click(button(ACCEPT));
    expect(screen.queryByTestId('chat-report-ai-review')).toBeNull();
    expect(button('Tout confirmer')).toHaveProperty('disabled', false);
    fireEvent.click(button('Tout confirmer'));
    expect(current.confirmed).toBe(true);
    expect(current.ai.conclusion.fr?.accepted).toBe(true);
  });

  it('an edited AI text does not hold the confirmation, and is not accepted by it', () => {
    const edits = { 'conclusion/conclusion.1': 'Atteinte de 3 vaisseaux.' };
    render(<Card initial={start({ edits, ai: one(after(answer())) })} />);
    expect(screen.queryByTestId('chat-report-ai-review')).toBeNull();
    fireEvent.click(button('Tout confirmer'));
    expect(current.confirmed).toBe(true);
    expect(current.ai.conclusion.fr?.accepted).toBe(false);
  });

  it('names every field to review, also one below the fold', () => {
    const second = {
      ...report.sections[1].sentences[0],
      id: 'conclusion.2',
      label: { fr: 'Synthèse', en: 'Summary' },
      aiField: 'summary',
    };
    const both: FilledReport = {
      ...report,
      sections: [
        report.sections[0],
        { ...report.sections[1], sentences: [report.sections[1].sentences[0], second] },
      ],
    };
    const ai = { ...one(after(answer())), summary: { fr: after(answer({ field: 'summary' })) } };
    render(<Card initial={start({ report: both, ai })} />);
    expect(screen.getByTestId('chat-report-ai-review').textContent).toBe(
      'À accepter ou à modifier avant de confirmer : Conclusion, Synthèse'
    );
    fireEvent.click(button(ACCEPT));
    expect(screen.getByTestId('chat-report-ai-review').textContent).toBe(
      'À accepter ou à modifier avant de confirmer : Synthèse'
    );
    expect(button('Tout confirmer')).toHaveProperty('disabled', true);
    fireEvent.click(button('Accepter le texte du champ Synthèse'));
    expect(button('Tout confirmer')).toHaveProperty('disabled', false);
  });

  it('shows the cautions of the results in its text, and that a value is predicted', () => {
    const cautions = [
      {
        fr: 'Prédiction à partir des images : ne remplace pas une mesure invasive.',
        en: 'Predicted from the images.',
      },
    ];
    render(<Card initial={start({ ai: one(after(answer({ cautions, predicted: true }))) })} />);
    const shown = screen.getAllByTestId('chat-report-ai-caution').map(item => item.textContent);
    expect(shown.map(text => text?.replace(/\u00a0/g, ' '))).toEqual([
      'Contient une valeur prédite, non mesurée',
      'Prédiction à partir des images : ne remplace pas une mesure invasive.',
    ]);
    expect(lines()[1].getAttribute('data-kind')).toBe('predicted');
    // Under words of the user they are no longer said.
    fireEvent.click(button('Modifier'));
    fireEvent.change(screen.getByRole('textbox', { name: /Conclusion/ }), {
      target: { value: 'Mon texte.' },
    });
    fireEvent.click(button('Terminé'));
    expect(screen.queryByTestId('chat-report-ai-caution')).toBeNull();
    expect(lines()[1].getAttribute('data-kind')).toBe('you');
  });

  it.each([
    [null, 'unavailable', 'Rédaction par IA indisponible. Réessayez, ou écrivez le champ.'],
    [
      { state: 'unavailable' as const },
      'unavailable',
      'Rédaction par IA indisponible. Réessayez, ou écrivez le champ.',
    ],
    [{ state: 'refused' as const }, 'refused', 'Texte refusé.'],
    [
      { state: 'limited' as const },
      'limited',
      'Trop de champs IA demandés. Réessayez dans un instant.',
    ],
  ])('a request that failed (%j) says so aloud, never "empty"', (change, status, reason) => {
    const failed = change ? answer({ ...change, text: '', reason: null }) : null;
    render(<Card initial={start({ ai: one(after(failed)) })} />);
    expect(field().getAttribute('data-status')).toBe(status);
    const why = screen.getByTestId('chat-report-ai-reason');
    expect(why.textContent).toBe(reason);
    expect(why.getAttribute('role')).toBe('alert');
    expect(field().textContent).not.toContain('Champ IA vide');
    expect(button(GENERATE)).toBeTruthy();
  });

  it('shows the reason of the service for a refusal, with the words that were refused', () => {
    const reason = {
      fr: 'Texte refusé : texte libre non autorisé : « recommend », « urgent cabg ».',
      en: 'Text refused: free text is not allowed: « recommend », « urgent cabg ».',
    };
    render(
      <Card initial={start({ ai: one(after(answer({ state: 'refused', text: '', reason }))) })} />
    );
    expect(screen.getByTestId('chat-report-ai-reason').textContent).toBe(reason.fr);
    expect(lines()[1].querySelector('.chat-report-text')?.textContent).toBe('');
  });

  it.each([
    ['refused', 'Texte refusé : un résultat y figurait deux fois.'],
    ['unavailable', 'Rédaction par IA indisponible. Réessayez, ou écrivez le champ.'],
  ] as const)('%s: stays empty with the reason, and can be generated', (state, reason) => {
    const refused = answer({
      state,
      text: 'Maladie de 2 vaisseaux.',
      reason: { fr: reason, en: 'x' },
    });
    render(<Card initial={start({ ai: one(after(refused)) })} />);
    expect(screen.getByTestId('chat-report-ai-reason')?.textContent).toContain(reason);
    expect(screen.queryByText(/2 vaisseaux/)).toBeNull();
    expect(screen.queryByTestId('chat-report-ai-mark')).toBeNull();
    expect(lines()[1].getAttribute('data-state')).toBe('ai_field');
    fireEvent.click(button(GENERATE));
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
    const { unmount } = render(<Card initial={start({ ai: one(after(none)) })} />);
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
          ai: one(after(answer({ text: 'Maladie coronarienne de 3 vaisseaux.', missing }))),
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
    expect(screen.queryByRole('button', { name: GENERATE })).toBeNull();
  });
});

describe('generating again', () => {
  it("replaces the model's own text at once", () => {
    render(<Card initial={start({ ai: one(after(answer())) })} />);
    fireEvent.click(button(AGAIN));
    expect(onGenerate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('asks before it replaces a text the user edited; keeping it asks for nothing', () => {
    const edits = {
      'conclusion/conclusion.1': 'Atteinte de 3 vaisseaux, à discuter en Heart Team.',
    };
    render(<Card initial={start({ edits, ai: one(after(answer())) })} />);
    expect(screen.getByText(edits['conclusion/conclusion.1'])).toBeTruthy();
    expect(lines()[1].getAttribute('data-kind')).toBe('you');
    expect(screen.queryByTestId('chat-report-ai-mark')).toBeNull();
    expect(onGenerate).not.toHaveBeenCalled();

    fireEvent.click(button(AGAIN));
    expect(onGenerate).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')?.textContent).toContain(
      "Remplacer votre texte par un nouveau texte de l'IA ?"
    );
    fireEvent.click(button('Garder mon texte'));
    expect(onGenerate).not.toHaveBeenCalled();
    expect(screen.getByText(edits['conclusion/conclusion.1'])).toBeTruthy();
    expect(current.edits).toEqual(edits);

    fireEvent.click(button(AGAIN));
    fireEvent.click(button('Remplacer'));
    expect(onGenerate).toHaveBeenCalledTimes(1);
    // The words leave when the new text is there (useReports), not before.
    expect(Object.values(current.edits)).toEqual([
      'Atteinte de 3 vaisseaux, à discuter en Heart Team.',
    ]);
  });

  it('asks before it replaces a text the user accepted', () => {
    render(<Card initial={start({ ai: one({ ...after(answer()), accepted: true }) })} />);
    fireEvent.click(button(AGAIN));
    expect(onGenerate).not.toHaveBeenCalled();
    fireEvent.click(button('Remplacer'));
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });

  it('a text the user typed in the field while editing is theirs, without any request', () => {
    render(<Card initial={start({ ai: one(after(answer({ state: 'refused', text: '' }))) })} />);
    fireEvent.click(button('Modifier'));
    const box = screen.getByRole('textbox', { name: /Conclusion/ });
    fireEvent.change(box, { target: { value: 'Maladie de 3 vaisseaux.' } });
    fireEvent.click(button('Terminé'));
    expect(current.edits).toEqual({ 'conclusion/conclusion.1': 'Maladie de 3 vaisseaux.' });
    expect(lines()[1].getAttribute('data-kind')).toBe('you');
    expect(onGenerate).not.toHaveBeenCalled();
  });
});

describe('the focus and the keys', () => {
  const leaves = jest.fn();
  function Focused({ initial }: { initial: ReportState }) {
    const [state, setState] = useState(initial);
    current = state;
    return (
      <ReportCard
        state={state}
        onAnswer={() => undefined}
        onChange={change => setState(now => ({ ...now, ...change }))}
        onRetry={() => undefined}
        onGenerate={onGenerate}
        onButtonLeaves={leaves}
      />
    );
  }

  it('accepting hands the focus to the button that stays', () => {
    render(<Focused initial={start({ ai: one(after(answer())) })} />);
    button(ACCEPT).focus();
    fireEvent.click(button(ACCEPT));
    expect(document.activeElement).toBe(button(AGAIN));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('generating hands the focus to the chat: the button leaves while AI writes', () => {
    render(<Focused initial={start({ ai: one(after(answer({ state: 'refused', text: '' }))) })} />);
    fireEvent.click(button(GENERATE));
    expect(leaves).toHaveBeenCalledTimes(1);
    expect(onGenerate).toHaveBeenCalledTimes(1);
  });

  it('Escape answers "keep my text", and the focus returns to the button', () => {
    const edits = { 'conclusion/conclusion.1': 'Mon texte.' };
    render(<Focused initial={start({ edits, ai: one(after(answer())) })} />);
    fireEvent.click(button(AGAIN));
    fireEvent.keyDown(button('Garder mon texte'), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onGenerate).not.toHaveBeenCalled();
    expect(current.edits).toEqual(edits);
    expect(document.activeElement).toBe(button(AGAIN));
    // Replacing leaves the line: the focus goes to the chat.
    fireEvent.click(button(AGAIN));
    fireEvent.click(button('Remplacer'));
    expect(leaves).toHaveBeenCalledTimes(1);
  });
});

describe('while a request is under way', () => {
  it('words the user writes meanwhile are theirs: nothing says that AI is writing', () => {
    render(<Card initial={start({ ai: one(generating(1)) })} />);
    fireEvent.click(button('Modifier'));
    fireEvent.change(screen.getByRole('textbox', { name: /Conclusion/ }), {
      target: { value: 'Maladie de 3 vaisseaux.' },
    });
    fireEvent.click(button('Terminé'));
    expect(field().getAttribute('data-status')).toBe('edited');
    expect(screen.queryByText('Rédaction par IA')).toBeNull();
    expect(button(AGAIN)).toBeTruthy();
    expect(button('Tout confirmer')).toHaveProperty('disabled', false);
  });

  it('a field the user removed stays removed in the other language, after another edit', () => {
    const key = 'conclusion/conclusion.1';
    render(<Card initial={start({ ai: one(after(answer())) })} />);
    fireEvent.click(button('Modifier'));
    fireEvent.change(screen.getByRole('textbox', { name: /Conclusion/ }), {
      target: { value: '' },
    });
    fireEvent.click(button('Terminé'));
    expect(current.edits).toEqual({ [key]: '' });
    expect(lines()).toHaveLength(1);

    fireEvent.click(button('English'));
    fireEvent.click(button('Edit'));
    fireEvent.change(screen.getByRole('textbox', { name: /LAD/ }), {
      target: { value: 'prox severe ~80%, calcified' },
    });
    fireEvent.click(button('Done'));
    expect(current.edits[key]).toBe('');
    expect(lines()).toHaveLength(1);
    expect(screen.queryByTestId('chat-report-ai')).toBeNull();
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
    render(<Card initial={start({ ai: one(after(answer())) })} />);
    const text = await copied();
    expect(text.startsWith('BROUILLON, non confirmé')).toBe(true);
    // On its own line, where a paste keeps it.
    expect(text).toContain(`Conclusion : ${FR} [rédigé par IA, non accepté]`);
    expect(text).toContain('Rédigé par IA : Conclusion (non accepté).');
    expect(text).toContain('DeepCORO-SYNTAX 6.2.0');
  });

  it('has no line for a field without a text, and no note', async () => {
    render(<Card initial={start({ ai: one(after(answer({ state: 'refused', text: '' }))) })} />);
    const text = await copied();
    expect(text).not.toContain('Conclusion');
    expect(text).not.toContain('Rédigé par IA');
  });

  it('once accepted, names the field without "not accepted"; an edited one is not named', async () => {
    const { unmount } = render(
      <Card initial={start({ ai: one({ ...after(answer()), accepted: true }) })} />
    );
    const accepted = await copied();
    expect(accepted).toContain('Rédigé par IA : Conclusion.');
    expect(accepted).not.toContain('non accepté');
    unmount();
    render(
      <Card
        initial={start({
          edits: { 'conclusion/conclusion.1': 'Mon texte.' },
          ai: one(after(answer())),
        })}
      />
    );
    expect(await copied()).not.toContain('Rédigé par IA');
  });
});
