import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import HotkeysManager from '@ohif/core/src/classes/HotkeysManager';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import templatesRepository from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { setUpReportStrings } from '@pacs-ai/extension-core/src/reportTemplates/testUtils/i18n';
import coro from '@pacs-ai/extension-core/src/reportTemplates/testUtils/coro.json';
import ChatBox from './ChatBox';
import { setTestLocale } from './testUtils/chatBoxTranslation';
import type { Message } from './types';

// ".coro" in the chat: questions, then a report card. The report was made by api-pacs from
// invented results (testUtils/coro.json).

jest.mock('react-i18next', () => ({
  useTranslation: () => require('./testUtils/chatBoxTranslation').useTranslationMock(),
}));
jest.mock('@pacs-ai/extension-core/src/api/orchestratorRepository', () => ({
  __esModule: true,
  default: {
    CreateThread: jest.fn(),
    CreateMessage: jest.fn(),
    UploadDicomPayload: jest.fn(),
    ListChatThreads: jest.fn(),
    GetChatThreadHistory: jest.fn(),
    GetChatProgress: jest.fn(),
  },
}));
jest.mock('@pacs-ai/extension-core/src/api/reportTemplatesRepository', () => ({
  __esModule: true,
  default: { List: jest.fn(), Render: jest.fn() },
}));
jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => ({
  __esModule: true,
  default: () => ({ selectedModalities: {} }),
}));
jest.mock('../seriesSelection/SelectSeriesModal', () => ({
  __esModule: true,
  default: () => null,
}));
let mockStudy: string | null = '2.25.4242';
jest.mock('./utils/getOpenStudyContext', () => ({
  ...jest.requireActual('./utils/getOpenStudyContext'),
  getOpenStudyContext: () =>
    mockStudy && { studyInstanceUID: mockStudy, modality: 'XA', seriesInstanceUIDs: [] },
}));

const chatApi = orchestratorRepository as jest.Mocked<typeof orchestratorRepository>;
const templates = templatesRepository as jest.Mocked<typeof templatesRepository>;
const clone = (value: unknown) => JSON.parse(JSON.stringify(value));
const { content: _content, ...listed } = coro.template;
const other = {
  ...listed,
  id: 't2',
  dotPhrase: '.conge',
  name: { fr: 'Congé', en: '' },
  languages: ['fr'],
};

let config: unknown;
let writeText: jest.Mock;

beforeEach(() => {
  jest.resetAllMocks();
  setUpReportStrings('fr');
  setTestLocale('fr');
  mockStudy = '2.25.4242';
  config = (window as any).config;
  (window as any).config = { reportTemplates: { enabled: true } };
  Element.prototype.scrollIntoView = jest.fn();
  writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  chatApi.CreateThread.mockResolvedValue({ success: true, data: { thread_id: 'thread-1' } } as any);
  chatApi.ListChatThreads.mockResolvedValue({ success: true, data: { threads: [] } } as any);
  templates.List.mockResolvedValue(clone([listed, other]));
  templates.Render.mockImplementation(async (_id, _study, answers) =>
    clone(Object.keys(answers).length ? coro.filled : coro.asked)
  );
});
afterEach(() => {
  (window as any).config = config;
  window.localStorage.clear();
});

function Chat({ isOpen = true }: { isOpen?: boolean }) {
  const [messages, setMessages] = useState<Message[]>([]);
  return (
    <ChatBox
      servicesManager={{ services: {} }}
      isOpen={isOpen}
      onClose={() => {}}
      messages={messages}
      onMessagesChange={setMessages}
      onClearChat={() => setMessages([])}
    />
  );
}

const input = () => document.querySelector<HTMLTextAreaElement>('[data-cy="chat-input"]')!;
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const enter = () => fireEvent.keyDown(input(), { key: 'Enter' });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const card = () => document.querySelector<HTMLElement>('[data-cy="chat-report-card"]')!;
const line = (label: string) =>
  within(card())
    .getAllByRole('listitem')
    .find(item => item.textContent?.startsWith(label))!;

const plain = (text: string | null) => (text ?? '').replace(/[\u00a0\u202f]/g, ' ');
/** The filled report, its values of 22 December, a model of which has a newer run. */
function withNewerRun(model: string, newerRun: Record<string, string>) {
  const report = clone(coro.filled);
  report.sections
    .flatMap(section => section.sentences)
    .flatMap(sentence => [sentence.source, ...sentence.sources])
    .filter(source => source.modelName)
    .forEach(source => {
      source.completedAt = '2026-12-22T15:04:00Z';
      if (source.modelName === model) {
        source.newerRun = { modelVersion: source.modelVersion, ...newerRun };
      }
    });
  return report;
}
async function copied(): Promise<string> {
  await act(async () => {
    fireEvent.click(button(/^Copi(er|é)$/));
  });
  return writeText.mock.calls[writeText.mock.calls.length - 1][0];
}

async function start() {
  const view = render(<Chat />);
  await act(async () => {});
  type('.coro');
  await screen.findByRole('option');
  await act(async () => {
    enter();
  });
  return view;
}
async function toCard() {
  await start();
  await act(async () => {
    fireEvent.click(button('Passer'));
  });
  await waitFor(() => expect(card()).not.toBeNull());
}

describe('the chat around a report', () => {
  it('is never wider than the window', async () => {
    render(<Chat />);
    await act(async () => {});
    const panel = input().closest<HTMLElement>('.fixed')!;
    expect(panel.style.width).toBe('400px');
    // 32 px on its right, 8 px on its left.
    expect(panel.style.right).toBe('32px');
    expect(panel.style.maxWidth).toBe('calc(100vw - 40px)');
  });

  it.each([
    ['fr', 'Écrivez votre message…', 'Aucun message'],
    ['en-US', 'Type your message...', 'No messages yet'],
    ['es', 'Escriba su mensaje…', 'Aún no hay mensajes'],
    ['de', 'Nachricht schreiben…', 'Noch keine Nachrichten'],
    ['ar', 'اكتب رسالتك…', 'لا توجد رسائل بعد'],
  ])('speaks the language of the app (%s)', async (locale, placeholder, empty) => {
    setTestLocale(locale);
    render(<Chat />);
    await act(async () => {});
    expect(screen.getByPlaceholderText(placeholder)).not.toBeNull();
    expect(screen.getByText(empty)).not.toBeNull();
    // Every string of the chat has words: no key is shown.
    expect(document.body.innerHTML).not.toMatch(/Chat(Title|Empty|Input|Add|Close|Start)[A-Z]?\w*/);
  });
});

describe('a dot phrase', () => {
  it('is an ordinary message while the feature is off', async () => {
    (window as any).config = {};
    render(<Chat />);
    await act(async () => {});
    type('.coro');
    await act(async () => {
      enter();
    });
    expect(templates.List).not.toHaveBeenCalled();
    expect(chatApi.CreateMessage).toHaveBeenCalledTimes(1);
  });

  it('offers the matching templates; arrows, Enter and Escape act on the list', async () => {
    render(<Chat />);
    await act(async () => {});
    type('.');
    const options = await screen.findAllByRole('option');
    expect(options.map(option => option.textContent)).toEqual([
      '.congeCongé',
      '.coroCoronarographie diagnostique',
    ]);
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(options[1].getAttribute('aria-selected')).toBe('true');
    expect(input().getAttribute('aria-activedescendant')).toBe(options[1].id);
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(screen.queryByRole('option')).toBeNull();
    type('.cor');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    type('bonjour .coro');
    expect(screen.queryByRole('option')).toBeNull();
    type('.coro');
    await act(async () => {
      enter();
    });
    expect(templates.Render).toHaveBeenCalledWith('builtin-coro', '2.25.4242', {});
    expect(input().value).toBe('');
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
  });

  it('typed before the list is there is not sent to the chat', async () => {
    let answer: (list: any) => void = () => {};
    templates.List.mockReturnValue(new Promise(resolve => (answer = resolve)));
    render(<Chat />);
    await act(async () => {});
    type('.coro');
    enter();
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
    expect(input().value).toBe('.coro');
    await act(async () => answer(clone([listed])));
    await act(async () => {
      enter();
    });
    expect(templates.Render).toHaveBeenCalledTimes(1);
  });

  it('is not sent to the chat when the list cannot be read', async () => {
    templates.List.mockRejectedValue({ status: 503 });
    render(<Chat />);
    await act(async () => {});
    for (const phrase of ['.coro', '.coro ']) {
      type(phrase);
      await act(async () => {
        enter();
      });
      expect(chatApi.CreateMessage).not.toHaveBeenCalled();
      expect(input().value).toBe(phrase);
      expect(screen.getByRole('alert').textContent).toContain('ne peuvent pas être lus');
    }
    // Enter reads the list again.
    templates.List.mockResolvedValue(clone([listed]));
    await act(async () => {
      enter();
    });
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => {
      enter();
    });
    expect(templates.Render).toHaveBeenCalledTimes(1);
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
  });

  it('works when the chat backend is down, and needs an open exam', async () => {
    chatApi.CreateThread.mockRejectedValue({ status: 401, message: 'down' });
    mockStudy = null;
    await start();
    expect(card().textContent).toContain('Ouvrez d’abord un examen'.replace('’', "'"));
    expect(templates.Render).not.toHaveBeenCalled();
  });
});

describe('the questions of a template', () => {
  it('are asked on a card, and the answers fill the report', async () => {
    await start();
    expect(screen.getByRole('group', { name: "Voie d'abord" })).not.toBeNull();
    fireEvent.click(button('radiale droite'));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Recommandation' })).getByText('Autre…')
    );
    fireEvent.change(screen.getByRole('textbox', { name: /Recommandation/ }), {
      target: { value: '  Suivi  en clinique ' },
    });
    await act(async () => {
      fireEvent.click(button('Continuer'));
    });
    expect(templates.Render).toHaveBeenLastCalledWith('builtin-coro', '2.25.4242', {
      access: { option: 'right-radial' },
      treatment: { text: 'Suivi en clinique' },
    });
    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(input());
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
  });

  it('wait while a question of the assistant is open', async () => {
    const question = {
      type: 'question',
      id: 'q-1',
      questions: [{ id: 'a', question: 'Pourquoi ?', options: [{ label: 'Douleur' }] }],
    };
    chatApi.ListChatThreads.mockResolvedValue({
      success: true,
      data: { threads: [{ thread_id: 'thread-1', title: 'Bilan', message_count: 2 }] },
    } as any);
    chatApi.GetChatThreadHistory.mockResolvedValue({
      success: true,
      data: {
        thread_id: 'thread-1',
        messages: ['Analyse', `\`\`\`cardio-card\n${JSON.stringify(question)}\n\`\`\``].map(
          (content, i) => ({
            message_id: `m${i}`,
            role: i ? 'assistant' : 'user',
            content,
            created_at: '2026-12-20T10:00:00',
          })
        ),
        feedback: [],
      },
    } as any);
    render(<Chat />);
    await act(async () => {});
    // The list stays closed and the phrase is held, like any text, until the question is answered.
    expect(button('Douleur')).not.toBeNull();
    type('.');
    await act(async () => {});
    expect(screen.queryByRole('option')).toBeNull();
    type('.coro');
    enter();
    expect(templates.Render).not.toHaveBeenCalled();
    expect(input().value).toBe('.coro');
    expect(button('Douleur')).not.toBeNull();
    expect(document.querySelector('[data-cy="chat-question-hint"]')).not.toBeNull();
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
  });

  const answered = () => {
    const report = clone(coro.asked);
    report.pending = report.pending.filter((question: any) => question.id !== 'access');
    return report;
  };

  it('left without an answer hold the confirmation until they are answered or skipped', async () => {
    templates.Render.mockImplementation(async (_id, _study, answers) =>
      Object.values(answers).some((answer: any) => answer.skipped)
        ? clone(coro.filled)
        : Object.keys(answers).length
          ? answered()
          : clone(coro.asked)
    );
    await start();
    fireEvent.click(button('radiale droite'));
    await act(async () => {
      fireEvent.click(button('Continuer'));
    });
    expect(card().textContent).toContain('à préciser');
    expect(button('Tout confirmer')).toHaveProperty('disabled', true);
    fireEvent.click(button('Tout confirmer'));
    expect(card().textContent).toContain('Brouillon');
    expect(card().textContent).toContain('Répondez aux questions');
    fireEvent.click(button('Répondre'));
    expect(screen.queryByRole('button', { name: 'radiale droite' })).toBeNull();
    fireEvent.click(button('sans complication'));
    await act(async () => {
      fireEvent.click(button('Passer'));
    });
    expect(templates.Render).toHaveBeenLastCalledWith('builtin-coro', '2.25.4242', {
      access: { option: 'right-radial' },
      complication: { option: 'none' },
      treatment: { skipped: true },
      antiplatelet: { skipped: true },
    });
    fireEvent.click(button('Tout confirmer'));
    expect(card().textContent).not.toContain('Brouillon');
  });

  it('can also be settled in the text, and later answers never move an edit to another line', async () => {
    templates.Render.mockImplementation(async (_id, _study, answers) => {
      if (!Object.keys(answers).length) {
        return clone(coro.asked);
      }
      if (Object.keys(answers).length === 1) {
        return answered();
      }
      // An answer added a line before the others.
      const report = clone(coro.filled);
      const [first] = report.sections[1].sentences;
      report.sections[1].sentences = [
        { ...first, label: { fr: 'Nouvelle', en: 'New' } },
        ...report.sections[1].sentences,
      ].map((sentence, index) => ({ ...sentence, id: `findings.${index + 1}` }));
      return report;
    });
    await start();
    fireEvent.click(button('radiale droite'));
    await act(async () => {
      fireEvent.click(button('Continuer'));
    });
    fireEvent.click(button('Modifier'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Modifier : IVA' }), {
      target: { value: 'sténose revue' },
    });
    fireEvent.click(button('Terminé'));
    fireEvent.click(button('Répondre'));
    await act(async () => {
      fireEvent.click(button('Passer'));
    });
    expect(line('IVA').textContent).toContain('sténose revue');
    expect(line('Tronc commun').textContent).not.toContain('sténose revue');
    expect(line('Cx').textContent).not.toContain('sténose revue');
  });

  it('that fail to load can be tried again', async () => {
    templates.Render.mockRejectedValueOnce({ status: 503 });
    await start();
    expect(within(card()).getByRole('alert').textContent).toContain('ne peuvent pas être lus');
    await act(async () => {
      fireEvent.click(button('Réessayer'));
    });
    expect(button('radiale droite')).not.toBeNull();
  });

  it('a report of another exam is refused', async () => {
    templates.Render.mockResolvedValue({ ...clone(coro.filled), studyInstanceUID: '9.9' });
    await start();
    expect(within(card()).getByRole('alert')).not.toBeNull();
    expect(card().textContent).not.toContain('IVA');
  });
});

describe('the report card', () => {
  it('shows each line with its source; predicted physiology alone, in its colour', async () => {
    await toCard();
    expect(
      within(card())
        .getAllByRole('heading')
        .map(item => item.textContent)
    ).toEqual([
      'Coronarographie diagnostique',
      'Procédure',
      'Résultats',
      'Conclusion',
      'Recommandation',
    ]);
    expect(line('IVA').textContent?.replace(/\u00a0/g, ' ')).toContain(
      'IVA : proximale sévère ~80 %, puis moyenne légère à modérée ~40 %'
    );
    expect(line('IVA').textContent).toContain('DeepCORO-JEPA');
    expect(line('Coronarographie par voie').dataset.kind).toBe('question');
    const rule = line('Maladie coronarienne de 3 vaisseaux avec atteinte du tronc commun');
    expect(rule.dataset.kind).toBe('rule');
    const physiology = card().querySelectorAll('[data-kind="predicted"]');
    expect(physiology).toHaveLength(1);
    expect(physiology[0].textContent).toMatch(/^Physiologie prédite \(IVA\) : /);
    expect(physiology[0].textContent).not.toMatch(/sévère/i);
  });

  it('writes "non évalué" for a value nobody gave', async () => {
    templates.Render.mockResolvedValue(clone(coro.singleVessel));
    await start();
    const missing = card().querySelectorAll('[data-state="not_assessed"]');
    expect(missing).toHaveLength(1);
    expect(missing[0].textContent).toContain('non évalué');
  });

  it('is confirmed once; writing to the exam is not possible yet', async () => {
    await toCard();
    expect(card().textContent).toContain('Brouillon');
    fireEvent.click(button('Tout confirmer'));
    expect(card().textContent).not.toContain('Brouillon');
    expect(screen.queryByRole('button', { name: 'Tout confirmer' })).toBeNull();
    const write = button("Écrire dans l'examen");
    expect(write.getAttribute('aria-disabled')).toBe('true');
    expect(write.title).toBe('Bientôt');
    const calls = templates.Render.mock.calls.length;
    fireEvent.click(write);
    expect(templates.Render).toHaveBeenCalledTimes(calls);
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input());
  });

  it('an edited line belongs to the user, in both languages, and the report is a draft again', async () => {
    await toCard();
    fireEvent.click(button('Tout confirmer'));
    fireEvent.click(button('Modifier'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Modifier : IVA' }), {
      target: { value: 'sténose ~70 % ' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Modifier : Dominance' }), {
      target: { value: '' },
    });
    fireEvent.click(button('Terminé'));
    expect(card().textContent).toContain('Brouillon');
    expect(line('IVA').dataset.kind).toBe('you');
    expect(line('IVA').textContent).toContain('Modifié par vous');
    expect(line('IVA').textContent).not.toContain('DeepCORO');
    expect(line('Dominance')).toBeUndefined();
    expect(document.querySelector('[data-cy="chat-report-left-out"]')?.textContent).toBe(
      'Lignes retirées : Dominance (retirée à la relecture)'
    );
    fireEvent.click(button('English'));
    expect(line('LAD').textContent?.replace(/\u00a0/g, ' ')).toContain('sténose ~70 %');
    expect(line('LCx').textContent).toContain('mid severe');
  });

  it('shows the text of a server that still sends the flag of the model without it', async () => {
    const report = clone(coro.filled);
    report.sections[2].sentences[0].text = {
      fr: 'Atteinte de 2 vaisseaux. Lésion signalée par le modèle, à vérifier, non comptée : Cx.',
      en: 'Two-vessel disease. Lesion flagged by the model, to verify, not counted: LCx.',
    };
    const vessel = report.sections[1].sentences[2];
    expect(vessel.label.en).toBe('LCx');
    vessel.text = {
      fr: 'légère ~20 % (signalée par le modèle, à vérifier)',
      en: 'mild ~20% (flagged by the model, to verify)',
    };
    templates.Render.mockResolvedValue(report);
    await start();
    expect(plain(card().textContent)).toContain('Lésion non comptée : Cx');
    expect(line('Cx').textContent?.replace(/\u00a0/g, ' ')).toContain('légère ~20 %');
    expect(card().textContent).not.toMatch(/par le modèle, à/);
    fireEvent.click(button('English'));
    expect(plain(card().textContent)).toContain('Lesion not counted: LCx');
    expect(line('LCx').textContent).toContain('mild ~20%');
    expect(card().textContent).not.toMatch(/by the model|par le modèle, à/);
  });

  describe('with a conclusion of several lines', () => {
    const NOTE = {
      fr: 'Fonction VG normale.\nNote : fraction inventée, à vérifier',
      en: 'Normal LV function.\nNote: invented fraction, to verify',
    };
    const PHYSIOLOGY = coro.filled.sections[1].sentences.find(({ id }) => id === 'findings.6')!.text
      .fr;
    const field = () =>
      screen.getAllByRole<HTMLTextAreaElement>('textbox', { name: 'Modifier : Conclusion' })[0];
    const shown = () =>
      [...card().querySelectorAll<HTMLElement>('.chat-report-text')].find(text =>
        plain(text.textContent).includes('Note')
      )!;
    const write = (value: string) => fireEvent.change(field(), { target: { value } });
    const lengths = () => card().querySelectorAll('[data-cy="chat-report-length"]');
    const said = () =>
      within(card())
        .queryAllByRole('status')
        .map(status => plain(status.textContent))
        .filter(Boolean);
    const done = () => button(/^(Terminé|Done)$/);
    async function open(text: { fr?: string; en?: string } = NOTE) {
      const report = clone(coro.filled);
      report.sections[2].sentences[0].label = undefined;
      report.sections[2].sentences[0].text = text;
      templates.Render.mockResolvedValue(report);
      return start();
    }

    it('shows its line breaks, with a label or without, and copies them', async () => {
      await open();
      expect(plain(shown().textContent)).toBe(NOTE.fr);
      const texts = card().querySelectorAll('.chat-report-text');
      expect(texts).toHaveLength(within(card()).getAllByRole('listitem').length);
      texts.forEach(text => {
        expect(getComputedStyle(text).whiteSpace).toBe('pre-line');
        // A long word or address goes on the next line, not out of the card.
        expect(getComputedStyle(text).overflowWrap).toBe('anywhere');
      });
      expect(await copied()).toContain(NOTE.fr);
      fireEvent.click(button('English'));
      expect(plain(shown().textContent)).toBe(NOTE.en);
    });

    it('keeps its line breaks when it is edited', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      expect(field().value).toBe(NOTE.fr);
      write(`  ${NOTE.fr.replace('normale', 'normale  basse')} \n\nSuivi. \n`);
      fireEvent.click(button('Terminé'));
      const edited = 'Fonction VG normale basse.\nNote : fraction inventée, à vérifier\n\nSuivi.';
      expect(plain(shown().textContent)).toBe(edited);
      expect(await copied()).toContain(`\n${edited}\n`);
      fireEvent.click(button('Modifier'));
      expect(field().value).toBe(edited);
    });

    it('takes a break or a space at either end of the text of a model, key by key', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      const keys = ['\n', '\nS', '\n', '\n\n', '\n', ' ', ' b', ' '].map(end => NOTE.fr + end);
      for (const value of [...keys, `\n${NOTE.fr}`, ` ${NOTE.fr}`]) {
        write(value);
        expect(field().value).toBe(value);
      }
      write(`${NOTE.fr}\nSuivi.`);
      fireEvent.click(button('Terminé'));
      expect(plain(shown().textContent)).toBe(`${NOTE.fr}\nSuivi.`);
    });

    it('stays the text of the model when only spaces were typed', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      write(NOTE.fr.split('\n').join(' \n'));
      fireEvent.change(screen.getByRole('textbox', { name: /^Modifier : Physiologie prédite/ }), {
        target: { value: `${PHYSIOLOGY.replace('FFR prédite', 'FFR  prédite')}\n` },
      });
      fireEvent.click(button('Terminé'));
      expect(card().textContent).not.toContain('Modifié par vous');
      expect(line('Physiologie prédite').dataset.kind).toBe('predicted');
      expect(line('Physiologie prédite').textContent).toContain('ne remplace pas une mesure');
      fireEvent.click(button('English'));
      expect(plain(shown().textContent)).toBe(NOTE.en);
    });

    it.each([
      ['U+2028', '\u2028'],
      ['U+2029', '\u2029'],
      ['a vertical tab', '\v'],
      ['a form feed', '\f'],
    ])('keeps a pasted line break written as %s', async (_name, lineBreak) => {
      await open();
      fireEvent.click(button('Modifier'));
      const wide = ['a'.repeat(42), 'b'.repeat(42)];
      write(wide.join(lineBreak));
      expect(field().rows).toBe(2);
      write(`FE revue.${lineBreak}Note : à vérifier`);
      fireEvent.click(button('Terminé'));
      expect(plain(shown().textContent)).toBe('FE revue.\nNote : à vérifier');
    });

    it.each([
      ['CRLF', '\r\n'],
      ['CR', '\r'],
    ])('reads the line breaks of the service written as %s', async (_name, lineBreak) => {
      const rows = ['a'.repeat(42), 'b'.repeat(42)];
      const read = rows.join('\n');
      await open({ fr: rows.join(lineBreak), en: 'c' });
      const text = await copied();
      expect(text).toContain(`\n${read}\n`);
      expect(text).not.toContain('\r');
      fireEvent.click(button('Modifier'));
      expect(field().rows).toBe(2);
      write(`${field().value} plus`);
      write(read);
      fireEvent.click(button('Terminé'));
      expect(card().textContent).not.toContain('Modifié par vous');
    });

    it.each([
      ['CRLF', '\r\n'],
      ['CR', '\r'],
    ])('counts a line break of the service written as %s once', async (_name, lineBreak) => {
      const lines = [...Array(3000).fill(''), 'Fonction VG normale.', 'Sténose de 95 %.', 'Suivi.'];
      const read = `Note${lines.join('\n')}`;
      await open({ fr: read.replace(/\n/g, lineBreak), en: 'c' });
      fireEvent.click(button('Modifier'));
      const max = read.length + 1000;
      expect(Number(field().dataset.max)).toBe(max);
      expect(lengths()).toHaveLength(0);
      // Pasted with the same line breaks.
      const text = `${read}${'\n'.repeat(1000)}`;
      write(text.replace(/\n/g, lineBreak));
      expect(done().getAttribute('aria-disabled')).toBeNull();
      write(`${text}\n`.replace(/\n/g, lineBreak));
      expect(plain(lengths()[0].textContent)).toMatch(/ : 1 de trop$/);
      expect(done().getAttribute('aria-disabled')).toBe('true');
    });

    it('has a Done button that looks disabled only while it is blocked', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      const look = () => {
        const { backgroundColor, color, cursor } = window.getComputedStyle(done());
        return { backgroundColor, color, cursor };
      };
      const enabled = look();
      expect(enabled.backgroundColor).toBe('rgb(200, 244, 105)');
      write('a'.repeat(20000));
      expect(done().getAttribute('aria-disabled')).toBe('true');
      expect(look()).toEqual({
        backgroundColor: 'rgb(58, 61, 58)',
        color: 'rgb(165, 171, 165)',
        cursor: 'not-allowed',
      });
      done().focus();
      expect(document.activeElement).toBe(done());
      write('A.');
      expect(look()).toEqual(enabled);
    });

    it('has a row for each line, and scrolls when it is long', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      write('A.\nB.\n\nC.');
      expect(field().rows).toBe(4);
      write('a'.repeat(43));
      expect(field().rows).toBe(2);
      write('a'.repeat(4000));
      expect(field().rows).toBe(12);
      write('\n'.repeat(4000));
      expect(field().rows).toBe(12);
    });

    it('is still being edited when the chat is closed and opened again', async () => {
      const { rerender } = await open({ fr: 'à préciser', en: 'to be specified' });
      fireEvent.click(button('Modifier'));
      write(' \n \n');
      rerender(<Chat isOpen={false} />);
      expect(card()).toBeNull();
      await act(async () => rerender(<Chat />));
      // Nothing to confirm or to copy yet, and what was typed is still there.
      expect(screen.queryByRole('button', { name: 'Tout confirmer' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Copier' })).toBeNull();
      expect(field().value).toBe(' \n \n');
      fireEvent.click(button('Terminé'));
      expect(document.querySelector('[data-cy="chat-report-left-out"]')?.textContent).toContain(
        'Conclusion (retirée à la relecture)'
      );
    });

    it('without any text is not shown, and does not break the card', async () => {
      const report = clone(coro.filled);
      report.sections[2].sentences[0].text = undefined;
      report.sections[2].sentences[1].text = null;
      templates.Render.mockResolvedValue(report);
      await start();
      expect(line('IVA')).not.toBeUndefined();
      fireEvent.click(button('Modifier'));
      expect(screen.getByRole('textbox', { name: 'Modifier : IVA' })).not.toBeNull();
    });

    it('is removed when only blank lines are left', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      write(' \n \n');
      fireEvent.click(button('Terminé'));
      expect(card().textContent).not.toContain('Fonction VG');
      expect(document.querySelector('[data-cy="chat-report-left-out"]')?.textContent).toContain(
        'Conclusion (retirée à la relecture)'
      );
    });

    it('has room for more than the longest text of a model', async () => {
      await open({ fr: `${'a'.repeat(1060)}\nNote : b`, en: 'c' });
      fireEvent.click(button('Modifier'));
      expect(Number(field().dataset.max)).toBe(4000);
      expect(card().querySelector('[data-cy="chat-report-length"]')).toBeNull();
    });

    it('can be added to when it is longer than the limit', async () => {
      await open({ fr: 'a'.repeat(4100), en: 'b'.repeat(4200) });
      fireEvent.click(button('Modifier'));
      expect(Number(field().dataset.max)).toBe(5200);
      const longer = `${'a'.repeat(4100)} suite`;
      write(longer);
      fireEvent.click(button('Terminé'));
      expect(await copied()).toContain(`\n${longer}\n`);
    });

    describe('over the limit', () => {
      const TOO_LONG = `Fonction VG normale.\n${'a'.repeat(4000)}\nSténose critique de 95 %.`;
      const isBlocked = () => done().getAttribute('aria-disabled') === 'true';
      async function edit() {
        const view = await open();
        fireEvent.click(button('Modifier'));
        return view;
      }
      /** As a browser does: the field has changed, and the caret is where the user writes. */
      const input = (value: string, caret: number, init: InputEventInit = {}) => {
        const before = new InputEvent('beforeinput', { bubbles: true, cancelable: true, ...init });
        expect(fireEvent(field(), before)).toBe(true);
        // Not through React, which sees the change by itself.
        const { set } = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
        set!.call(field(), value);
        HTMLTextAreaElement.prototype.setSelectionRange.call(field(), caret, caret);
        fireEvent(field(), new InputEvent('input', { bubbles: true, ...init }));
      };

      it('takes all that is written, and leaves the caret alone', async () => {
        await edit();
        expect(field().hasAttribute('maxlength')).toBe(false);
        field().focus();
        const text = 'a'.repeat(3999);
        const steps: Array<[string, number, InputEventInit]> = [
          [`${text.slice(0, 5)}xyz${text.slice(5)}`, 8, { inputType: 'insertFromPaste' }],
          [`^${TOO_LONG}`, 1, { inputType: 'insertCompositionText', isComposing: true }],
          [`ê${TOO_LONG}`, 1, { inputType: 'insertCompositionText', isComposing: true }],
          [TOO_LONG, 0, { inputType: 'historyUndo' }],
          [`${TOO_LONG.slice(0, 9)}😀${TOO_LONG.slice(9)}`, 11, { inputType: 'insertText' }],
        ];
        write(text);
        const setSelection = jest.spyOn(field(), 'setSelectionRange');
        for (const [value, caret, init] of steps) {
          input(value, caret, init);
          expect(field().value).toBe(value);
          expect([field().selectionStart, field().selectionEnd]).toEqual([caret, caret]);
        }
        expect(setSelection).not.toHaveBeenCalled();
      });

      it('cannot be finished, confirmed or copied until every line fits', async () => {
        await edit();
        const other = screen.getByRole('textbox', { name: 'Modifier : IVA' });
        write(TOO_LONG);
        fireEvent.change(other, { target: { value: 'b'.repeat(4001) } });
        done().focus();
        fireEvent.click(done());
        // Still being edited, to the letter; the focus did not leave the button.
        expect(field().value).toBe(TOO_LONG);
        expect(document.activeElement).toBe(done());
        expect((done() as HTMLButtonElement).disabled).toBe(false);
        expect(document.getElementById(done().getAttribute('aria-describedby')!)?.textContent).toBe(
          'Raccourcissez les lignes trop longues, puis terminez.'
        );
        expect(screen.queryByRole('button', { name: 'Tout confirmer' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Copier' })).toBeNull();
        write('Revu.');
        expect(isBlocked()).toBe(true);
        fireEvent.click(done());
        expect(field().value).toBe('Revu.');
        const fits = 'b'.repeat(4000);
        fireEvent.change(other, { target: { value: fits } });
        expect(isBlocked()).toBe(false);
        expect(done().getAttribute('aria-describedby')).toBeNull();
        fireEvent.click(done());
        const text = await copied();
        expect(text).toContain('\nRevu.\n');
        expect(text).toContain(`\nIVA : ${fits}\n`);
        expect(button('Tout confirmer')).not.toBeNull();
      });

      it('is still there, and still blocked, when the chat is opened again', async () => {
        const { rerender } = await edit();
        write(TOO_LONG);
        rerender(<Chat isOpen={false} />);
        expect(card()).toBeNull();
        await act(async () => rerender(<Chat />));
        expect(field().value).toBe(TOO_LONG);
        expect(field().getAttribute('aria-invalid')).toBe('true');
        expect(isBlocked()).toBe(true);
        fireEvent.click(done());
        expect(field().value).toBe(TOO_LONG);
      });

      it('cannot be finished with the keyboard', async () => {
        await edit();
        write(TOO_LONG);
        const keys = [
          { key: 'Enter' },
          { key: ' ' },
          { key: 'Enter', ctrlKey: true },
          { key: 'Enter', metaKey: true },
          { key: 's', ctrlKey: true },
          { key: 'Escape' },
        ];
        for (const target of [done(), field()]) {
          act(() => target.focus());
          for (const key of keys) {
            // A browser clicks a button at Enter and Space, unless the key was taken.
            const isTaken = !fireEvent.keyDown(target, key);
            fireEvent.keyUp(target, key);
            if (target === done() && !isTaken && ['Enter', ' '].includes(key.key)) {
              fireEvent.click(target, { detail: 0 });
            }
            expect(field().value).toBe(TOO_LONG);
            expect(isBlocked()).toBe(true);
            expect(document.activeElement).toBe(target);
          }
        }
        expect(screen.queryByRole('button', { name: 'Tout confirmer' })).toBeNull();
      });

      it.each([
        ['spaces', ' a  b '],
        ['line breaks', 'a\n\n b \n'],
        ['other line breaks', 'a\u2028\u2029\v\fb'],
        ['other spaces', 'a\u00a0\u202f\tb\u3000'],
        ['emoji', '😀 \n😀'],
      ])('is not reached by the tidying of a line that is full of %s', async (_name, part) => {
        await edit();
        const full = `x${part.repeat(4000)}`.slice(0, 3999) + 'x';
        write(full);
        expect(isBlocked()).toBe(false);
        fireEvent.click(done());
        fireEvent.click(button('Modifier'));
        expect(field().value.length).toBeLessThanOrEqual(4000);
        expect(field().value.replace(/\s/g, '')).toBe(full.replace(/\s/g, ''));
        expect(isBlocked()).toBe(false);
      });

      it('counts a composition that has not ended', async () => {
        await edit();
        write('a'.repeat(4000));
        field().focus();
        fireEvent.compositionStart(field());
        const composing = { inputType: 'insertCompositionText', isComposing: true };
        input(`${'a'.repeat(4000)}^`, 4001, composing);
        fireEvent.click(done());
        expect(field().value).toBe(`${'a'.repeat(4000)}^`);
        expect(isBlocked()).toBe(true);
      });

      it('is checked with what a composition leaves when "Terminé" ends it', async () => {
        await edit();
        write('a'.repeat(4000));
        field().focus();
        const area = field();
        // The last word comes with the loss of the focus, after the click.
        area.addEventListener('blur', () => input(`${'a'.repeat(4000)}ê`, 4001), { once: true });
        expect(isBlocked()).toBe(false);
        // Said by an element that was there before: the focus came before the explanation.
        const status = card().querySelector('[data-cy="chat-report-not-finished"]')!;
        expect(status.getAttribute('role')).toBe('status');
        expect(status.textContent).toBe('');
        fireEvent.click(done());
        expect(field().value).toBe(`${'a'.repeat(4000)}ê`);
        expect(isBlocked()).toBe(true);
        expect(card().contains(status)).toBe(true);
        expect(status.textContent).toBe('Raccourcissez les lignes trop longues, puis terminez.');
        // Said again at a second refusal, and gone with the next change.
        const words = status.firstChild;
        fireEvent.click(done());
        expect(status.textContent).toBe(words!.textContent);
        expect(status.firstChild).not.toBe(words);
        write('a'.repeat(4002));
        expect(status.textContent).toBe('');
      });
    });

    it('has the end of a composition when "Terminé" is used without leaving the field', async () => {
      await open();
      fireEvent.click(button('Modifier'));
      fireEvent.change(screen.getByRole('textbox', { name: 'Modifier : Dominance' }), {
        target: { value: '   ' },
      });
      field().focus();
      field().addEventListener('blur', () => write(`Revu.  ${NOTE.fr}`), { once: true });
      fireEvent.click(done());
      expect(plain(shown().textContent)).toBe(`Revu. ${NOTE.fr}`);
      expect(line('Dominance')).toBeUndefined();
    });

    it.each([
      ['fr', '3 900 caractères sur 4 000', '4 012 caractères sur 4 000 : 12 de trop'],
      ['en', '3,900 of 4,000 characters', '4,012 of 4,000 characters: 12 too many'],
    ])('counts the characters near the limit and says how many too many (%s)', async (...row) => {
      const [language, near, over] = row;
      await open();
      if (language === 'en') {
        fireEvent.click(button('English'));
      }
      fireEvent.click(button(/^(Modifier|Edit)$/));
      const [text] = screen.getAllByRole('textbox', { name: /Conclusion|Impression/ });
      const put = (count: number) =>
        fireEvent.change(text, { target: { value: 'a'.repeat(count) } });
      const pause = () => act(() => void jest.advanceTimersByTime(1000));
      // A screen reader says what changes in a status that was there before.
      const status = within(text.closest('li')!).getByRole('status');
      jest.useFakeTimers();
      try {
        put(3599);
        expect(lengths()).toHaveLength(0);
        put(3600);
        expect(lengths()).toHaveLength(1);
        put(3900);
        expect(plain(lengths()[0].textContent)).toBe(near);
        put(4000);
        pause();
        expect(said()).toEqual([]);
        expect(lengths()[0].dataset.over).toBe('false');
        expect(text.getAttribute('aria-invalid')).toBeNull();
        put(4011);
        put(4012);
        expect(plain(lengths()[0].textContent)).toBe(over);
        expect(getComputedStyle(lengths()[0]).color).toBe('rgb(251, 191, 36)');
        expect(text.getAttribute('aria-invalid')).toBe('true');
        expect(text.getAttribute('aria-describedby')).toBe(lengths()[0].id);
        // Said once the user pauses, not at each key.
        expect(said()).toEqual([]);
        pause();
        const name = language === 'fr' ? 'Conclusion : ' : 'Conclusion: ';
        expect(said()).toEqual([name + over]);
        expect(within(text.closest('li')!).getByRole('status')).toBe(status);
        // Cleared at once, with no timer for a line that fits; the same count is said again.
        put(4000);
        expect(said()).toEqual([]);
        expect(jest.getTimerCount()).toBe(0);
        expect(text.getAttribute('aria-invalid')).toBeNull();
        put(4012);
        expect(said()).toEqual([]);
        pause();
        expect(said()).toEqual([name + over]);
        // Another line that is too long is said with its own name.
        const [other] = screen.getAllByRole('textbox', { name: /: (IVA|LAD)$/ });
        fireEvent.change(other, { target: { value: 'b'.repeat(4012) } });
        pause();
        expect(said()).toEqual([`${language === 'fr' ? 'IVA : ' : 'LAD: '}${over}`, name + over]);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  it('keeps its buttons in one group of equal buttons, in both languages', async () => {
    await toCard();
    const labels = () =>
      [...card().querySelectorAll('.chat-report-buttons > button')].map(item => item.textContent);
    expect(labels()).toEqual(['Tout confirmer', 'Modifier', 'Copier']);
    fireEvent.click(button('English'));
    expect(labels()).toEqual(['Confirm all', 'Edit', 'Copy']);
  });

  it('changes language without asking the server', async () => {
    await toCard();
    const calls = templates.Render.mock.calls.length;
    fireEvent.click(button('English'));
    expect(button('Confirm all')).not.toBeNull();
    expect(line('LAD').textContent).toContain('prox severe ~80%');
    expect(card().getAttribute('lang')).toBe('en');
    fireEvent.click(button('Français'));
    expect(line('IVA')).not.toBeUndefined();
    expect(templates.Render).toHaveBeenCalledTimes(calls);
  });

  it('is copied as plain text', async () => {
    await toCard();
    await act(async () => {
      fireEvent.click(button('Copier'));
    });
    const text = writeText.mock.calls[0][0] as string;
    expect(text).toContain(
      'BROUILLON, non confirmé\n\nCoronarographie diagnostique\n\nProcédure\nCoronarographie par voie radiale droite, sans complication\n\nRésultats\nTronc commun : '
    );
    expect(text.split('\n\n').pop()).toMatch(
      /^Valeurs proposées par IA : DeepCORO-JEPA 2\.2\.10, DeepCORO-SYNTAX 6\.0\.7\.$/
    );
    expect(text.match(/DeepCORO-JEPA/g)).toHaveLength(1);
    expect(button('Copié')).not.toBeNull();
    writeText.mockRejectedValue(new Error('denied'));
    await act(async () => {
      fireEvent.click(button('Copié'));
    });
    expect(within(card()).getByRole('alert').textContent).toContain('La copie a échoué');
  });

  it('is copied without the draft mark once confirmed, and with what was left out', async () => {
    const report = clone(coro.filled);
    report.omitted = [
      {
        element: 'x',
        label: { fr: 'Fonction VD', en: 'RV function' },
        reason: { fr: 'aucune valeur', en: 'no value' },
      },
    ];
    report.sections[2].sentences[0].label = undefined;
    templates.Render.mockResolvedValue(report);
    await start();
    fireEvent.click(button('Modifier'));
    const [removed] = screen.getAllByRole('textbox', { name: 'Modifier : Conclusion' });
    fireEvent.change(removed, { target: { value: '' } });
    fireEvent.click(button('Terminé'));
    fireEvent.click(button('Tout confirmer'));
    await act(async () => {
      fireEvent.click(button('Copier'));
    });
    const text = writeText.mock.calls[0][0] as string;
    expect(text).not.toContain('BROUILLON');
    expect(text).toMatch(
      /\n\nLignes retirées : Fonction VD \(aucune valeur\), Conclusion \(retirée à la relecture\)\n\nValeurs proposées par IA : /
    );
    expect(text).not.toContain('Maladie coronarienne de 3 vaisseaux');
  });

  it('says of which day a result is', async () => {
    const report = clone(coro.filled);
    report.sections[1].sentences[1].source.completedAt = '2026-12-20T15:04:05Z';
    report.sections[1].sentences[1].sources[0].completedAt = '2026-12-20T15:04:05Z';
    templates.Render.mockResolvedValue(report);
    await start();
    expect(line('IVA').textContent).toMatch(/DeepCORO-JEPA 2\.2\.10, résultat du 20\sdéc\.\s2026/);
    expect(line('Cx').textContent).not.toContain('résultat du');
    fireEvent.click(button('English'));
    expect(line('LAD').textContent).toMatch(/result of Dec\s20,\s2026/);
  });

  it('says how the model got a value beside its name, not in the report', async () => {
    await toCard();
    expect(line('Dominance').textContent).toContain(
      "DeepCORO-JEPA 2.2.10, classificateur d'angiographie, 7 injections sur 8"
    );
    fireEvent.click(button('English'));
    expect(line('Dominance').textContent).toContain('angiogram classifier, 7 of 8 runs');
  });

  it.each([
    [
      'failed',
      { startedAt: '2026-12-24T09:58:00Z', completedAt: '2026-12-24T10:02:00Z' },
      'DeepCORO-JEPA : valeurs du 22 déc. 2026 ; une analyse plus récente a échoué (24 déc. 2026).',
      'DeepCORO-JEPA: values of Dec 22, 2026; a newer run failed (Dec 24, 2026).',
    ],
    [
      'running',
      { startedAt: '2026-12-24T09:58:00Z' },
      'DeepCORO-JEPA : valeurs du 22 déc. 2026 ; une analyse plus récente est en cours (24 déc. 2026).',
      'DeepCORO-JEPA: values of Dec 22, 2026; a newer run is in progress (Dec 24, 2026).',
    ],
    [
      'not_finished',
      {},
      "DeepCORO-JEPA : valeurs du 22 déc. 2026 ; une analyse plus récente n'est pas terminée.",
      'DeepCORO-JEPA: values of Dec 22, 2026; a newer run has not finished.',
    ],
    // A status this viewer does not know is not silent either.
    [
      'stalled',
      {},
      "DeepCORO-JEPA : valeurs du 22 déc. 2026 ; une analyse plus récente n'est pas terminée.",
      'DeepCORO-JEPA: values of Dec 22, 2026; a newer run has not finished.',
    ],
  ])(
    'says once that a newer run is %s, on the card and in the copy',
    async (status, dates, fr, en) => {
      // Every line of the model comes from the same run.
      templates.Render.mockResolvedValue(withNewerRun('DeepCORO-JEPA', { status, ...dates }));
      await start();
      const notes = () =>
        [...card().querySelectorAll('[data-cy="chat-report-newer-run"]')].map(note =>
          plain(note.textContent)
        );
      expect(notes()).toEqual([fr]);
      expect(plain(await copied())).toContain(`\n\n${fr}\n\nValeurs proposées par IA : `);
      fireEvent.click(button('English'));
      expect(notes()).toEqual([en]);
    }
  );

  it('keeps the note of a newer run when its lines are edited, not when they are removed', async () => {
    templates.Render.mockResolvedValue(withNewerRun('DeepCORO-SYNTAX', { status: 'failed' }));
    await start();
    const write = (value: string) => {
      fireEvent.click(button('Modifier'));
      fireEvent.change(screen.getByRole('textbox', { name: /^Modifier : Score SYNTAX/ }), {
        target: { value },
      });
      fireEvent.click(button('Terminé'));
    };
    const note = /DeepCORO-SYNTAX : valeurs du 22 déc. 2026 ; une analyse plus récente a échoué\./;
    write('faible, selon moi');
    expect(plain(card().textContent)).toMatch(note);
    fireEvent.click(button('Tout confirmer'));
    const text = plain(await copied());
    expect(text).toMatch(note);
    expect(text).toContain('DeepCORO-SYNTAX 6.0.7 (22 déc. 2026)');
    write('');
    expect(plain(card().textContent)).not.toMatch(note);
    expect(plain(await copied())).not.toContain('DeepCORO-SYNTAX');
  });

  it('says the version of a newer run when it is another one', async () => {
    templates.Render.mockResolvedValue(
      withNewerRun('DeepCORO-JEPA', {
        status: 'failed',
        modelVersion: '2.2.6',
        completedAt: '2026-12-24T10:02:00Z',
      })
    );
    await start();
    expect(plain(card().textContent)).toContain('a échoué (2.2.6, 24 déc. 2026).');
  });

  it('names the models in the copy, each once, and no measured or missing value', async () => {
    const report = withNewerRun('none', {});
    const [first, second] = report.sections[1].sentences;
    first.source = { kind: 'measured', modelName: 'echo-sr-measurements', modelVersion: '1.0.0' };
    first.sources = [first.source];
    second.state = 'not_assessed';
    second.source = { kind: 'model', modelName: 'PanEcho', modelVersion: '1.3.0' };
    second.sources = [second.source];
    templates.Render.mockResolvedValue(report);
    await start();
    expect(plain(await copied())).toMatch(
      /\n\nValeurs proposées par IA : DeepCORO-JEPA 2\.2\.10 \(22 déc\. 2026\), DeepCORO-SYNTAX 6\.0\.7 \(22 déc\. 2026\)\.$/
    );
  });

  it('writes the rule and its date as one sentence', async () => {
    const report = clone(coro.filled);
    const [vessels] = report.sections.find(({ id }) => id === 'conclusion').sentences;
    vessels.source.completedAt = '2026-12-22T15:04:00Z';
    vessels.sources = [vessels.source];
    templates.Render.mockResolvedValue(report);
    await start();
    expect(card().textContent).toMatch(/toujours nommé, résultat du 22/);
  });

  it('confirms the language on screen only', async () => {
    await toCard();
    fireEvent.click(button('Tout confirmer'));
    expect(card().textContent).toContain('Confirmé');
    fireEvent.click(button('English'));
    expect(card().textContent).toContain('Draft');
    await act(async () => {
      fireEvent.click(button('Copy'));
    });
    expect(writeText.mock.calls[0][0]).toMatch(/^DRAFT, not confirmed/);
    fireEvent.click(button('Confirm all'));
    expect(card().textContent).toContain('Confirmed');
    fireEvent.click(button('Français'));
    expect(card().textContent).toContain('Brouillon');
  });

  it('stays when a chat message is answered', async () => {
    chatApi.CreateMessage.mockResolvedValue({
      success: true,
      data: { thread_id: 'thread-1', message: { role: 'assistant', content: 'Bonjour à vous' } },
    } as any);
    await toCard();
    type('Bonjour');
    await act(async () => {
      enter();
    });
    await screen.findByText('Bonjour à vous');
    expect(card()).not.toBeNull();
  });

  it('keeps every key from the viewer', async () => {
    const fired = jest.fn();
    const hotkeys = new HotkeysManager({ runCommand: fired } as any, {} as any);
    hotkeys.setDefaultHotKeys([
      { commandName: 'invertViewport', keys: ['i'] },
      { commandName: 'cine', keys: ['c'] },
      { commandName: 'acceptTracking', keys: ['enter'] },
      { commandName: 'resetViewport', keys: ['space'] },
      { commandName: 'nextImage', keys: ['down'] },
      { commandName: 'nextSeries', keys: ['pagedown'] },
      { commandName: 'firstImage', keys: ['home'] },
    ]);
    await toCard();
    // Mousetrap hears letters on keypress, the others on keydown.
    const press = (target: Element) => {
      for (const [key, code] of [
        ['i', 105],
        ['c', 99],
        ['Enter', 13],
        [' ', 32],
        ['ArrowDown', 40],
        ['PageDown', 34],
        ['Home', 36],
      ] as const) {
        const event = { key, keyCode: code, which: code, charCode: code };
        // Not prevented: a button is pressed, the report scrolls.
        expect(fireEvent.keyDown(target, event) || target === document.body).toBe(true);
        fireEvent.keyPress(target, event);
      }
    };
    press(document.body);
    const before = fired.mock.calls.length;
    [button('Copier'), line('IVA')].forEach(press);
    expect(before).toBe(7);
    expect(fired).toHaveBeenCalledTimes(before);
    hotkeys.destroy();
  });
});
