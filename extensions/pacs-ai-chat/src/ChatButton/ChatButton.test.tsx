import React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import { FakeWebSocket, installFakeWebSocket } from '../ChatBox/testUtils/fakeWebSocket';
import { chatBoxLocales } from '../ChatBox/testUtils/chatBoxTranslation';
import ChatButton from './ChatButton';

// Patient safety: what the chat shows and sends belongs to the exam that is open. The exams,
// questions and answers are invented.

// The grid that the viewer renders with. Empty in the tests that go through the grid service.
const mockGridContext = React.createContext<any>({});
jest.mock('@pacs-ai/extension-core/src/hooks/useGridOnScreen', () => ({
  __esModule: true,
  default: () => jest.requireActual('react').useContext(mockGridContext),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => require('../ChatBox/testUtils/chatBoxTranslation').useTranslationMock(),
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

const repository = orchestratorRepository as jest.Mocked<typeof orchestratorRepository>;
const EN = chatBoxLocales['en-US'];
const A = '2.25.1';
const B = '2.25.2';

/** The two services of the viewer the chat follows, with one viewport. */
function viewer(first: string | null) {
  const listeners: Record<string, Set<() => void>> = {};
  const subscribe = (event: string, listener: () => void) => {
    (listeners[event] ??= new Set()).add(listener);
    return { unsubscribe: () => listeners[event].delete(listener) };
  };
  let open = first;
  const displaySet = () => ({
    displaySetInstanceUID: `ds-${open}`,
    StudyInstanceUID: open,
    SeriesInstanceUID: `${open}.1`,
    Modality: 'XA',
  });
  const services = {
    viewportGridService: {
      EVENTS: { ACTIVE_VIEWPORT_ID_CHANGED: 'active', GRID_STATE_CHANGED: 'grid' },
      subscribe,
      getState: () => ({
        activeViewportId: 'v1',
        viewports: new Map([
          ['v1', { viewportId: 'v1', displaySetInstanceUIDs: open ? [`ds-${open}`] : [] }],
        ]),
      }),
    },
    displaySetService: {
      EVENTS: { DISPLAY_SETS_CHANGED: 'sets' },
      subscribe,
      getActiveDisplaySets: () => (open ? [displaySet()] : []),
      getDisplaySetByUID: () => (open ? displaySet() : undefined),
    },
  };
  return {
    servicesManager: { services },
    listeners,
    show: (study: string | null, event = 'active') => {
      open = study;
      listeners[event]?.forEach(listener => listener());
    },
  };
}

const pass = (ms = 0) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
const page = () => {
  const body = document.body.cloneNode(true) as HTMLElement;
  body.querySelectorAll('style').forEach(node => node.remove());
  return body.textContent as string;
};
const input = () => document.querySelector('[data-cy="chat-input"]') as HTMLTextAreaElement;
const ask = async (value: string) => {
  fireEvent.change(input(), { target: { value } });
  await act(async () => {
    fireEvent.keyDown(input(), { key: 'Enter' });
  });
  await pass();
};
const history = (threadId: string) =>
  ({
    success: true,
    data: {
      thread_id: threadId,
      messages: [
        { message_id: `q-${threadId}`, role: 'user', content: `Question ${threadId}` },
        { message_id: `a-${threadId}`, role: 'assistant', content: `Answer ${threadId}` },
      ],
      feedback: [],
    },
  }) as any;
const never = () => new Promise<any>(() => undefined);

let open: ReturnType<typeof viewer>;
const openChat = async (first: string | null = A) => {
  open = viewer(first);
  render(<ChatButton servicesManager={open.servicesManager} />);
  await act(async () => {
    fireEvent.click(document.querySelector(`button[title="${EN.ChatToggle}"]`)!);
  });
  await pass();
};

installFakeWebSocket();
beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  (window as any).config = { chat: { streaming: true } };
  Element.prototype.scrollIntoView = jest.fn();
  (['log', 'warn', 'error'] as const).forEach(level =>
    jest.spyOn(console, level).mockImplementation(() => undefined)
  );
  repository.CreateThread.mockResolvedValue({ success: true, data: { thread_id: 'new' } } as any);
  repository.UploadDicomPayload.mockResolvedValue({ success: true, data: {} } as any);
  repository.ListChatThreads.mockImplementation(
    async ({ studyInstanceUID }) =>
      ({
        success: true,
        data: { threads: [{ thread_id: `of-${studyInstanceUID}`, title: 'T', message_count: 2 }] },
      }) as any
  );
  repository.GetChatThreadHistory.mockImplementation(async ({ threadId }) => history(threadId));
  repository.GetChatProgress.mockResolvedValue({
    success: true,
    data: { active: false, status: 'idle', steps: [] },
  } as any);
  const turn = async ({ turnId }: { turnId: string }) =>
    ({ success: true, data: { turn_id: turnId, status: 'running' } }) as any;
  repository.StartChatTurn.mockImplementation(turn);
  repository.GetChatTurn.mockImplementation(turn);
});
afterEach(() => {
  cleanup();
  delete (window as any).config;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('when another exam is opened', () => {
  it.each(['active', 'grid', 'sets'])(
    'takes the messages of the first one away before any answer of the network (%s)',
    async event => {
      await openChat();
      expect(page()).toContain(`Answer of-${A}`);
      repository.ListChatThreads.mockImplementation(never);
      repository.GetChatThreadHistory.mockImplementation(never);
      act(() => open.show(B, event));
      expect(page()).not.toContain(`of-${A}`);
      expect(page()).toContain(EN.ChatStarting);
    }
  );

  it('shows the chat of the second one, and that of the first when it is opened again', async () => {
    await openChat();
    act(() => open.show(B));
    await pass();
    expect(page()).toContain(`Answer of-${B}`);
    expect(page()).not.toContain(`of-${A}`);
    act(() => open.show(A));
    expect(page()).not.toContain(`of-${B}`);
    await pass();
    expect(page()).toContain(`Answer of-${A}`);
  });

  it.each([true, false])(
    'drops the answer that was being written (as a turn: %s)',
    async streaming => {
      (window as any).config = { chat: { streaming } };
      let answer: (value: any) => void = () => undefined;
      repository.CreateMessage.mockReturnValue(new Promise(resolve => (answer = resolve)));
      await openChat();
      await ask('Question about A');
      const socket = FakeWebSocket.last;
      act(() => socket?.accept());
      act(() => open.show(B));
      expect(page()).not.toContain('Question about A');
      answer({ success: true, data: { message: { role: 'assistant', content: 'Late answer' } } });
      act(() =>
        socket?.event({
          type: 'done',
          seq: 1,
          turn_id: repository.StartChatTurn.mock.calls[0][0].turnId,
          response: { message: { role: 'assistant', content: 'Late answer' } },
        })
      );
      await pass(1000);
      expect(page()).not.toContain('Late answer');
      expect(page()).toContain(`Answer of-${B}`);
    }
  );

  it('drops the chat of the first one that was still being read', async () => {
    let read: () => void = () => undefined;
    repository.GetChatThreadHistory.mockImplementationOnce(
      ({ threadId }) => new Promise(resolve => (read = () => resolve(history(threadId))))
    );
    await openChat();
    act(() => open.show(B));
    await pass();
    read();
    await pass();
    expect(page()).not.toContain(`of-${A}`);
    expect(page()).toContain(`Answer of-${B}`);
  });

  it('sends the next question in the chat of the second one, with its study', async () => {
    await openChat();
    act(() => open.show(B, 'grid'));
    await pass();
    await ask('Question about B');
    const [sent] = repository.StartChatTurn.mock.calls[0];
    expect(sent.threadId).toBe(`of-${B}`);
    expect(JSON.stringify(sent)).not.toContain(A);
  });

  it.each(['ListChatThreads', 'GetChatThreadHistory'] as const)(
    'does not wait for ever for %s',
    async request => {
      await openChat();
      repository[request].mockImplementation(never);
      act(() => open.show(B));
      await pass(31_000);
      expect(input().getAttribute('aria-disabled')).toBeNull();
      await ask('Question about B');
      expect(repository.StartChatTurn.mock.calls[0][0].threadId).toBe('new');
    }
  );
});

describe('when a double-click on a thumbnail opens an exam that is already loaded', () => {
  // The header renders with the grid; the grid service has it in an effect, and tells of it in a timeout.
  const loaded = [A, B].map(study => ({
    displaySetInstanceUID: `ds-${study}`,
    StudyInstanceUID: study,
    SeriesInstanceUID: `${study}.1`,
    Modality: 'US',
  }));
  const gridOf = (study: string) => ({
    activeViewportId: 'v1',
    viewports: new Map([['v1', { viewportId: 'v1', displaySetInstanceUIDs: [`ds-${study}`] }]]),
  });

  it('takes the chat of the last one away in the render that shows the new one', async () => {
    const committed: { header: string; page: string }[] = [];
    let show: (study: string) => void = () => undefined;
    open = viewer(A);
    const { services } = open.servicesManager;
    let known = gridOf(A);
    services.viewportGridService.getState = () => known as any;
    Object.assign(services.displaySetService, {
      getActiveDisplaySets: () => loaded,
      getDisplaySetByUID: (uid: string) =>
        loaded.find(({ displaySetInstanceUID }) => displaySetInstanceUID === uid),
    });
    const Viewer = () => {
      const [study, setStudy] = React.useState(A);
      show = setStudy;
      const grid = React.useMemo(() => gridOf(study), [study]);
      // Each time the screen changes, before any effect.
      React.useLayoutEffect(() => {
        committed.push({ header: study, page: page() });
      });
      React.useEffect(() => {
        known = grid;
      }, [grid]);
      return (
        <mockGridContext.Provider value={grid}>
          <h1>Exam {study}</h1>
          <ChatButton servicesManager={open.servicesManager} />
        </mockGridContext.Provider>
      );
    };
    render(<Viewer />);
    await act(async () => {
      fireEvent.click(document.querySelector(`button[title="${EN.ChatToggle}"]`)!);
    });
    await pass();
    expect(page()).toContain(`Answer of-${A}`);

    act(() => show(B));
    const last = committed[committed.length - 1];
    expect(last.header).toBe(B);
    expect(last.page).toContain(`Exam ${B}`);
    expect(last.page).not.toContain(`of-${A}`);

    // The chat that follows is the one of the new exam, read once.
    repository.ListChatThreads.mock.calls
      .slice(1)
      .forEach(([request]) => expect(request.studyInstanceUID).toBe(B));
    open.listeners.grid.forEach(listener => act(() => listener()));
    await pass();
    expect(page()).toContain(`Answer of-${B}`);
    expect(page()).not.toContain(`of-${A}`);
    expect(repository.ListChatThreads).toHaveBeenCalledTimes(2);
  });
});

describe('while no exam is open', () => {
  it('shows no message of the last one, and keeps its chat for when it is back', async () => {
    await openChat();
    await ask('Question about A');
    act(() => open.show(null, 'sets'));
    expect(page()).not.toMatch(/about A|of-/);
    act(() => open.show(A, 'sets'));
    await pass();
    expect(page()).toContain('Question about A');
    expect(FakeWebSocket.all).toHaveLength(1); // the answer is still followed
  });

  it('shows nothing of it when another one comes', async () => {
    await openChat();
    act(() => open.show(null, 'sets'));
    act(() => open.show(B, 'sets'));
    expect(page()).not.toContain(`of-${A}`);
    await pass();
    expect(page()).toContain(`Answer of-${B}`);
  });
});

it('keeps the chat when the same exam is shown in another way', async () => {
  await openChat();
  const reads = repository.GetChatThreadHistory.mock.calls.length;
  act(() => open.show(A, 'grid'));
  act(() => open.show(A, 'sets'));
  await pass();
  expect(page()).toContain(`Answer of-${A}`);
  expect(repository.GetChatThreadHistory).toHaveBeenCalledTimes(reads);
});
