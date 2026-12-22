import type { InternalAxiosRequestConfig } from 'axios';

/**
 * Page after page in a browser whose storage can be read but not changed. A page load is
 * a new set of modules at the URL the previous page went to; only the server is replaced.
 */
const TOKEN = 'synthetic-token';
const settle = async () => {
  for (let i = 0; i < 30; i++) {
    await Promise.resolve();
  }
};

/** What the server says about the session. */
let refusal: { status: number; errorCode: string };
let ended: boolean;

function openPage() {
  jest.resetModules();
  const axios = jest.requireActual('axios');
  const { page } = jest.requireActual('./leavePage');
  const pageSession = jest.requireActual('./pageSession');
  const { logoutUser } = jest.requireActual('./userService');
  const userRepository = jest.requireActual('../api/userRepository').default;
  const next: string[] = [];
  jest.spyOn(page, 'replace').mockImplementation((url: string) => void next.push(url));
  jest
    .spyOn(page, 'reload')
    .mockImplementation(() => void next.push(window.location.pathname + window.location.search));
  const requests: { url: string; authorization: unknown }[] = [];
  axios.defaults.adapter = (config: InternalAxiosRequestConfig) => {
    requests.push({ url: config.url, authorization: config.headers.get('Authorization') });
    if (config.url === '/v1/iam/logout') {
      ended = true;
    }
    return ended && config.url === '/v1/user/me'
      ? Promise.reject({ config, response: { status: refusal.status, data: refusal } })
      : Promise.resolve({ status: 200, headers: {}, config, data: { success: true, data: {} } });
  };
  return { ...pageSession, logoutUser, userRepository, next, requests };
}

const refuseChanges: [string, () => jest.SpyInstance[]][] = [
  [
    'throws',
    () =>
      (['setItem', 'removeItem'] as const).map(method =>
        jest.spyOn(Storage.prototype, method).mockImplementation(() => {
          throw new DOMException('read-only', 'SecurityError');
        })
      ),
  ],
  [
    'does nothing',
    () =>
      (['setItem', 'removeItem'] as const).map(method =>
        jest.spyOn(Storage.prototype, method).mockImplementation(() => undefined)
      ),
  ],
];

beforeEach(() => {
  localStorage.setItem('sessionToken', TOKEN);
  localStorage.setItem('tenantId', 'tenant');
  ended = false;
});

afterEach(() => {
  jest.restoreAllMocks();
  localStorage.clear();
});

describe.each(refuseChanges)('when a change of the storage %s', (_name, refuse) => {
  test.each([
    [401, 'UNAUTHORIZED_ACCESS'],
    [403, 'ACCOUNT_SUSPENDED'],
  ])('a sign-out ends on a login page that stays (%i %s)', async (status, errorCode) => {
    refusal = { status, errorCode };
    refuse();
    window.history.replaceState(null, '', '/');
    let shown = openPage();
    await shown.logoutUser(null, 'tenant', false);
    const visited: string[] = [];
    while (shown.next.length && visited.length < 8) {
      const [url] = shown.next;
      visited.push(url);
      window.history.replaceState(null, '', url);
      shown = openPage();
      // What the login page does with a stored session.
      if (shown.getPageToken()) {
        await shown.userRepository.GetCurrentUser().catch(() => undefined);
      }
      window.dispatchEvent(new Event('focus'));
      shown.checkStoredSession();
      await settle();
    }
    expect(visited).toEqual(['/login?t=tenant']);
    // The form works without the dead session.
    expect(shown.getPageToken()).toBeNull();
    expect(shown.getRequestToken()).toBeNull();
    // It cannot be kept: the page says so instead of going on.
    expect(() => shown.storeSession('synthetic-token-next')).toThrow();
  });
});

test('a storage that is readable only after the page was loaded loads nothing again', () => {
  window.history.replaceState(null, '', '/');
  const blocked = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  const shown = openPage();
  expect(shown.isPageSessionStored()).toBe(false);
  blocked.mockRestore();
  shown.checkStoredSession();
  expect(shown.next).toEqual([]);
  expect(shown.getRequestToken()).toBe(TOKEN);
});
