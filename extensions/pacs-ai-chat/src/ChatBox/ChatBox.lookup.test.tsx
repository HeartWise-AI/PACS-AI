import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import ChatBox from './ChatBox';
import { chatBoxLocales, setTestLocale } from './testUtils/chatBoxTranslation';
import type { Message } from './types';

// "Try again" and the look for a stored answer without chat.streaming: faults found by the
// review of #732 that were in the chat box before it. All content is invented.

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

type Stored = [id: string, role: 'user' | 'assistant', content: string];
const QUESTION: Stored = ['q1', 'user', 'First question'];
const ANSWER: Stored = ['a1', 'assistant', 'Invented first answer'];
const CARD: Stored = [
  'a1',
  'assistant',
  `Invented summary.\n\n\`\`\`cardio-card\n${JSON.stringify({
    type: 'question',
    id: 'card-1',
    questions: [{ id: 'x', header: 'Reason', question: 'Why?', options: [{ label: 'Pain' }] }],
  })}\n\`\`\``,
];

// What the backend holds now; both can change during a test.
let stored: Stored[];
let turn: Record<string, unknown> | 'unavailable';
const RUNNING = { active: true, status: 'running' };
const DONE = { active: false, status: 'done' };
const IDLE = { active: false, status: 'idle' };

function Host({ isOpen = true }: { isOpen?: boolean }) {
  const [messages, setMessages] = useState<Message[]>([]);
  return (
    <ChatBox
      servicesManager={{}}
      isOpen={isOpen}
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
const thinking = () => document.querySelectorAll('.thinking-dot').length > 0;
// What is on screen, without the text for screen readers only.
const page = () => {
  const body = document.body.cloneNode(true) as HTMLElement;
  body.querySelector('[data-cy="chat-announcement"]')?.remove();
  return body.textContent as string;
};
const times = (text: string) => page().split(text).length - 1;
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
  await pass(0);
};
const type = async (value: string) => {
  fireEvent.change(input(), { target: { value } });
  await act(async () => {
    fireEvent.keyDown(input(), { key: 'Enter' });
  });
  await pass(0);
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  setTestLocale('en-US');
  window.localStorage.clear();
  Element.prototype.scrollIntoView = jest.fn();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  stored = [QUESTION];
  turn = RUNNING;
  repository.CreateThread.mockResolvedValue({ success: true, data: { thread_id: 'new' } } as any);
  repository.UploadDicomPayload.mockResolvedValue({ success: true, data: {} } as any);
  repository.ListChatThreads.mockResolvedValue({
    success: true,
    data: { threads: [{ thread_id: 'thread-1', title: 'First question', message_count: 1 }] },
  } as any);
  repository.GetChatThreadHistory.mockImplementation(
    async ({ threadId }) =>
      ({
        success: true,
        data: {
          thread_id: threadId,
          title: 'First question',
          messages: stored.map(([message_id, role, content]) => ({
            message_id,
            role,
            content,
            created_at: '2026-12-20T10:00:00',
          })),
          feedback: [],
        },
      }) as any
  );
  repository.GetChatProgress.mockImplementation(async () => {
    if (turn === 'unavailable') {
      throw { status: 502, errorCode: 'chat_progress_unavailable' };
    }
    return { success: true, data: { steps: [], ...turn } } as any;
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('looking for the answer of a restored question', () => {
  it('does not ask again in the seconds between the end of the turn and its stored answer', async () => {
    turn = IDLE;
    await openChat();
    await pass(20_000);
    turn = DONE;
    await press(EN.RetryQuestion);
    expect(repository.CreateMessage).not.toHaveBeenCalled();
    expect(thinking()).toBe(true);
    stored = [QUESTION, ANSWER];
    await pass(3000);
    expect(times('Invented first answer')).toBe(1);
    expect(repository.CreateMessage).not.toHaveBeenCalled();
  });

  it('shows the answer although another tab has asked the next question', async () => {
    turn = { ...RUNNING, started_at: '2026-12-20T10:00:00Z' };
    await openChat();
    await pass(2000);
    stored = [QUESTION, ANSWER, ['q2', 'user', 'Question of the other tab']];
    turn = { ...RUNNING, started_at: '2026-12-20T10:01:00Z' };
    await pass(1000);
    expect(times('Invented first answer')).toBe(1);
    expect(thinking()).toBe(false);
  });

  it('does not keep a running step while the server cannot be asked', async () => {
    turn = {
      ...RUNNING,
      steps: [{ id: 1, key: 'invented', label: 'Invented step', status: 'running' }],
    };
    await openChat();
    await pass(1000);
    expect(times('Invented step')).toBe(1);
    turn = 'unavailable';
    await pass(1000);
    expect(times('Invented step')).toBe(0);
    expect(thinking()).toBe(true);
  });

  it('sends a later message with the same words again, not the restored one', async () => {
    turn = IDLE;
    await openChat();
    await pass(20_000);
    repository.CreateMessage.mockRejectedValueOnce({ status: 502, message: 'Invented failure.' });
    await type('First question');
    stored = [QUESTION, ANSWER];
    repository.CreateMessage.mockResolvedValueOnce({
      success: true,
      data: {
        message: { role: 'assistant', content: 'Second answer' },
        assistant_message_id: 'a2',
      },
    } as any);
    await press(EN.RetryQuestion);
    expect(repository.CreateMessage).toHaveBeenCalledTimes(2);
    expect(times('Second answer')).toBe(1);
  });
});

describe('a reply to a question card that was not sent', () => {
  it('cannot be sent again once the card has another reply', async () => {
    stored = [QUESTION, CARD];
    turn = IDLE;
    await openChat();
    repository.CreateMessage.mockRejectedValueOnce({ status: 502, message: 'Invented failure.' });
    await press(EN.QuestionSkip);
    expect(screen.getAllByRole('button', { name: EN.RetryQuestion })).toHaveLength(1);
    repository.CreateMessage.mockResolvedValueOnce({
      success: true,
      data: { message: { role: 'assistant', content: 'Answer to the skip' } },
    } as any);
    await press(EN.QuestionSkip);
    expect(times('Answer to the skip')).toBe(1);
    expect(screen.queryByRole('button', { name: EN.RetryQuestion })).toBeNull();
  });
});

describe('the console', () => {
  it('never gets the stored chat of a refused message', async () => {
    stored = [QUESTION, ANSWER];
    turn = IDLE;
    const { error } = console;
    await openChat();
    stored = [QUESTION, CARD];
    repository.CreateMessage.mockRejectedValue({ errorCode: 'chat_turn_in_progress' });
    await type('Second question');
    expect(page()).toContain(EN.QuestionWaiting);
    const output = JSON.stringify((error as jest.Mock).mock.calls);
    expect(output).toContain('chat_turn_in_progress');
    expect(output).not.toMatch(/First question|Invented summary/);
  });
});
