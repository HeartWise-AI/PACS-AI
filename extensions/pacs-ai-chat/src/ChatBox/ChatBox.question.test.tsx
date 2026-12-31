import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import HotkeysManager from '@ohif/core/src/classes/HotkeysManager';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import ChatBox from './ChatBox';
import { chatBoxLocales, setTestLocale } from './testUtils/chatBoxTranslation';
import type { Message } from './types';
import { forgetTurns } from './utils/turnSubject';

// The chat asks the clinician questions (backend tool ask_user_question) and then
// refuses every message that does not carry the card's id: 409, which the gateway
// reports as chat_turn_in_progress. All content is invented.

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
jest.mock('@pacs-ai/extension-core/src/service/appLanguage', () => ({
  chatResponseLanguage: () => undefined,
}));
jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => ({
  __esModule: true,
  default: () => ({ selectedModalities: {} }),
}));
jest.mock('../seriesSelection/SelectSeriesModal', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('./utils/getOpenStudyContext', () => ({
  ...jest.requireActual('./utils/getOpenStudyContext'),
  getOpenStudyContext: () => ({
    studyInstanceUID: '2.25.4242',
    modality: 'XA',
    seriesInstanceUIDs: ['2.25.4242.1'],
  }),
}));

const repository = orchestratorRepository as jest.Mocked<typeof orchestratorRepository>;

const questions = [
  {
    id: 'q1',
    header: 'Presentation',
    question: 'Why was the patient seen?',
    multi_select: false,
    allow_other: true,
    options: [
      { label: 'Chest pain', description: 'At rest' },
      { label: 'Dyspnea', description: null },
    ],
  },
  {
    id: 'q2',
    header: 'Goals',
    question: 'What matters most?',
    multi_select: true,
    allow_other: true,
    options: [{ label: 'Symptom relief' }, { label: 'Independence' }],
  },
];
const asking = (id: string, items: unknown[] = questions) =>
  `**Summary**\nInvented summary.\n\n\`\`\`cardio-card\n${JSON.stringify({ type: 'question', id, questions: items })}\n\`\`\``;

const reply = 'Answers to your questions:\n- Presentation: Dyspnea';
const skipped = "I'd rather not answer these questions now.";
const stored = (...messages: [role: 'user' | 'assistant', content: string][]) =>
  repository.GetChatThreadHistory.mockResolvedValue({
    success: true,
    data: {
      thread_id: 'thread-1',
      title: 'Work-up',
      messages: messages.map(([role, content], i) => ({
        message_id: `m${i}`,
        role,
        content,
        created_at: '2026-12-20T10:00:00',
      })),
      feedback: [],
    },
  } as any);
const answers = (content: string, extra = {}) =>
  repository.CreateMessage.mockResolvedValueOnce({
    success: true,
    data: { thread_id: 'thread-1', message: { role: 'assistant', content }, ...extra },
  } as any);
const refuses = () =>
  repository.CreateMessage.mockRejectedValueOnce({ errorCode: 'chat_turn_in_progress' });
const turnRunning = (active: boolean) =>
  repository.GetChatProgress.mockResolvedValue({
    success: true,
    data: { active, steps: [] },
  } as any);

function Host() {
  const [messages, setMessages] = useState<Message[]>([]);
  return (
    <ChatBox
      servicesManager={{}}
      isOpen
      onClose={jest.fn()}
      messages={messages}
      onMessagesChange={setMessages}
      onClearChat={() => setMessages([])}
    />
  );
}

/** Opens the chat box: the study's stored chat is restored. */
async function openChat() {
  render(<Host />);
  await waitFor(() => expect(input().getAttribute('aria-disabled')).toBeNull());
}
const input = () => document.querySelector('[data-cy="chat-input"]') as HTMLTextAreaElement;
const card = () => document.querySelector('[data-cy="chat-question-card"]') as HTMLElement | null;
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(button(name));
  });
};
const type = async (value: string) => {
  fireEvent.change(input(), { target: { value } });
  await act(async () => {
    fireEvent.keyDown(input(), { key: 'Enter' });
  });
};
const sent = () => repository.CreateMessage.mock.calls.map(([request]) => request as any);

beforeEach(() => {
  jest.resetAllMocks();
  forgetTurns();
  setTestLocale('en-US');
  window.localStorage.clear();
  Element.prototype.scrollIntoView = jest.fn();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  repository.ListChatThreads.mockResolvedValue({
    success: true,
    data: { threads: [{ thread_id: 'thread-1', title: 'Work-up', message_count: 2 }] },
  } as any);
  turnRunning(false);
  stored(['user', 'Analyse this patient'], ['assistant', asking('q-1')]);
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('question card', () => {
  it('is drawn for a restored chat, next to the answer, with nothing preselected', async () => {
    await openChat();
    expect(card()?.textContent).toContain('Why was the patient seen?');
    expect(document.body.textContent).toContain('Invented summary.');
    expect(document.body.textContent).not.toContain('cardio-card');
    expect(card()?.querySelectorAll('[aria-pressed="true"]')).toHaveLength(0);
    expect(button('Send answers').disabled).toBe(true);
  });

  it('sends the choices and "Other" as text, with only the id and skipped in the mark', async () => {
    await openChat();
    await press('Dyspnea');
    await press('Chest pain At rest'); // single choice: replaces Dyspnea
    await press('Independence');
    await press('Symptom relief');
    fireEvent.click(screen.getAllByRole('button', { name: 'Other…' })[1]);
    fireEvent.change(card()!.querySelector('input')!, {
      target: { value: ' less   fatigue & <pain> ' },
    });
    answers('Updated reading.');
    await press('Send answers');

    expect(sent()[0].message).toBe(
      'Answers to your questions:\n- Presentation: Chest pain\n- Goals: Symptom relief; Independence; Other: less fatigue & <pain>'
    );
    expect(sent()[0].metadata).toEqual({
      selectedSeries: [],
      studyInstanceUID: '2.25.4242',
      modality: 'XA',
      question_answer: { question_id: 'q-1', skipped: false },
    });
    // Replied: the questions stay readable, the choices are gone and typing works again.
    expect(card()?.textContent).toContain('Closed: a reply was sent.');
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    answers('Second answer.');
    await type('And the RCA?');
    expect(sent()[1].message).toBe('And the RCA?');
    expect(sent()[1].metadata).not.toHaveProperty('question_answer');
  });

  it('can be skipped', async () => {
    await openChat();
    answers('Understood.');
    await press('Skip');
    expect(sent()[0].message).toBe("I'd rather not answer these questions now.");
    expect(sent()[0].metadata.question_answer).toEqual({ question_id: 'q-1', skipped: true });
  });

  it('is in French when the viewer is', async () => {
    setTestLocale('fr');
    await openChat();
    await press('Dyspnea');
    answers('Lecture mise à jour.');
    await press('Envoyer les réponses');
    expect(sent()[0].message).toBe('Réponses à vos questions :\n- Presentation: Dyspnea');
  });

  it('says in French that an answer is still being written', async () => {
    setTestLocale('fr');
    await openChat();
    await press('Dyspnea');
    repository.CreateMessage.mockRejectedValueOnce('<html>504</html>');
    await press('Envoyer les réponses');
    stored(
      ['assistant', asking('q-1')],
      ['user', 'Réponses à vos questions :\n- Presentation: Dyspnea']
    );
    await press('Réessayer');
    expect(sent()).toHaveLength(1);
    expect(document.body.textContent).toContain("est encore en cours d'écriture");
    expect(document.body.textContent).not.toContain('still being written');
  });

  it('has its texts in every chat language', () => {
    const keys = Object.keys(chatBoxLocales['en-US']).filter(key =>
      /^(Question|AnswerStillWriting)/.test(key)
    );
    expect(keys).toContain('AnswerStillWriting');
    for (const locale of Object.values(chatBoxLocales)) {
      expect(keys.filter(key => !locale[key])).toEqual([]);
    }
  });

  it('still offers Skip when its questions cannot be read', async () => {
    stored(['assistant', asking('q-1', [{ nonsense: true }])]);
    await openChat();
    answers('Understood.');
    await press('Skip');
    expect(sent()[0].metadata.question_answer).toEqual({ question_id: 'q-1', skipped: true });
  });
});

describe('a message typed while a question waits', () => {
  it('is held with a hint, keeps its text and is sent after the reply', async () => {
    stored(['user', 'Hello'], ['assistant', 'Hi']);
    await openChat();
    answers(asking('q-held'));
    await type('Analyse this patient');
    repository.CreateMessage.mockClear();
    stored(['user', 'Analyse this patient'], ['assistant', asking('q-held')]);
    await type('What about the LVEF?');
    expect(sent()).toEqual([]);
    expect(input().value).toBe('What about the LVEF?');
    expect(screen.getByRole('alert').textContent).toMatch(/Your text is kept/);

    answers('Understood.');
    await press('Skip');
    expect(input().value).toBe('What about the LVEF?');
    expect(screen.queryByRole('alert')).toBeNull();
    answers('LVEF answer.');
    await act(async () => {
      fireEvent.keyDown(input(), { key: 'Enter' });
    });
    expect(sent()[1].message).toBe('What about the LVEF?');
    expect(sent()[1].metadata).not.toHaveProperty('question_answer');
  });
});

describe('a refused or failed message', () => {
  it('keeps the card open after a failed reply; Try again repeats the same mark', async () => {
    await openChat();
    repository.CreateMessage.mockRejectedValueOnce({ message: 'Network error' });
    await press('Skip');
    expect(button('Skip').disabled).toBe(false);
    answers('Understood.');
    await press('Try again');
    expect(sent()[1].metadata.question_answer).toEqual({ question_id: 'q-1', skipped: true });
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  });

  it('keeps the card open when the turn of the reply ended in a stored error', async () => {
    await openChat();
    answers('This answer took too long.', { status: 'timeout', assistant_message_id: 'a-9' });
    await press('Skip');
    expect(button('Skip').disabled).toBe(false);
  });

  it('shows a question whose answer never reached this chat box, and keeps the typed message', async () => {
    stored(['user', 'Hello'], ['assistant', 'Hi']);
    await openChat();
    stored(
      ['user', 'Hello'],
      ['assistant', 'Hi'],
      ['user', 'Analyse'],
      ['assistant', asking('q-7')]
    );
    refuses();
    refuses(); // whose the question is was not known: sent once more
    await type('Next question');
    expect(card()).not.toBeNull();
    expect(document.body.textContent).toContain('waiting for a reply to its questions above');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();

    answers('Understood.');
    await press('Skip');
    expect(sent()[2].metadata.question_answer).toEqual({ question_id: 'q-7', skipped: true });
    answers('Next answer.');
    await press('Try again');
    expect(sent()[3].message).toBe('Next question');
    expect(sent()[3].metadata).not.toHaveProperty('question_answer');
  });

  it('opens a restored card again when the backend still waits for it', async () => {
    // The turn of the reply failed: the stored chat looks answered, the backend still waits.
    stored(['assistant', asking('q-1')], ['user', reply], ['assistant', 'Server error.']);
    await openChat();
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    refuses();
    refuses(); // sent once more, and refused again with no answer in progress
    await type('Next question');
    expect(button('Skip').disabled).toBe(false);
  });

  it('is not blamed on the question while an answer is being written', async () => {
    stored(['assistant', asking('q-1')], ['user', reply], ['assistant', 'Reading.']);
    await openChat();
    turnRunning(true);
    refuses();
    await type('Next question');
    expect(document.body.textContent).toContain('still being written');
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  });

  it('leaves an answered card closed when the other answer ended right after the refusal', async () => {
    stored(['assistant', asking('q-1')], ['user', reply], ['assistant', 'Reading.']);
    await openChat();
    refuses(); // while another tab's answer was being written; it is over at the progress check
    answers('Next answer.');
    await type('Next question');
    expect(sent().map(request => request.message)).toEqual(['Next question', 'Next question']);
    expect(document.body.textContent).toContain('Next answer.');
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  });

  it('leaves an answered card closed when the progress check fails', async () => {
    stored(['assistant', asking('q-1')], ['user', reply], ['assistant', 'Reading.']);
    await openChat();
    repository.GetChatProgress.mockRejectedValue({ status: 503 });
    refuses();
    await type('Next question');
    expect(sent()).toHaveLength(1);
    expect(document.body.textContent).toContain('still being written');
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    expect(button('Try again')).toBeTruthy();
  });

  it('opens the card it knows when the stored chat cannot be read', async () => {
    stored(['assistant', asking('q-1')], ['user', reply], ['assistant', 'Server error.']);
    await openChat();
    repository.GetChatThreadHistory.mockRejectedValue({ status: 503 });
    refuses();
    await type('Next question');
    expect(button('Skip').disabled).toBe(false);
  });

  it('says what to do when an older chat service cannot receive the reply; a new chat works', async () => {
    await openChat();
    refuses();
    refuses();
    await press('Skip');
    expect(document.body.textContent).toContain('This server cannot receive replies');

    repository.CreateThread.mockResolvedValue({
      success: true,
      data: { thread_id: 'thread-2' },
    } as any);
    await act(async () => {
      fireEvent.click(screen.getByTitle('New chat'));
    });
    await waitFor(() => expect(input().getAttribute('aria-disabled')).toBeNull());
    answers('Fresh answer.');
    await type('Hello');
    expect(sent()[2]).toMatchObject({ threadId: 'thread-2', message: 'Hello' });
  });
});

describe('the keyboard', () => {
  // The viewer's real hotkeys, bound on document: Space resets the image, Enter and "i" act on it too.
  const runCommand = jest.fn();
  let hotkeys: any;
  beforeEach(() => {
    runCommand.mockReset();
    hotkeys = new HotkeysManager({ runCommand } as any, {} as any);
    hotkeys.setDefaultHotKeys([
      { commandName: 'resetViewport', keys: ['space'] },
      { commandName: 'acceptTracking', keys: ['enter'] },
      { commandName: 'invertViewport', keys: ['i'] },
      ...['up', 'down', 'left', 'right', 'pageup', 'pagedown', 'home', 'end'].map(key => ({
        commandName: 'changeImage',
        commandOptions: { key },
        keys: [key],
      })),
    ]);
  });
  afterEach(() => hotkeys.destroy());

  /** Presses a key; false when a listener prevented the button's own action. */
  const pressKey = (target: Element, key: string, keyCode: number) =>
    fireEvent.keyDown(target, { key, keyCode, which: keyCode });

  it('uses Enter and Space on the card and header buttons, not on the image', async () => {
    await openChat();
    await press('Dyspnea');
    const buttons = [
      ...['Dyspnea', 'Send answers', 'Skip', 'Add Series', 'New chat', 'Close chat'].map(button),
      screen.getAllByRole('button', { name: 'Other…' })[0],
      document.querySelector('[data-cy="chat-history-button"]')!,
    ];
    for (const target of buttons) {
      expect(pressKey(target, 'Enter', 13)).toBe(true);
      expect(pressKey(target, ' ', 32)).toBe(true);
    }
    expect(runCommand).not.toHaveBeenCalled();
    // Outside the chat both keys still reach the viewer.
    pressKey(document.body, ' ', 32);
    expect(runCommand).toHaveBeenCalledTimes(1);
  });

  it('scrolls the chat, not the images, with the arrow and page keys', async () => {
    stored(['assistant', '| Vessel | Stenosis |\n| --- | --- |\n| Invented | 10% |']);
    await openChat();
    const keys: [string, number][] = [
      ['PageUp', 33],
      ['PageDown', 34],
      ['End', 35],
      ['Home', 36],
      ['ArrowLeft', 37],
      ['ArrowUp', 38],
      ['ArrowRight', 39],
      ['ArrowDown', 40],
    ];
    const region = document.querySelector('.markdown-table-wrapper') as HTMLElement;
    region.focus();
    expect(document.activeElement).toBe(region);
    for (const target of [region, button('Close chat'), input()]) {
      for (const [key, keyCode] of keys) {
        // Not prevented: the browser scrolls the region, or moves the caret.
        expect(pressKey(target, key, keyCode)).toBe(true);
      }
    }
    expect(runCommand).not.toHaveBeenCalled();
    // On the image they still are the viewer's.
    pressKey(document.body, 'ArrowDown', 40);
    expect(runCommand).toHaveBeenCalledTimes(1);
  });

  it('keeps these keys after a click on plain text of the chat', async () => {
    stored(['assistant', 'An invented answer.']);
    await openChat();
    // A browser focuses the nearest focusable ancestor of what is clicked.
    const clickedOn = (element: Element) => {
      (document.activeElement as HTMLElement | null)?.blur();
      element.closest<HTMLElement>('[tabindex], button, input')?.focus();
      return document.activeElement!;
    };
    const text = screen.getByText('An invented answer.');
    const list = clickedOn(text);
    expect(list.contains(text)).toBe(true);
    // What has the focus is what the keys scroll.
    expect(list.className).toContain('overflow-y-auto');
    const header = clickedOn(document.querySelector('.draggable-header')!);
    expect(header).not.toBe(document.body);
    for (const target of [list, header]) {
      for (const [key, keyCode] of [
        ['ArrowDown', 40],
        ['PageDown', 34],
        ['Home', 36],
        ['Enter', 13],
        [' ', 32],
      ] as const) {
        expect(pressKey(target, key, keyCode)).toBe(true);
      }
    }
    expect(runCommand).not.toHaveBeenCalled();
  });

  it.each(['Send answers', 'Skip'])('returns to the text field after %s', async name => {
    await openChat();
    await press('Dyspnea');
    button(name).focus();
    answers('Understood.');
    await press(name);
    expect(document.activeElement).toBe(input());
  });
});

describe('a reply the backend already has', () => {
  const timesOut = () => repository.CreateMessage.mockRejectedValueOnce('<html>504</html>');

  it('is not sent again after a gateway timeout: the stored answer is shown', async () => {
    await openChat();
    await press('Dyspnea');
    timesOut();
    await press('Send answers');

    // The backend is still writing: the reply is stored, its answer is not.
    stored(['assistant', asking('q-1')], ['user', reply]);
    await press('Try again');
    expect(sent()).toHaveLength(1);
    expect(document.body.textContent).toContain('still being written');
    expect(card()?.dataset.open).toBe('false');

    stored(['assistant', asking('q-1')], ['user', reply], ['assistant', 'Updated reading.']);
    await press('Try again');
    expect(sent()).toHaveLength(1);
    expect(document.body.textContent).toContain('Updated reading.');
    expect(card()?.dataset.open).toBe('false');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('is not sent from a tab whose question was answered in another one', async () => {
    await openChat();
    stored(['assistant', asking('q-1')], ['user', reply], ['assistant', 'Updated reading.']);
    await press('Chest pain At rest');
    await press('Send answers');
    expect(sent()).toEqual([]);
    expect(card()?.dataset.open).toBe('false');
    expect(document.body.textContent).toContain('Updated reading.');
    // The chat goes on.
    answers('Next answer.');
    await type('Next question');
    expect(sent()).toHaveLength(1);
  });

  it('gives way to a newer question asked in another tab', async () => {
    await openChat();
    stored(['assistant', asking('q-1')], ['user', reply], ['assistant', asking('q-2')]);
    await press('Skip');
    expect(sent()).toEqual([]);
    const cards = [...document.querySelectorAll<HTMLElement>('[data-cy="chat-question-card"]')];
    expect(cards.map(item => item.dataset.open)).toEqual(['false', 'true']);
  });

  it.each([
    'This answer was interrupted before it finished (the connection was closed). Ask again.',
    'Cette réponse a été interrompue avant la fin (connexion fermée). Reposez la question.',
  ])('is sent again when its turn was interrupted: %s', async interrupted => {
    await openChat();
    timesOut();
    await press('Skip');
    stored(['assistant', asking('q-1')], ['user', skipped], ['assistant', interrupted]);
    answers('Understood.');
    await press('Try again');
    expect(sent()).toHaveLength(2);
  });

  it('can be made again after a turn that failed, also in a reopened chat', async () => {
    stored(['assistant', asking('q-1')], ['user', reply], ['assistant', 'Server error.']);
    await openChat();
    refuses();
    refuses();
    await type('Next question');
    answers('Understood.');
    await press('Skip');
    expect(sent()).toHaveLength(3);
    expect(sent()[2].metadata.question_answer).toEqual({ question_id: 'q-1', skipped: true });
  });
});
