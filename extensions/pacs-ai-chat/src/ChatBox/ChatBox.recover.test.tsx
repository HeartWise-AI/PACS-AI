import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import ChatBox from './ChatBox';
import { chatBoxLocales, setTestLocale } from './testUtils/chatBoxTranslation';
import type { Message } from './types';

// The connection changes (Wi-Fi, VPN, cable) while the chat backend writes an answer: the
// POST fails without an HTTP answer, the backend finishes the turn and stores it.
// All content is invented.

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    ...require('./testUtils/chatBoxTranslation').useTranslationMock(),
    i18n: { language: 'en-US' },
  }),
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
    SubmitChatFeedback: jest.fn(),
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
const EN = chatBoxLocales['en-US'];
const FR = chatBoxLocales.fr;

type Stored = [id: string, role: 'user' | 'assistant', content: string, extra?: object];
const EARLIER: Stored[] = [
  ['q0', 'user', 'Earlier question'],
  ['a0', 'assistant', 'Earlier answer'],
];
const ASKED: Stored = ['q1', 'user', 'New question'];
const ANSWER: Stored = [
  'a1',
  'assistant',
  'Invented new answer [1]',
  {
    citations: [{ index: 1, kind: 'web_source', title: 'Invented source', url: 'https://a.test' }],
  },
];
const CARD = `Invented summary.\n\n\`\`\`cardio-card\n${JSON.stringify({
  type: 'question',
  id: 'card-1',
  questions: [{ id: 'x', header: 'Reason', question: 'Why?', options: [{ label: 'Pain' }] }],
})}\n\`\`\``;

const RUNNING = { active: true, status: 'running' };
const DONE = { active: false, status: 'done' };
const IDLE = { active: false, status: 'idle' };
let stored: Record<string, Stored[]>;
let turn: typeof RUNNING | 'unavailable';
let readable: boolean;

function Host() {
  const [messages, setMessages] = useState<Message[]>([]);
  return (
    <ChatBox
      servicesManager={{}}
      isOpen={true}
      onClose={jest.fn()}
      messages={messages}
      onMessagesChange={setMessages}
      onClearChat={() => setMessages([])}
    />
  );
}

const pass = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
const openChat = async () => {
  const view = render(<Host />);
  await pass(0);
  return view;
};
const input = () => document.querySelector('[data-cy="chat-input"]') as HTMLTextAreaElement;
const announced = () => document.querySelector('[data-cy="chat-announcement"]')?.textContent;
const page = () => {
  const body = document.body.cloneNode(true) as HTMLElement;
  body.querySelector('[data-cy="chat-announcement"]')?.remove();
  body.querySelector('[data-cy="chat-history-panel"]')?.remove();
  return body.textContent as string;
};
const times = (text: string) => page().split(text).length - 1;
const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element);
  });
  await pass(0);
};
const press = (name: string) => click(screen.getByRole('button', { name }));
const type = async (value: string) => {
  fireEvent.change(input(), { target: { value } });
  await act(async () => {
    fireEvent.keyDown(input(), { key: 'Enter' });
  });
  await pass(0);
};
const reads = () => repository.GetChatThreadHistory.mock.calls.length;
const polls = () => repository.GetChatProgress.mock.calls.length;
const sent = () => repository.CreateMessage.mock.calls.map(([request]) => request);
const loseConnection = () =>
  repository.CreateMessage.mockRejectedValueOnce({ networkError: true, message: 'Network Error' });
const answers = (content: string, id = 'live') =>
  repository.CreateMessage.mockResolvedValueOnce({
    success: true,
    data: { message: { role: 'assistant', content }, assistant_message_id: id },
  } as any);
const setOnline = (value: boolean) =>
  jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(value);
const pickThread = async (at: number) => {
  await press(EN.HistoryButton);
  await click(document.querySelectorAll('[data-cy="chat-history-item"]')[at]);
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  setTestLocale('en-US');
  window.localStorage.clear();
  Element.prototype.scrollIntoView = jest.fn();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  stored = {
    'thread-1': EARLIER,
    'thread-2': [
      ['z1', 'user', 'Other chat'],
      ['z2', 'assistant', 'Other answer'],
    ],
  };
  turn = RUNNING;
  readable = true;
  repository.CreateThread.mockResolvedValue({ success: true, data: { thread_id: 'new' } } as any);
  repository.UploadDicomPayload.mockResolvedValue({ success: true, data: {} } as any);
  repository.ListChatThreads.mockResolvedValue({
    success: true,
    data: {
      threads: ['thread-1', 'thread-2'].map(thread_id => ({
        thread_id,
        title: thread_id,
        message_count: 2,
      })),
    },
  } as any);
  repository.GetChatThreadHistory.mockImplementation(async ({ threadId }) => {
    if (!readable) {
      throw { networkError: true };
    }
    return {
      success: true,
      data: {
        thread_id: threadId,
        title: '',
        messages: (stored[threadId] ?? []).map(([message_id, role, content, extra]) => ({
          message_id,
          role,
          content,
          created_at: '2026-12-20T10:00:00',
          ...extra,
        })),
        feedback: [],
      },
    } as any;
  });
  repository.GetChatProgress.mockImplementation(async () => {
    if (turn === 'unavailable') {
      throw { status: 502 };
    }
    return { success: true, data: { ...turn, steps: [] } } as any;
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** The restored chat, then a question whose POST loses its connection. */
const ask = async (inStore = true) => {
  const view = await openChat();
  loseConnection();
  if (inStore) {
    stored['thread-1'] = [...EARLIER, ASKED];
  }
  await type('New question');
  return view;
};

describe('the connection is lost while the answer is being written', () => {
  it('shows an answer found on the first look as a normal restored answer', async () => {
    await openChat();
    loseConnection();
    turn = DONE;
    stored['thread-1'] = [...EARLIER, ASKED, ANSWER];
    await type('New question');
    expect(times('Invented new answer')).toBe(1);
    expect(times('New question')).toBe(1);
    expect(page()).not.toContain('Error');
    expect(page()).not.toContain(EN.ConnectionLost);
    expect(document.querySelector('[data-cy="chat-citation-chip"]')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: EN.FeedbackThumbsUp })).toHaveLength(2);
    expect(announced()).toBe(EN.AnswerArrived);
    // The thumb is saved on the stored answer.
    repository.SubmitChatFeedback.mockResolvedValue({ success: true, data: {} } as any);
    await click(screen.getAllByRole('button', { name: EN.FeedbackThumbsUp })[1]);
    expect(repository.SubmitChatFeedback.mock.calls[0][0]).toMatchObject({
      threadId: 'thread-1',
      messageId: 'a1',
    });
    const before = [reads(), polls()];
    await pass(60_000);
    expect([reads(), polls()]).toEqual(before);
    expect(repository.CreateMessage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['en-US', 'Connection lost, the answer is still being written'],
    ['fr', 'Connexion perdue, la réponse est en cours de rédaction'],
  ])(
    'keeps the question, says so and finds the answer on the third look (%s)',
    async (locale, text) => {
      setTestLocale(locale);
      turn = 'unavailable'; // an older backend: only the stored chat tells
      await ask();
      expect(times(text)).toBe(1);
      expect(announced()).toBe(text);
      expect(times('New question')).toBe(1);
      expect(page()).not.toMatch(/Error|Erreur/);
      const before = reads();
      await pass(3900);
      expect(reads()).toBe(before);
      await pass(100);
      expect(reads()).toBe(before + 1);
      stored['thread-1'] = [...EARLIER, ASKED, ANSWER];
      await pass(4000);
      expect(times('Invented new answer')).toBe(1);
      expect(page()).not.toContain(text);
    }
  );

  it('holds a typed message meanwhile, and keeps its text', async () => {
    await ask();
    await type('Next question');
    expect(sent()).toHaveLength(1);
    expect(input().value).toBe('Next question');
  });

  it.each([
    ['en-US', EN],
    ['fr', FR],
  ])('gives up after the turn limit, in the language of the page (%s)', async (locale, texts) => {
    setTestLocale(locale);
    await ask();
    await pass(470_000);
    expect(times(texts.ConnectionLost)).toBe(1);
    await pass(40_000);
    expect(page()).not.toContain(texts.ConnectionLost);
    expect(times(texts.AnswerNotReceived)).toBe(1);
    expect(screen.getByRole('button', { name: texts.RetryQuestion })).toBeTruthy();
    const before = [reads(), polls()];
    await pass(600_000);
    expect([reads(), polls()]).toEqual(before);
  });

  it('shows an answer stored right at the limit', async () => {
    await ask();
    await pass(478_000);
    stored['thread-1'] = [...EARLIER, ASKED, ANSWER];
    turn = DONE;
    await pass(20_000);
    expect(times('Invented new answer')).toBe(1);
  });

  it('says when the message never reached the server, and sends it once on Retry', async () => {
    turn = IDLE;
    await ask(false);
    await pass(10_000);
    expect(times(EN.ConnectionLost)).toBe(1);
    await pass(10_000);
    expect(times(EN.MessageNotStored)).toBe(1);
    answers('Sent again answer');
    await press(EN.RetryQuestion);
    expect(sent().map(request => request.message)).toEqual(['New question', 'New question']);
    expect(times('New question')).toBe(1);
    expect(times('Sent again answer')).toBe(1);
    expect(page()).not.toContain(EN.MessageNotStored);
  });

  it('never takes the answer of an earlier identical question', async () => {
    stored['thread-1'] = [ASKED, ['a9', 'assistant', 'Old answer']];
    await openChat();
    loseConnection();
    turn = IDLE;
    await type('New question');
    await pass(20_000);
    expect(times('Old answer')).toBe(1);
    expect(times(EN.MessageNotStored)).toBe(1);
  });

  it('knows the question when the backend redacted a secret in it', async () => {
    await openChat();
    loseConnection();
    turn = DONE;
    stored['thread-1'] = [...EARLIER, ['q1', 'user', 'Use Bearer [REDACTED] please (now)'], ANSWER];
    await type('Use Bearer abc.def please (now)');
    expect(times('Invented new answer')).toBe(1);
  });

  it('looks less often while offline, never twice at once, and at once when back', async () => {
    await openChat();
    loseConnection();
    setOnline(false);
    readable = false;
    turn = 'unavailable';
    await type('New question');
    const before = polls();
    await pass(120_000);
    expect(polls() - before).toBeLessThanOrEqual(7);
    expect(times(EN.ConnectionLost)).toBe(1);
    setOnline(true);
    readable = true;
    turn = DONE;
    stored['thread-1'] = [...EARLIER, ASKED, ANSWER];
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await pass(0);
    expect(times('Invented new answer')).toBe(1);
  });

  it('does not overlap a look that is still waiting for its answer', async () => {
    await ask();
    repository.GetChatProgress.mockImplementation(() => new Promise(() => undefined));
    await pass(4000);
    const before = polls();
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });
    await pass(60_000);
    expect(polls()).toBe(before);
  });
});

describe('other questions of the same chat', () => {
  it('an older question followed before is followed again after the lost one', async () => {
    stored['thread-1'] = [['q0', 'user', 'Earlier question']];
    await openChat();
    loseConnection();
    turn = DONE; // its turn ended just before the new question
    await type('New question');
    stored['thread-1'] = [...EARLIER, ASKED, ANSWER];
    await pass(4000);
    const order = ['Earlier question', 'Earlier answer', 'New question', 'Invented new answer'];
    expect(order.map(times)).toEqual([1, 1, 1, 1]);
    const places = order.map(text => page().indexOf(text));
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it('the answer to a question of another tab is not taken', async () => {
    await openChat();
    loseConnection();
    turn = IDLE;
    stored['thread-1'] = [
      ...EARLIER,
      ['q8', 'user', 'From another tab'],
      ['a8', 'assistant', 'Answer of the other tab'],
    ];
    await type('New question');
    await pass(20_000);
    expect(page()).not.toContain('Answer of the other tab');
    expect(times(EN.MessageNotStored)).toBe(1);
  });
});

describe('leaving the chat while its answer is looked for', () => {
  it('New chat stops it; the answer never shows in the new chat', async () => {
    await ask();
    await press(EN.NewChat);
    const before = [reads(), polls()];
    stored['thread-1'] = [...EARLIER, ASKED, ANSWER];
    turn = DONE;
    await pass(60_000);
    expect([reads(), polls()]).toEqual(before);
    expect(page()).not.toContain('Invented new answer');
    expect(page()).not.toContain(EN.ConnectionLost);
  });

  it('a look under way when the user opens another chat shows nothing there', async () => {
    await ask();
    let release: () => void = () => undefined;
    repository.GetChatProgress.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = () => resolve({ success: true, data: { ...DONE, steps: [] } } as any);
        })
    );
    await pass(4000);
    await pickThread(1);
    expect(times('Other answer')).toBe(1);
    stored['thread-1'] = [...EARLIER, ASKED, ANSWER];
    await act(async () => release());
    await pass(60_000);
    expect(page()).not.toContain('Invented new answer');
    expect(times('Other answer')).toBe(1);
  });

  it('stops when the chat box is unmounted', async () => {
    const view = await ask();
    view.unmount();
    const before = [reads(), polls()];
    await pass(60_000);
    expect([reads(), polls()]).toEqual(before);
  });
});

describe('Retry', () => {
  it('shows the stored answer instead of asking again', async () => {
    await ask();
    await pass(520_000);
    stored['thread-1'] = [...EARLIER, ASKED, ANSWER];
    turn = IDLE;
    await press(EN.RetryQuestion);
    expect(sent()).toHaveLength(1);
    expect(times('Invented new answer')).toBe(1);
  });

  it('sends nothing while the stored chat cannot be read', async () => {
    await ask();
    readable = false;
    turn = 'unavailable';
    await pass(520_000);
    expect(times(EN.AnswerUnknown)).toBe(1);
    await press(EN.RetryQuestion);
    expect(sent()).toHaveLength(1);
    expect(times(EN.AnswerUnknown)).toBe(1);
  });

  it('after an HTTP 500, shows the answer when the message was stored', async () => {
    await openChat();
    repository.CreateMessage.mockRejectedValueOnce({ status: 500, message: 'Invented reason.' });
    await type('New question');
    stored['thread-1'] = [...EARLIER, ASKED, ANSWER];
    turn = IDLE;
    await press(EN.RetryQuestion);
    expect(sent()).toHaveLength(1);
    expect(times('New question')).toBe(1);
    expect(times('Invented new answer')).toBe(1);
    expect(page()).not.toContain('Invented reason');
  });

  it('after an HTTP 500, waits when the message is stored and its answer is not', async () => {
    await openChat();
    repository.CreateMessage.mockRejectedValueOnce({ status: 504 });
    await type('New question');
    stored['thread-1'] = [...EARLIER, ASKED];
    turn = 'unavailable';
    await press(EN.RetryQuestion);
    expect(sent()).toHaveLength(1);
    stored['thread-1'] = [...EARLIER, ASKED, ANSWER];
    await pass(4000);
    expect(times('Invented new answer')).toBe(1);
  });

  it('after an HTTP 500, sends a message that was not stored', async () => {
    await openChat();
    repository.CreateMessage.mockRejectedValueOnce({ status: 500, message: 'Invented reason.' });
    await type('New question');
    turn = IDLE;
    answers('Second try answer');
    await press(EN.RetryQuestion);
    expect(sent()).toHaveLength(2);
    expect(times('New question')).toBe(1);
    expect(times('Second try answer')).toBe(1);
  });

  it('repeats a lost reply to a question card with its mark', async () => {
    stored['thread-1'] = [
      ['q0', 'user', 'Hello'],
      ['a0', 'assistant', CARD],
    ];
    await openChat();
    loseConnection();
    turn = IDLE;
    await press(EN.QuestionSkip);
    await pass(20_000);
    expect(times(EN.MessageNotStored)).toBe(1);
    answers('Understood.');
    await press(EN.RetryQuestion);
    expect(sent()).toHaveLength(2);
    expect(sent()[1].metadata.question_answer).toEqual({ question_id: 'card-1', skipped: true });
    expect(times('Understood.')).toBe(1);
  });

  it('offers a lost turn the backend interrupted again', async () => {
    await openChat();
    loseConnection();
    turn = DONE;
    const text = 'This answer was interrupted before it finished (the connection was closed).';
    stored['thread-1'] = [...EARLIER, ASKED, ['a1', 'assistant', text]];
    await type('New question');
    expect(times(text)).toBe(1);
    answers('Second try answer');
    await press(EN.RetryQuestion);
    expect(sent()).toHaveLength(2);
  });
});

describe('errors with an HTTP answer', () => {
  it.each([
    [
      'en-US',
      { status: 500, message: 'Invented reason.' },
      'Error: Invented reason. Please try again.',
    ],
    [
      'fr',
      { status: 500, message: 'Invented reason.' },
      'Erreur : Invented reason. Veuillez réessayer.',
    ],
    [
      'en-US',
      { status: 502, message: 'The chat service could not answer. Please try again.' },
      'Error: The chat service could not answer. Please try again.',
    ],
    [
      'fr',
      { status: 502, message: 'The chat service could not answer. Please try again.' },
      'Erreur : le service de clavardage n’a pas pu répondre. Veuillez réessayer.',
    ],
    ['en-US', { status: 429, message: 'Try again in 30 s.' }, 'Error: Try again in 30 s.'],
    ['en-US', { status: 504 }, 'Error: Unknown error. Please try again.'],
    ['fr', { status: 504 }, 'Erreur : cause inconnue. Veuillez réessayer.'],
  ])('keep their message (%s, %j)', async (locale, failure, text) => {
    setTestLocale(locale);
    await openChat();
    repository.CreateMessage.mockRejectedValueOnce(failure);
    const before = reads();
    await type('New question');
    await pass(30_000);
    expect(page().replace(/\u00a0/g, ' ')).toContain(text);
    expect(reads()).toBe(before);
  });

  it('a chat that cannot start says so in French', async () => {
    setTestLocale('fr');
    readable = false;
    repository.CreateThread.mockRejectedValue({ message: 'Network Error' });
    await openChat();
    for (let attempt = 0; attempt < 5; attempt++) {
      await pass(30_000);
    }
    expect(page()).toContain(FR.ChatUnavailable);
    expect(page()).toContain(FR.ChatErrorNetwork);
    expect(page()).not.toMatch(/unavailable|Network/);
  });
});

describe('the current conversation in the history', () => {
  it('is read again on a click', async () => {
    await openChat();
    stored['thread-1'] = [...EARLIER, ASKED, ANSWER];
    await pickThread(0);
    expect(times('Invented new answer')).toBe(1);
    expect(document.querySelector('[data-cy="chat-history-panel"]')).toBeNull();
  });

  it('keeps a question the server never received', async () => {
    await openChat();
    repository.CreateMessage.mockRejectedValueOnce({ status: 500, message: 'Invented reason.' });
    await type('New question');
    await pickThread(0);
    expect(times('New question')).toBe(1);
    expect(times('Invented reason')).toBe(1);
    expect(times('Earlier answer')).toBe(1);
  });

  it('keeps looking for a lost answer', async () => {
    await ask(false);
    await pickThread(0);
    expect(times('New question')).toBe(1);
    expect(times(EN.ConnectionLost)).toBe(1);
    stored['thread-1'] = [...EARLIER, ASKED, ANSWER];
    turn = DONE;
    await pass(4000);
    expect(times('Invented new answer')).toBe(1);
  });
});
