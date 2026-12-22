import axios from 'axios';
import { Error as APIError } from '../api/dto';
import pacsAPIAxios from '../pacsAPIAxios';
import { SIGN_OUT_TIMEOUT_MS } from './signOut';
import { logoutUser } from './userService';

jest.mock('../api/tenantRepository', () => ({ __esModule: true, default: {} }));
jest.mock('../api/userRepository', () => ({ __esModule: true, default: {} }));

const TOKEN = 'test-session-token';
const post = jest.spyOn(axios, 'post') as unknown as jest.Mock;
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
  expect(post).toHaveBeenCalledWith('/v1/iam/logout', undefined, {
    baseURL: process.env.APP_PUBLIC_API_URL,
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

test.each([
  ['https://api.example.com', 'https://api.example.com/v1/iam/logout'],
  ['https://api.example.com/', 'https://api.example.com/v1/iam/logout'],
  ['https://api.example.com/api/', 'https://api.example.com/api/v1/iam/logout'],
  ['', '/v1/iam/logout'],
  [undefined, '/v1/iam/logout'],
])('with the API at %s the route is %s', async (base, url) => {
  const before = process.env.APP_PUBLIC_API_URL;
  if (base === undefined) {
    delete process.env.APP_PUBLIC_API_URL;
  } else {
    process.env.APP_PUBLIC_API_URL = base;
  }
  try {
    post.mockImplementation(answer(200));
    await logoutUser(jest.fn(), 'tenant', false);
    const [path, , config] = post.mock.calls[0];
    expect(axios.getUri({ ...config, url: path })).toBe(url);
  } finally {
    if (before === undefined) {
      delete process.env.APP_PUBLIC_API_URL;
    } else {
      process.env.APP_PUBLIC_API_URL = before;
    }
  }
});

describe('requests of the session being ended', () => {
  // A request sent with the current token and refused by the server.
  const refused = () => {
    let refuse: () => void = () => undefined;
    const answered = pacsAPIAxios()
      .get('/v1/studies', {
        adapter: config =>
          new Promise((_, reject) => {
            refuse = () =>
              reject({
                config,
                response: { status: 401, data: { errorCode: APIError.UNAUTHORIZED_ACCESS } },
              });
          }),
      })
      .catch(error => error.response.data.errorCode);
    return { answered, refuse: () => refuse() };
  };
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));

  test('a forced logout meanwhile neither leaves the page nor aborts the call', async () => {
    let finish: (value: unknown) => void = () => undefined;
    post.mockImplementation(() => new Promise(resolve => (finish = resolve)));
    const navigate = jest.fn();
    const signedOut = logoutUser(navigate, 'tenant', false);
    logoutUser(navigate, 'tenant');
    expect(token()).toBe(TOKEN);
    expect(navigate).not.toHaveBeenCalled();
    finish({ status: 200 });
    await signedOut;
    expect(token()).toBeNull();
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  test('refused during or after the sign-out, they are not an unauthorized session', async () => {
    let finish: (value: unknown) => void = () => undefined;
    post.mockImplementation(() => new Promise(resolve => (finish = resolve)));
    const during = refused();
    const after = refused();
    await tick();
    const signedOut = logoutUser(jest.fn(), 'tenant', false);
    during.refuse();
    expect(await during.answered).toBe('SESSION_ENDED');
    expect(token()).toBe(TOKEN);
    finish({ status: 200 });
    await signedOut;

    // The next user has signed in when the last answer arrives.
    localStorage.setItem('sessionToken', 'next-session-token');
    after.refuse();
    expect(await after.answered).toBe('SESSION_ENDED');
    expect(token()).toBe('next-session-token');
    expect(localStorage.getItem('sessionExpiredRedirectPending')).toBeNull();
  });

  test('refused after a new sign-in in another tab, the new session stays', async () => {
    // Not a session this tab signed out of.
    localStorage.setItem('sessionToken', 'session-of-both-tabs');
    const late = refused();
    await tick();
    // The other tab signs out and in again.
    localStorage.setItem('sessionToken', 'session-of-the-other-tab');
    late.refuse();
    expect(await late.answered).toBe('SESSION_ENDED');
    expect(token()).toBe('session-of-the-other-tab');
    expect(localStorage.getItem('sessionExpiredRedirectPending')).toBeNull();
  });

  test('a request of the next session is still reported', async () => {
    localStorage.setItem('sessionToken', 'other-session-token');
    const request = refused();
    await tick();
    request.refuse();
    expect(await request.answered).toBe(APIError.UNAUTHORIZED_ACCESS);
    expect(token()).toBeNull();
  });
});
