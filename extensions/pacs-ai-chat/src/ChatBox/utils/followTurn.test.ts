import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import { getRequestToken } from '@pacs-ai/extension-core/src/service/pageSession';
import { FakeWebSocket, installFakeWebSocket } from '../testUtils/fakeWebSocket';
import { followTurn, TURN_UNREACHABLE_MS, turnRetryDelay } from './followTurn';
import type { FollowTurnOptions, TurnEnd } from './followTurn';

jest.mock('@pacs-ai/extension-core/src/api/orchestratorRepository', () => ({
  __esModule: true,
  default: { GetChatTurn: jest.fn() },
}));
jest.mock('@pacs-ai/extension-core/src/service/pageSession', () => ({
  getRequestToken: jest.fn(),
}));

const getTurn = orchestratorRepository.GetChatTurn as jest.Mock;
const token = getRequestToken as jest.Mock;
const TURN = '11111111-2222-4333-8444-555555555555';
const RESUME = { type: 'resume', turn_id: TURN };
const state = (status: string, more = {}) => ({
  success: true,
  data: { turn_id: TURN, status, user_message_id: 'q1', message_id: 'a1', ...more },
});
const event = (type: string, seq: number, more = {}) => ({ type, seq, turn_id: TURN, ...more });
const step = (id: number, status: string) => ({ id, key: 'plan', label: `Step ${id}`, status });
const answer = { status: 'success', message: { role: 'assistant', content: 'Invented' } };

let abort: AbortController;
let ended: TurnEnd | undefined;
let calls: Record<'onAccepted' | 'onActivity' | 'onConnection' | 'onPolling', jest.Mock>;
const pass = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
const follow = async (options: Partial<FollowTurnOptions> = {}) => {
  followTurn({
    threadId: 'thread-1',
    turnId: TURN,
    signal: abort.signal,
    accepted: true,
    ...calls,
    ...options,
  }).then(end => {
    ended = end;
  });
  await pass();
};
const shownSteps = () =>
  calls.onActivity.mock.calls
    .at(-1)?.[0]
    .steps.map((shown: { id: number; status: string }) => `${shown.id} ${shown.status}`);
const nothingLeft = () => {
  expect(FakeWebSocket.open).toHaveLength(0);
  expect(jest.getTimerCount()).toBe(0);
};

installFakeWebSocket();
beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  jest.spyOn(Math, 'random').mockReturnValue(0.99999); // the longest delays
  abort = new AbortController();
  ended = undefined;
  calls = {
    onAccepted: jest.fn(),
    onActivity: jest.fn(),
    onConnection: jest.fn(),
    onPolling: jest.fn(),
  };
  token.mockReturnValue('invented-token');
  getTurn.mockResolvedValue(state('running'));
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('followTurn', () => {
  it('signs in, resumes, gives the steps by id, then the answer', async () => {
    await follow();
    const socket = FakeWebSocket.last;
    expect(socket.url).toMatch(/^wss?:\/\/.*\/v1\/orchestrator\/threads\/thread-1\/stream$/);
    expect(socket.url).not.toContain('invented-token');
    expect(socket.sent).toEqual([]);
    socket.accept();
    expect(socket.sent).toEqual([
      { type: 'auth', token: 'invented-token' },
      { ...RESUME, after: 0 },
    ]);
    socket.event(event('accepted', 1, { user_message_id: 'q1', at: '2026-12-25T10:00:00Z' }));
    expect(calls.onAccepted).toHaveBeenCalledWith('q1');
    socket.event(event('step', 2, { step: step(1, 'running') }));
    socket.event(event('step', 3, { step: step(2, 'running') }));
    socket.event(event('step', 4, { step: step(1, 'done') }));
    expect(shownSteps()).toEqual(['1 done', '2 running']);
    socket.event(event('later', 5)); // an event this page does not know
    socket.event(event('done', 6, { response: answer }));
    await pass();
    expect(ended).toEqual({ kind: 'answer', response: answer });
    nothingLeft();
  });

  it('resumes after a cut from the last event, without repeating a step', async () => {
    await follow();
    FakeWebSocket.last.accept();
    FakeWebSocket.last.event(event('step', 2, { step: step(1, 'done') }));
    FakeWebSocket.last.drop(1006);
    expect(calls.onConnection).toHaveBeenLastCalledWith(true);
    await pass(499);
    expect(FakeWebSocket.all).toHaveLength(1);
    await pass(1);
    FakeWebSocket.last.accept();
    expect(FakeWebSocket.last.sent[1]).toEqual({ ...RESUME, after: 2 });
    FakeWebSocket.last.event(event('step', 2, { step: step(1, 'running') }));
    expect(calls.onConnection).toHaveBeenLastCalledWith(false);
    FakeWebSocket.last.event(event('step', 3, { step: step(2, 'running') }));
    expect(shownSteps()).toEqual(['1 done', '2 running']);
    expect(getTurn).not.toHaveBeenCalled();
  });

  it('waits longer after each failure, at most 10 s', () => {
    expect([0, 1, 2, 3, 4, 5, 20].map(n => turnRetryDelay(n, () => 1))).toEqual([
      500, 1000, 2000, 4000, 8000, 10_000, 10_000,
    ]);
    expect(turnRetryDelay(2, () => 0)).toBe(1000);
  });

  it('polls the state every 3 s when two sockets in a row give nothing', async () => {
    await follow();
    FakeWebSocket.last.drop(1006);
    await pass(500);
    FakeWebSocket.last.accept(); // a proxy that opens it and passes nothing
    FakeWebSocket.last.drop(1006);
    await pass();
    expect(calls.onPolling).toHaveBeenCalledTimes(1);
    expect(getTurn).toHaveBeenCalledTimes(1);
    await pass(3000);
    expect(getTurn).toHaveBeenCalledTimes(2);
    getTurn.mockRejectedValueOnce({ status: 502 });
    await pass(3000);
    expect(calls.onConnection).toHaveBeenLastCalledWith(true);
    getTurn.mockResolvedValue(state('done'));
    await pass(3000);
    expect(ended).toEqual({ kind: 'stored', messageId: 'a1', questionId: 'q1' });
    expect(FakeWebSocket.all).toHaveLength(2);
    nothingLeft();
  });

  it('polls to the error of the turn', async () => {
    const error = { status: 503, detail: 'Invented', retryable: true };
    await follow();
    getTurn.mockResolvedValue(state('error', { error }));
    FakeWebSocket.last.drop(4400);
    await pass();
    expect(ended).toEqual({ kind: 'error', error });
  });

  it.each([
    ['a socket that does not open', 10_000, false],
    ['a silent socket', 40_000, true],
  ])('replaces %s', async (_, ms, opens) => {
    await follow();
    if (opens) {
      FakeWebSocket.last.accept();
    }
    await pass(ms + 500);
    expect(FakeWebSocket.all).toHaveLength(2);
    expect(FakeWebSocket.all[0].closed).toBe(true);
  });

  it('keeps a socket that only pings', async () => {
    await follow();
    FakeWebSocket.last.accept();
    for (let i = 0; i < 10; i++) {
      await pass(15_000);
      FakeWebSocket.last.event({ type: 'ping', turn_id: TURN });
    }
    expect(FakeWebSocket.all).toHaveLength(1);
  });

  describe('a question whose POST failed', () => {
    it('attaches to its turn when it runs', async () => {
      await follow({ accepted: false });
      expect(calls.onAccepted).toHaveBeenCalledWith('q1');
      FakeWebSocket.last.accept();
      expect(FakeWebSocket.last.sent[1]).toEqual({ ...RESUME, after: 0 });
    });

    it('gets the whole answer from the socket when it is done', async () => {
      getTurn.mockResolvedValue(state('done'));
      await follow({ accepted: false });
      FakeWebSocket.last.accept();
      FakeWebSocket.last.event(event('done', 4, { response: answer }));
      await pass();
      expect(ended).toEqual({ kind: 'answer', response: answer });
    });

    it.each([
      ['unknown', () => getTurn.mockResolvedValue(state('unknown'))],
      ['404', () => getTurn.mockRejectedValue({ status: 404, errorCode: 'chat_turn_not_found' })],
    ])('says that the server does not have it (%s)', async (_, reply) => {
      reply();
      await follow({ accepted: false });
      expect(ended).toEqual({ kind: 'unknown' });
      expect(FakeWebSocket.all).toHaveLength(0);
      nothingLeft();
    });

    it('does not say so when the server has no turns', async () => {
      getTurn.mockRejectedValue({ status: 404 });
      await follow({ accepted: false });
      expect(ended).toEqual({ kind: 'unreachable' });
    });

    it('asks until the server answers, and gives up in the end', async () => {
      getTurn.mockRejectedValue({ status: undefined });
      await follow({ accepted: false });
      expect(calls.onConnection).toHaveBeenLastCalledWith(true);
      await pass(TURN_UNREACHABLE_MS - 10_000);
      expect(ended).toBeUndefined();
      await pass(30_000);
      expect(ended).toEqual({ kind: 'unreachable' });
      nothingLeft();
    });
  });

  it('asks again about a question that may still be on its way', async () => {
    getTurn.mockResolvedValueOnce(state('unknown'));
    await follow({ accepted: false, patient: true });
    expect(ended).toBeUndefined();
    await pass(1000);
    expect(FakeWebSocket.all).toHaveLength(1);
  });

  describe('close codes', () => {
    it('4401: reads the token once more, then lets a request sign the user out', async () => {
      await follow();
      token.mockReturnValue('newer-token');
      FakeWebSocket.last.drop(4401);
      FakeWebSocket.last.accept();
      expect(FakeWebSocket.last.sent[0]).toEqual({ type: 'auth', token: 'newer-token' });
      getTurn.mockRejectedValue({ status: 401 });
      FakeWebSocket.last.drop(4401);
      await pass();
      expect(FakeWebSocket.all).toHaveLength(2);
      expect(ended).toEqual({ kind: 'signedOut' });
      nothingLeft();
    });

    it('sends nothing without a session', async () => {
      token.mockReturnValue(null);
      await follow();
      expect(FakeWebSocket.all).toHaveLength(0);
      expect(ended).toEqual({ kind: 'signedOut' });
    });

    it('4403: the conversation is not available', async () => {
      await follow();
      FakeWebSocket.last.drop(4403);
      await pass();
      expect(ended).toEqual({ kind: 'unavailable' });
      nothingLeft();
    });

    it.each([
      ['conversation', () => getTurn.mockRejectedValue({ status: 404 }), 'unavailable'],
      ['turn', () => getTurn.mockResolvedValue(state('unknown')), 'unknown'],
    ])('4404: no such %s', async (_, reply, kind) => {
      await follow();
      reply();
      FakeWebSocket.last.drop(4404);
      await pass();
      expect(ended).toEqual({ kind });
      expect(FakeWebSocket.all).toHaveLength(1);
      nothingLeft();
    });

    it('4409: the case session has ended', async () => {
      await follow();
      FakeWebSocket.last.drop(4409);
      await pass();
      expect(ended).toEqual({ kind: 'unavailable', caseEnded: true });
      expect(getTurn).not.toHaveBeenCalled();
      nothingLeft();
    });

    it('409 to a request: the case session has ended', async () => {
      getTurn.mockRejectedValue({ status: 409 });
      await follow({ accepted: false });
      expect(ended).toEqual({ kind: 'unavailable', caseEnded: true });
    });

    // The gateway checks the session again every 15 s.
    describe('on a socket that has worked for a while', () => {
      beforeEach(async () => {
        await follow();
        FakeWebSocket.last.accept();
        FakeWebSocket.last.event(event('step', 2, { step: step(1, 'running') }));
        await pass(15_000);
      });

      it('4401: goes on with the newer token, after the last step', async () => {
        token.mockReturnValue('newer-token');
        FakeWebSocket.last.drop(4401);
        FakeWebSocket.last.accept();
        expect(FakeWebSocket.last.sent).toEqual([
          { type: 'auth', token: 'newer-token' },
          { ...RESUME, after: 2 },
        ]);
        FakeWebSocket.last.event(event('done', 3, { response: answer }));
        await pass();
        expect(ended).toEqual({ kind: 'answer', response: answer });
        expect(FakeWebSocket.all).toHaveLength(2);
      });

      it('4401 again: the session has ended', async () => {
        FakeWebSocket.last.drop(4401);
        FakeWebSocket.last.accept();
        getTurn.mockRejectedValue({ status: 401 });
        FakeWebSocket.last.drop(4401);
        await pass();
        expect(ended).toEqual({ kind: 'signedOut' });
        expect(FakeWebSocket.all).toHaveLength(2);
        nothingLeft();
      });

      it('4403: stops', async () => {
        FakeWebSocket.last.drop(4403);
        await pass();
        expect(ended).toEqual({ kind: 'unavailable' });
        nothingLeft();
      });
    });

    it('1000 after the answer changes nothing', async () => {
      await follow();
      const socket = FakeWebSocket.last;
      socket.accept();
      socket.event(event('done', 1, { response: answer }));
      socket.drop(1000);
      await pass(60_000);
      expect(ended).toEqual({ kind: 'answer', response: answer });
      expect(FakeWebSocket.all).toHaveLength(1);
      expect(getTurn).not.toHaveBeenCalled();
      expect(calls.onConnection).not.toHaveBeenCalledWith(true);
    });

    it('4429: waits and connects again, however often', async () => {
      await follow();
      for (const delay of [500, 1000, 2000, 4000]) {
        const { length } = FakeWebSocket.all;
        FakeWebSocket.last.drop(4429);
        await pass(delay - 1);
        expect(FakeWebSocket.all).toHaveLength(length);
        await pass(1);
        expect(FakeWebSocket.all).toHaveLength(length + 1);
      }
      expect(calls.onPolling).not.toHaveBeenCalled();
    });

    it('1012: asks for the state, then connects again', async () => {
      await follow();
      getTurn.mockRejectedValueOnce({ status: 502 });
      FakeWebSocket.last.drop(1012);
      await pass(500);
      expect(getTurn).toHaveBeenCalledTimes(1);
      expect(FakeWebSocket.all).toHaveLength(1);
      await pass(1000);
      expect(getTurn).toHaveBeenCalledTimes(2);
      expect(FakeWebSocket.all).toHaveLength(2);
      expect(calls.onPolling).not.toHaveBeenCalled();
    });

    it.each([1000, 1009])('%s without an end: the state is asked', async code => {
      await follow();
      getTurn.mockResolvedValue(state('done'));
      FakeWebSocket.last.drop(code);
      await pass();
      expect(ended).toEqual({ kind: 'stored', messageId: 'a1', questionId: 'q1' });
    });
  });

  it('never has two sockets at a time', async () => {
    await follow();
    for (const reason of [1006, 4429, 1012, 4401, 'silence'] as const) {
      const { last } = FakeWebSocket;
      last.accept();
      last.event({ type: 'ping', turn_id: TURN });
      if (reason === 'silence') {
        await pass(40_000);
      } else {
        last.drop(reason);
      }
      await pass(2000);
      expect(FakeWebSocket.last).not.toBe(last);
      expect(FakeWebSocket.open).toHaveLength(1);
      expect(FakeWebSocket.most).toBe(1);
    }
  });

  it('reads an end that is only stored', async () => {
    await follow();
    FakeWebSocket.last.accept();
    FakeWebSocket.last.event(
      event('done', 1, { stored: true, cancelled: true, message_id: 'a1', user_message_id: 'q1' })
    );
    await pass();
    expect(ended).toEqual({ kind: 'stored', messageId: 'a1', questionId: 'q1', cancelled: true });
  });

  it.each([
    ['connected', () => FakeWebSocket.last.accept()],
    ['waiting to connect again', () => FakeWebSocket.last.drop(1006)],
    ['waiting to ask again', () => FakeWebSocket.last.drop(4400)],
  ])('leaves no timer or socket when the page goes on, %s', async (_, reach) => {
    await follow();
    reach();
    await pass();
    abort.abort();
    await pass();
    expect(ended).toEqual({ kind: 'left' });
    nothingLeft();
  });
});
