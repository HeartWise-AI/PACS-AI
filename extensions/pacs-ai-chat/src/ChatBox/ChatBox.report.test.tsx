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

function Chat() {
  const [messages, setMessages] = useState<Message[]>([]);
  return (
    <ChatBox
      servicesManager={{ services: {} }}
      isOpen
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

async function start() {
  render(<Chat />);
  await act(async () => {});
  type('.coro');
  await screen.findByRole('option');
  await act(async () => {
    enter();
  });
}
async function toCard() {
  await start();
  await act(async () => {
    fireEvent.click(button('Passer'));
  });
  await waitFor(() => expect(card()).not.toBeNull());
}

describe('the chat around a report', () => {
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
    expect(text).not.toContain('DeepCORO');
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
      /\n\nLignes retirées : Fonction VD \(aucune valeur\), Conclusion \(retirée à la relecture\)$/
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
      /Une analyse plus récente a échoué \(24\sdéc\.\s2026,/,
      /A newer run failed \(Dec\s24,\s2026,/,
    ],
    [
      'running',
      { startedAt: '2026-12-24T09:58:00Z' },
      /Une analyse plus récente est en cours \(24\sdéc\.\s2026,/,
      /A newer run is in progress \(Dec\s24/,
    ],
    [
      'not_finished',
      {},
      /Une analyse plus récente n'est pas terminée$/,
      /A newer run has not finished$/,
    ],
    // A status this viewer does not know is not silent either.
    [
      'stalled',
      {},
      /Une analyse plus récente n'est pas terminée$/,
      /A newer run has not finished$/,
    ],
  ])('says that a newer run is %s, without being pointed at', async (status, dates, fr, en) => {
    const report = clone(coro.filled);
    const lad = report.sections[1].sentences[1];
    lad.source.newerRun = { status, ...dates };
    // Two parts of a line from the same run: said once.
    lad.sources = [lad.source, lad.source];
    templates.Render.mockResolvedValue(report);
    await start();
    const notes = card().querySelectorAll('[data-cy="chat-report-newer-run"]');
    expect(notes).toHaveLength(1);
    expect(line('IVA').contains(notes[0])).toBe(true);
    expect(notes[0].textContent).toMatch(fr);
    // The source line is seen only on the line pointed at.
    expect(notes[0].closest('.chat-report-source')).toBeNull();
    fireEvent.click(button('English'));
    expect(card().querySelector('[data-cy="chat-report-newer-run"]')?.textContent).toMatch(en);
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
    ]);
    await toCard();
    // Mousetrap hears letters on keypress, the others on keydown.
    const press = (target: Element) => {
      for (const [key, code] of [
        ['i', 105],
        ['c', 99],
        ['Enter', 13],
        [' ', 32],
      ] as const) {
        const event = { key, keyCode: code, which: code, charCode: code };
        fireEvent.keyDown(target, event);
        fireEvent.keyPress(target, event);
      }
    };
    press(document.body);
    const before = fired.mock.calls.length;
    [button('Copier'), line('IVA')].forEach(press);
    expect(before).toBe(4);
    expect(fired).toHaveBeenCalledTimes(before);
    hotkeys.destroy();
  });
});
