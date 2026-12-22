/* eslint-disable @typescript-eslint/no-explicit-any */
import axios from 'axios';
import pacsAiCoreExtension from './index';
import pacsAPIAxios from './pacsAPIAxios';
import { handleAccountSuspendedError } from './service/accountAccessSession';
import { page } from './service/leavePage';
import { checkStoredSession, getRequestToken, storeSession } from './service/pageSession';
import { handleSessionExpiredError } from './service/sessionExpirySession';
import { logoutUser, navigateAfterAuth } from './service/userService';
import { pacsAiSessionService } from './services/PacsAiSessionService';
import {
  clearAuthenticatedSession,
  onAuthenticatedSessionCleared,
} from './utils/authenticatedSession';

jest.mock('./locales/registerLocales', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('./providers/PacsAiAppProviders', () => ({ __esModule: true, default: () => null }));

/**
 * Which session an answer counts for, and what another tab does to this one,
 * through the real client: only the server is replaced (axios' default adapter).
 * Another tab is its write to the shared storage and the event this tab gets.
 */
let OLD: string;
let NEW: string;
let count = 0;

interface Sent {
  config: any;
  token: string | null;
  answer: (data?: object) => Promise<void>;
  refuse: (status: number, errorCode?: string) => Promise<void>;
  fail: (code: string) => Promise<void>;
}

const VIEWER = '/viewer?StudyInstanceUIDs=1.2.3';
const stored = () => localStorage.getItem('sessionToken');
const settle = async () => {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
};
const adapterBefore = axios.defaults.adapter;
const replace = jest.spyOn(page, 'replace').mockImplementation(() => undefined);
const reload = jest.spyOn(page, 'reload').mockImplementation(() => undefined);
const configuredHandler = jest.fn();
const appConfig: { httpErrorHandler: (error: any) => void } = {
  httpErrorHandler: configuredHandler,
};
let sent: Sent[] = [];
let cleared: jest.Mock;
let stopListening: () => void;

const tellThisTab = () =>
  window.dispatchEvent(new StorageEvent('storage', { key: 'sessionToken' }));
const signInElsewhere = (token = NEW) => {
  localStorage.setItem('sessionToken', token);
  tellThisTab();
};
const signOutElsewhere = () => {
  localStorage.removeItem('sessionToken');
  tellThisTab();
};
const show = (event: string, persisted = false) => {
  const shown = new Event(event);
  Object.defineProperty(shown, 'persisted', { value: persisted });
  window.dispatchEvent(shown);
};

/** What a caller sees: the answer, or the error code it decides on. */
const outcome = (request: Promise<any>) =>
  request.then(
    answer => answer.data?.data,
    error => error?.response?.data?.errorCode ?? error?.code
  );
const read = () => outcome(pacsAPIAxios().get('/v1/some/read'));
const write = () => outcome(pacsAPIAxios().post('/v1/some/write', {}));

beforeAll(() => {
  pacsAiCoreExtension.preRegistration({
    servicesManager: {
      services: { userAuthenticationService: { setServiceImplementation: jest.fn() } },
      registerServices: jest.fn(),
    },
    serviceProvidersManager: { registerProvider: jest.fn() },
    appConfig,
  } as never);
});

beforeEach(() => {
  count += 1;
  OLD = `synthetic-token-old-${count}`;
  NEW = `synthetic-token-new-${count}`;
  // As a freshly loaded document.
  clearAuthenticatedSession();
  localStorage.clear();
  page.leaving = false;
  window.history.replaceState(null, '', VIEWER);
  localStorage.setItem('tenantId', 'tenant');
  storeSession(OLD);
  sent = [];
  axios.defaults.adapter = (config: any) =>
    new Promise((resolve, reject) => {
      const header = config.headers.get('Authorization');
      sent.push({
        config,
        token: header ? String(header).replace('Bearer ', '') : null,
        answer: async (data = {}) => {
          const body = { success: true, data };
          resolve({ status: 200, statusText: '', headers: {}, config, data: body });
          await settle();
        },
        refuse: async (status, errorCode = 'UNAUTHORIZED_ACCESS') => {
          reject({ config, response: { status, data: { success: false, errorCode } } });
          await settle();
        },
        fail: async code => {
          reject({ config, code });
          await settle();
        },
      });
    });
  replace.mockClear();
  reload.mockClear();
  cleared = jest.fn();
  stopListening = onAuthenticatedSessionCleared(cleared);
});

afterEach(() => {
  stopListening();
  axios.defaults.adapter = adapterBefore;
});

/** What OHIF asks right before a DICOMweb or image request; throwing, it is not sent. */
const imageHeader = () => pacsAiSessionService.getAuthorizationHeader();

/** The user signs out and in again here, without a page load, with a request still open. */
const signInAgainHere = () => {
  clearAuthenticatedSession();
  storeSession(NEW);
  cleared.mockClear();
};

describe('a refusal of a session that is not the stored one any more', () => {
  test.each([
    ['read', read, 401, 'UNAUTHORIZED_ACCESS'],
    ['write', write, 401, 'UNAUTHORIZED_ACCESS'],
    ['write', write, 403, 'UNAUTHORIZED_ACCESS'],
    ['write', write, 403, 'ACCOUNT_SUSPENDED'],
    ['write', write, 428, 'POLICY_ACCEPTANCE_REQUIRED'],
  ])(
    'a %s: nobody is signed out, nothing is sent again (%#)',
    async (_name, send, status, code) => {
      const result = send();
      await settle();
      signInAgainHere();
      await sent[0].refuse(status, code);
      expect(await result).toBe('SESSION_ENDED');
      expect(sent).toHaveLength(1);
      expect(stored()).toBe(NEW);
      expect(cleared).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
      expect(Object.keys(localStorage).sort()).toEqual(['sessionToken', 'tenantId']);
    }
  );

  test('a request sent without a session is not sent again for the user who signs in', async () => {
    clearAuthenticatedSession();
    const result = read();
    await settle();
    expect(sent[0].token).toBeNull();
    storeSession(NEW);
    await sent[0].refuse(401);
    expect(await result).toBe('SESSION_ENDED');
    expect(sent).toHaveLength(1);
    expect(stored()).toBe(NEW);
  });
});

describe('a refusal of the stored session', () => {
  test('signs out, also with a leftover of an earlier end; several leave the page once', async () => {
    localStorage.setItem('sessionExpiredRedirectPending', 'true');
    const results = [read(), read(), write()];
    await settle();
    await Promise.all(sent.map(request => request.refuse(401)));
    await Promise.all(results);
    expect(stored()).toBeNull();
    expect(cleared).toHaveBeenCalledTimes(1);
    expect(replace.mock.calls).toEqual([
      ['/login?t=tenant&reason=session_expired&returnTo=%2Fviewer%3FStudyInstanceUIDs%3D1.2.3'],
    ]);
  });

  test('also when the error does not say which request it answers', async () => {
    axios.defaults.adapter = () =>
      Promise.reject({ response: { status: 401, data: { errorCode: 'UNAUTHORIZED_ACCESS' } } });
    expect(await read()).toBe('UNAUTHORIZED_ACCESS');
    expect(stored()).toBeNull();
  });

  test.each([500, 503])('a %i keeps the session', async status => {
    const result = read();
    await settle();
    await sent[0].refuse(status, 'DATABASE_ERROR');
    expect(await result).toBe('DATABASE_ERROR');
    expect(stored()).toBe(OLD);
  });

  test('an aborted request keeps the session', async () => {
    const result = read();
    await settle();
    await sent[0].fail('ECONNABORTED');
    expect(await result).toBe('ECONNABORTED');
    expect(stored()).toBe(OLD);
  });
});

describe('a refused public request', () => {
  test.each([
    ['/v1/iam/login', 403, 'ACCOUNT_SUSPENDED'],
    ['/v1/iam/login', 401, 'UNAUTHORIZED_ACCESS'],
    ['/v1/iam/forgot-password', 401, 'UNAUTHORIZED_ACCESS'],
    ['/v1/user/register', 428, 'POLICY_ACCEPTANCE_REQUIRED'],
  ])('%s, %i %s: the session of another tab is untouched', async (url, status, code) => {
    window.history.replaceState(null, '', '/login');
    const result = outcome(pacsAPIAxios().post(url, {}));
    await settle();
    await sent[0].refuse(status, code);
    expect(await result).toBe(code);
    expect(stored()).toBe(OLD);
    expect(cleared).not.toHaveBeenCalled();
    expect(Object.keys(localStorage).sort()).toEqual(['sessionToken', 'tenantId']);
    // The page itself says why, and keeps what was typed.
    expect(replace).not.toHaveBeenCalled();
  });
});

describe('a new session stored by another tab', () => {
  const nothingIsSent = async () => {
    const before = sent.length;
    const results = [read(), write()];
    expect(await Promise.all(results)).toEqual(['SESSION_ENDED', 'SESSION_ENDED']);
    expect(sent).toHaveLength(before);
    expect(imageHeader).toThrow('SESSION_ENDED');
  };

  test('loads the document again at once, and nothing more is sent from it', async () => {
    const open = read();
    await settle();
    signInElsewhere();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(cleared).toHaveBeenCalledTimes(1);
    await nothingIsSent();
    // Late refusals and callers that sign out seconds later change nothing.
    await sent[0].refuse(401);
    expect(await open).toBe('SESSION_ENDED');
    logoutUser(jest.fn(), 'tenant');
    signOutElsewhere();
    signInElsewhere('synthetic-token-third');
    await nothingIsSent();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
    expect(stored()).toBe('synthetic-token-third');
  });

  test('is never used here, even before the event for it arrives', async () => {
    localStorage.setItem('sessionToken', NEW);
    await nothingIsSent();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test('the same for an image request', () => {
    localStorage.setItem('sessionToken', NEW);
    expect(imageHeader).toThrow('SESSION_ENDED');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test.each(['focus', 'pageshow'])('is noticed on %s when the event was missed', event => {
    localStorage.setItem('sessionToken', NEW);
    show(event);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test('a page opened without a session is loaded again, not continued with it', async () => {
    clearAuthenticatedSession();
    const open = read();
    await settle();
    signInElsewhere();
    expect(reload).toHaveBeenCalledTimes(1);
    await sent[0].refuse(401);
    expect(await open).toBe('SESSION_ENDED');
    await nothingIsSent();
  });

  test('a public page without a session stays open, and goes on without one', async () => {
    clearAuthenticatedSession();
    window.history.replaceState(null, '', '/login');
    signInElsewhere();
    expect(reload).not.toHaveBeenCalled();
    expect(imageHeader()).toBeUndefined();
    void read();
    await settle();
    expect(sent[0].token).toBeNull();
  });

  test('a public page that has a session is loaded again', async () => {
    window.history.replaceState(null, '', '/login');
    signInElsewhere();
    expect(reload).toHaveBeenCalledTimes(1);
    await nothingIsSent();
  });
});

describe('the next page after a sign-in', () => {
  const user = { isEmailVerified: true, isConsentSigned: true } as any;
  beforeEach(() => {
    clearAuthenticatedSession();
    window.history.replaceState(null, '', '/login');
    storeSession(NEW);
  });

  test('opens in the same document', async () => {
    const navigate = jest.fn();
    const going = navigateAfterAuth(navigate, user, '/viewer');
    await settle();
    await sent[0].answer({ acceptanceRequired: false });
    await going;
    expect(navigate.mock.calls).toEqual([['/viewer', { replace: true }]]);
  });

  test.each([
    ['another user signs in elsewhere', () => signInElsewhere('synthetic-token-third')],
    ['the user signs out elsewhere', signOutElsewhere],
  ])('is not opened when %s meanwhile', async (_name, change) => {
    const navigate = jest.fn();
    const going = navigateAfterAuth(navigate, user, '/viewer');
    await settle();
    change();
    await sent[0].answer({ acceptanceRequired: false });
    await going;
    expect(navigate).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
  });

  test('is a full page load when the document worked for someone else before', async () => {
    storeSession('synthetic-token-third');
    const navigate = jest.fn();
    const going = navigateAfterAuth(navigate, user, '/viewer');
    await settle();
    await sent[0].answer({ acceptanceRequired: false });
    await going;
    expect(navigate).not.toHaveBeenCalled();
    expect(replace.mock.calls).toEqual([['/viewer']]);
  });
});

describe('a refused image or DICOMweb request', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    // The pause after a check.
    jest.runOnlyPendingTimers();
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  test('401: the API is asked once, and ends a session that is over', async () => {
    appConfig.httpErrorHandler({ status: 401 });
    appConfig.httpErrorHandler({ status: 401 });
    await settle();
    expect(sent.map(({ config, token }) => [config.url, token])).toEqual([['/v1/user/me', OLD]]);
    expect(configuredHandler).toHaveBeenCalledWith({ status: 401 });
    await sent[0].refuse(401);
    expect(stored()).toBeNull();
    expect(replace).toHaveBeenCalledTimes(1);
  });

  test('401: asked again after a passing failure', async () => {
    appConfig.httpErrorHandler({ status: 401 });
    await settle();
    await sent[0].refuse(503, 'DATABASE_ERROR');
    expect(stored()).toBe(OLD);
    jest.advanceTimersByTime(2_000);
    await settle();
    await sent[1].refuse(401);
    expect(stored()).toBeNull();
  });

  test('another failure asks nothing', async () => {
    appConfig.httpErrorHandler({ status: 404 });
    await settle();
    expect(sent).toHaveLength(0);
  });
});

describe('a document that was left', () => {
  test.each<[string, () => void]>([
    ['expiry', () => void handleSessionExpiredError(refusal(401, 'UNAUTHORIZED_ACCESS'))],
    ['suspension', () => void handleAccountSuspendedError(refusal(403, 'ACCOUNT_SUSPENDED'))],
    ['a forced logout', () => void logoutUser(jest.fn(), 'tenant')],
    ['a sign-out elsewhere', signOutElsewhere],
  ])('after %s stays silent, and is loaded again on Back', async (_name, end) => {
    end();
    expect(replace).toHaveBeenCalledTimes(1);
    // The next user signs in while the old page unloads, and later presses Back.
    signInElsewhere();
    expect(await read()).toBe('SESSION_ENDED');
    expect(sent).toHaveLength(0);
    expect(imageHeader).toThrow('SESSION_ENDED');
    expect(reload).not.toHaveBeenCalled();
    show('pageshow', true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(stored()).toBe(NEW);
  });

  test('for the policy page keeps its session', async () => {
    const result = read();
    await settle();
    await sent[0].refuse(428, 'POLICY_ACCEPTANCE_REQUIRED');
    await result;
    expect(replace.mock.calls[0][0]).toMatch(/^\/policies\/accept/);
    expect(await read()).toBe('SESSION_ENDED');
    expect(sent).toHaveLength(1);
    expect(stored()).toBe(OLD);
  });
});

const refusal = (status: number, errorCode: string) => ({
  response: { status, data: { errorCode } },
});

describe('a session ended by another tab', () => {
  /** Tells this tab at the moment the token goes, as a browser may. */
  const endElsewhere = (end: () => void) => {
    const removeItem = Storage.prototype.removeItem;
    const spy = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (key) {
      removeItem.call(this, key);
      if (key === 'sessionToken') {
        tellThisTab();
      }
    });
    end();
    spy.mockRestore();
  };
  /** What the other tab stores, as the handlers do (see 'another tab reads why'). */
  const expireElsewhere = () => {
    localStorage.setItem('sessionExpiredRedirectPending', 'true');
    localStorage.setItem('sessionExpiredReturnTo', '/of-the-other-tab');
    localStorage.removeItem('sessionToken');
  };
  const suspendElsewhere = () => {
    localStorage.setItem('accountSuspendedRedirectPending', 'true');
    localStorage.removeItem('sessionToken');
  };

  test.each<[string, () => void, string]>([
    ['signed out', () => localStorage.removeItem('sessionToken'), '/login?t=tenant'],
    [
      'expired: back to the page of this tab',
      expireElsewhere,
      '/login?t=tenant&reason=session_expired&returnTo=%2Fviewer%3FStudyInstanceUIDs%3D1.2.3',
    ],
    ['suspended', suspendElsewhere, '/login?t=tenant&reason=account_suspended'],
  ])('%s', (_name, end, url) => {
    endElsewhere(end);
    expect(replace.mock.calls).toEqual([[url]]);
    expect(cleared).toHaveBeenCalledTimes(1);
  });

  test('/auth/link comes back after the sign-in', () => {
    window.history.replaceState(null, '', '/auth/link');
    signOutElsewhere();
    expect(replace.mock.calls).toEqual([['/login?t=tenant&returnTo=%2Fauth%2Flink']]);
  });

  test.each(['/login', '/register', '/reset-password', '/auth/handoff'])(
    '%s stays, loaded again',
    path => {
      window.history.replaceState(null, '', path);
      signOutElsewhere();
      expect(replace).not.toHaveBeenCalled();
      expect(reload).toHaveBeenCalledTimes(1);
    }
  );

  test('under a base path: the login page there, and back without the base path', () => {
    (window as any).config = { routerBasename: '/pacs/' };
    window.history.replaceState(null, '', `/pacs${VIEWER}`);
    endElsewhere(expireElsewhere);
    delete (window as any).config;
    expect(replace.mock.calls).toEqual([
      [
        '/pacs/login?t=tenant&reason=session_expired&returnTo=%2Fviewer%3FStudyInstanceUIDs%3D1.2.3',
      ],
    ]);
  });

  test('a missed event is noticed at the next refusal', async () => {
    const result = read();
    await settle();
    localStorage.removeItem('sessionToken');
    await sent[0].refuse(401);
    await result;
    expect(replace).toHaveBeenCalledTimes(1);
  });

  test('another key of the storage does nothing', () => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'tenantId' }));
    expect(replace).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('a sign-out here', () => {
  const start = async () => {
    const late = read();
    await settle();
    const left = logoutUser(null, 'tenant', false);
    await settle();
    expect([sent[1].config.url, sent[1].token]).toEqual(['/v1/iam/logout', OLD]);
    return { late, left };
  };

  test('keeps a session stored by another tab meanwhile, and does not send with it', async () => {
    const { left } = await start();
    signInElsewhere();
    // The call that ends the session on the server is not aborted.
    expect(reload).not.toHaveBeenCalled();
    expect(await read()).toBe('SESSION_ENDED');
    expect(sent).toHaveLength(2);
    await sent[1].answer();
    await left;
    expect(stored()).toBe(NEW);
    expect(replace).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test('nothing more is sent with the session that is being ended', async () => {
    const { left } = await start();
    expect(await Promise.all([read(), write()])).toEqual(['SESSION_ENDED', 'SESSION_ENDED']);
    expect(imageHeader).toThrow('SESSION_ENDED');
    expect(sent).toHaveLength(2);
    await sent[1].answer();
    await left;
    expect(replace.mock.calls).toEqual([['/login?t=tenant']]);
  });

  test.each([
    [401, 'UNAUTHORIZED_ACCESS'],
    [403, 'ACCOUNT_SUSPENDED'],
    [428, 'POLICY_ACCEPTANCE_REQUIRED'],
  ])('is not cut short by a %i %s for its session', async (status, code) => {
    const { late, left } = await start();
    await sent[0].refuse(status, code);
    expect(await late).toBe('SESSION_ENDED');
    expect(replace).not.toHaveBeenCalled();
    expect(stored()).toBe(OLD);
    await sent[1].answer();
    await left;
    expect(stored()).toBeNull();
    expect(replace.mock.calls).toEqual([['/login?t=tenant']]);
  });
});

test('a sign-out without a session here does not give the reason of someone else', () => {
  clearAuthenticatedSession();
  localStorage.setItem('accountSuspendedRedirectPending', 'true');
  logoutUser(null, 'tenant');
  expect(replace.mock.calls).toEqual([['/login?t=tenant']]);
});

test.each([VIEWER, '/login'])('a storage that cannot be read is not a sign-out (%s)', path => {
  window.history.replaceState(null, '', path);
  const blocked = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  let token: unknown;
  let failure: unknown;
  try {
    checkStoredSession();
    token = getRequestToken();
  } catch (error) {
    failure = error;
  }
  blocked.mockRestore();
  expect(failure).toBeUndefined();
  // Whether the session is still the stored one is not known, so nothing is sent.
  expect(token).toBeUndefined();
  expect(replace).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  expect(cleared).not.toHaveBeenCalled();
  expect(getRequestToken()).toBe(OLD);
});

test('a full storage does not keep a session that is over', () => {
  const full = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  handleSessionExpiredError(refusal(401, 'UNAUTHORIZED_ACCESS'));
  full.mockRestore();
  expect(stored()).toBeNull();
  expect(replace).toHaveBeenCalledTimes(1);
});

test('a sign-in here over a previous session drops what that one left', () => {
  localStorage.setItem('accountSuspendedRedirectPending', 'true');
  storeSession(NEW);
  expect(cleared).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem('accountSuspendedRedirectPending')).toBeNull();
});

test('a refusal ends the session it was sent with, never the stored one of another tab', () => {
  localStorage.setItem('sessionToken', NEW);
  for (const [status, code, handle] of [
    [401, 'UNAUTHORIZED_ACCESS', handleSessionExpiredError],
    [403, 'ACCOUNT_SUSPENDED', handleAccountSuspendedError],
  ] as const) {
    expect(handle({ ...refusal(status, code), config: { sentToken: OLD } })).toBe(false);
  }
  expect(stored()).toBe(NEW);
  expect(localStorage.getItem('sessionExpiredRedirectPending')).toBeNull();
  expect(localStorage.getItem('accountSuspendedRedirectPending')).toBeNull();
  expect(replace).not.toHaveBeenCalled();
});

test.each<[string, () => boolean, string]>([
  [
    'expired',
    () => handleSessionExpiredError(refusal(401, 'UNAUTHORIZED_ACCESS')),
    'sessionExpiredRedirectPending',
  ],
  [
    'suspended',
    () => handleAccountSuspendedError(refusal(403, 'ACCOUNT_SUSPENDED')),
    'accountSuspendedRedirectPending',
  ],
])('another tab reads why the session went at the moment it goes (%s)', (_name, end, key) => {
  const reasons: (string | null)[] = [];
  const removeItem = Storage.prototype.removeItem;
  const spy = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (name) {
    removeItem.call(this, name);
    if (name === 'sessionToken') {
      reasons.push(localStorage.getItem(key));
    }
  });
  end();
  spy.mockRestore();
  expect(reasons).toEqual(['true']);
});

describe('while the storage is blocked', () => {
  let blocked: jest.SpyInstance[];
  const block = () => {
    blocked = (['getItem', 'setItem', 'removeItem'] as const).map(method =>
      jest.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError');
      })
    );
  };
  const unblock = () => blocked.forEach(spy => spy.mockRestore());
  afterEach(() => unblock());

  test('a request is refused here, with the code that signs nobody out', async () => {
    block();
    let request: Promise<unknown>;
    expect(() => {
      request = read();
    }).not.toThrow();
    expect(await request).toBe('SESSION_ENDED');
    expect(sent).toHaveLength(0);
  });

  test.each([
    [401, 'UNAUTHORIZED_ACCESS'],
    [403, 'ACCOUNT_SUSPENDED'],
    [428, 'POLICY_ACCEPTANCE_REQUIRED'],
  ])('a %i %s keeps its answer and does not leave the page', async (status, code) => {
    const request = read();
    await settle();
    block();
    await sent[0].refuse(status, code);
    expect(await request).toBe(code);
    // What the pages do on such an error.
    logoutUser(null, 'tenant');
    unblock();
    expect(stored()).toBe(OLD);
    expect(replace).not.toHaveBeenCalled();
    expect(cleared).not.toHaveBeenCalled();
  });

  test('a sign-out goes on to the login page', async () => {
    block();
    const left = logoutUser(null, 'tenant', false);
    await settle();
    expect(sent.map(({ config, token }) => [config.url, token])).toEqual([['/v1/iam/logout', OLD]]);
    await sent[0].answer();
    await left;
    expect(replace.mock.calls).toEqual([['/login?t=tenant']]);
    expect(page.leaving).toBe(true);
    expect(cleared).toHaveBeenCalledTimes(1);
  });

  test('a session check does not keep the later ones from running', async () => {
    jest.useFakeTimers();
    try {
      // The interval of a check made by an earlier test.
      jest.advanceTimersByTime(10_000);
      block();
      appConfig.httpErrorHandler({ status: 401 });
      await settle();
      unblock();
      expect(sent).toHaveLength(0);
      jest.advanceTimersByTime(10_000);
      appConfig.httpErrorHandler({ status: 401 });
      await settle();
      expect(sent.map(({ config }) => config.url)).toEqual(['/v1/user/me']);
      await sent[0].refuse(401);
      expect(stored()).toBeNull();
      expect(replace).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(10_000);
    } finally {
      jest.useRealTimers();
    }
  });
});
