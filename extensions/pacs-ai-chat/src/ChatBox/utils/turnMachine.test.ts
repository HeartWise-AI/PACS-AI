import orchestratorRepository from '@pacs-ai/extension-core/src/api/orchestratorRepository';
import { getRequestToken } from '@pacs-ai/extension-core/src/service/pageSession';
import { FakeWebSocket, installFakeWebSocket } from '../testUtils/fakeWebSocket';
import { runTurn } from './runTurn';
import type { RunningTurn, TurnEnd, TurnView } from './runTurn';
import { closeEvent, failureEvent, tableRow, TURN_TABLE } from './turnMachine';
import type { ActiveState, TurnEvent } from './turnMachine';
import { newTurnScope, TURN_DEADLINE_MS } from './turnScope';

jest.mock('@pacs-ai/extension-core/src/api/orchestratorRepository', () => ({
  __esModule: true,
  default: { StartChatTurn: jest.fn(), GetChatTurn: jest.fn(), CancelChatTurn: jest.fn() },
}));
jest.mock('@pacs-ai/extension-core/src/service/pageSession', () => ({
  getRequestToken: jest.fn(),
}));

// What must happen, written apart from the table of the code. Each cell is run: the turn is
// brought to the state, the server does what the event is, and the next state, the time of
// the next request and what the user reads are looked at.
//   .    nothing changes
//   x    cannot happen in that state (there is no such request or socket then)
// "then" is when the next request goes out. "reads": for an end, the text and whether it can
// be sent again (same or new id, open: found again after a reload); else, whether the user
// is told that the connection is lost.
const EXPECTED = `
event           | sending     | checking    | socket      | poll        | then     | reads
posted          | socket      | .           | .           | .           |          | ok
answered        | done        | done        | done        | done        |          |
postLost        | checking    | .           | .           | .           | now      | lost
refused         | failed      | .           | .           | .           |          | (refusal) same
running         | socket      | socket      | x           | x           |          | ok
runningNoSocket | x           | poll        | x           | poll        | interval | ok
done            | done        | done        | x           | done        |          |
error           | failed      | failed      | x           | failed      |          | (status) new
unknown         | .           | failed      | x           | failed      |          | MessageNotStored same
unknownYet      | x           | checking    | x           | x           | backoff  | ok
noTurns         | .           | failed      | x           | x           |          | AnswerUnknown same open
gone            | .           | unavailable | x           | unavailable |          | ChatErrorConversation none
caseEnded       | .           | unavailable | x           | unavailable |          | ChatErrorCaseEnded none
signedOut       | .           | failed      | failed      | failed      |          | ChatErrorSignedOut same open
redirected      | .           | failed      | x           | failed      |          | AnswerUnknown same open
noAnswer        | .           | checking    | x           | poll        | backoff  | lost
tooLate         | x           | failed      | x           | x           |          | AnswerUnknown same open
event           | x           | x           | socket      | x           |          | ok
eventDone       | x           | x           | done        | x           |          |
eventError      | x           | x           | failed      | x           |          | (status) new
close4401       | x           | x           | checking    | x           | now      | lost
close4403       | x           | x           | checking    | x           | now      | lost
close4404       | x           | x           | checking    | x           | now      | lost
close4409       | x           | x           | unavailable | x           |          | ChatErrorCaseEnded none
close4429       | x           | x           | checking    | x           | backoff  | lost
close1012       | x           | x           | checking    | x           | backoff  | lost
closeFinal      | x           | x           | checking    | x           | now      | lost
closeLost       | x           | x           | checking    | x           | backoff  | lost
stopTaken       | .           | .           | .           | poll        | now      | ok
stopEnded       | stopped     | stopped     | stopped     | stopped     |          | AnswerStopped none
cutElsewhere    | stopped     | stopped     | stopped     | stopped     |          | AnswerNotReceived new
deadline        | checking    | checking    | checking    | checking    | now      |
`;
const STATES: ActiveState[] = ['sending', 'checking', 'socket', 'poll'];
const rows = EXPECTED.trim()
  .split('\n')
  .slice(1)
  .map(line => line.split('|').map(cell => cell.trim()))
  .map(([event, ...cells]) => ({
    event: event as TurnEvent,
    next: Object.fromEntries(STATES.map((state, i) => [state, cells[i]])),
    then: cells[4],
    reads: cells[5],
  }));

const start = orchestratorRepository.StartChatTurn as jest.Mock;
const get = orchestratorRepository.GetChatTurn as jest.Mock;
const cancel = orchestratorRepository.CancelChatTurn as jest.Mock;
const token = getRequestToken as jest.Mock;
const TURN = '11111111-2222-4333-8444-555555555555';
const turnIs = (status: string) => ({
  success: true,
  data: { turn_id: TURN, status, user_message_id: 'q1', message_id: 'a1' },
});
const WHOLE = { status: 'success', message: { role: 'assistant', content: 'Invented' } };

interface Answer {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}
const pending = (mock: jest.Mock, among: Answer[]) =>
  mock.mockImplementation(() => new Promise((resolve, reject) => among.push({ resolve, reject })));
let posts: Answer[];
let gets: Answer[];
let turn: RunningTurn;
let leave: () => void;
let ended: TurnEnd | undefined;
let view: TurnView;
const pass = (ms = 0) => jest.advanceTimersByTimeAsync(ms);

const run = async (options = {}, deadline = TURN_DEADLINE_MS) => {
  leave(); // a cell that needs another start
  await pass();
  ended = undefined;
  const { scope, cancel: abort } = newTurnScope('thread-1', TURN);
  leave = abort;
  turn = runTurn({
    scope: { ...scope, deadline: Date.now() + deadline },
    onView: shown => (view = shown),
    ...options,
  });
  turn.end.then(end => (ended = end));
  await pass();
};
const lastGet = () => gets[gets.length - 1];
const answerGet = async (status: string) => {
  lastGet().resolve(turnIs(status));
  await pass();
};
const failGet = async (failure: object) => {
  lastGet().reject(failure);
  await pass();
};

/** Brings a turn to a state, its POST still without an answer, a GET waiting where there is one. */
const reach = async (state: ActiveState, deadline?: number) => {
  await run({ request: { threadId: 'thread-1', message: 'Invented' } }, deadline);
  await pass(20_000); // the state of the turn is looked at
  if (state === 'sending') {
    return;
  }
  await answerGet('running');
  FakeWebSocket.last.accept();
  if (state === 'socket') {
    return;
  }
  FakeWebSocket.last.drop(1000);
  await pass();
  if (state === 'checking') {
    return;
  }
  await answerGet('running');
  await pass(3000);
};

const event = (more: object) =>
  FakeWebSocket.last.event({ turn_id: TURN, seq: 1, at: '2026-12-25T10:00:00Z', ...more });
const close = (code: number) => () => FakeWebSocket.last.drop(code);
/** Not accepted yet: found after a lost POST, or after a reload. */
const reachUnaccepted = (patient: boolean) => run({ patient });

const FIRE: Record<TurnEvent, (state: ActiveState) => unknown> = {
  posted: () => posts[0].resolve(turnIs('running')),
  answered: () => posts[0].resolve({ success: true, data: WHOLE }),
  postLost: () => posts[0].reject({ status: 502 }),
  refused: () => posts[0].reject({ status: 422 }),
  running: async state => {
    if (state === 'checking') {
      // Not after a 1000, which rules sockets out.
      await reachUnaccepted(false);
    }
    await answerGet('running');
  },
  runningNoSocket: () => answerGet('running'),
  done: () => answerGet('done'),
  error: () => answerGet('error'),
  unknown: () => answerGet('unknown'),
  unknownYet: async () => {
    await reachUnaccepted(true);
    await answerGet('unknown');
  },
  noTurns: async state => {
    if (state === 'checking') {
      await reachUnaccepted(false);
    }
    await failGet({ status: 404 });
  },
  gone: () => failGet({ status: 403 }),
  caseEnded: () => failGet({ status: 409 }),
  signedOut: async state => {
    if (state === 'socket') {
      await reachUnaccepted(false);
      token.mockReturnValue(null);
      await answerGet('running');
    } else {
      await failGet({ status: 401 });
    }
  },
  redirected: () => failGet({ status: 403, errorCode: 'POLICY_ACCEPTANCE_REQUIRED' }),
  noAnswer: () => failGet({ status: 502 }),
  tooLate: async () => {
    await reach('checking', 30_000);
    await pass(10_000);
    await answerGet('running');
  },
  event: () => event({ type: 'step', step: { id: 1, key: 'a', label: 'A', status: 'running' } }),
  eventDone: () => event({ type: 'done', response: WHOLE }),
  eventError: () => event({ type: 'error', status: 500 }),
  close4401: close(4401),
  close4403: close(4403),
  close4404: close(4404),
  close4409: close(4409),
  close4429: close(4429),
  close1012: close(1012),
  closeFinal: close(1009),
  closeLost: close(1006),
  stopTaken: () => turn.stop(),
  stopEnded: async state => {
    await turn.stop();
    if (state === 'socket') {
      event({ type: 'done', stored: true, cancelled: true });
    } else {
      await answerGet('done');
    }
  },
  cutElsewhere: async state => {
    if (state === 'socket') {
      event({ type: 'done', stored: true, cancelled: true });
    } else {
      const { data } = turnIs('done');
      lastGet().resolve({ success: true, data: { ...data, cancelled: true } });
    }
  },
  deadline: async state => {
    await reach(state, 30_000);
    await pass(state === 'poll' ? 7000 : 10_000);
  },
};

installFakeWebSocket();
beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  jest.spyOn(Math, 'random').mockReturnValue(0.99999); // the longest delays
  leave = () => undefined;
  posts = [];
  gets = [];
  ended = undefined;
  pending(start, posts);
  pending(get, gets);
  cancel.mockResolvedValue(turnIs('running'));
  token.mockReturnValue('invented-token');
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('names every event of the table once', () => {
  expect(rows.map(({ event: name }) => name).sort()).toEqual(Object.keys(TURN_TABLE).sort());
});

const cells = rows.flatMap(({ event: name, next, then, reads }) =>
  STATES.map(state => ({ name, state, next: next[state], then, reads }))
);

it.each(cells.filter(({ next }) => next === 'x'))('$name does not exist in $state', cell => {
  expect(tableRow(cell.name)[cell.state]).toBeNull();
});

it.each(cells.filter(({ next }) => next !== 'x'))(
  '$state, $name: $next',
  async ({ name, state, next, then, reads }) => {
    await reach(state);
    expect(view.state).toBe(state);
    const asked = gets.length;
    await FIRE[name](state);
    await pass();

    if (next === '.') {
      expect(view.state).toBe(state);
      expect(ended).toBeUndefined();
      expect(tableRow(name)[state]).toBeNull();
      return;
    }
    expect(view.state).toBe(next);
    if (ended) {
      expect(ended.state).toBe(next);
      const { text, again, open } = ended.shown ?? {};
      const unsaid = ended.refusal ? '(refusal)' : '(status)';
      expect(
        ended.shown ? [text ?? unsaid, again, open && 'open'].filter(Boolean).join(' ') : ''
      ).toBe(reads);
      // Nothing goes on after the end.
      expect(FakeWebSocket.open).toHaveLength(0);
      expect(jest.getTimerCount()).toBe(0);
      return;
    }
    if (reads) {
      expect(view.lost ? 'lost' : 'ok').toBe(reads);
    }
    expect(FakeWebSocket.open).toHaveLength(next === 'socket' ? 1 : 0);
    if (then === 'now') {
      expect(gets.length).toBeGreaterThan(asked);
    } else if (then) {
      const count = gets.length;
      const ms = then === 'backoff' ? 500 : 3000;
      await pass(ms - 1);
      expect(gets).toHaveLength(count);
      await pass(1);
      expect(gets).toHaveLength(count + 1);
    }
  }
);

// The gateway's 404 is about the conversation. A turn it does not know is "unknown", with 200.
it.each([
  [{ status: 401 }, 'signedOut', 'signedOut'],
  [{ status: 403, errorCode: 'chat_turn_forbidden' }, 'gone', 'gone'],
  [{ status: 403, errorCode: 'ACCOUNT_SUSPENDED' }, 'redirected', 'redirected'],
  [{ status: 404, errorCode: 'chat_turn_not_found' }, 'gone', 'gone'],
  [{ status: 404 }, 'noTurns', 'gone'],
  [{ status: 409 }, 'caseEnded', 'caseEnded'],
  [{ status: 429 }, 'noAnswer', 'noAnswer'],
  [{ status: 502 }, 'noAnswer', 'noAnswer'],
  [{}, 'noAnswer', 'noAnswer'],
])('GET refused with %j', (failure, before, after) => {
  expect(failureEvent(failure, false)).toBe(before);
  expect(failureEvent(failure, true)).toBe(after);
});

it('knows every close code of the gateway', () => {
  expect(
    Object.fromEntries(
      [1000, 1006, 1009, 1011, 1012, 1013, 4400, 4401, 4403, 4404, 4409, 4429].map(code => [
        code,
        closeEvent(code),
      ])
    )
  ).toEqual({
    1000: 'closeFinal',
    1006: 'closeLost',
    1009: 'closeFinal',
    1011: 'closeLost',
    1012: 'close1012',
    1013: 'closeLost',
    4400: 'closeFinal',
    4401: 'close4401',
    4403: 'close4403',
    4404: 'close4404',
    4409: 'close4409',
    4429: 'close4429',
  });
});
