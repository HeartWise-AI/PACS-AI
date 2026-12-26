import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import { getRequestToken } from '@pacs-ai/extension-core/src/service/pageSession';
import { FakeWebSocket, installFakeWebSocket } from '../testUtils/fakeWebSocket';
import { runTurn, turnRetryDelay } from './runTurn';
import type { RunTurnOptions, RunningTurn, TurnEnd, TurnView } from './runTurn';
import { newTurnScope, TURN_DEADLINE_MS } from './turnScope';

// What the cells of turnMachine.test.ts do not show: frames, and sequences of events.

jest.mock('@pacs-ai/extension-core/src/api/orchestratorRepository', () => ({
  __esModule: true,
  default: { StartChatTurn: jest.fn(), GetChatTurn: jest.fn(), CancelChatTurn: jest.fn() },
}));
jest.mock('@pacs-ai/extension-core/src/service/pageSession', () => ({
  getRequestToken: jest.fn(),
}));

const getTurn = orchestratorRepository.GetChatTurn as jest.Mock;
const token = getRequestToken as jest.Mock;
const TURN = '11111111-2222-4333-8444-555555555555';
const RESUME = { type: 'resume', turn_id: TURN };
const state = (status: string) => ({
  success: true,
  data: { turn_id: TURN, status, user_message_id: 'q1', message_id: 'a1' },
});
const event = (type: string, seq: unknown, more = {}) => ({ type, seq, turn_id: TURN, ...more });
const step = (id: number, status: string) => ({ id, key: 'plan', label: `Step ${id}`, status });
const answer = { status: 'success', message: { role: 'assistant', content: 'Invented' } };

let leave: () => void;
let turn: RunningTurn;
let ended: TurnEnd | undefined;
let view: TurnView;
let onAccepted: jest.Mock;
let onActivity: jest.Mock;
let onNoSteps: jest.Mock;
const pass = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
const follow = async (options: Partial<RunTurnOptions> = {}) => {
  const { scope, cancel } = newTurnScope('thread-1', TURN);
  leave = cancel;
  turn = runTurn({
    scope,
    accepted: true,
    onAccepted,
    onActivity,
    onNoSteps,
    onView: shown => (view = shown),
    ...options,
  });
  turn.end.then(end => (ended = end));
  await pass();
};
const shownSteps = () =>
  onActivity.mock.calls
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
  ended = undefined;
  [onAccepted, onActivity, onNoSteps] = [jest.fn(), jest.fn(), jest.fn()];
  token.mockReturnValue('invented-token');
  getTurn.mockResolvedValue(state('running'));
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('waits longer after each failure, at most 10 s', () => {
  expect([0, 1, 2, 3, 4, 5, 20].map(n => turnRetryDelay(n, () => 1))).toEqual([
    500, 1000, 2000, 4000, 8000, 10_000, 10_000,
  ]);
  expect(turnRetryDelay(2, () => 0)).toBe(1000);
});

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
  expect(onAccepted).toHaveBeenCalledWith('q1');
  socket.event(event('step', 2, { step: step(1, 'running') }));
  socket.event(event('step', 3, { step: step(2, 'running') }));
  socket.event(event('step', 4, { step: step(1, 'done') }));
  expect(shownSteps()).toEqual(['1 done', '2 running']);
  socket.event(event('later', 5)); // an event this page does not know
  socket.event(event('done', 6, { response: answer }));
  socket.drop(1000);
  await pass(60_000);
  expect(ended).toMatchObject({ state: 'done', response: answer, questionId: 'q1' });
  expect(FakeWebSocket.all).toHaveLength(1);
  expect(getTurn).not.toHaveBeenCalled();
  nothingLeft();
});

it('resumes after a cut from the last event, without repeating a step', async () => {
  await follow();
  FakeWebSocket.last.accept();
  FakeWebSocket.last.event(event('step', 2, { step: step(1, 'done') }));
  FakeWebSocket.last.drop(1006);
  expect(view).toEqual({ state: 'checking', accepted: true, lost: true });
  await pass(500);
  FakeWebSocket.last.accept();
  expect(FakeWebSocket.last.sent[1]).toEqual({ ...RESUME, after: 2 });
  FakeWebSocket.last.event(event('step', 2, { step: step(1, 'running') }));
  FakeWebSocket.last.event(event('step', 3, { step: step(2, 'running') }));
  expect(shownSteps()).toEqual(['1 done', '2 running']);
});

it.each([
  ['no turn id', { type: 'step', seq: 1 }],
  ['another turn', { type: 'done', seq: 1, turn_id: 'other-turn', response: answer }],
  ['no seq', event('done', undefined, { response: answer })],
  ['a seq that is not a whole number', event('done', 1.5, { response: answer })],
  ['a seq that is text', event('done', '7', { response: answer })],
  ['a list', []],
  ['null', null],
])('ignores a frame with %s', async (_, frame) => {
  await follow();
  FakeWebSocket.last.accept();
  FakeWebSocket.last.event(frame as object);
  FakeWebSocket.last.onmessage?.({ data: 'not JSON' });
  expect(ended).toBeUndefined();
  expect(onActivity).not.toHaveBeenCalled();
  FakeWebSocket.last.drop(1006);
  await pass(500);
  FakeWebSocket.last.accept();
  expect(FakeWebSocket.last.sent[1]).toEqual({ ...RESUME, after: 0 });
});

it.each([1006, 1012, 4401, 4403, 4404, 4429])(
  'polls the state every 3 s when two sockets in a row close with %s',
  async code => {
    await follow();
    FakeWebSocket.last.drop(code);
    await pass(500);
    FakeWebSocket.last.accept(); // a proxy that opens it and passes nothing
    FakeWebSocket.last.drop(code);
    await pass(1000);
    expect(view.state).toBe('poll');
    expect(onNoSteps).toHaveBeenCalledTimes(1);
    const { length } = getTurn.mock.calls;
    await pass(3000);
    expect(getTurn).toHaveBeenCalledTimes(length + 1);
    getTurn.mockResolvedValue(state('done'));
    await pass(3000);
    expect(ended).toMatchObject({ state: 'done', messageId: 'a1', questionId: 'q1' });
    expect(FakeWebSocket.all).toHaveLength(2);
    nothingLeft();
  }
);

it('uses the token stored now after a 4401, from the last step on', async () => {
  await follow();
  FakeWebSocket.last.accept();
  FakeWebSocket.last.event(event('step', 2, { step: step(1, 'running') }));
  token.mockReturnValue('newer-token');
  FakeWebSocket.last.drop(4401);
  await pass();
  FakeWebSocket.last.accept();
  expect(FakeWebSocket.last.sent).toEqual([
    { type: 'auth', token: 'newer-token' },
    { ...RESUME, after: 2 },
  ]);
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

it('keeps a socket that only pings, and never has two', async () => {
  await follow();
  FakeWebSocket.last.accept();
  for (let i = 0; i < 10; i++) {
    await pass(15_000);
    FakeWebSocket.last.event({ type: 'ping', turn_id: TURN });
  }
  expect(FakeWebSocket.all).toHaveLength(1);
  for (const code of [1006, 4429, 1012, 4401, 4403]) {
    const { last } = FakeWebSocket;
    last.accept();
    last.event({ type: 'ping', turn_id: TURN });
    last.drop(code);
    await pass(2000);
    expect(FakeWebSocket.last).not.toBe(last);
    expect(FakeWebSocket.most).toBe(1);
  }
});

it('asks again when a request hangs', async () => {
  getTurn.mockReturnValueOnce(new Promise(() => undefined));
  await follow({ accepted: false });
  await pass(15_500);
  expect(view.state).toBe('socket');
});

it.each([
  ['nothing answers', () => getTurn.mockRejectedValue({ status: undefined })],
  ['requests hang', () => getTurn.mockReturnValue(new Promise(() => undefined))],
  ['the turn runs for ever', () => undefined],
])('ends at the deadline when %s', async (_, given) => {
  given();
  await follow({ accepted: false });
  await pass(TURN_DEADLINE_MS - 1000);
  expect(ended).toBeUndefined();
  await pass(16_000);
  expect(ended).toMatchObject({ state: 'failed', shown: { text: 'AnswerUnknown' } });
  nothingLeft();
});

it('gives the answer that was stored while the page slept past the deadline', async () => {
  await follow();
  FakeWebSocket.last.accept();
  getTurn.mockResolvedValue(state('done'));
  jest.setSystemTime(Date.now() + TURN_DEADLINE_MS);
  await pass(TURN_DEADLINE_MS);
  expect(ended).toMatchObject({ state: 'done', messageId: 'a1' });
});

it('can be stopped again when the server did not take it', async () => {
  const cancel = orchestratorRepository.CancelChatTurn as jest.Mock;
  cancel.mockRejectedValueOnce({ status: 502 });
  await follow();
  await expect(turn.stop()).rejects.toEqual({ status: 502 });
  FakeWebSocket.last.accept();
  FakeWebSocket.last.event(event('done', 1, { stored: true, cancelled: true }));
  await pass();
  expect(ended).toMatchObject({ state: 'stopped', elsewhere: true }); // not by this page
});

it('sends no stop for a turn that has ended', async () => {
  const cancel = orchestratorRepository.CancelChatTurn as jest.Mock;
  cancel.mockReturnValue(new Promise(() => undefined));
  await follow();
  FakeWebSocket.last.accept();
  FakeWebSocket.last.event(event('done', 1, { response: answer }));
  turn.stop();
  await pass();
  expect(cancel).not.toHaveBeenCalled();
  nothingLeft();
});

it('waits half a second again after a failure between two answers', async () => {
  await follow();
  FakeWebSocket.last.drop(4400);
  await pass();
  for (let i = 0; i < 4; i++) {
    getTurn.mockRejectedValueOnce({ status: 502 });
    await pass(3000);
    const { length } = getTurn.mock.calls;
    await pass(500);
    expect(getTurn).toHaveBeenCalledTimes(length + 1);
  }
});

it('says once that the server has the question', async () => {
  await follow({ accepted: false });
  FakeWebSocket.last.drop(4400);
  await pass(30_000);
  expect(onAccepted.mock.calls).toEqual([['q1']]);
});

it.each([
  ['the state is asked', () => follow({ accepted: false })],
  ['the socket opens', () => follow()],
  [
    'the next look is due',
    async () => {
      await follow();
      FakeWebSocket.last.drop(1006);
    },
  ],
  [
    'it is polled',
    async () => {
      await follow();
      FakeWebSocket.last.drop(4400);
      await pass();
    },
  ],
])('leaves no timer or socket when the page goes on while %s', async (_, reach) => {
  await reach();
  leave();
  await pass();
  expect(ended).toEqual({ state: 'left' });
  nothingLeft();
});

it('waits longer each time for a socket that says hello and is cut, although the turn runs', async () => {
  await follow();
  const waits: number[] = [];
  for (let n = 0; n < 6; n++) {
    const { length } = FakeWebSocket.all;
    FakeWebSocket.last.accept();
    FakeWebSocket.last.event({ type: 'ping' });
    FakeWebSocket.last.drop(1012);
    let waited = 0;
    while (FakeWebSocket.all.length === length && waited < 20_000) {
      await pass(500);
      waited += 500;
    }
    waits.push(waited);
  }
  expect(waits).toEqual([500, 1000, 2000, 4000, 8000, 10_000]);
  // An event of the turn: the connection works again.
  FakeWebSocket.last.accept();
  FakeWebSocket.last.event(event('step', 2, { step: step(1, 'running') }));
  FakeWebSocket.last.drop(1012);
  const { length } = FakeWebSocket.all;
  await pass(500);
  expect(FakeWebSocket.all).toHaveLength(length + 1);
  leave();
  await pass();
  nothingLeft();
});
