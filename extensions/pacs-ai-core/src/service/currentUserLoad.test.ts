import { CURRENT_USER_RETRY_WAITS_MS, loadCurrentUser } from './currentUserLoad';
import { isSigningOut } from './signOut';

jest.mock('./signOut', () => ({ isSigningOut: jest.fn(() => false) }));

const user = { success: true, data: { id: 'user-a' } };
const down = { status: 503, message: 'Unavailable' };
const load = jest.fn();
let controller: AbortController;
let outcome: string | undefined;

const start = () => {
  controller = new AbortController();
  outcome = undefined;
  void loadCurrentUser(async () => [await load()] as const, controller.signal).then(result => {
    outcome = result.outcome;
  });
  return jest.advanceTimersByTimeAsync(0);
};
const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  jest.useFakeTimers();
  load.mockReset();
  (isSigningOut as jest.Mock).mockReturnValue(false);
  localStorage.setItem('sessionToken', 'token-a');
});

afterEach(() => {
  jest.useRealTimers();
  localStorage.clear();
});

test.each([
  ['an aborted request or a network error', { status: null }],
  ['a 500', { status: 500, errorCode: 'INTERNAL_SERVER_ERROR' }],
  ['a 502 without a JSON body', { status: 502 }],
  ['a 503', down],
])('tries again after %s', async (_label, error) => {
  load.mockRejectedValueOnce(error).mockResolvedValue(user);
  await start();
  await advance(1_999);
  expect(load).toHaveBeenCalledTimes(1);
  expect(outcome).toBeUndefined();

  await advance(1);
  expect(load).toHaveBeenCalledTimes(2);
  expect(outcome).toBe('loaded');
});

test.each([
  ['UNAUTHORIZED_ACCESS', { status: 401, errorCode: 'UNAUTHORIZED_ACCESS' }],
  ['ACCOUNT_SUSPENDED', { status: 403, errorCode: 'ACCOUNT_SUSPENDED' }],
  ['ACCOUNT_SUSPENDED with a 5xx', { status: 503, errorCode: 'ACCOUNT_SUSPENDED' }],
  ['POLICY_ACCEPTANCE_REQUIRED', { status: 428, errorCode: 'POLICY_ACCEPTANCE_REQUIRED' }],
  ['a 401 without a code', { status: 401 }],
  ['a 403 without a code', { status: 403 }],
  ['a 404', { status: 404, errorCode: 'MISSING_RECORD' }],
  ['an error that is not an answer', new TypeError('unexpected')],
])('signs out at once on %s', async (_label, error) => {
  load.mockRejectedValue(error);
  await start();
  expect(outcome).toBe('signed-out');
  await advance(120_000);
  expect(load).toHaveBeenCalledTimes(1);
});

test('does not sign out when the request says that its session was ended or replaced', async () => {
  // As while the password is changed: the old session is still stored then.
  load.mockRejectedValue({ status: 401, errorCode: 'SESSION_ENDED' });
  await start();
  expect(outcome).toBe('stopped');
  await advance(120_000);
  expect(load).toHaveBeenCalledTimes(1);
});

test.each([
  ['success false', { success: false, data: { id: 'user-a' } }],
  ['no data', { success: true }],
  ['null data', { success: true, data: null }],
  ['empty data', { success: true, data: {} }],
])('signs out at once on a 200 with %s', async (_label, answer) => {
  load.mockResolvedValue(answer);
  await start();
  expect(outcome).toBe('signed-out');
});

test('gives up and signs out after six tries in a minute', async () => {
  load.mockRejectedValue(down);
  await start();
  const total = CURRENT_USER_RETRY_WAITS_MS.reduce((sum, ms) => sum + ms, 0);
  expect(total).toBe(60_000);

  await advance(total - 1);
  expect(load).toHaveBeenCalledTimes(5);
  expect(outcome).toBeUndefined();

  await advance(1);
  expect(load).toHaveBeenCalledTimes(6);
  expect(outcome).toBe('signed-out');
  await advance(120_000);
  expect(load).toHaveBeenCalledTimes(6);
});

describe.each([
  ['another session took over', () => localStorage.setItem('sessionToken', 'token-b'), 'stopped'],
  ['the session was signed out', () => localStorage.removeItem('sessionToken'), 'signed-out'],
  ['a sign-out started', () => (isSigningOut as jest.Mock).mockReturnValue(true), 'stopped'],
  ['the page was left', () => controller.abort(), 'stopped'],
])('when %s', (_label, change, expected) => {
  test('between two tries: does not ask again', async () => {
    load.mockRejectedValueOnce(down).mockResolvedValue(user);
    await start();
    change();
    await advance(120_000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(outcome).toBe(expected);
  });

  test.each(['answer', 'refusal'])('during a request: does not use its %s', async kind => {
    let settle: () => void = () => undefined;
    load.mockReturnValue(
      new Promise((resolve, reject) => {
        settle = () => (kind === 'answer' ? resolve(user) : reject({ status: 401 }));
      })
    );
    await start();
    change();
    settle();
    await advance(0);
    expect(outcome).toBe(expected);
  });
});

test('leaving the page clears the timer', async () => {
  load.mockRejectedValue(down);
  await start();
  expect(jest.getTimerCount()).toBe(1);
  controller.abort();
  expect(jest.getTimerCount()).toBe(0);
});

test('without a stored session, a failure signs out', async () => {
  localStorage.clear();
  load.mockRejectedValue(down);
  await start();
  expect(outcome).toBe('signed-out');
  expect(load).toHaveBeenCalledTimes(1);
});

test('a storage that cannot be read does not sign out', async () => {
  const block = () =>
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
  load.mockRejectedValue(down);
  const atTheStart = block();
  await start();
  atTheStart.mockRestore();
  expect(outcome).toBe('stopped');

  await start();
  expect(outcome).toBeUndefined();
  const betweenTwoTries = block();
  await advance(2_000);
  betweenTwoTries.mockRestore();
  expect(outcome).toBe('stopped');
});
