import Api from '../pacsAPIAxios';
import { chatStreamingEnabled, chatStreamURL } from './chatStream';
import orchestratorRepository from './orchestratorRepository';

jest.mock('../pacsAPIAxios');

const TURN = '11111111-2222-4333-8444-555555555555';
const turn = { threadId: 'thread-1', turnId: TURN };
const api = (methods: Record<string, unknown>) =>
  (Api as unknown as jest.Mock).mockReturnValue(methods);
const refuse = (failure: unknown) => {
  const reject = () => Promise.reject(failure);
  api({ post: reject, get: reject });
};

describe('CreateMessage failures', () => {
  const send = () => orchestratorRepository.CreateMessage({ threadId: 't', message: 'Invented' });

  it('adds the HTTP status, which the body of the gateway does not have', async () => {
    const data = { success: false, message: 'Invented.', errorCode: 'chat_upstream_error' };
    refuse({ response: { status: 502, data } });
    await expect(send()).rejects.toEqual({ ...data, status: 502 });
  });

  it.each(['<html>504</html>', '', undefined])(
    'gives the status of an answer without a JSON body (%s)',
    async data => {
      refuse({ response: { status: 504, data } });
      await expect(send()).rejects.toEqual({ status: 504 });
    }
  );

  it('has no status without an HTTP answer', async () => {
    refuse({ message: 'Network Error' });
    await expect(send()).rejects.toEqual({ status: undefined });
  });

  it('sends no turn_id', async () => {
    const post = jest.fn().mockResolvedValue({ data: { success: true } });
    api({ post });
    await send();
    expect(post).toHaveBeenCalledWith('/v1/orchestrator/threads/t/chat', {
      message: 'Invented',
      metadata: undefined,
    });
  });
});

describe('chat turns', () => {
  it('uses the routes of the gateway', async () => {
    const post = jest.fn().mockResolvedValue({ data: { success: true } });
    const get = jest.fn().mockResolvedValue({ data: { success: true } });
    api({ post, get });
    await orchestratorRepository.StartChatTurn({
      ...turn,
      message: 'Invented',
      metadata: { a: 1 },
    });
    await orchestratorRepository.GetChatTurn(turn);
    await orchestratorRepository.CancelChatTurn(turn);
    expect(post.mock.calls).toEqual([
      [
        '/v1/orchestrator/threads/thread-1/chat',
        { message: 'Invented', metadata: { a: 1 }, turn_id: TURN },
      ],
      [`/v1/orchestrator/threads/thread-1/turns/${TURN}/cancel`],
    ]);
    expect(get).toHaveBeenCalledWith(`/v1/orchestrator/threads/thread-1/turns/${TURN}`);
  });

  it.each([
    [
      'gateway',
      { errorCode: 'chat_turn_in_progress', data: { code: 'turn_running', turn_id: TURN } },
    ],
    ['chat service', { detail: { code: 'turn_running', message: 'Busy', turn_id: TURN } }],
  ])('reads which turn runs from a 409 of the %s', async (_, data) => {
    refuse({ response: { status: 409, data } });
    await expect(
      orchestratorRepository.StartChatTurn({ ...turn, message: 'Invented' })
    ).rejects.toMatchObject({ status: 409, code: 'turn_running', runningTurnId: TURN });
  });

  it('knows no turn when the running one was sent without an id', async () => {
    refuse({
      response: { status: 409, data: { detail: { code: 'turn_running', turn_id: null } } },
    });
    await expect(
      orchestratorRepository.StartChatTurn({ ...turn, message: 'Invented' })
    ).rejects.toEqual({ status: 409, code: 'turn_running' });
  });

  it.each([
    [{ message: 'Network Error' }, undefined],
    [{ response: { status: 504, data: '<html>' } }, 504],
  ])('keeps the status of a failure', async (failure, status) => {
    refuse(failure);
    await expect(orchestratorRepository.GetChatTurn(turn)).rejects.toEqual({ status });
  });
});

describe('the event socket', () => {
  const { APP_PUBLIC_API_URL } = process.env;
  afterEach(() => {
    process.env.APP_PUBLIC_API_URL = APP_PUBLIC_API_URL;
    delete (window as any).config;
  });

  it.each([
    ['https://viewer.example/api', 'wss://viewer.example/api'],
    ['http://viewer.example/api/', 'ws://viewer.example/api'],
    ['/api', 'ws://localhost/api'],
  ])('is on the host of the API (%s)', (base, expected) => {
    process.env.APP_PUBLIC_API_URL = base;
    expect(chatStreamURL('thread-1')).toBe(`${expected}/v1/orchestrator/threads/thread-1/stream`);
  });

  it('is off unless the site turns it on', () => {
    expect(chatStreamingEnabled()).toBe(false);
    (window as any).config = { chat: {} };
    expect(chatStreamingEnabled()).toBe(false);
    (window as any).config = { chat: { streaming: true } };
    expect(chatStreamingEnabled()).toBe(true);
  });
});
