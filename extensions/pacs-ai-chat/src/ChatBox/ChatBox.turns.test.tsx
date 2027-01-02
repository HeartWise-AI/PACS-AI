import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import { clearAuthenticatedSession } from '@pacs-ai/extension-core/src/utils/authenticatedSession';
import ChatBox from './ChatBox';
import { chatBoxLocales, setTestLocale } from './testUtils/chatBoxTranslation';
import { FakeWebSocket, installFakeWebSocket } from './testUtils/fakeWebSocket';
import type { Message } from './types';
import { forgetTurns } from './utils/turnSubject';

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

type Stored = [id: string, role: 'user' | 'assistant', content: string, more?: object];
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
  forgetTurns();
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
          messages: (stored[threadId] ?? []).map(([message_id, role, content, more]) => ({
            message_id,
            role,
            content,
            created_at: '2026-12-20T10:00:00',
            ...more,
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

  it('shows the answer when the turn is done', async () => {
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
    expect(times('Invented answer')).toBe(1);
    expect(posts()).toHaveLength(1);
    expect(FakeWebSocket.all).toHaveLength(0);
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

  it('4401, then 401 for the state: the session has ended, and no second socket opens', async () => {
    await openChat();
    await ask('Invented question');
    repository.GetChatTurn.mockRejectedValue({ status: 401 });
    const sockets = FakeWebSocket.all.length;
    await server(turnOf(0)).drop(4401);
    await pass(20_000);
    expect(FakeWebSocket.all).toHaveLength(sockets);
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

// The review of #739.
describe('one turn, one owner', () => {
  const deferred = <T,>() => {
    let resolve: (value: T) => void = () => undefined;
    let reject: (reason: unknown) => void = () => undefined;
    const promise = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  };
  const pick = async (title: string) => {
    await press(EN.HistoryButton);
    await act(async () => {
      fireEvent.click(screen.getByText(title));
    });
    await pass();
  };
  const onlyTheOtherChat = () => {
    expect(page()).toContain('Other chat');
    expect(page()).not.toMatch(/Invented|Earlier/);
    expect(FakeWebSocket.open).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
    expect(input().getAttribute('aria-disabled')).toBeNull();
  };

  // 1. The other chat is read and the request of this one ends in the same instant.
  it.each([
    ['the POST is refused, after the other chat is read', 'refuse', false],
    ['the POST is refused, before the other chat is read', 'refuse', true],
    ['the POST is answered', 'accept', false],
    ['the answer comes from an older server', 'answer', false],
    ['the POST is lost', 'lose', false],
  ])('opens another chat as %s', async (_, what, first) => {
    const post = deferred<any>();
    repository.StartChatTurn.mockReturnValue(post.promise);
    await openChat();
    await ask('Invented question');
    const history = deferred<any>();
    const read = repository.GetChatThreadHistory.getMockImplementation()!;
    const other = await read({ threadId: 'thread-2' });
    repository.GetChatThreadHistory.mockReturnValueOnce(history.promise);
    await pick('Second chat');
    const end = () =>
      ({
        refuse: () => post.reject({ status: 422 }),
        lose: () => post.reject(lost),
        accept: () => post.resolve(state(turnOf(0), 'running')),
        answer: () =>
          post.resolve({
            success: true,
            data: { message: { role: 'assistant', content: 'Invented answer' } },
          }),
      })[what as 'refuse']();
    await act(async () => {
      if (first) {
        end();
      }
      history.resolve(other);
      if (!first) {
        end();
      }
      // Whatever step of the opening the end falls on.
      await jest.advanceTimersByTimeAsync(0);
    });
    await pass(60_000);
    onlyTheOtherChat();
  });

  // Every step of the opening of the other chat, one microtask apart, in both orders.
  it.each(
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].flatMap(n => [
      ['the refusal', n, false],
      ['the other chat', n, true],
    ]) as [string, number, boolean][]
  )('is not mixed up when %s comes %s steps earlier', async (_, n, chatFirst) => {
    const post = deferred<any>();
    repository.StartChatTurn.mockReturnValue(post.promise);
    await openChat();
    await ask('Invented question');
    const history = deferred<any>();
    const other = await repository.GetChatThreadHistory.getMockImplementation()!({
      threadId: 'thread-2',
    });
    repository.GetChatThreadHistory.mockReturnValueOnce(history.promise);
    await pick('Second chat');
    const events = [() => history.resolve(other), () => post.reject({ status: 422 })];
    await act(async () => {
      (chatFirst ? events : events.reverse())[0]();
      for (let i = 0; i < n; i++) {
        await Promise.resolve();
      }
      events[1]();
    });
    await pass(60_000);
    onlyTheOtherChat();
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])(
    'does not send a refused question again from another chat (%s steps)',
    async n => {
      // Refused although nothing runs and no card is open: it is sent once more.
      repository.StartChatTurn.mockRejectedValueOnce({
        status: 409,
        errorCode: 'chat_turn_in_progress',
        code: 'question_pending',
      });
      repository.StartChatTurn.mockReturnValue(new Promise(() => undefined));
      await openChat();
      stored['thread-1'] = [FIRST[0], CARD, ['r', 'user', 'Skipped'], ['a', 'assistant', 'Said']];
      const read = repository.GetChatThreadHistory.getMockImplementation()!;
      const [mine, others] = [
        await read({ threadId: 'thread-1' }),
        await read({ threadId: 'thread-2' }),
      ];
      const [explained, history] = [deferred<any>(), deferred<any>()];
      repository.GetChatThreadHistory.mockReturnValueOnce(explained.promise);
      repository.GetChatThreadHistory.mockReturnValueOnce(history.promise);
      await ask('Invented question');
      await pick('Second chat');
      await act(async () => {
        explained.resolve(mine);
        for (let i = 0; i < n; i++) {
          await Promise.resolve();
        }
        history.resolve(others);
      });
      await pass(60_000);
      onlyTheOtherChat();
    }
  );

  it('opens another chat while the state of the turn is asked', async () => {
    repository.StartChatTurn.mockRejectedValueOnce(lost);
    const get = deferred<any>();
    repository.GetChatTurn.mockReturnValue(get.promise);
    await openChat();
    await ask('Invented question');
    await pick('Second chat');
    get.resolve(state(turnOf(0), 'done'));
    await pass(60_000);
    onlyTheOtherChat();
  });

  it('opens another chat while the socket opens', async () => {
    await openChat();
    await ask('Invented question');
    const { last } = FakeWebSocket;
    await pick('Second chat');
    act(() => last.accept());
    await server(turnOf(0), last).done(1, 'Invented answer');
    await server(turnOf(0), last).drop(1006);
    await pass(60_000);
    onlyTheOtherChat();
  });

  it('opens another chat while the turn is polled', async () => {
    await openChat();
    await ask('Invented question');
    await server(turnOf(0)).drop(1000);
    const get = deferred<any>();
    repository.GetChatTurn.mockReturnValue(get.promise);
    await pass(3000);
    await pick('Second chat');
    get.resolve(state(turnOf(0), 'done'));
    await pass(60_000);
    onlyTheOtherChat();
  });

  it('sends nothing for a card reply whose chat was left', async () => {
    stored['thread-1'] = [FIRST[0], CARD];
    await openChat();
    const read = repository.GetChatThreadHistory.getMockImplementation()!;
    const [before, other] = [deferred<any>(), deferred<any>()];
    repository.GetChatThreadHistory.mockReturnValueOnce(before.promise);
    await press(EN.QuestionSkip);
    repository.GetChatThreadHistory.mockReturnValueOnce(other.promise);
    await pick('Second chat');
    const [first, second] = [
      await read({ threadId: 'thread-1' }),
      await read({ threadId: 'thread-2' }),
    ];
    await act(async () => {
      other.resolve(second);
      before.resolve(first);
    });
    await pass(60_000);
    expect(repository.StartChatTurn).not.toHaveBeenCalled();
    onlyTheOtherChat();
  });

  // 2
  it('shows a stored answer although every socket closes with 1012', async () => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', 'Invented answer'],
    ];
    turnIs('done');
    await server(id).drop(1012);
    await pass(1000);
    expect(times('Invented answer')).toBe(1);
    expect(FakeWebSocket.all).toHaveLength(1);
  });

  it('ends the wait 9 minutes after the question, whatever answers', async () => {
    await openChat();
    await ask('Invented question');
    for (let i = 0; i < 600; i++) {
      if (FakeWebSocket.open.length) {
        await server(turnOf(0)).drop(1012);
      }
      await pass(1000);
    }
    expect(page()).toContain(EN.AnswerUnknown);
    expect(jest.getTimerCount()).toBe(0);
    await press(EN.RetryQuestion);
    expect(turnOf(1)).toBe(turnOf(0));
  });

  // 3
  it('4403: a request finds the new policies to accept, and the turn is kept', async () => {
    await openChat();
    await ask('Invented question');
    repository.GetChatTurn.mockRejectedValue({
      status: 403,
      errorCode: 'POLICY_ACCEPTANCE_REQUIRED',
    });
    await server(turnOf(0)).drop(4403);
    expect(repository.GetChatTurn).toHaveBeenCalledTimes(1);
    expect(page()).not.toContain(EN.ChatErrorConversation);
    expect(JSON.stringify({ ...window.sessionStorage })).toContain(turnOf(0));
  });

  // 4
  it('4429 twice: asks for the state instead of more sockets', async () => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', 'Invented answer'],
    ];
    await server(id).drop(4429);
    await pass(500);
    await server(id).drop(4429);
    await pass(1000);
    turnIs('done');
    await pass(3000);
    expect(times('Invented answer')).toBe(1);
    expect(FakeWebSocket.all).toHaveLength(2);
  });

  describe('found again after a reload', () => {
    const reload = async (before: Stored[] = FIRST, questionStored = true) => {
      stored['thread-1'] = before;
      const view = await openChat();
      await ask('Invented question');
      const id = turnOf(0);
      if (questionStored) {
        stored['thread-1'] = [...before, [`q-${id}`, 'user', 'Invented question']];
      }
      view.unmount();
      return id;
    };
    const thinking = () => page().includes(EN.Thinking);

    // 5A
    it.each([
      ['the case has ended', { status: 409 }, 'ChatErrorCaseEnded'],
      ['it is refused', { status: 403 }, 'ChatErrorConversation'],
      ['the session has ended', { status: 401 }, 'ChatErrorSignedOut'],
      ['the server has no turns', { status: 404 }, 'AnswerUnknown'],
    ])('says once that %s, and waits no more', async (_, failure, key) => {
      await reload();
      repository.GetChatTurn.mockRejectedValue(failure);
      await openChat();
      await pass(5000);
      inOrder('Invented question', EN[key]);
      expect(times(EN[key])).toBe(1);
      expect(thinking()).toBe(false);
      expect(repository.GetChatProgress).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });

    // 5B
    it('keeps the answer of the socket when the question was read too early', async () => {
      const id = await reload(FIRST, false);
      await openChat();
      act(() => FakeWebSocket.last.accept());
      stored['thread-1'] = [...FIRST, [`q-${id}`, 'user', 'Invented question']];
      await server(id).done(1, 'Invented answer');
      await pass(10_000);
      expect(times('Invented answer')).toBe(1);
      expect(times('Invented question')).toBe(1);
      inOrder('Earlier answer', 'Invented question', 'Invented answer');
    });

    it('keeps the answer when the first reading of the chat failed', async () => {
      const id = await reload(FIRST, false);
      const read = repository.GetChatThreadHistory.getMockImplementation()!;
      let reads = 0;
      repository.GetChatThreadHistory.mockImplementation(async request => {
        reads += 1;
        if (reads === 2) {
          throw { status: 502 };
        }
        return read(request);
      });
      await openChat();
      stored['thread-1'] = [...FIRST, [`q-${id}`, 'user', 'Invented question']];
      act(() => FakeWebSocket.last.accept());
      await server(id).done(1, 'Invented answer');
      await pass(10_000);
      expect(times('Invented answer')).toBe(1);
      inOrder('Earlier answer', 'Invented question', 'Invented answer');
    });

    // 5C
    it('does not put its steps under an older question without an answer', async () => {
      await reload([...FIRST, ['q1', 'user', 'Older question']], false);
      repository.GetChatTurn.mockReturnValue(new Promise(() => undefined));
      await openChat();
      expect(page()).toContain('Older question');
      expect(thinking()).toBe(false);
    });
  });

  // 6
  it('offers "Try again" once the card that held the question up is answered', async () => {
    repository.StartChatTurn.mockRejectedValueOnce({
      status: 409,
      errorCode: 'chat_turn_in_progress',
      code: 'question_pending',
    });
    await openChat();
    stored['thread-1'] = [FIRST[0], CARD];
    await ask('Invented question');
    expect(button(EN.RetryQuestion)).toBeNull();
    await press(EN.QuestionSkip);
    act(() => FakeWebSocket.last.accept());
    await server(turnOf(1)).done(1, 'Answer to the skip');
    expect(button(EN.RetryQuestion)).toBeTruthy();
    await press(EN.RetryQuestion);
    expect(posts()[2].message).toBe('Invented question');
  });

  // 7
  it.each([
    [4409, { status: 409 }, 'ChatErrorCaseEnded'],
    [4403, { status: 403 }, 'ChatErrorConversation'],
    [4401, { status: 401 }, 'ChatErrorSignedOut'],
  ])('%s while another question is answered: says it at once', async (code, failure, key) => {
    repository.StartChatTurn.mockRejectedValueOnce({
      status: 409,
      errorCode: 'chat_turn_in_progress',
      code: 'turn_running',
      runningTurnId: OTHER_TURN,
    });
    await openChat();
    await ask('Invented question');
    repository.GetChatTurn.mockRejectedValue(failure);
    repository.GetChatProgress.mockRejectedValue(failure);
    repository.GetChatThreadHistory.mockRejectedValue(failure);
    await server(OTHER_TURN).drop(code);
    await pass(1000);
    expect(page()).toContain(EN[key]);
    expect(page()).not.toContain(EN.MessageNotSentBusy);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does not wait 9 minutes for another question nobody can tell about', async () => {
    repository.StartChatTurn.mockRejectedValueOnce({
      status: 409,
      errorCode: 'chat_turn_in_progress',
      code: 'turn_running',
    });
    repository.GetChatProgress.mockRejectedValue({ status: 503 });
    await openChat();
    stored['thread-1'] = [...FIRST, ['q5', 'user', 'Question of the other tab']];
    await ask('Invented question');
    await pass(30_000);
    expect(page()).toContain(EN.MessageNotSentBusy);
  });

  // 8
  it.each([
    ['nothing', []],
    ['the cut', [['cut', 'assistant', 'This answer was interrupted before it finished.']]],
  ] as [string, Stored[]][])('stops a polled turn that stored %s', async (_, end) => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    await server(id).drop(1000);
    stored['thread-1'] = [...FIRST, [`q-${id}`, 'user', 'Invented question'], ...end];
    turnIs('done');
    await press(EN.ChatInputStop);
    await pass(3000);
    expect(page()).toContain(EN.AnswerStopped);
    expect(button(EN.RetryQuestion)).toBeNull();
    expect(window.sessionStorage).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('shows the answer that was complete before Stop', async () => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    await server(id).drop(1000);
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', 'Invented answer'],
    ];
    turnIs('done');
    await press(EN.ChatInputStop);
    await pass(3000);
    expect(times('Invented answer')).toBe(1);
    expect(page()).not.toContain(EN.AnswerStopped);
  });

  it('takes a reply on the card whose first reply was stopped', async () => {
    stored['thread-1'] = [FIRST[0], CARD];
    await openChat();
    await press(EN.QuestionSkip);
    const id = turnOf(0);
    const turn = server(id);
    turn.accept();
    stored['thread-1'] = [FIRST[0], CARD, [`q-${id}`, 'user', 'Skipped']];
    await press(EN.ChatInputStop);
    await turn.emit({ type: 'done', seq: 1, stored: true, cancelled: true });
    await press(EN.QuestionSkip);
    expect(posts()).toHaveLength(2);
    expect(page()).not.toContain(EN.AnswerStillWriting);
  });

  // 9
  it('forgets the turns of a session that ends', async () => {
    await openChat();
    await ask('Invented question');
    expect(window.sessionStorage).toHaveLength(1);
    act(() => clearAuthenticatedSession());
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain('pacsAiChat');
  });

  // 10
  it('says that the case has ended when the question is refused for it', async () => {
    repository.StartChatTurn.mockRejectedValueOnce({ status: 409 });
    await openChat();
    await ask('Invented question');
    expect(page()).toContain(EN.ChatErrorCaseEnded);
    expect(button(EN.RetryQuestion)).toBeNull();
  });

  // 11
  it('4404: a failed look is not an answer', async () => {
    await openChat();
    await ask('Invented question');
    repository.GetChatTurn.mockRejectedValueOnce({ status: 502 });
    await server(turnOf(0)).drop(4404);
    expect(page()).not.toContain(EN.ChatErrorConversation);
    await pass(1000);
    const turn = server(turnOf(0));
    turn.accept();
    await turn.done(1, 'Invented answer');
    expect(times('Invented answer')).toBe(1);
  });

  // 12
  it('sends one question for a double click', async () => {
    stored['thread-1'] = [FIRST[0], CARD];
    await openChat();
    const skip = button(EN.QuestionSkip);
    await act(async () => {
      fireEvent.click(skip);
      fireEvent.click(skip);
    });
    await pass();
    expect(posts()).toHaveLength(1);
  });

  it('sends one question for a double click on "Try again"', async () => {
    await openChat();
    await ask('Invented question');
    const turn = server(turnOf(0));
    turn.accept();
    await turn.emit({ type: 'error', seq: 1, status: 500, detail: 'Invented', retryable: true });
    const again = button(EN.RetryQuestion);
    await act(async () => {
      fireEvent.click(again);
      fireEvent.click(again);
    });
    await pass();
    expect(posts()).toHaveLength(2);
  });

  it('shows in two tabs each answer once, in the order of the server', async () => {
    const first = render(<Host />);
    await pass();
    const within = (view: { container: HTMLElement }) => ({
      ask: async (value: string) => {
        const field = view.container.querySelector('[data-cy="chat-input"]') as HTMLElement;
        fireEvent.change(field, { target: { value } });
        await act(async () => {
          fireEvent.keyDown(field, { key: 'Enter' });
        });
        await pass();
      },
      count: (text: string) => (view.container.textContent as string).split(text).length - 1,
      at: (text: string) => (view.container.textContent as string).indexOf(text),
    });
    const one = within(first);
    await one.ask('Same question');
    const id = turnOf(0);
    const socketOne = FakeWebSocket.last;
    act(() => socketOne.accept());

    window.sessionStorage.clear(); // each tab has its own
    const two = within(render(<Host />));
    await pass();
    repository.StartChatTurn.mockRejectedValueOnce({
      status: 409,
      errorCode: 'chat_turn_in_progress',
      code: 'turn_running',
      runningTurnId: id,
    });
    await two.ask('Same question');
    const socketTwo = FakeWebSocket.last;
    expect(socketTwo).not.toBe(socketOne);
    act(() => socketTwo.accept());
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Same question'],
      [`a-${id}`, 'assistant', 'Invented answer'],
    ];
    await server(id, socketOne).done(1, 'Invented answer');
    await server(id, socketTwo).done(1, 'Invented answer');
    expect(one.count('Invented answer')).toBe(1);
    expect(one.count('Same question')).toBe(1);
    expect(two.count('Invented answer')).toBe(1);
    expect(two.count('Same question')).toBe(2);
    expect(two.at('Invented answer')).toBeLessThan(two.at(EN.MessageNotSentBusy));
  });
});

// The second review of #739.
describe('ends that are said as they are', () => {
  const cut = { type: 'done', seq: 1, stored: true, cancelled: true };
  const reload = async (before: Stored[]) => {
    stored['thread-1'] = before;
    const view = await openChat();
    await ask('Invented question');
    view.unmount();
    // The page went before the server said which question it stored.
    const id = turnOf(0);
    window.sessionStorage.setItem('pacsAiChat.turn.thread-1', JSON.stringify({ turnId: id }));
    return id;
  };
  const OLDER: Stored = ['q-old', 'user', 'Older question'];
  const announced = () => document.querySelector('[data-cy="chat-announcement"]')?.textContent;

  // 1
  it.each([
    ['the event', true],
    ['the state of the turn', false],
  ])('says at once that a turn was stopped elsewhere, by %s', async (_, bySocket) => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    stored['thread-1'] = [...FIRST, [`q-${id}`, 'user', 'Invented question']];
    act(() => FakeWebSocket.last.accept());
    if (bySocket) {
      await server(id).emit({ ...cut, message_id: `a-${id}`, user_message_id: `q-${id}` });
    } else {
      const { data } = state(id, 'done');
      repository.GetChatTurn.mockResolvedValue({
        success: true,
        data: { ...data, cancelled: true },
      } as any);
      await server(id).drop(1000);
    }
    expect(times(EN.AnswerStopped)).toBe(1);
    expect(page()).not.toContain(EN.AnswerNotReceived);
    expect(button(EN.RetryQuestion)).toBeNull();
    expect(buttons(EN.FeedbackThumbsUp)).toHaveLength(1); // the earlier answer
    expect(window.sessionStorage).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
    await ask('Next question');
    expect(turnOf(1)).not.toBe(id);
  });

  it('does not take the text of a stopped turn for an answer', async () => {
    await openChat();
    await ask('Invented question');
    act(() => FakeWebSocket.last.accept());
    await server(turnOf(0)).emit({
      ...cut,
      response: { message: { role: 'assistant', content: 'Answer stopped by the user.' } },
    });
    expect(times(EN.AnswerStopped)).toBe(1);
    expect(page()).not.toContain('by the user');
    expect(buttons(EN.FeedbackThumbsUp)).toHaveLength(1);
  });

  it('does not say that the user stopped a turn when the chat cannot be read', async () => {
    await openChat();
    await ask('Invented question');
    repository.GetChatThreadHistory.mockRejectedValue({ status: 502 });
    act(() => FakeWebSocket.last.accept());
    await server(turnOf(0)).emit(cut);
    await pass(10_000);
    expect(page()).not.toContain(EN.AnswerStopped);
    expect(page()).toContain(EN.AnswerNotReceived);
    expect(button(EN.RetryQuestion)).toBeTruthy();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('reads the chat again to know whether the server restarted', async () => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', 'Answer stopped by the user.', { turn_status: 'cancelled' }],
    ];
    repository.GetChatThreadHistory.mockRejectedValueOnce({ status: 502 });
    act(() => FakeWebSocket.last.accept());
    await server(id).emit({ ...cut, message_id: `a-${id}`, user_message_id: `q-${id}` });
    await pass(1000);
    expect(times(EN.AnswerStopped)).toBe(1);
  });

  it('opens the card again when its reply was cut elsewhere, and takes a reply', async () => {
    stored['thread-1'] = [FIRST[0], CARD];
    await openChat();
    await press(EN.QuestionSkip);
    const id = turnOf(0);
    stored['thread-1'] = [FIRST[0], CARD, [`q-${id}`, 'user', 'Skipped']];
    act(() => FakeWebSocket.last.accept());
    await server(id).emit({ ...cut, message_id: `a-${id}`, user_message_id: `q-${id}` });
    await press(EN.QuestionSkip);
    expect(posts()).toHaveLength(2);
  });

  it('does not ask for ever about a turn that is done and stored no answer', async () => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    stored['thread-1'] = [...FIRST, [`q-${id}`, 'user', 'Invented question']];
    turnIs('done');
    await server(id).drop(1000);
    await pass(10_000);
    expect(page()).toContain(EN.AnswerNotReceived);
    expect(window.sessionStorage).toHaveLength(0);
    await press(EN.RetryQuestion);
    expect(turnOf(1)).not.toBe(id);
  });

  // 2A
  it('never shows an answer under an older question', async () => {
    const id = await reload([...FIRST, OLDER]);
    await openChat();
    const read = repository.GetChatThreadHistory.getMockImplementation()!;
    repository.GetChatThreadHistory.mockRejectedValue({ status: 502 });
    act(() => FakeWebSocket.last.accept());
    await server(id).done(1, 'Invented answer');
    await pass(20_000);
    expect(page()).toContain('Older question');
    expect(page()).not.toContain('Invented answer');
    expect(page()).toContain(EN.AnswerUnknown);
    expect(jest.getTimerCount()).toBe(0);

    // The turn is not forgotten: opened again, the chat has it.
    repository.GetChatThreadHistory.mockImplementation(read);
    stored['thread-1'] = [
      ...FIRST,
      OLDER,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', 'Invented answer'],
    ];
    cleanup();
    await openChat();
    turnIs('done');
    act(() => FakeWebSocket.last.accept());
    await server(id).done(1, 'Invented answer');
    await pass(20_000);
    inOrder('Older question', 'Invented question', 'Invented answer');
    expect(times('Invented answer')).toBe(1);
  });

  it('shows the stored chat when only a later reading has the answer', async () => {
    const id = await reload([...FIRST, OLDER]);
    await openChat();
    act(() => FakeWebSocket.last.accept());
    await server(id).done(1, 'Invented answer');
    await pass(500);
    expect(page()).not.toContain('Invented answer');
    stored['thread-1'] = [
      ...FIRST,
      OLDER,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', 'Invented answer'],
    ];
    await pass(1000);
    inOrder('Older question', 'Invented question', 'Invented answer');
    expect(times('Invented answer')).toBe(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  // 2B
  it('finds its question although its id comes late', async () => {
    const id = await reload(FIRST);
    stored['thread-1'] = [...FIRST, OLDER, [`q-${id}`, 'user', 'Invented question']];
    repository.GetChatTurn.mockResolvedValue({
      success: true,
      data: { turn_id: id, status: 'running' },
    } as any);
    await openChat();
    repository.GetChatThreadHistory.mockRejectedValue({ status: 502 });
    const turn = server(id);
    turn.accept();
    await turn.emit({ type: 'accepted', seq: 1, user_message_id: `q-${id}` });
    await turn.step(2, 1, 'running');
    expect(times('Step 1')).toBe(1);
    await turn.done(3, 'Invented answer');
    inOrder('Older question', 'Invented question', 'Invented answer');
  });

  // 2C
  it('shows an answer that is already in the chat once, by the id of the event', async () => {
    const id = await reload(FIRST);
    await openChat();
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', 'Invented answer'],
    ];
    act(() => FakeWebSocket.last.accept());
    await server(id).emit({
      type: 'done',
      seq: 1,
      message_id: `a-${id}`,
      response: { status: 'success', message: { role: 'assistant', content: 'Invented answer' } },
    });
    await pass(20_000);
    expect(times('Invented answer')).toBe(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  // 3
  it('reads nothing for a chat that was left', async () => {
    const id = await reload(FIRST);
    const view = await openChat();
    act(() => FakeWebSocket.last.accept());
    const { length } = repository.GetChatThreadHistory.mock.calls;
    act(() => {
      FakeWebSocket.last.event({
        type: 'done',
        seq: 1,
        turn_id: id,
        response: { message: { role: 'assistant', content: 'Invented answer' } },
      });
      view.unmount();
    });
    await pass();
    expect(repository.GetChatThreadHistory).toHaveBeenCalledTimes(length);
    expect(jest.getTimerCount()).toBe(0);
  });

  // 4
  it('keeps a turn whose stored answer was still being read when its chat was left', async () => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    stored['thread-1'] = [...FIRST, [`q-${id}`, 'user', 'Invented question']];
    turnIs('done');
    await server(id).drop(1000);
    await pass(500);
    await press(EN.HistoryButton);
    await act(async () => {
      fireEvent.click(screen.getByText('Second chat'));
    });
    await pass(20_000);
    expect(JSON.stringify({ ...window.sessionStorage })).toContain(id);
  });

  // 5
  it.each([
    ['why it was refused', 'progress'],
    ['the chat it was refused in', 'chat'],
    ['why it was refused again', 'second'],
    ['whether the card has a reply', 'card'],
  ])('does not wait for ever to read %s', async (_, what) => {
    const never = () => new Promise<any>(() => undefined);
    const refusal = {
      status: 409,
      errorCode: 'chat_turn_in_progress',
      // With its reason, a refusal is not tried again.
      ...(what === 'second' ? {} : { code: 'question_pending' }),
    };
    if (what === 'card') {
      stored['thread-1'] = [FIRST[0], CARD];
    }
    await openChat();
    if (what === 'card') {
      repository.GetChatThreadHistory.mockImplementation(never);
      await press(EN.QuestionSkip);
      expect(posts()).toHaveLength(0);
      await pass(15_000);
      expect(posts()).toHaveLength(1);
      return;
    }
    repository.StartChatTurn.mockRejectedValue(refusal);
    if (what === 'progress') {
      repository.GetChatProgress.mockImplementation(never);
    } else if (what === 'chat') {
      repository.GetChatThreadHistory.mockImplementation(never);
    } else {
      stored['thread-1'] = [FIRST[0], CARD, ['r', 'user', 'Skipped'], ['a', 'assistant', 'Said']];
      const idle = { success: true, data: { active: false, status: 'idle', steps: [] } } as any;
      repository.GetChatProgress.mockImplementation(never).mockResolvedValueOnce(idle);
    }
    await ask('Invented question');
    expect(input().getAttribute('aria-disabled')).toBe('true');
    await pass(31_000);
    expect(input().getAttribute('aria-disabled')).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
  });

  // 6
  it.each([
    ['an error', { type: 'error', seq: 1, status: 500 }, 'ChatErrorService'],
    ['a stop', cut, 'AnswerStopped'],
  ])('tells a screen reader of %s after a reload, not of an answer', async (_, event, key) => {
    const id = await reload(FIRST);
    stored['thread-1'] = [...FIRST, [`q-${id}`, 'user', 'Invented question']];
    await openChat();
    act(() => FakeWebSocket.last.accept());
    await server(id).emit(event);
    expect(announced()).toBe(EN[key]);
  });

  it('tells a screen reader of an answer after a reload', async () => {
    const id = await reload(FIRST);
    stored['thread-1'] = [...FIRST, [`q-${id}`, 'user', 'Invented question']];
    await openChat();
    act(() => FakeWebSocket.last.accept());
    await server(id).done(1, 'Invented answer');
    expect(announced()).toBe(EN.AnswerArrived);
  });

  // 7
  it('ends the wait for another question with its last look', async () => {
    repository.StartChatTurn.mockRejectedValueOnce({
      status: 409,
      errorCode: 'chat_turn_in_progress',
      code: 'turn_running',
    });
    await openChat();
    stored['thread-1'] = [...FIRST, OLDER];
    await ask('Invented question');
    await pass(6000);
    expect(page()).toContain(EN.MessageNotSentBusy);
  });
});

// Found by the live check.
describe('what an answer was made with', () => {
  const START = '2026-12-25T10:00:00Z';
  const activity = (active: boolean, statuses: string[], started = START) =>
    ({
      success: true,
      data: {
        thread_id: 'thread-1',
        active,
        status: active ? 'running' : 'done',
        started_at: started,
        elapsed_ms: 25_000,
        steps: statuses.map((status, i) => ({
          id: i + 1,
          key: 'invented',
          label: `Step ${i + 1}`,
          kind: 'tool',
          status,
          started_at: started,
        })),
      },
    }) as any;
  const summary = () =>
    document.querySelector('[data-cy="chat-activity-summary"]')?.textContent ?? null;
  // No socket can be used: the state and the steps are polled.
  const polled = async (...statuses: string[]) => {
    repository.GetChatProgress.mockResolvedValue(activity(true, statuses));
    turnIs('running');
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    await server(id).drop(4400);
    await pass(3000);
    expect(times('Step 1')).toBe(1);
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', 'Invented answer'],
    ];
    return id;
  };

  it('shows all the steps of an answer that came by polling', async () => {
    await polled('running');
    repository.GetChatProgress.mockResolvedValue(activity(false, ['done', 'done']));
    turnIs('done');
    await pass(3000);
    expect(times('Invented answer')).toBe(1);
    expect(summary()).toContain('Used 2 tools · 25 s');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('shows the steps it saw when the server has those of another turn', async () => {
    await polled('done');
    repository.GetChatProgress.mockResolvedValue(
      activity(false, ['done', 'done', 'done'], '2026-12-25T11:00:00Z')
    );
    turnIs('done');
    await pass(3000);
    expect(summary()).toContain('Used 1 tool');
  });

  it('does not take the steps of another turn when no step has a time', async () => {
    const untimed = (active: boolean, statuses: string[]) => {
      const response = activity(active, statuses);
      response.data.steps.forEach((step: any) => delete step.started_at);
      return response;
    };
    repository.GetChatProgress.mockResolvedValue(untimed(true, ['done']));
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    await server(id).drop(4400);
    await pass(3000);
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', 'Invented answer'],
    ];
    repository.GetChatProgress.mockResolvedValue(untimed(false, ['done', 'done', 'done']));
    turnIs('done');
    await pass(3000);
    expect(times('Invented answer')).toBe(1);
    expect(summary()).toContain('Used 1 tool');
  });

  it('shows no steps when it does not know how they ended', async () => {
    await polled('running');
    repository.GetChatProgress.mockRejectedValue({ status: 502 });
    turnIs('done');
    await pass(3000);
    expect(times('Invented answer')).toBe(1);
    expect(summary()).toBeNull();
  });

  it('shows the steps and the language stored with an answer that came by polling', async () => {
    const id = await polled('running');
    stored['thread-1'][3] = [
      `a-${id}`,
      'assistant',
      'Invented answer',
      { activity: activity(false, ['done', 'done']).data, response_language: 'fr' },
    ];
    repository.GetChatProgress.mockRejectedValue({ status: 502 });
    turnIs('done');
    await pass(3000);
    expect(summary()).toContain('Used 2 tools · 25 s');
    expect(document.querySelector('[data-testid="answer-language"]')?.textContent).toBe('fr');
  });

  it('shows the steps and the language of a stored answer after a reload', async () => {
    const read = repository.GetChatThreadHistory.getMockImplementation()!;
    repository.GetChatThreadHistory.mockImplementation(async request => {
      const chat = (await read(request)) as any;
      chat.data.messages[1] = {
        ...chat.data.messages[1],
        activity: activity(false, ['done']).data,
        response_language: 'fr',
        response_language_source: 'client',
      };
      return chat;
    });
    await openChat();
    expect(summary()).toContain('Used 1 tool · 25 s');
    expect(page()).toMatch(/25 s10:00 AMfr/);
  });
});

describe('a question asked in another tab', () => {
  const comeBack = async (event: 'focus' | 'visibilitychange' = 'focus') => {
    act(() => {
      (event === 'focus' ? window : document).dispatchEvent(new Event(event));
    });
    await pass();
  };
  const running = (active: boolean) =>
    repository.GetChatProgress.mockResolvedValue({
      success: true,
      data: { active, status: active ? 'running' : 'done', steps: [] },
    } as any);
  const looks = () => repository.GetChatProgress.mock.calls.length;

  it.each(['focus', 'visibilitychange'] as const)('is told on %s, until it ends', async event => {
    await openChat();
    running(true);
    await pass(60_000);
    expect(looks()).toBe(0);
    await comeBack(event);
    expect(page()).toContain(EN.OtherQuestionRunning);
    await pass(3000);
    expect(looks()).toBe(2);
    running(false);
    await pass(3000);
    expect(page()).not.toContain(EN.OtherQuestionRunning);
    expect(looks()).toBe(3);
    await pass(60_000);
    expect(looks()).toBe(3);
    expect(jest.getTimerCount()).toBe(0);
  });

  const asked: Stored[] = [
    ['q-b', 'user', 'Question of the other tab'],
    ['a-b', 'assistant', 'Answer of the other tab'],
  ];

  it('is shown with its answer when it ends, read once', async () => {
    await openChat();
    fireEvent.change(input(), { target: { value: 'Being typed' } });
    running(true);
    await comeBack();
    const reads = () => repository.GetChatThreadHistory.mock.calls.length;
    const before = reads();
    stored['thread-1'] = [...FIRST, ...asked];
    running(false);
    await pass(3000);
    inOrder('Earlier answer', 'Question of the other tab', 'Answer of the other tab');
    expect(times('Earlier answer')).toBe(1);
    expect(input().value).toBe('Being typed');
    await comeBack();
    await pass(60_000);
    expect(reads()).toBe(before + 1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does not take away a question that was not sent', async () => {
    await openChat();
    repository.StartChatTurn.mockRejectedValueOnce({ status: 429 });
    await ask('Question not sent');
    expect(button(EN.RetryQuestion)).toBeTruthy();
    running(true);
    await comeBack();
    stored['thread-1'] = [...FIRST, ...asked];
    running(false);
    await pass(3000);
    inOrder('Answer of the other tab', 'Question not sent');
    expect(button(EN.RetryQuestion)).toBeTruthy();
  });

  it('is read again when the chat cannot be read, a few times', async () => {
    await openChat();
    running(true);
    await comeBack();
    stored['thread-1'] = [...FIRST, ...asked];
    repository.GetChatThreadHistory.mockRejectedValueOnce({ status: 502 });
    running(false);
    await pass(3000);
    expect(page()).not.toContain('Answer of the other tab');
    await pass(1000);
    expect(page()).toContain('Answer of the other tab');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('waits for an answer that is stored a little after its turn ended', async () => {
    await openChat();
    running(true);
    await comeBack();
    stored['thread-1'] = [...FIRST, asked[0]];
    running(false);
    await pass(3000);
    stored['thread-1'] = [...FIRST, ...asked];
    await pass(5000);
    inOrder('Question of the other tab', 'Answer of the other tab');
    expect(times('Answer of the other tab')).toBe(1);
    await pass(60_000);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('offers to ask again when no answer was ever stored', async () => {
    await openChat();
    running(true);
    await comeBack();
    stored['thread-1'] = [...FIRST, asked[0]];
    running(false);
    await pass(3000);
    await pass(60_000);
    inOrder('Question of the other tab', EN.AnswerNotReceived);
    expect(button(EN.RetryQuestion)).toBeTruthy();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('goes on looking after looks that failed', async () => {
    await openChat();
    running(true);
    await comeBack();
    repository.GetChatProgress.mockRejectedValue({ status: 502 });
    await pass(9000);
    expect(page()).toContain(EN.OtherQuestionRunning);
    stored['thread-1'] = [...FIRST, ...asked];
    running(false);
    await pass(3000);
    expect(page()).not.toContain(EN.OtherQuestionRunning);
    expect(page()).toContain('Answer of the other tab');
  });

  it.each([
    ['runs for ever', () => running(true)],
    ['can no longer be read', () => repository.GetChatProgress.mockRejectedValue({ status: 502 })],
  ])('is not looked for without end when its turn %s', async (_, then) => {
    await openChat();
    running(true);
    await comeBack();
    then();
    await pass(10 * 60_000);
    const before = looks();
    await pass(10 * 60_000);
    expect(looks()).toBe(before);
    expect(page()).not.toContain(EN.OtherQuestionRunning);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('keeps a question that was not sent although it was asked before', async () => {
    await openChat();
    repository.StartChatTurn.mockRejectedValueOnce({ status: 429 });
    await ask('Earlier question');
    running(true);
    await comeBack();
    stored['thread-1'] = [...FIRST, ...asked];
    running(false);
    await pass(3000);
    inOrder('Answer of the other tab', EN.ChatErrorTooMany);
    expect(times('Earlier question')).toBe(2);
    expect(button(EN.RetryQuestion)).toBeTruthy();
  });

  // The stored chat of the first conversation arrives when the user has just moved on: in the
  // same task, before React has drawn anything.
  const late = async () => {
    await openChat();
    running(true);
    await comeBack();
    stored['thread-1'] = [...FIRST, ...asked];
    const read = repository.GetChatThreadHistory.getMockImplementation()!;
    let answer: () => void = () => undefined;
    repository.GetChatThreadHistory.mockImplementationOnce(
      request => new Promise(resolve => (answer = () => resolve(read(request))))
    );
    running(false);
    await pass(3000);
    running(false);
    return () => answer();
  };

  it('does not replace another conversation that was just opened', async () => {
    const arrives = await late();
    await press(EN.HistoryButton);
    const read = repository.GetChatThreadHistory.getMockImplementation()!;
    let open: () => void = () => undefined;
    repository.GetChatThreadHistory.mockImplementationOnce(
      request => new Promise(resolve => (open = () => resolve(read(request))))
    );
    await act(async () => {
      fireEvent.click(screen.getByText('Second chat'));
    });
    await act(async () => {
      open();
      for (let i = 0; i < 20; i++) {
        await Promise.resolve();
      }
      arrives();
      for (let i = 0; i < 20; i++) {
        await Promise.resolve();
      }
    });
    await pass(5000);
    expect(page()).toContain('Other chat');
    expect(page()).not.toContain('Answer of the other tab');
  });

  it('does not come into a new chat', async () => {
    const arrives = await late();
    await act(async () => {
      fireEvent.click(button(EN.NewChat));
      arrives();
      for (let i = 0; i < 20; i++) {
        await Promise.resolve();
      }
    });
    await pass(5000);
    expect(page()).not.toContain('Earlier');
    await ask('Invented question');
    expect(posts()[0].threadId).toBe('new');
  });

  it('does not take away the question that was just sent', async () => {
    const arrives = await late();
    fireEvent.change(input(), { target: { value: 'Invented question' } });
    await act(async () => {
      fireEvent.keyDown(input(), { key: 'Enter' });
      arrives();
      for (let i = 0; i < 20; i++) {
        await Promise.resolve();
      }
    });
    await pass();
    expect(page()).toContain('Invented question');
    act(() => FakeWebSocket.last.accept());
    const id = turnOf(0);
    stored['thread-1'].push(
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', 'Invented answer']
    );
    await server(id).done(1, 'Invented answer');
    await pass();
    inOrder('Answer of the other tab', 'Invented question', 'Invented answer');
    expect(times('Invented answer')).toBe(1);
  });

  it('is shown after all when the other conversation could not be opened', async () => {
    const arrives = await late();
    await press(EN.HistoryButton);
    repository.GetChatThreadHistory.mockRejectedValueOnce({ status: 502 });
    await act(async () => {
      fireEvent.click(screen.getByText('Second chat'));
    });
    arrives();
    await pass(5000);
    expect(page()).toContain('Answer of the other tab');
    logged.forEach(spy => spy.mockClear()); // "Could not open the earlier chat."
  });

  it('is not looked for while this tab asks, nor in a hidden tab', async () => {
    await openChat();
    running(true);
    const hidden = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await comeBack('visibilitychange');
    expect(looks()).toBe(0);
    hidden.mockRestore();
    await ask('Invented question');
    const before = looks();
    await comeBack();
    expect(looks()).toBe(before);
    expect(page()).not.toContain(EN.OtherQuestionRunning);
  });

  it('is not looked for with the switch off', async () => {
    (window as any).config = {};
    await openChat();
    await comeBack();
    expect(looks()).toBe(0);
  });
});

describe('a stopped answer in the stored chat', () => {
  const USER_FR = "Réponse arrêtée par l'utilisateur.";
  const RESTART =
    'This answer was interrupted before it finished (the server restarted). Ask again.';
  it.each([
    ['its status', 'Any text', { turn_status: 'cancelled' }],
    ['the French text', USER_FR, {}],
    ['the English text', 'Answer stopped by the user.', { turn_status: null }],
  ])('reads as when it was stopped, by %s', async (_, text, more) => {
    stored['thread-1'] = [
      ...FIRST,
      ['q1', 'user', 'Invented question'],
      ['a1', 'assistant', text, more],
    ];
    await openChat();
    expect(times(EN.AnswerStopped)).toBe(1);
    expect(page()).not.toContain(text);
    expect(buttons(EN.FeedbackThumbsUp)).toHaveLength(1); // the earlier answer
    expect(button(EN.RetryQuestion)).toBeNull();
    // The chat goes on.
    await ask('Next question');
    expect(posts()).toHaveLength(1);
  });

  const SUMMARY = '**Summary — LVEF 60%**\nInvented finding.\n\n**Details**\nInvented detail.';
  const card = (value: object) =>
    `Invented finding.\n\n\`\`\`cardio-card\n${JSON.stringify(value)}\n\`\`\``;
  it.each([
    ['a summary', SUMMARY],
    ['a recommendation', card({ type: 'management', summary: ['Invented finding'] })],
    [
      'a dictation',
      card({ type: 'dictation', title: 'T', sections: [{ label: 'L', body: 'Invented finding' }] }),
    ],
    ['a question', CARD[2]],
  ])('is not shown as an answer when it holds %s', async (_, text) => {
    stored['thread-1'] = [
      ...FIRST,
      ['q1', 'user', 'Asked'],
      ['a1', 'assistant', text, { turn_status: 'cancelled' }],
    ];
    await openChat();
    expect(times(EN.AnswerStopped)).toBe(1);
    expect(page()).not.toMatch(/Invented|LVEF|Why\?/);
    expect(document.querySelector('[data-cy="chat-question-card"]')).toBeNull();
    expect(buttons(EN.FeedbackThumbsUp)).toHaveLength(1); // the earlier answer
    await ask('Next question');
    expect(posts()).toHaveLength(1);
  });

  it('says that the server restarted, without thumbs', async () => {
    stored['thread-1'] = [
      ...FIRST,
      ['q1', 'user', 'Invented question'],
      ['a1', 'assistant', RESTART, { turn_status: 'cancelled' }],
    ];
    await openChat();
    expect(page()).toContain(RESTART);
    expect(buttons(EN.FeedbackThumbsUp)).toHaveLength(1);
  });

  it.each(['success', null])('is an answer when it only quotes the words (%s)', async status => {
    stored['thread-1'] = [
      FIRST[0],
      ['a1', 'assistant', `The chat said: ${USER_FR}`, { turn_status: status }],
    ];
    await openChat();
    expect(page()).toContain(USER_FR);
    expect(buttons(EN.FeedbackThumbsUp)).toHaveLength(1);
  });

  it('leaves its question card open', async () => {
    stored['thread-1'] = [
      FIRST[0],
      CARD,
      ['q1', 'user', 'Skipped'],
      ['a1', 'assistant', USER_FR, { turn_status: 'cancelled' }],
    ];
    await openChat();
    await press(EN.QuestionSkip);
    expect(posts()).toHaveLength(1);
  });

  it('is said once when the turn is found stopped after a reload', async () => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    cleanup();
    window.sessionStorage.setItem('pacsAiChat.turn.thread-1', JSON.stringify({ turnId: id }));
    await openChat();
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', USER_FR, { turn_status: 'cancelled' }],
    ];
    act(() => FakeWebSocket.last.accept());
    await server(id).emit({
      type: 'done',
      seq: 1,
      stored: true,
      cancelled: true,
      user_message_id: `q-${id}`,
      message_id: `a-${id}`,
    });
    await pass(20_000);
    expect(times(EN.AnswerStopped)).toBe(1);
    expect(page()).not.toContain(EN.AnswerNotReceived);
    expect(document.querySelector('[data-cy="chat-announcement"]')?.textContent).toBe(
      EN.AnswerStopped
    );
  });
});

describe('a failed answer in the stored chat', () => {
  const failed = (text: string, turn_status: string | null): Stored[] => [
    ['q1', 'user', 'Invented question'],
    ['a1', 'assistant', text, { turn_status }],
  ];
  it.each([
    ['timeout', 'Took too long.', 'Took too long.'],
    ['error', 'Server error.', 'Server error.'],
    ['timeout', '', EN.ChatErrorService],
    ['error', '  ', EN.ChatErrorService],
    ['success', '  ', EN.ChatErrorService],
    [null, '', EN.ChatErrorService],
  ])('can be asked again (%s, "%s")', async (status, text, shown) => {
    stored['thread-1'] = [...FIRST, ...failed(text, status)];
    await openChat();
    expect(times(shown)).toBe(1);
    await press(EN.RetryQuestion);
    expect(posts()[0].message).toBe('Invented question');
  });

  it('is said in the language of the viewer', async () => {
    setTestLocale('fr');
    stored['thread-1'] = [...FIRST, ...failed('', 'timeout')];
    await openChat();
    expect(page()).toContain(chatBoxLocales.fr.ChatErrorService);
  });

  it('is not offered again once the chat went on', async () => {
    stored['thread-1'] = [
      ...FIRST,
      ...failed('Server error.', 'error'),
      ['q2', 'user', 'Asked again'],
      ['a2', 'assistant', 'Said'],
    ];
    await openChat();
    expect(page()).toContain('Server error.');
    expect(button(EN.RetryQuestion)).toBeNull();
  });

  it('leaves its question card open', async () => {
    stored['thread-1'] = [
      FIRST[0],
      CARD,
      ['q1', 'user', 'Skipped'],
      ['a1', 'assistant', 'Server error.', { turn_status: 'error' }],
    ];
    await openChat();
    await press(EN.QuestionSkip);
    expect(posts()).toHaveLength(1);
  });

  it.each([
    ['error', 'Server error.', 'Server error.'],
    ['timeout', '', EN.ChatErrorService],
    ['success', '', EN.ChatErrorService],
  ])('is one too when its turn was followed here (%s, "%s")', async (status, text, shown) => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', text, { turn_status: status }],
    ];
    turnIs('done');
    await server(id).drop(1000);
    await pass(10_000);
    expect(times(shown)).toBe(1);
    expect(page()).not.toContain('No response content');
    await press(EN.RetryQuestion);
    expect(turnOf(1)).not.toBe(id);
  });

  it('is said once, and not as an answer, when it is found after a reload', async () => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    cleanup();
    window.sessionStorage.setItem('pacsAiChat.turn.thread-1', JSON.stringify({ turnId: id }));
    await openChat();
    stored['thread-1'] = [
      ...FIRST,
      [`q-${id}`, 'user', 'Invented question'],
      [`a-${id}`, 'assistant', '', { turn_status: 'timeout' }],
    ];
    act(() => FakeWebSocket.last.accept());
    await server(id).emit({
      type: 'done',
      seq: 1,
      stored: true,
      user_message_id: `q-${id}`,
      message_id: `a-${id}`,
    });
    await pass(20_000);
    expect(times(EN.ChatErrorService)).toBe(1);
    expect(button(EN.RetryQuestion)).toBeTruthy();
    expect(document.querySelector('[data-cy="chat-announcement"]')?.textContent).toBe(
      EN.ChatErrorService
    );
  });
});

describe('Try again', () => {
  it('leaves the first message once the question is asked again', async () => {
    await openChat();
    await ask('Invented question');
    const id = turnOf(0);
    act(() => FakeWebSocket.last.accept());
    await server(id).emit({ type: 'error', seq: 1, status: 500 });
    await press(EN.RetryQuestion);
    expect(posts()).toHaveLength(2);
    expect(button(EN.RetryQuestion)).toBeNull();
    act(() => FakeWebSocket.last.accept());
    await server(turnOf(1)).done(1, 'Invented answer');
    expect(page()).toContain(EN.ChatErrorService);
    expect(times('Invented answer')).toBe(1);
    expect(button(EN.RetryQuestion)).toBeNull();
  });

  it('is there again when the second try fails too', async () => {
    await openChat();
    await ask('Invented question');
    act(() => FakeWebSocket.last.accept());
    await server(turnOf(0)).emit({ type: 'error', seq: 1, status: 500 });
    await press(EN.RetryQuestion);
    act(() => FakeWebSocket.last.accept());
    await server(turnOf(1)).emit({ type: 'error', seq: 1, status: 500 });
    expect(buttons(EN.RetryQuestion)).toHaveLength(1);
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
