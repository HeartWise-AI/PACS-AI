import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import ChatBox from './ChatBox';
import { chatBoxLocales, setTestLocale } from './testUtils/chatBoxTranslation';
import { FakeWebSocket, installFakeWebSocket } from './testUtils/fakeWebSocket';
import type { Message } from './types';

// Questions sent as turns (chat.streaming). The server is played by the test: its turns,
// its stored messages, its sockets. All content is invented.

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
    StartChatTurn: jest.fn(),
    GetChatTurn: jest.fn(),
    CancelChatTurn: jest.fn(),
    UploadDicomPayload: jest.fn(),
    ListChatThreads: jest.fn(),
    GetChatThreadHistory: jest.fn(),
    GetChatProgress: jest.fn(),
    SubmitChatFeedback: jest.fn(),
  },
}));
jest.mock('@pacs-ai/extension-core/src/service/pageSession', () => ({
  getRequestToken: () => 'invented-token',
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
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OTHER_TURN = '99999999-2222-4333-8444-555555555555';

type Stored = [id: string, role: 'user' | 'assistant', content: string];
const FIRST: Stored[] = [
  ['q0', 'user', 'Earlier question'],
  ['a0', 'assistant', 'Earlier answer'],
];
const CARD: Stored = [
  'a0',
  'assistant',
  `Invented summary.\n\n\`\`\`cardio-card\n${JSON.stringify({
    type: 'question',
    id: 'card-1',
    questions: [{ id: 'x', header: 'Reason', question: 'Why?', options: [{ label: 'Pain' }] }],
  })}\n\`\`\``,
];

let stored: Record<string, Stored[]>;
let logged: jest.SpyInstance[];
const lost = { status: undefined };

function Host({ start = [] }: { start?: Message[] }) {
  const [messages, setMessages] = useState<Message[]>(start);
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

const pass = (ms = 0) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
const openChat = async () => {
  const view = render(<Host />);
  await pass();
  return view;
};
const input = () => document.querySelector('[data-cy="chat-input"]') as HTMLTextAreaElement;
const page = () => {
  const body = document.body.cloneNode(true) as HTMLElement;
  body.querySelectorAll('style, [data-cy="chat-announcement"]').forEach(node => node.remove());
  return body.textContent as string;
};
const times = (text: string) => page().split(text).length - 1;
const inOrder = (...texts: string[]) => {
  const at = texts.map(text => page().indexOf(text));
  expect(at).not.toContain(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
};
// Role queries compute the styles of the whole chat box: seconds per test.
const buttons = (name: string) =>
  [...document.querySelectorAll('button')].filter(
    shown => (shown.getAttribute('aria-label') ?? shown.textContent) === name
  );
const button = (name: string) => buttons(name)[0] ?? null;
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(button(name));
  });
  await pass();
};
const ask = async (value: string) => {
  fireEvent.change(input(), { target: { value } });
  await act(async () => {
    fireEvent.keyDown(input(), { key: 'Enter' });
  });
  await pass();
};
const posts = () => repository.StartChatTurn.mock.calls.map(([request]) => request);
const turnOf = (n: number) => posts()[n].turnId;

/** The events of a turn on a socket. */
const server = (turnId: string, socket = FakeWebSocket.last) => {
  const emit = async (event: object) => {
    act(() => socket.event({ turn_id: turnId, at: '2026-12-25T10:00:00Z', ...event }));
    await pass();
  };
  return {
    accept: () => act(() => socket.accept()),
    step: (seq: number, id: number, status: string) =>
      emit({ type: 'step', seq, step: { id, key: 'invented', label: `Step ${id}`, status } }),
    done: (seq: number, content: string, more = {}) =>
      emit({
        type: 'done',
        seq,
        response: {
          status: 'success',
          message_id: `a-${turnId}`,
          user_message_id: `q-${turnId}`,
          message: { role: 'assistant', content },
          ...more,
        },
      }),
    emit,
    drop: async (code: number) => {
      act(() => socket.drop(code));
      await pass();
    },
  };
};
const state = (turnId: string, status: string) =>
  ({
    success: true,
    data: {
      turn_id: turnId,
      status,
      user_message_id: `q-${turnId}`,
      message_id: `a-${turnId}`,
    },
  }) as any;
const turnIs = (status: string) =>
  repository.GetChatTurn.mockImplementation(async ({ turnId }) => state(turnId, status));

installFakeWebSocket();
beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  jest.spyOn(Math, 'random').mockReturnValue(0.5);
  setTestLocale('en-US');
  window.localStorage.clear();
  window.sessionStorage.clear();
  (window as any).config = { chat: { streaming: true } };
  Element.prototype.scrollIntoView = jest.fn();
  logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map(level =>
    jest.spyOn(console, level).mockImplementation(() => undefined)
  );
  stored = {
    'thread-1': FIRST,
    'thread-2': [
      ['z0', 'user', 'Z'],
      ['z1', 'assistant', 'Other chat'],
    ],
  };
  repository.CreateThread.mockResolvedValue({ success: true, data: { thread_id: 'new' } } as any);
  repository.UploadDicomPayload.mockResolvedValue({ success: true, data: {} } as any);
  repository.ListChatThreads.mockResolvedValue({
    success: true,
    data: {
      threads: [
        { thread_id: 'thread-1', title: 'First chat', message_count: 2 },
        { thread_id: 'thread-2', title: 'Second chat', message_count: 2 },
      ],
    },
  } as any);
  repository.GetChatThreadHistory.mockImplementation(
    async ({ threadId }) =>
      ({
        success: true,
        data: {
          thread_id: threadId,
          messages: (stored[threadId] ?? []).map(([message_id, role, content]) => ({
            message_id,
            role,
            content,
            created_at: '2026-12-20T10:00:00',
          })),
          feedback: [],
        },
      }) as any
  );
  repository.GetChatProgress.mockResolvedValue({
    success: true,
    data: { active: false, status: 'idle', steps: [] },
  } as any);
  repository.StartChatTurn.mockImplementation(async ({ turnId }) => state(turnId, 'running'));
  repository.CancelChatTurn.mockImplementation(async ({ turnId }) => state(turnId, 'done'));
  turnIs('running');
});

afterEach(() => {
  // Nothing of the chat, no token and no id goes to the console.
  const output = JSON.stringify(logged.flatMap(spy => spy.mock.calls));
  expect(output).not.toMatch(/invented|question|Earlier|thread-1|2\.25\.|[0-9a-f]{8}-[0-9a-f]{4}/i);
  delete (window as any).config;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('a question sent as a turn', () => {
  it('shows its steps, then its answer as an ordinary one', async () => {
    await openChat();
    await ask('Invented question');
    expect(repository.CreateMessage).not.toHaveBeenCalled();
    expect(posts()[0]).toMatchObject({ threadId: 'thread-1', message: 'Invented question' });
    expect(turnOf(0)).toMatch(UUID);

    const turn = server(turnOf(0));
    turn.accept();
    await turn.step(2, 1, 'running');
    await turn.step(3, 1, 'done');
    await turn.step(4, 2, 'running');
    expect(times('Step 1')).toBe(1);
    expect(times('Step 2')).toBe(1);

    await turn.done(5, 'Invented answer', {
      activity: { steps: [{ id: 1, key: 'invented', label: 'Step 1', status: 'done' }] },
      message: {
        role: 'assistant',
        content: 'Invented answer',
        metadata: { response_language: 'en' },
      },
    });
    inOrder('Earlier answer', 'Invented question', 'Invented answer');
    expect(times('Invented answer')).toBe(1);
    expect(screen.getByTestId('answer-language')).toBeTruthy();
    expect(page()).toContain(EN.ActivityUsedOneTool);
    expect(window.sessionStorage).toHaveLength(0);
    expect(FakeWebSocket.open).toHaveLength(0);

    // The vote goes to the stored answer.
    repository.SubmitChatFeedback.mockResolvedValue({ success: true, data: {} } as any);
    await act(async () => {
      fireEvent.click(buttons(EN.FeedbackThumbsUp).pop()!);
    });
    expect(repository.SubmitChatFeedback.mock.calls[0][0].messageId).toBe(`a-${turnOf(0)}`);

    // One socket follows one turn: the next question gets its own.
    await ask('Next question');
    expect(turnOf(1)).not.toBe(turnOf(0));
    const next = server(turnOf(1));
    next.accept();
    expect(FakeWebSocket.last.sent).toEqual([
      { type: 'auth', token: 'invented-token' },
      { type: 'resume', turn_id: turnOf(1), after: 0 },
    ]);
    expect(FakeWebSocket.all).toHaveLength(2);
    expect(FakeWebSocket.most).toBe(1);
  });

  it('makes a turn id without crypto.randomUUID', async () => {
    const real = Object.getOwnPropertyDescriptor(window.crypto, 'randomUUID');
    Object.defineProperty(window.crypto, 'randomUUID', { value: undefined, configurable: true });
    await openChat();
    await ask('Invented question');
    expect(turnOf(0)).toMatch(UUID);
    delete (window.crypto as any).randomUUID;
    if (real) {
      Object.defineProperty(window.crypto, 'randomUUID', real);
    }
  });

  it('shows the answer an older server gives itself, with its steps polled meanwhile', async () => {
    let answer: (value: any) => void = () => undefined;
    repository.StartChatTurn.mockReturnValue(new Promise(resolve => (answer = resolve)));
    repository.GetChatTurn.mockRejectedValue({ status: 404 });
    repository.GetChatProgress.mockResolvedValue({
      success: true,
      data: {
        active: true,
        steps: [{ id: 1, key: 'invented', label: 'Step 1', status: 'running' }],
      },
    } as any);
    await openChat();
    await ask('Invented question');
    await pass(60_000);
    expect(times('Step 1')).toBe(1);
    answer({
      success: true,
      data: { message: { role: 'assistant', content: 'Whole answer' }, assistant_message_id: 'a9' },
    });
    await pass();
    expect(times('Whole answer')).toBe(1);
    expect(FakeWebSocket.all).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('finds the turn of a POST that never ends', async () => {
    repository.StartChatTurn.mockReturnValue(new Promise(() => undefined));
    await openChat();
    await ask('Invented question');
    await pass(20_000);
    expect(FakeWebSocket.all).toHaveLength(1);
  });

  it('reads an answer that is only stored', async () => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    const turn = server(id);
    turn.accept();
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', 'Large answer'],
    ];
    await turn.emit({
      type: 'done',
      seq: 1,
      stored: true,
      message_id: `a-${id}`,
      user_message_id: `q-${id}`,
    });
    expect(times('Large answer')).toBe(1);
    expect(times('Invented question')).toBe(1);
  });
});

describe('a POST without an answer of the server', () => {
  it.each([undefined, 500, 502, 504])('attaches when the turn runs (%s)', async status => {
    repository.StartChatTurn.mockRejectedValueOnce({ status });
    await openChat();
    await ask('Invented question');
    expect(button(EN.RetryQuestion)).toBeNull();
    const turn = server(turnOf(0));
    turn.accept();
    await turn.done(1, 'Invented answer');
    expect(times('Invented answer')).toBe(1);
    expect(posts()).toHaveLength(1);
  });

  it('shows the answer when the turn is done and no socket works', async () => {
    repository.StartChatTurn.mockImplementationOnce(async ({ turnId }) => {
      stored['thread-1'] = [
        ...FIRST,
        [`q-${turnId}`, 'user', 'Invented question'],
        [`a-${turnId}`, 'assistant', 'Invented answer'],
      ];
      throw lost;
    });
    turnIs('done');
    await openChat();
    await ask('Invented question');
    await server('').drop(1006);
    await pass(500);
    await server('').drop(1006);
    expect(times('Invented answer')).toBe(1);
    expect(posts()).toHaveLength(1);
  });

  it('says that it checks, then offers to send the same turn again', async () => {
    repository.StartChatTurn.mockRejectedValueOnce(lost);
    repository.GetChatTurn.mockRejectedValueOnce(lost);
    await openChat();
    await ask('Invented question');
    expect(page()).toContain(EN.ConnectionChecking);
    expect(button(EN.RetryQuestion)).toBeNull();
    turnIs('unknown');
    await pass(500);
    expect(times(EN.MessageNotStored)).toBe(1);

    await press(EN.RetryQuestion);
    expect(posts()).toHaveLength(2);
    expect(turnOf(1)).toBe(turnOf(0));
    expect(times('Invented question')).toBe(1);
    expect(page()).not.toContain(EN.MessageNotStored);
    const turn = server(turnOf(0));
    turn.accept();
    await turn.done(1, 'Invented answer');
    inOrder('Earlier answer', 'Invented question', 'Invented answer');
  });

  // Review of #732, finding 2: the old answer was shown under a question the server never got.
  it('never takes the answer of the same question asked before', async () => {
    await openChat();
    repository.StartChatTurn.mockRejectedValueOnce(lost);
    turnIs('unknown');
    await ask('Earlier question');
    expect(times('Earlier question')).toBe(2);
    expect(times('Earlier answer')).toBe(1);
    expect(page()).toContain(EN.MessageNotStored);
  });

  // Findings 6 and 9.
  it('offers no "Try again" once the chat went on', async () => {
    await openChat();
    repository.StartChatTurn.mockRejectedValueOnce(lost);
    turnIs('unknown');
    await ask('Invented question');
    await ask('Invented question');
    expect(turnOf(1)).not.toBe(turnOf(0));
    const turn = server(turnOf(1));
    turn.accept();
    await turn.done(1, 'Invented answer');
    expect(times('Invented answer')).toBe(1);
    expect(button(EN.RetryQuestion)).toBeNull();
  });
});

describe('the end of a turn without an answer', () => {
  it.each(['en-US', 'fr', 'de', 'es', 'ar'])(
    'shows an error in %s, and asks anew',
    async locale => {
      setTestLocale(locale);
      const words = chatBoxLocales[locale];
      await openChat();
      await ask('Invented question');
      const turn = server(turnOf(0));
      turn.accept();
      await turn.emit({ type: 'error', seq: 1, status: 500, detail: 'English', retryable: true });
      expect(times(words.ChatErrorService)).toBe(1);
      expect(page()).not.toContain('English');
      // The server said that this turn has ended: it would only say so again.
      await press(words.RetryQuestion);
      expect(turnOf(1)).not.toBe(turnOf(0));
    }
  );

  it.each([
    [429, 'ChatErrorTooMany'],
    [422, 'ChatErrorInvalid'],
  ])('says why the server refused the question (%s)', async (status, key) => {
    repository.StartChatTurn.mockRejectedValueOnce({ status });
    await openChat();
    await ask('Invented question');
    expect(page()).toContain(EN[key]);
    expect(FakeWebSocket.all).toHaveLength(0);
    await press(EN.RetryQuestion);
    expect(turnOf(1)).toBe(turnOf(0));
  });

  it('offers no "Try again" when the server does not know the conversation', async () => {
    repository.StartChatTurn.mockRejectedValueOnce({ status: 404 });
    await openChat();
    await ask('Invented question');
    expect(page()).toContain(EN.ChatErrorConversation);
    expect(button(EN.RetryQuestion)).toBeNull();
  });

  it.each([4403, 4404])('%s: the conversation is not available', async code => {
    await openChat();
    await ask('Invented question');
    repository.GetChatTurn.mockRejectedValue({ status: 404 });
    await server(turnOf(0)).drop(code);
    expect(page()).toContain(EN.ChatErrorConversation);
    expect(button(EN.RetryQuestion)).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('4409: the session of the case has ended', async () => {
    await openChat();
    await ask('Invented question');
    await server(turnOf(0)).drop(4409);
    expect(page()).toContain(EN.ChatErrorCaseEnded);
    expect(button(EN.RetryQuestion)).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('4401 twice: the session has ended', async () => {
    await openChat();
    await ask('Invented question');
    repository.GetChatTurn.mockRejectedValue({ status: 401 });
    await server(turnOf(0)).drop(4401);
    await server(turnOf(0)).drop(4401);
    expect(page()).toContain(EN.ChatErrorSignedOut);
  });

  it('says that the connection is lost while it is, and goes on', async () => {
    await openChat();
    await ask('Invented question');
    let turn = server(turnOf(0));
    turn.accept();
    await turn.step(2, 1, 'done');
    await turn.drop(1012);
    expect(page()).toContain(EN.ConnectionLost);
    expect(times('Step 1')).toBe(1);
    await pass(500);
    turn = server(turnOf(0));
    turn.accept();
    await turn.step(3, 2, 'running');
    expect(page()).not.toContain(EN.ConnectionLost);
    expect(times('Step 1')).toBe(1);
    await turn.done(4, 'Invented answer');
    expect(times('Invented answer')).toBe(1);
  });
});

describe('Stop', () => {
  it('stops the turn, without an error', async () => {
    await openChat();
    expect(button(EN.ChatInputStop)).toBeNull();
    await ask('Invented question');
    const id = turnOf(0);
    const turn = server(id);
    turn.accept();
    await press(EN.ChatInputStop);
    expect(repository.CancelChatTurn).toHaveBeenCalledWith({ threadId: 'thread-1', turnId: id });
    expect(button(EN.ChatInputStop)).toBeNull();
    await turn.emit({ type: 'done', seq: 2, stored: true, cancelled: true, message_id: `a-${id}` });
    expect(times(EN.AnswerStopped)).toBe(1);
    expect(button(EN.RetryQuestion)).toBeNull();
    // Only the earlier answer has thumbs.
    expect(buttons(EN.FeedbackThumbsUp)).toHaveLength(1);
    expect(input().getAttribute('aria-disabled')).toBeNull();
  });

  it('can be pressed again when the request failed', async () => {
    repository.CancelChatTurn.mockRejectedValueOnce(lost);
    await openChat();
    await ask('Invented question');
    await press(EN.ChatInputStop);
    expect(page()).toContain(EN.StopFailed);
    expect(button(EN.ChatInputStop)).toBeTruthy();
  });

  it('opens the question card again when its reply was stopped', async () => {
    stored['thread-1'] = [FIRST[0], CARD];
    await openChat();
    const card = () =>
      document.querySelector('[data-cy="chat-question-card"]')?.getAttribute('data-open');
    await press(EN.QuestionSkip);
    expect(posts()[0].metadata?.question_answer).toEqual({ question_id: 'card-1', skipped: true });
    expect(card()).not.toBe('true');
    const turn = server(turnOf(0));
    turn.accept();
    await press(EN.ChatInputStop);
    await turn.emit({ type: 'done', seq: 1, stored: true, cancelled: true });
    expect(card()).toBe('true');
  });

  it('does not take a cut by the server for a stop', async () => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', 'This answer was interrupted before it finished. Ask again.'],
    ];
    const turn = server(id);
    turn.accept();
    await turn.emit({ type: 'done', seq: 1, stored: true, cancelled: true, message_id: `a-${id}` });
    expect(page()).toContain(EN.AnswerNotReceived);
    expect(page()).not.toContain(EN.AnswerStopped);
  });
});

describe('another question of the conversation is being answered', () => {
  const refuse = (runningTurnId?: string) =>
    repository.StartChatTurn.mockRejectedValueOnce({
      status: 409,
      errorCode: 'chat_turn_in_progress',
      code: 'turn_running',
      runningTurnId,
    });
  const other: Stored[] = [
    ['q5', 'user', 'Question of the other tab'],
    ['a5', 'assistant', 'Answer to the other tab'],
  ];

  it('follows its turn, then shows it in its real place', async () => {
    refuse(OTHER_TURN);
    await openChat();
    await ask('Invented question');
    expect(page()).toContain(EN.OtherQuestionRunning);
    expect(button(EN.RetryQuestion)).toBeNull();
    // It is not this tab's question to stop.
    expect(button(EN.ChatInputStop)).toBeNull();
    const turn = server(OTHER_TURN);
    turn.accept();
    expect(FakeWebSocket.last.sent[1].turn_id).toBe(OTHER_TURN);
    await turn.step(2, 1, 'running');
    expect(times('Step 1')).toBe(1);

    stored['thread-1'] = [...FIRST, ...other];
    await turn.done(3, 'Answer to the other tab');
    inOrder(
      'Earlier answer',
      'Question of the other tab',
      'Answer to the other tab',
      'Invented question',
      EN.MessageNotSentBusy
    );
    expect(times('Answer to the other tab')).toBe(1);

    await press(EN.RetryQuestion);
    expect(turnOf(1)).toBe(turnOf(0));
    expect(times('Invented question')).toBe(1);
  });

  it('polls the conversation when that turn has no id', async () => {
    refuse();
    repository.GetChatProgress.mockResolvedValue({
      success: true,
      data: { active: true, status: 'running', steps: [] },
    } as any);
    await openChat();
    await ask('Invented question');
    await pass(30_000);
    expect(page()).toContain(EN.OtherQuestionRunning);
    expect(FakeWebSocket.all).toHaveLength(0);
    repository.GetChatProgress.mockResolvedValue({
      success: true,
      data: { active: false, status: 'done', steps: [] },
    } as any);
    stored['thread-1'] = [...FIRST, other[0]];
    await pass(3000);
    expect(page()).toContain(EN.OtherQuestionRunning);
    stored['thread-1'] = [...FIRST, ...other];
    await pass(3000);
    inOrder('Answer to the other tab', 'Invented question', EN.MessageNotSentBusy);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('shows the question card the server waits on', async () => {
    repository.StartChatTurn.mockRejectedValueOnce({
      status: 409,
      errorCode: 'chat_turn_in_progress',
      code: 'question_pending',
    });
    await openChat();
    stored['thread-1'] = [FIRST[0], CARD];
    await ask('Invented question');
    expect(page()).toContain(EN.QuestionWaiting);
    expect(page()).toContain('Why?');
  });
});

describe('two tabs on one conversation', () => {
  it('shows in each tab the answer of its own question only', async () => {
    const tab = await openChat();
    await ask('Same question');
    const first = { id: turnOf(0), socket: FakeWebSocket.last };
    act(() => first.socket.accept());
    // The other tab asked and got its answer to the same words in the meantime.
    stored['thread-1'] = [
      ...FIRST,
      ['q5', 'user', 'Same question'],
      ['a5', 'assistant', 'Answer to the other tab'],
    ];
    await server(OTHER_TURN, first.socket).done(1, 'Answer to the other tab');
    expect(page()).not.toContain('Answer to the other tab');
    await server(first.id, first.socket).done(1, 'Answer to this tab');
    expect(times('Answer to this tab')).toBe(1);
    expect(page()).not.toContain('Answer to the other tab');
    tab.unmount();
  });
});

describe('leaving and coming back', () => {
  const askThenStore = async () => {
    await ask('Invented question');
    const id = turnOf(0);
    stored['thread-1'] = [...FIRST, [`q-${id}`, 'user', 'Invented question']];
    return id;
  };

  it('goes on after a reload, with every step', async () => {
    const view = await openChat();
    const id = await askThenStore();
    const kept = JSON.stringify({ ...window.sessionStorage });
    expect(kept).toContain(id);
    expect(kept).not.toContain('Invented');
    view.unmount();
    expect(FakeWebSocket.open).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);

    await openChat();
    expect(posts()).toHaveLength(1);
    const turn = server(id);
    turn.accept();
    expect(FakeWebSocket.last.sent[1]).toEqual({ type: 'resume', turn_id: id, after: 0 });
    await turn.step(2, 1, 'running');
    expect(times('Step 1')).toBe(1);
    expect(button(EN.ChatInputStop)).toBeTruthy();
    await turn.done(3, 'Invented answer');
    inOrder('Earlier answer', 'Invented question', 'Invented answer');
    expect(times('Invented answer')).toBe(1);
    expect(input().getAttribute('aria-disabled')).toBeNull();
    expect(window.sessionStorage).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('shows the stored answer once when the turn ended meanwhile', async () => {
    const view = await openChat();
    const id = await askThenStore();
    view.unmount();
    stored['thread-1'].push([`a-${id}`, 'assistant', 'Invented answer']);
    await openChat();
    expect(times('Invented answer')).toBe(1);
    expect(window.sessionStorage).toHaveLength(0);
    expect(FakeWebSocket.all).toHaveLength(1);
  });

  it('finds a question that was on its way at the reload', async () => {
    repository.StartChatTurn.mockReturnValue(new Promise(() => undefined));
    const view = await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    view.unmount();
    repository.GetChatTurn.mockResolvedValueOnce(state(id, 'unknown'));
    await openChat();
    stored['thread-1'] = [...FIRST, [`q-${id}`, 'user', 'Invented question']];
    await pass(1000);
    expect(times('Invented question')).toBe(1);
    const turn = server(id);
    turn.accept();
    await turn.done(1, 'Invented answer');
    inOrder('Invented question', 'Invented answer');
  });

  it('says so when the server never got it', async () => {
    repository.StartChatTurn.mockReturnValue(new Promise(() => undefined));
    const view = await openChat();
    await ask('Invented question');
    view.unmount();
    turnIs('unknown');
    await openChat();
    await pass(4000);
    expect(times(EN.MessageNotStored)).toBe(1);
    expect(button(EN.RetryQuestion)).toBeNull(); // its text is not kept
    expect(window.sessionStorage).toHaveLength(0);
  });

  it('opens another chat while the turn runs, and finds it on coming back', async () => {
    await openChat();
    const id = await askThenStore();
    act(() => FakeWebSocket.last.accept());
    await press(EN.HistoryButton);
    await act(async () => {
      fireEvent.click(screen.getByText('Second chat'));
    });
    await pass();
    expect(page()).toContain('Other chat');
    expect(page()).not.toContain('Invented question');
    expect(FakeWebSocket.open).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
    expect(repository.CancelChatTurn).not.toHaveBeenCalled();
    expect(input().getAttribute('aria-disabled')).toBeNull();

    await press(EN.HistoryButton);
    await act(async () => {
      fireEvent.click(screen.getByText('First chat'));
    });
    await pass();
    const turn = server(id);
    turn.accept();
    await turn.done(1, 'Invented answer');
    inOrder('Earlier answer', 'Invented question', 'Invented answer');
  });

  it('starts a new chat while the turn runs', async () => {
    await openChat();
    const id = await askThenStore();
    const { last } = FakeWebSocket;
    act(() => last.accept());
    await press(EN.NewChat);
    expect(FakeWebSocket.open).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
    await server(id, last).done(1, 'Invented answer');
    expect(page()).not.toContain('Invented answer');
    expect(repository.CancelChatTurn).not.toHaveBeenCalled();
    await ask('Question in the new chat');
    expect(posts()[1].threadId).toBe('new');
  });
});

describe('with the switch off', () => {
  it('sends the question as before, without a turn', async () => {
    delete (window as any).config;
    repository.CreateMessage.mockResolvedValueOnce({
      success: true,
      data: { message: { role: 'assistant', content: 'Whole answer' }, assistant_message_id: 'a9' },
    } as any);
    await openChat();
    await ask('Invented question');
    expect(repository.CreateMessage.mock.calls[0][0]).toEqual({
      threadId: 'thread-1',
      message: 'Invented question',
      metadata: expect.any(Object),
    });
    expect(times('Whole answer')).toBe(1);
    expect(repository.StartChatTurn).not.toHaveBeenCalled();
    expect(repository.GetChatTurn).not.toHaveBeenCalled();
    expect(FakeWebSocket.all).toHaveLength(0);
    expect(window.sessionStorage).toHaveLength(0);
    expect(button(EN.ChatInputStop)).toBeNull();
  });
});
