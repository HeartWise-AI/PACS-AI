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

const input = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: /message/i });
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
      complication: { skipped: true },
      treatment: { text: 'Suivi en clinique' },
      antiplatelet: { skipped: true },
    });
    expect(card()).not.toBeNull();
    expect(document.activeElement).toBe(input());
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
  });

  it('do not close a question the assistant is waiting on', async () => {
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
    await start();
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Passer' })[1]);
    });
    expect(card()).not.toBeNull();
    // Still open: its choices are there, and a typed message is held.
    expect(button('Douleur')).not.toBeNull();
    type('Bonjour');
    enter();
    expect(document.querySelector('[data-cy="chat-question-hint"]')).not.toBeNull();
    expect(chatApi.CreateMessage).not.toHaveBeenCalled();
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
      'IVA proximale sévère ~80 %'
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
      'Lignes retirées : Dominance (retirée par vous)'
    );
    fireEvent.click(button('English'));
    expect(line('LAD').textContent?.replace(/\u00a0/g, ' ')).toContain('sténose ~70 %');
    expect(line('LCx').textContent).toContain('mid LCx severe');
  });

  it('changes language without asking the server', async () => {
    await toCard();
    const calls = templates.Render.mock.calls.length;
    fireEvent.click(button('English'));
    expect(button('Confirm all')).not.toBeNull();
    expect(line('LAD').textContent).toContain('prox LAD severe ~80%');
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
      'Coronarographie diagnostique\n\nProcédure\nCoronarographie par voie radiale droite, sans complication\n\nRésultats\nTronc commun : '
    );
    expect(text).not.toContain('DeepCORO');
    expect(button('Copié')).not.toBeNull();
    writeText.mockRejectedValue(new Error('denied'));
    await act(async () => {
      fireEvent.click(button('Copié'));
    });
    expect(within(card()).getByRole('alert').textContent).toContain('La copie a échoué');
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
