import axios from 'axios';
import { Error as APIError } from '../api/dto';
import { handleSessionExpiredError } from './sessionExpirySession';
import { SIGN_OUT_TIMEOUT_MS } from './signOut';
import { logoutUser } from './userService';

jest.mock('axios', () => ({
  __esModule: true,
  default: { post: jest.fn(), create: jest.fn() },
}));
jest.mock('../api/tenantRepository', () => ({ __esModule: true, default: {} }));
jest.mock('../api/userRepository', () => ({ __esModule: true, default: {} }));

const TOKEN = 'test-session-token';
const post = axios.post as jest.Mock;
const answer = (status: number) =>
  status < 300 ? () => Promise.resolve({ status }) : () => Promise.reject({ response: { status } });
const noAnswer = (code: string) => () => Promise.reject({ code });

let warn: jest.SpyInstance;
const token = () => localStorage.getItem('sessionToken');

beforeEach(() => {
  post.mockReset();
  localStorage.clear();
  localStorage.setItem('sessionToken', TOKEN);
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

test.each<[string, Array<() => Promise<unknown>>, number, boolean]>([
  ['200', [answer(200)], 1, false],
  ['401, already gone', [answer(401)], 1, false],
  ['404, backend without the route', [answer(404)], 1, false],
  ['503 then 200', [answer(503), answer(200)], 2, false],
  ['503 then 401', [answer(503), answer(401)], 2, false],
  ['503 twice', [answer(503), answer(503)], 2, true],
  ['network error twice', [noAnswer('ERR_NETWORK'), noAnswer('ERR_NETWORK')], 2, true],
  ['timeout then 200', [noAnswer('ECONNABORTED'), answer(200)], 2, false],
  ['500', [answer(500)], 1, true],
])('%s: signed out in the browser', async (_name, answers, calls, warns) => {
  answers.forEach(reply => post.mockImplementationOnce(reply));
  const navigate = jest.fn();
  await logoutUser(navigate, 'tenant', false);

  expect(post).toHaveBeenCalledTimes(calls);
  expect(token()).toBeNull();
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledWith('/login?t=tenant');
  expect(warn).toHaveBeenCalledTimes(warns ? 1 : 0);
  expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN);
});

test('the route is called with the token, a timeout and no body, before the token is dropped', async () => {
  let tokenDuringCall: string | null = null;
  post.mockImplementation(async () => {
    tokenDuringCall = token();
    return { status: 200 };
  });
  await logoutUser(jest.fn(), 'tenant', false);
  expect(tokenDuringCall).toBe(TOKEN);
  expect(post).toHaveBeenCalledWith(expect.stringMatching(/\/v1\/iam\/logout$/), undefined, {
    headers: { Authorization: `Bearer ${TOKEN}` },
    timeout: SIGN_OUT_TIMEOUT_MS,
  });
});

test('a double click signs out once', async () => {
  post.mockImplementation(answer(200));
  const navigate = jest.fn();
  await Promise.all([logoutUser(navigate, 't', false), logoutUser(navigate, 't', false)]);
  expect(post).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledTimes(1);
});

test('without a session there is nothing to end on the server', () => {
  localStorage.clear();
  const navigate = jest.fn();
  logoutUser(navigate, 'tenant', false);
  expect(post).not.toHaveBeenCalled();
  expect(navigate).toHaveBeenCalledWith('/login?t=tenant');
});

test('a poll answered 401 during the sign-out does not report an expired session', async () => {
  const error = {
    config: { url: '/v1/studies' },
    response: { status: 401, data: { errorCode: APIError.UNAUTHORIZED_ACCESS } },
  };
  const redirect = jest.fn();
  let finish: (value: unknown) => void = () => undefined;
  post.mockImplementation(() => new Promise(resolve => (finish = resolve)));
  const signedOut = logoutUser(jest.fn(), 'tenant', false);

  expect(handleSessionExpiredError(error, { redirect })).toBe(true);
  expect(redirect).not.toHaveBeenCalled();
  finish({ status: 200 });
  await signedOut;

  // Afterwards an expired session is reported again.
  localStorage.setItem('sessionToken', TOKEN);
  handleSessionExpiredError(error, { redirect });
  expect(redirect).toHaveBeenCalledTimes(1);
});
