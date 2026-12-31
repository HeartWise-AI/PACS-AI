import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import ChatBox from './ChatBox';
import { setTestLocale } from './testUtils/chatBoxTranslation';
import type { Message } from './types';

// One conversation goes on over exams of several patients. The chat backend holds a message
// back (409) only on the patient of the question that waits. All content is invented.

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

const repository = orchestratorRepository as jest.Mocked<typeof orchestratorRepository>;

const A = { study: '2.25.1', patient: 'TEST-A-000001' };
const A2 = { study: '2.25.2', patient: 'TEST-A-000001' };
const B = { study: '2.25.3', patient: 'TEST-B-000002' };
const NO_PATIENT = { study: '2.25.4', patient: '' };

// What the chat backend has stored; ids are new in each test, as in real use.
let kept: { message_id: string; role: 'user' | 'assistant'; content: string }[] = [];
let ids = 0;
const store = (role: 'user' | 'assistant', content: string) => {
  const message_id = `m-${++ids}`;
  kept.push({ message_id, role, content });
  return message_id;
};
const asking = (id: string) =>
  `Invented reading.\n\n\`\`\`cardio-card\n${JSON.stringify({
    type: 'question',
    id,
    questions: [{ id: 'q', question: `Why ${id}?`, options: [{ label: `Pain ${id}` }] }],
  })}\n\`\`\``;
const answers = (content: string) =>
  repository.CreateMessage.mockImplementationOnce((async ({ message }: any) => {
    store('user', message);
    const assistant_message_id = store('assistant', content);
    return {
      success: true,
      data: {
        thread_id: 'thread-1',
        message: { role: 'assistant', content },
        assistant_message_id,
      },
    };
  }) as any);
const refuses = () =>
  repository.CreateMessage.mockRejectedValueOnce({ errorCode: 'chat_turn_in_progress' });
const sent = () => repository.CreateMessage.mock.calls.map(([request]) => request as any);

const servicesOf = ({ study, patient }: typeof A) => ({
  services: {
    displaySetService: {
      getActiveDisplaySets: () => [
        {
          StudyInstanceUID: study,
          SeriesInstanceUID: `${study}.1`,
          Modality: 'XA',
          instances: [{ PatientID: patient }],
        },
      ],
      getDisplaySetByUID: () => undefined,
    },
  },
});

function Host({ exam }: { exam: typeof A }) {
  const [messages, setMessages] = useState<Message[]>([]);
  return (
    <ChatBox
      servicesManager={servicesOf(exam)}
      isOpen
      onClose={jest.fn()}
      messages={messages}
      onMessagesChange={setMessages}
      onClearChat={() => setMessages([])}
    />
  );
}

const input = () => document.querySelector('[data-cy="chat-input"]') as HTMLTextAreaElement;
/** Another exam: the chat box is mounted again (ChatButton) and restores the conversation. */
async function open(exam: typeof A) {
  cleanup();
  render(<Host exam={exam} />);
  await waitFor(() => expect(input().getAttribute('aria-disabled')).toBeNull());
}
const type = async (value: string) => {
  fireEvent.change(input(), { target: { value } });
  await act(async () => {
    fireEvent.keyDown(input(), { key: 'Enter' });
  });
};
const press = async (name: string, at = 0) => {
  await act(async () => {
    fireEvent.click(screen.getAllByRole('button', { name })[at]);
  });
};
const cards = () =>
  [...document.querySelectorAll<HTMLElement>('[data-cy="chat-question-card"]')].map(
    card => card.dataset.open
  );
const notes = () =>
  [...document.querySelectorAll('[data-cy="chat-question-note"]')].map(note => note.textContent);
const hint = () => document.querySelector('[data-cy="chat-question-hint"]');
/** Opens the exam and gets a question on it. */
async function askedOn(exam: typeof A, text = 'Analyse this patient') {
  const id = `c${++ids}`;
  await open(exam);
  answers(asking(id));
  await type(text);
  expect(cards()).toEqual(['true']);
  return id;
}

beforeEach(() => {
  jest.resetAllMocks();
  setTestLocale('en-US');
  window.localStorage.clear();
  Element.prototype.scrollIntoView = jest.fn();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  kept = [];
  store('user', 'Hello');
  store('assistant', 'Hi.');
  repository.ListChatThreads.mockResolvedValue({
    success: true,
    data: { threads: [{ thread_id: 'thread-1', title: 'Work-up', message_count: 2 }] },
  } as any);
  repository.GetChatThreadHistory.mockImplementation((async () => ({
    success: true,
    data: {
      thread_id: 'thread-1',
      title: 'Work-up',
      messages: kept.map(message => ({ ...message, created_at: '2026-12-20T10:00:00' })),
      feedback: [],
    },
  })) as any);
  repository.GetChatProgress.mockResolvedValue({
    success: true,
    data: { active: false, steps: [] },
  } as any);
});
afterEach(() => jest.restoreAllMocks());

describe('a question that waits', () => {
  it('holds a message on its own exam and on another exam of the same patient', async () => {
    await askedOn(A);
    await type('And the LVEF?');
    expect(hint()).not.toBeNull();
    await open(A2);
    await type('And the LVEF?');
    expect(hint()).not.toBeNull();
    expect(input().value).toBe('And the LVEF?');
    expect(notes()).toEqual([]);
    expect(sent()).toHaveLength(1);
  });

  it('does not hold a message on another patient, and holds again back on its own', async () => {
    await askedOn(A);
    await open(B);
    answers('Reading of this exam.');
    await type('And the LVEF?');
    expect(sent()[1]).toMatchObject({
      message: 'And the LVEF?',
      metadata: { studyInstanceUID: B.study },
    });
    expect(hint()).toBeNull();
    expect(document.body.textContent).toContain('Reading of this exam.');
    // A message on another patient is no reply to it.
    expect(cards()).toEqual(['true']);

    await open(A);
    expect(cards()).toEqual(['true']);
    expect(notes()).toEqual([]);
    await type('And the RCA?');
    expect(hint()).not.toBeNull();
    expect(sent()).toHaveLength(2);
  });

  it('says that it is about another patient, without a number, and can be answered there', async () => {
    const id = await askedOn(A);
    setTestLocale('fr');
    await open(B);
    expect(notes()).toEqual(['Question sur un autre patient']);
    expect(document.body.textContent).not.toMatch(/TEST-|2\.25/);
    answers('Updated reading.');
    await press(`Pain ${id}`);
    await press('Envoyer les réponses');
    expect(sent()[1].metadata.question_answer).toEqual({ question_id: id, skipped: false });
    expect(cards()).toEqual(['false']);
    await open(A);
    expect(cards()).toEqual(['false']);
  });

  it('can be skipped after a newer question of another patient, which then still waits', async () => {
    const older = await askedOn(A);
    await open(B);
    const newer = `c${++ids}`;
    answers(asking(newer));
    await type('Analyse this patient');
    expect(cards()).toEqual(['true', 'true']);
    expect(notes()).toEqual(['Question about another patient']);
    answers('Understood.');
    await press('Skip');
    expect(sent()[2].metadata.question_answer).toEqual({ question_id: older, skipped: true });
    expect(cards()).toEqual(['false', 'true']);
    await type('And the LVEF?');
    expect(hint()).not.toBeNull();
    expect(sent()).toHaveLength(3);
  });
});

describe('when the patient is not known, the chat backend decides', () => {
  it.each([
    [
      'a question from before the page was loaded',
      async () => store('assistant', asking(`c${++ids}`)),
      B,
    ],
    ['images without a patient number', () => askedOn(NO_PATIENT), B],
    ['a message with a number, which may be another patient', () => askedOn(A, 'Patient 4711?'), A],
  ] as const)('%s: sent, and its refusal keeps the text', async (_case, ask, exam) => {
    await ask();
    await open(exam);
    const before = sent().length;
    refuses();
    refuses(); // sent once more: the first refusal could have another reason
    await type('And the LVEF?');
    expect(sent()).toHaveLength(before + 2);
    expect(notes()).toEqual([]);
    expect(document.body.textContent).toContain('waiting for a reply to its questions above');
    expect(document.body.textContent).toContain('And the LVEF?');
    expect(cards()).toEqual(['true']);
    // The backend has said whose the question is.
    await type('And the RCA?');
    expect(hint()).not.toBeNull();
    expect(input().value).toBe('And the RCA?');
    expect(sent()).toHaveLength(before + 2);
  });
});

// The body of the answer, as CreateMessage throws it.
it.each([
  [
    'gateway',
    { success: false, errorCode: 'chat_turn_in_progress', data: { code: 'question_pending' } },
  ],
  ['chat service', { detail: { code: 'question_pending', question_id: 'c' } }],
])('takes the word of the %s that names the question as the reason', async (_from, body) => {
  store('assistant', asking(`c${++ids}`));
  await open(B);
  repository.CreateMessage.mockRejectedValueOnce({
    ...body,
  });
  await type('And the LVEF?');
  expect(sent()).toHaveLength(1);
  expect(document.body.textContent).toContain('waiting for a reply to its questions above');
  await type('And the RCA?');
  expect(hint()).not.toBeNull();
});

it('does not blame the question of another patient for a refusal', async () => {
  await askedOn(A);
  await open(B);
  refuses(); // an answer of another tab, over at the progress check
  answers('Reading of this exam.');
  await type('And the LVEF?');
  expect(sent()).toHaveLength(3);
  expect(document.body.textContent).toContain('Reading of this exam.');
  expect(document.body.textContent).not.toContain('waiting for a reply');
});

it('says that an empty answer is an error, and does not break on it', async () => {
  await askedOn(A);
  await open(B);
  repository.CreateMessage.mockResolvedValueOnce('' as any);
  await type('And the LVEF?');
  expect(sent()).toHaveLength(2);
  expect(document.body.textContent).toContain('Failed to send message');
});

describe('only a reply on its own card closes a question', () => {
  const pending = {
    success: false,
    errorCode: 'chat_turn_in_progress',
    data: { code: 'question_pending' },
  };

  it('not a message with a number on another patient, also with a newer question', async () => {
    const older = await askedOn(A);
    await open(B);
    answers(asking(`c${++ids}`));
    await type('72M with chest pain, analyse this patient');
    expect(cards()).toEqual(['true', 'true']);
    expect(document.body.textContent).not.toContain('Closed: a reply was sent.');
    answers('Understood.');
    await press('Skip');
    expect(sent()[2].metadata.question_answer).toEqual({ question_id: older, skipped: true });
    expect(cards()).toEqual(['false', 'true']);
  });

  it('not a message with a number, when the question is from before the page was loaded', async () => {
    store('assistant', asking(`c${++ids}`));
    await open(B);
    answers('Reading of this exam.');
    await type('Any stenosis > 70%?');
    expect(cards()).toEqual(['true']);
    await open(A);
    expect(cards()).toEqual(['true']);
  });

  it('not a message refused on its own patient', async () => {
    store('assistant', asking(`c${++ids}`));
    await open(A);
    repository.CreateMessage.mockRejectedValueOnce(pending);
    await type('And the LVEF?');
    expect(cards()).toEqual(['true']);
  });

  it('not a stored message that is no reply: the chat backend decides whether it still holds', async () => {
    await askedOn(A);
    store('user', 'Typed in another tab on another exam');
    store('assistant', 'Invented answer.');
    await open(A);
    expect(cards()).toEqual(['true']);
    answers('Reading.');
    await type('And the LVEF?');
    expect(hint()).toBeNull();
    expect(sent()).toHaveLength(2);
  });

  it('a stored reply does; one that fits two cards closes none', async () => {
    store('assistant', asking('two-1'));
    store('user', 'Answers to your questions:\n- Why two-1?: Pain two-1');
    store('assistant', asking('two-2'));
    await open(A);
    expect(cards()).toEqual(['false', 'true']);
    store('assistant', asking('two-3'));
    store('user', "I'd rather not answer these questions now.");
    store('assistant', 'Understood.');
    await open(A);
    expect(cards()).toEqual(['false', 'true', 'true']);
  });

  it('not a reply that the chat backend did not keep', async () => {
    store('assistant', asking(`c${++ids}`));
    await open(B);
    answers(
      'Answer not kept: the patient of this question is not confirmed. Open the exam that it is about and give the answer there.'
    );
    await press('Skip');
    expect(cards()).toEqual(['true']);
    await open(A);
    expect(cards()).toEqual(['true']);
  });

  it('a refusal ties the question to the open exam, not to its patient', async () => {
    const NAMED = { study: '2.25.9', patient: '4711' };
    await askedOn(A, 'Patient 4711?');
    repository.CreateMessage.mockRejectedValueOnce(pending);
    await type('And the LVEF?');
    await type('And the RCA?');
    expect(hint()).not.toBeNull();
    // Of the patient named, and of the exam's own: neither is said nor held.
    await open(NAMED);
    expect(notes()).toEqual([]);
    await open(A2);
    expect(notes()).toEqual([]);
    const before = sent().length;
    answers('Reading.');
    await type('And the LVEF?');
    expect(sent()).toHaveLength(before + 1);
    expect(hint()).toBeNull();
  });
});
