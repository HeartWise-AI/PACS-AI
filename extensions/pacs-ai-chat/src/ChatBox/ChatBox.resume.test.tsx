import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import ChatBox from './ChatBox';
import { chatBoxLocales, setTestLocale } from './testUtils/chatBoxTranslation';
import type { Message } from './types';

// The page is reloaded while the chat backend writes an answer: the restored chat ends
// on the user's question. The backend finishes the turn and stores the answer (shortly
// after its progress says "done"). All content is invented.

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
let turn: { active: boolean; status: string } | 'unavailable';
const RUNNING = { active: true, status: 'running' };
const DONE = { active: false, status: 'done' };
const FAILED = { active: false, status: 'failed' };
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
const announced = () => document.querySelector('[data-cy="chat-announcement"]')?.textContent;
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
const reads = () => repository.GetChatThreadHistory.mock.calls.length;
const polls = () => repository.GetChatProgress.mock.calls.length;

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
    return { success: true, data: { ...turn, steps: [] } } as any;
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('a chat restored while its last answer is being written', () => {
  it('shows the progress, then the answer once it is stored, without reopening', async () => {
    await openChat();
    expect(thinking()).toBe(true);
    // The input stays free.
    expect(input().getAttribute('aria-disabled')).toBeNull();

    await pass(30_000);
    expect(thinking()).toBe(true);
    expect(reads()).toBe(1); // only the restore: the turn state is enough while it runs

    // "done" comes before the answer is stored.
    turn = DONE;
    await pass(2000);
    expect(thinking()).toBe(true);
    stored = [QUESTION, ANSWER];
    await pass(3000);

    expect(thinking()).toBe(false);
    expect(times('Invented first answer')).toBe(1);
    expect(times('First question')).toBe(1);
    // A normal restored answer: it can be voted on, and nothing is asked any more.
    expect(screen.getByRole('button', { name: EN.FeedbackThumbsUp })).toBeTruthy();
    const [before, beforePolls] = [reads(), polls()];
    await pass(60_000);
    expect([reads(), polls()]).toEqual([before, beforePolls]);
  });

  it('shows an answer stored just before the first look ("idle")', async () => {
    repository.GetChatProgress.mockImplementation(async () => {
      stored = [QUESTION, ANSWER];
      return { success: true, data: { ...IDLE, steps: [] } } as any;
    });
    await openChat();
    expect(times('Invented first answer')).toBe(1);
  });

  it('shows the stored message of a turn that failed', async () => {
    await openChat();
    turn = FAILED;
    stored = [QUESTION, ['a1', 'assistant', 'This answer could not be completed.']];
    await pass(1000);
    expect(times('This answer could not be completed.')).toBe(1);
    expect(thinking()).toBe(false);
  });

  it('draws the question card of the answer, waiting for its reply', async () => {
    await openChat();
    turn = IDLE;
    stored = [QUESTION, CARD];
    await pass(1000);
    const card = document.querySelector('[data-cy="chat-question-card"]');
    expect(card?.getAttribute('data-open')).toBe('true');
  });

  it.each(['en-US', 'fr', 'de', 'es', 'ar'])(
    'offers to try again when no answer comes, e.g. the backend restarted (%s)',
    async locale => {
      setTestLocale(locale);
      const text = chatBoxLocales[locale].AnswerNotReceived;
      await openChat();
      turn = IDLE;
      await pass(5000);
      expect(page()).not.toContain(text);
      await pass(15_000);
      expect(times(text)).toBe(1);
      expect(thinking()).toBe(false);
      const before = polls();
      await pass(120_000);
      expect(polls()).toBe(before);

      repository.CreateMessage.mockResolvedValueOnce({
        success: true,
        data: {
          thread_id: 'thread-1',
          message: { role: 'assistant', content: 'Second try answer' },
          assistant_message_id: 'a2',
        },
      } as any);
      await press(chatBoxLocales[locale].RetryQuestion);
      expect(repository.CreateMessage).toHaveBeenCalledTimes(1);
      expect(repository.CreateMessage.mock.calls[0][0].message).toBe('First question');
      expect(times('Second try answer')).toBe(1);
      expect(page()).not.toContain(text);
    }
  );

  it('does not ask again when the answer came after all', async () => {
    turn = IDLE;
    await openChat();
    await pass(20_000);
    stored = [QUESTION, ANSWER];
    await press(EN.RetryQuestion);
    expect(repository.CreateMessage).not.toHaveBeenCalled();
    expect(times('Invented first answer')).toBe(1);
  });

  it('does not ask again while the turn runs after all', async () => {
    turn = IDLE;
    await openChat();
    await pass(20_000);
    turn = RUNNING;
    await press(EN.RetryQuestion);
    expect(repository.CreateMessage).not.toHaveBeenCalled();
    expect(thinking()).toBe(true);
  });

  it('reads the stored chat less and less often when the progress is unavailable', async () => {
    turn = 'unavailable';
    await openChat();
    const start = reads();
    await pass(21_000); // 3 s, 6 s, 12 s
    expect(reads()).toBe(start + 3);
    expect(thinking()).toBe(true);
    // A turn may last 8 minutes.
    await pass(479_000);
    expect(thinking()).toBe(true);
    await pass(120_000);
    expect(page()).toContain(EN.AnswerNotReceived);
    expect(input().getAttribute('aria-disabled')).toBeNull();
  });

  it('keeps a message refused while the turn runs, and still shows the first answer', async () => {
    await openChat();
    // The gateway's 409 for "A request is already running for this conversation".
    repository.CreateMessage.mockRejectedValueOnce({ errorCode: 'chat_turn_in_progress' });
    await type('Second question');
    expect(repository.CreateMessage).toHaveBeenCalledTimes(1);
    expect(page()).toContain(EN.AnswerStillWriting);
    expect(page()).not.toContain(EN.QuestionWaiting);
    expect(times('Second question')).toBe(1);

    turn = DONE;
    stored = [QUESTION, ANSWER];
    await pass(1000);
    expect(times('Invented first answer')).toBe(1);
    expect(page().indexOf('Invented first answer')).toBeLessThan(page().indexOf('Second question'));

    repository.CreateMessage.mockResolvedValueOnce({
      success: true,
      data: {
        message: { role: 'assistant', content: 'Second answer' },
        assistant_message_id: 'a2',
      },
    } as any);
    await press(EN.RetryQuestion);
    expect(repository.CreateMessage.mock.calls[1][0].message).toBe('Second question');
    expect(times('Second answer')).toBe(1);
    expect(times('Invented first answer')).toBe(1);
  });

  it('stops looking while a new message is in flight, and duplicates nothing', async () => {
    await openChat();
    let answer: (value: any) => void = () => undefined;
    repository.CreateMessage.mockImplementationOnce(() => new Promise(r => (answer = r)));
    turn = DONE; // the first turn ended between two looks: the new message is accepted
    stored = [QUESTION, ANSWER];
    await type('Second question');
    const before = reads();
    await pass(10_000);
    expect(reads()).toBe(before);

    stored = [...stored, ['q2', 'user', 'Second question'], ['a2', 'assistant', 'Second answer']];
    await act(async () => {
      answer({
        success: true,
        data: {
          message: { role: 'assistant', content: 'Second answer' },
          assistant_message_id: 'a2',
        },
      });
    });
    await pass(20_000);
    const order = ['First question', 'Invented first answer', 'Second question', 'Second answer'];
    expect(order.map(times)).toEqual([1, 1, 1, 1]);
    const places = order.map(text => page().indexOf(text));
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it('never takes the answer of a later question for the missing one', async () => {
    turn = IDLE;
    await openChat();
    stored = [QUESTION, ['q2', 'user', 'From another tab'], ['a2', 'assistant', 'Other answer']];
    await pass(20_000);
    expect(page()).not.toContain('Other answer');
    expect(page()).toContain(EN.AnswerNotReceived);
  });

  it('stops on New chat', async () => {
    await openChat();
    await press(EN.NewChat);
    const before = polls();
    stored = [QUESTION, ANSWER];
    turn = IDLE;
    await pass(30_000);
    expect(polls()).toBe(before);
    expect(page()).not.toContain('Invented first answer');
  });

  it('pauses while the chat is closed and goes on when it is opened again', async () => {
    const view = await openChat();
    view.rerender(<Host isOpen={false} />);
    const before = polls();
    await pass(30_000);
    expect(polls()).toBe(before);
    turn = IDLE;
    stored = [QUESTION, ANSWER];
    view.rerender(<Host />);
    await pass(0);
    expect(times('Invented first answer')).toBe(1);
  });

  it('stops when the chat box is unmounted', async () => {
    const view = await openChat();
    view.unmount();
    const before = polls();
    await pass(30_000);
    expect(polls()).toBe(before);
  });

  it('follows nothing when the restored chat ends on an answer', async () => {
    stored = [QUESTION, ANSWER];
    await openChat();
    await pass(30_000);
    expect(polls()).toBe(0);
    expect(thinking()).toBe(false);
  });

  it('goes on when polls fail now and then during a long turn', async () => {
    let n = 0;
    const answers = repository.GetChatProgress.getMockImplementation() as any;
    repository.GetChatProgress.mockImplementation(async request => {
      n += 1;
      if (n % 5 === 0) {
        throw { status: 502 };
      }
      return answers(request);
    });
    await openChat();
    await pass(460_000);
    expect(n).toBeGreaterThan(50);
    expect(page()).not.toContain(EN.AnswerNotReceived);
    turn = DONE;
    stored = [QUESTION, ANSWER];
    await pass(10_000);
    expect(times('Invented first answer')).toBe(1);
  });

  it('shows the answer of a long turn whose progress was never available', async () => {
    turn = 'unavailable';
    await openChat();
    await pass(470_000);
    stored = [QUESTION, ANSWER];
    await pass(45_000);
    expect(times('Invented first answer')).toBe(1);
  });

  it('asks less often as the turn lasts, and never after 15 minutes', async () => {
    await openChat();
    await pass(29_500);
    expect(polls()).toBe(30); // every second
    await pass(60_000);
    expect(polls()).toBeLessThanOrEqual(61); // every 2 s
    const late = polls();
    await pass(300_000);
    expect(polls() - late).toBeLessThanOrEqual(80); // every 5 s in the end
    await pass(600_000);
    expect(page()).toContain(EN.AnswerNotReceived);
    const last = polls();
    await pass(600_000);
    expect(polls()).toBe(last);
  });

  it('offers to try an old unanswered question again after 2 s', async () => {
    turn = IDLE;
    await openChat();
    await pass(1900);
    expect(thinking()).toBe(true);
    await pass(100);
    expect(page()).toContain(EN.AnswerNotReceived);
    expect([polls(), reads()]).toEqual([2, 3]); // reads: the restore, now, 2 s later
  });

  describe('a message typed while "Try again" is still checking', () => {
    let release: () => void;
    beforeEach(async () => {
      turn = IDLE;
      await openChat();
      await pass(3000);
      repository.GetChatProgress.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            release = () => resolve({ success: true, data: { ...IDLE, steps: [] } } as any);
          })
      );
      let n = 0;
      repository.CreateMessage.mockImplementation(async () => {
        n += 1;
        return {
          success: true,
          data: {
            message: { role: 'assistant', content: `Sent answer ${n}` },
            assistant_message_id: `s${n}`,
          },
        } as any;
      });
      await press(EN.RetryQuestion);
      await type('Second question');
      expect(repository.CreateMessage).not.toHaveBeenCalled();
      expect(input().value).toBe('Second question');
    });
    const letGo = async () => {
      await act(async () => release());
      await pass(0);
    };
    const sent = () => repository.CreateMessage.mock.calls.map(([request]) => request.message);

    it('waits, and the first answer stays on screen', async () => {
      stored = [QUESTION, ANSWER];
      await letGo();
      expect(times('Invented first answer')).toBe(1);
      await type('Second question');
      expect(sent()).toEqual(['Second question']);
      expect(times('Invented first answer')).toBe(1);
      expect(times('Sent answer 1')).toBe(1);
    });

    it('waits, and the first question is sent again', async () => {
      await letGo();
      expect(sent()).toEqual(['First question']);
      expect(input().value).toBe('Second question');
      await type('Second question');
      expect(sent()).toEqual(['First question', 'Second question']);
      expect(times('Sent answer 1')).toBe(1);
      expect(times('Sent answer 2')).toBe(1);
    });
  });

  it.each(['en-US', 'fr', 'de', 'es', 'ar'])(
    'does not ask twice when the stored chat cannot be read (%s)',
    async locale => {
      setTestLocale(locale);
      const text = chatBoxLocales[locale];
      turn = IDLE;
      await openChat();
      await pass(3000);
      const reading = repository.GetChatThreadHistory.getMockImplementation() as any;
      repository.GetChatThreadHistory.mockRejectedValue({ status: 502 });
      stored = [QUESTION, ANSWER];
      await press(text.RetryQuestion);
      expect(repository.CreateMessage).not.toHaveBeenCalled();
      expect(times(text.AnswerUnknown)).toBe(1);
      expect(page()).not.toContain(text.AnswerNotReceived);
      expect(input().getAttribute('aria-disabled')).toBeNull();

      repository.GetChatThreadHistory.mockImplementation(reading);
      await press(text.RetryQuestion);
      expect(repository.CreateMessage).not.toHaveBeenCalled();
      expect(times('Invented first answer')).toBe(1);
    }
  );

  it('does not take unreadable history for "no answer" while waiting', async () => {
    turn = IDLE;
    await openChat();
    const reading = repository.GetChatThreadHistory.getMockImplementation() as any;
    repository.GetChatThreadHistory.mockRejectedValue({ status: 502 });
    await pass(20_000);
    expect(thinking()).toBe(true);
    repository.GetChatThreadHistory.mockImplementation(reading);
    stored = [QUESTION, ANSWER];
    await pass(45_000);
    expect(times('Invented first answer')).toBe(1);
  });

  it('tells screen readers that the answer came, or that none did', async () => {
    const view = await openChat();
    const region = document.querySelector('[data-cy="chat-announcement"]');
    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(announced()).toBe('');
    turn = DONE;
    stored = [QUESTION, ANSWER];
    await pass(1000);
    expect(document.querySelector('[data-cy="chat-announcement"]')).toBe(region);
    expect(announced()).toBe(EN.AnswerArrived);
    view.unmount();

    turn = IDLE;
    stored = [QUESTION];
    await openChat();
    await pass(3000);
    expect(announced()).toBe(EN.AnswerNotReceived);
  });
});
