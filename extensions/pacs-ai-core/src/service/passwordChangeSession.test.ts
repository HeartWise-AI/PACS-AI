import axios from 'axios';
import userRepository from '../api/userRepository';
import pacsAPIAxios from '../pacsAPIAxios';
import { loadCurrentUser } from './currentUserLoad';
import { page } from './leavePage';
import { getPageToken, storeSession } from './pageSession';
import { logoutUser } from './userService';

/**
 * What a 401 means while the password is changed: the server ends the old session
 * before this tab has the new one. Only the server is replaced (axios' adapter).
 */
interface Sent {
  url: string;
  token: string;
  answer: (data: object) => void;
  refuse: (status: number | null, errorCode?: string, message?: string) => void;
}

let count = 0;
let OLD: string;
let NEW: string;
let sent: Sent[];
const adapterBefore = axios.defaults.adapter;
const replace = jest.spyOn(page, 'replace').mockImplementation(() => undefined);
const reload = jest.spyOn(page, 'reload').mockImplementation(() => undefined);
const stored = () => localStorage.getItem('sessionToken');
const settle = async () => {
  for (let i = 0; i < 30; i++) {
    await Promise.resolve();
  }
};
const read = () =>
  pacsAPIAxios()
    .get('/v1/some/read')
    .then(
      () => 'answered',
      error => error.response?.data?.errorCode
    );
const change = () =>
  userRepository
    .UpdatePassword({ currentPassword: 'synthetic-1', newPassword: 'synthetic-2' })
    .then(
      () => 'changed',
      error => error.errorCode ?? 'unknown'
    );

beforeEach(() => {
  count += 1;
  OLD = `old-${count}`;
  NEW = `new-${count}`;
  sent = [];
  localStorage.clear();
  localStorage.setItem('tenantId', 'tenant');
  page.leaving = false;
  storeSession(OLD);
  replace.mockClear();
  reload.mockClear();
  axios.defaults.adapter = config =>
    new Promise((resolve, reject) => {
      sent.push({
        url: config.url,
        token: String(config.headers.get('Authorization')),
        answer: data => resolve({ status: 200, statusText: '', headers: {}, config, data }),
        refuse: (status, errorCode, message) =>
          reject(
            status
              ? { config, response: { status, headers: {}, data: { errorCode, message } } }
              : { config, code: 'ERR_NETWORK' }
          ),
      });
    });
});

afterAll(() => {
  axios.defaults.adapter = adapterBefore;
});

/** A read and a change under way, both sent with the old session. */
const start = async () => {
  const reading = read();
  const changing = change();
  await settle();
  expect(sent.map(({ url, token }) => [url, token])).toEqual([
    ['/v1/some/read', `Bearer ${OLD}`],
    ['/v1/user/password/update', `Bearer ${OLD}`],
  ]);
  return { reading, changing };
};

test('a 401 between the end of the old session and the new one does not sign out', async () => {
  const { reading, changing } = await start();
  sent[0].refuse(401, 'UNAUTHORIZED_ACCESS');
  // Its caller must not sign out either.
  expect(await reading).toBe('SESSION_ENDED');
  expect(stored()).toBe(OLD);
  expect(page.leaving).toBe(false);

  sent[1].answer({ success: true, data: { sessionToken: NEW } });
  expect(await changing).toBe('changed');
  expect([stored(), getPageToken()]).toEqual([NEW, NEW]);
  expect(page.leaving).toBe(false);
  expect(localStorage.getItem('sessionExpiredRedirectPending')).toBeNull();

  const next = read();
  await settle();
  expect(sent[2].token).toBe(`Bearer ${NEW}`);
  // Nothing of the change is left: the new session ends like any other.
  sent[2].refuse(401, 'UNAUTHORIZED_ACCESS');
  await next;
  expect(stored()).toBeNull();
  expect(replace).toHaveBeenCalledTimes(1);
});

test('the navigation bar loading the user meanwhile does not sign out', async () => {
  const loading = loadCurrentUser(
    () => Promise.all([userRepository.GetCurrentUser()]),
    new AbortController().signal
  );
  const changing = change();
  await settle();
  sent[0].refuse(401, 'UNAUTHORIZED_ACCESS');
  // On 'signed-out', TopNavigation signs out.
  expect(await loading).toEqual({ outcome: 'stopped' });
  sent[1].answer({ success: true, data: { sessionToken: NEW } });
  expect(await changing).toBe('changed');
  expect(stored()).toBe(NEW);
});

test('a 401 for the old session after the change does not sign out', async () => {
  const { reading, changing } = await start();
  sent[1].answer({ success: true, data: { sessionToken: NEW } });
  await changing;
  sent[0].refuse(401, 'UNAUTHORIZED_ACCESS');
  expect(await reading).toBe('SESSION_ENDED');
  expect(stored()).toBe(NEW);
  expect(page.leaving).toBe(false);
});

test.each<[string, number | null, string | undefined]>([
  ['is refused', 403, 'UNAUTHORIZED_ACCESS'],
  ['fails', 500, 'DATABASE_ERROR'],
  ['has no answer', null, undefined],
])('a session refused during a change that %s ends after it', async (_name, status, code) => {
  const { reading, changing } = await start();
  sent[0].refuse(401, 'UNAUTHORIZED_ACCESS');
  await reading;
  expect(stored()).toBe(OLD);
  sent[1].refuse(status, code);
  await changing;
  expect(stored()).toBeNull();
  expect(replace).toHaveBeenCalledTimes(1);
  expect(replace.mock.calls[0][0]).toContain('reason=session_expired');
});

test('a change that fails alone keeps the session', async () => {
  const { changing } = await start();
  sent[1].refuse(503, 'FIREBASE_AUTH_ERROR');
  await changing;
  expect(stored()).toBe(OLD);
  expect(page.leaving).toBe(false);
});

test('a suspension is not held back', async () => {
  const { reading } = await start();
  sent[0].refuse(403, 'ACCOUNT_SUSPENDED');
  await reading;
  expect(stored()).toBeNull();
  expect(replace.mock.calls[0][0]).toContain('reason=account_suspended');
  sent[1].refuse(null);
});

test('the session is not kept when the user signs out meanwhile', async () => {
  let ended: (answer: object) => void;
  const post = jest.spyOn(axios, 'post').mockReturnValue(
    new Promise(resolve => {
      ended = resolve;
    })
  );
  const { changing } = await start();
  const leaving = logoutUser(null, 'tenant', false);
  sent[1].answer({ success: true, data: { sessionToken: NEW } });
  expect(await changing).toBe('SESSION_ENDED');
  ended({ status: 200 });
  await leaving;
  expect(stored()).toBeNull();
  expect(reload).not.toHaveBeenCalled();
  expect(replace.mock.calls).toEqual([['/login?t=tenant']]);
  post.mockRestore();
});

test.each(['no session', 'the session of another tab'])(
  'the passwords are not sent with %s',
  async session => {
    if (session === 'no session') {
      localStorage.removeItem('sessionToken');
    } else {
      localStorage.setItem('sessionToken', `other-${count}`);
    }
    expect(await change()).toBe('UNAUTHORIZED_ACCESS');
    expect(sent).toHaveLength(0);
  }
);

const block = () => {
  const spies = (['getItem', 'setItem', 'removeItem'] as const).map(method =>
    jest.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    })
  );
  return () => spies.forEach(spy => spy.mockRestore());
};

test.each<[string, number | null, string | undefined]>([
  ['is refused', 403, 'UNAUTHORIZED_ACCESS'],
  ['fails', 500, 'DATABASE_ERROR'],
  ['has no answer', null, undefined],
])(
  'the session another tab stored during a change that %s is not ended',
  async (_name, status, code) => {
    const { reading, changing } = await start();
    sent[0].refuse(401, 'UNAUTHORIZED_ACCESS');
    await reading;
    // The event for it has not arrived in this tab yet.
    localStorage.setItem('sessionToken', `other-${count}`);
    sent[1].refuse(status, code);
    await changing;
    expect(stored()).toBe(`other-${count}`);
    expect(localStorage.getItem('sessionExpiredRedirectPending')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    // This tab goes on with that session.
    expect(reload).toHaveBeenCalledTimes(1);
  }
);

test('with a storage blocked during the change, its own answer is given', async () => {
  const { reading, changing } = await start();
  sent[0].refuse(401, 'UNAUTHORIZED_ACCESS');
  await reading;
  const unblock = block();
  sent[1].refuse(403, 'UNAUTHORIZED_ACCESS');
  const failure = await changing;
  unblock();
  // The form says that the current password is wrong.
  expect(failure).toBe('UNAUTHORIZED_ACCESS');
  expect(stored()).toBe(OLD);
  expect(replace).not.toHaveBeenCalled();
  // The session that is over ends at the next refusal.
  const next = read();
  await settle();
  sent[2].refuse(401, 'UNAUTHORIZED_ACCESS');
  await next;
  expect(stored()).toBeNull();
  expect(replace).toHaveBeenCalledTimes(1);
});

test('a session ended by the change is left, whatever the storage does', async () => {
  const { changing } = await start();
  const unblock = block();
  sent[1].refuse(401, 'UNAUTHORIZED_ACCESS', 'Your password was changed. Please sign in again.');
  await changing;
  unblock();
  expect(replace.mock.calls).toEqual([['/login?reason=password_changed']]);
});
