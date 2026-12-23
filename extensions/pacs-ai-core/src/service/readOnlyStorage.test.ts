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

describe('when the storage cannot be read', () => {
  const block = () =>
    (['getItem', 'setItem', 'removeItem'] as const).map(method =>
      jest.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError');
      })
    );
  const use = async (shown: ReturnType<typeof openPage>) => {
    shown.watchStoredSession();
    window.dispatchEvent(new Event('focus'));
    await shown.userRepository.GetCurrentUser().catch(() => undefined);
    shown.logoutUser(null, '');
    await settle();
  };

  test.each(['/', '/viewer?StudyInstanceUIDs=1.2.3', '/settings', '/auth/link'])(
    'a page opened at %s goes to the login page once',
    async path => {
      block();
      window.history.replaceState(null, '', path);
      let shown = openPage();
      // At once, before the first request.
      shown.watchStoredSession();
      expect(shown.next).toHaveLength(1);
      await use(shown);
      expect(shown.requests).toEqual([]);
      const visited: string[] = [];
      while (shown.next.length && visited.length < 8) {
        // One navigation for each page, whatever asks for it.
        expect(shown.next).toHaveLength(1);
        const [url] = shown.next;
        visited.push(url);
        window.history.replaceState(null, '', url);
        shown = openPage();
        await use(shown);
      }
      expect(visited).toEqual([
        path === '/auth/link' ? '/login?t=&returnTo=%2Fauth%2Flink' : '/login?t=',
      ]);
    }
  );

  test.each([true, false])(
    'a public page without a session stays until it goes on to a private one (blocked at the start: %s)',
    async atStart => {
      localStorage.removeItem('sessionToken');
      localStorage.removeItem('tenantId');
      if (atStart) {
        block();
      }
      window.history.replaceState(null, '', '/auth/handoff');
      const shown = openPage();
      shown.watchStoredSession();
      if (!atStart) {
        block();
      }
      await use(shown);
      expect(shown.next).toEqual([]);
      window.history.replaceState(null, '', '/');
      await use(shown);
      expect(shown.next).toEqual(['/login?t=']);
    }
  );

  test('a page that had a session stays', async () => {
    window.history.replaceState(null, '', '/');
    const shown = openPage();
    shown.watchStoredSession();
    block();
    await use(shown);
    expect(shown.next).toEqual([]);
    expect(shown.getPageToken()).toBe(TOKEN);
  });
});

test('a storage that is readable only after the login page was loaded loads nothing again', () => {
  window.history.replaceState(null, '', '/login?t=tenant');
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
