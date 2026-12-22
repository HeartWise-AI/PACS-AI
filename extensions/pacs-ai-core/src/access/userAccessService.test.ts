import userRepository from '../api/userRepository';
import { clearAuthenticatedSession } from '../utils/authenticatedSession';
import {
  FALLBACK_RETRY_MS,
  clearUserAccess,
  getCachedUserAccess,
  loadUserAccess,
  subscribeUserAccess,
} from './userAccessService';

jest.mock('../api/userRepository', () => ({
  __esModule: true,
  default: {
    GetMyAccess: jest.fn(),
    GetCurrentUser: jest.fn(),
  },
}));

const repo = userRepository as unknown as {
  GetMyAccess: jest.Mock;
  GetCurrentUser: jest.Mock;
};

describe('userAccessService', () => {
  beforeEach(() => {
    clearUserAccess();
    repo.GetMyAccess.mockReset();
    repo.GetCurrentUser.mockReset();
  });

  it('loads once and serves the cache afterwards', async () => {
    repo.GetMyAccess.mockResolvedValue({
      data: {
        role: 'USER',
        permissions: ['feedback.view'],
        allModels: true,
        modelIds: [],
        customRole: null,
      },
    });
    const first = await loadUserAccess();
    const second = await loadUserAccess();
    expect(first).toBe(second);
    expect(repo.GetMyAccess).toHaveBeenCalledTimes(1);
    expect(first?.permissions.has('feedback.view')).toBe(true);
    expect(getCachedUserAccess()).toBe(first);
  });

  describe('belongs to the session it was loaded for', () => {
    const later = () => {
      let answer: (value: unknown) => void;
      repo.GetMyAccess.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
      return (role: string) => answer({ data: { role } });
    };
    beforeEach(() => localStorage.setItem('sessionToken', 'token-1'));
    afterEach(() => localStorage.clear());

    it('the cache is not served to the next session', async () => {
      repo.GetMyAccess.mockResolvedValue({ data: { role: 'ADMIN' } });
      expect((await loadUserAccess()).isAdmin).toBe(true);
      localStorage.setItem('sessionToken', 'token-2');
      expect(getCachedUserAccess()).toBeNull();
      const answer = later();
      const request = loadUserAccess();
      // Nor while the access of that session is on its way.
      expect(getCachedUserAccess()).toBeNull();
      answer('USER');
      expect((await request).isAdmin).toBe(false);
    });

    it('a late answer is given to nobody after the session was cleared', async () => {
      const answer = later();
      const request = loadUserAccess();
      clearUserAccess();
      answer('ADMIN');
      expect(await request).toBeNull();
      expect(getCachedUserAccess()).toBeNull();
    });

    it('nor after the session was replaced without being cleared', async () => {
      const answer = later();
      const request = loadUserAccess();
      localStorage.setItem('sessionToken', 'token-2');
      answer('ADMIN');
      expect(await request).toBeNull();
      expect(getCachedUserAccess()).toBeNull();
    });

    it('nor the access of the next session to who asked before', async () => {
      const first = later();
      const old = loadUserAccess();
      localStorage.setItem('sessionToken', 'token-2');
      const second = later();
      const next = loadUserAccess();
      first('ADMIN');
      second('USER');
      expect(await old).toBeNull();
      expect((await next).isAdmin).toBe(false);
    });

    it('a late answer gives way to a newer one, which is also what others wait for', async () => {
      const first = later();
      const old = loadUserAccess();
      const second = later();
      const refresh = loadUserAccess({ refresh: true });
      const during = loadUserAccess();
      first('ADMIN');
      second('USER');
      const all = await Promise.all([old, refresh, during]);
      expect(all.map(access => access.isAdmin)).toEqual([false, false, false]);
      expect(repo.GetMyAccess).toHaveBeenCalledTimes(2);
    });

    it('known access is not served while it is loaded again', async () => {
      repo.GetMyAccess.mockResolvedValueOnce({ data: { role: 'ADMIN' } });
      await loadUserAccess();
      const answer = later();
      const refresh = loadUserAccess({ refresh: true });
      const during = loadUserAccess();
      answer('USER');
      expect((await during).isAdmin).toBe(false);
      await refresh;
    });
  });

  it('shares one in-flight request', async () => {
    repo.GetMyAccess.mockResolvedValue({ data: { role: 'ADMIN' } });
    const [a, b] = await Promise.all([loadUserAccess(), loadUserAccess()]);
    expect(a).toBe(b);
    expect(repo.GetMyAccess).toHaveBeenCalledTimes(1);
  });

  it('falls back to the base role when the access endpoint is missing', async () => {
    repo.GetMyAccess.mockRejectedValue({ errorCode: 'NOT_FOUND' });
    repo.GetCurrentUser.mockResolvedValue({ data: { role: 'ADMIN' } });
    const access = await loadUserAccess();
    expect(access?.isAdmin).toBe(true);
  });

  it('retries the access endpoint after a role-only fallback expires', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000);
    repo.GetMyAccess.mockRejectedValueOnce({ errorCode: 'INTERNAL' });
    repo.GetCurrentUser.mockResolvedValue({ data: { role: 'USER' } });
    const fallback = await loadUserAccess();
    expect(fallback?.permissions.has('feedback.view')).toBe(false);

    repo.GetMyAccess.mockResolvedValue({
      data: { role: 'USER', permissions: ['feedback.view'], allModels: true, modelIds: [] },
    });
    expect(await loadUserAccess()).toBe(fallback);
    expect(repo.GetMyAccess).toHaveBeenCalledTimes(1);

    now.mockReturnValue(1_000 + FALLBACK_RETRY_MS);
    const recovered = await loadUserAccess();
    expect(recovered?.permissions.has('feedback.view')).toBe(true);
    expect(await loadUserAccess()).toBe(recovered);
    expect(repo.GetMyAccess).toHaveBeenCalledTimes(2);
    now.mockRestore();
  });

  it('returns null when nothing can be loaded', async () => {
    repo.GetMyAccess.mockRejectedValue(new Error('down'));
    repo.GetCurrentUser.mockRejectedValue(new Error('down'));
    await expect(loadUserAccess()).resolves.toBeNull();
  });

  it('notifies subscribers and clears on logout', async () => {
    repo.GetMyAccess.mockResolvedValue({ data: { role: 'USER' } });
    const listener = jest.fn();
    const unsubscribe = subscribeUserAccess(listener);
    await loadUserAccess();
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ role: 'USER' }));
    clearAuthenticatedSession();
    expect(listener).toHaveBeenLastCalledWith(null);
    expect(getCachedUserAccess()).toBeNull();
    unsubscribe();
  });

  it('ignores a response that arrives after the session was cleared', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    repo.GetMyAccess.mockReturnValue(new Promise(r => (resolve = r)));
    const request = loadUserAccess();
    clearUserAccess();
    resolve({ data: { role: 'ADMIN' } });
    await request;
    expect(getCachedUserAccess()).toBeNull();
  });

  it('keeps the known access while the storage cannot be read', async () => {
    localStorage.setItem('sessionToken', 'synthetic-token');
    repo.GetMyAccess.mockResolvedValue({
      data: { role: 'USER', permissions: [], allModels: true, modelIds: [], customRole: null },
    });
    const access = await loadUserAccess();
    const blocked = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    let cached: unknown;
    let loaded: unknown;
    try {
      cached = getCachedUserAccess();
      loaded = await loadUserAccess();
    } finally {
      blocked.mockRestore();
      localStorage.clear();
    }
    expect(access).not.toBeNull();
    expect(cached).toBe(access);
    expect(loaded).toBe(access);
    expect(repo.GetMyAccess).toHaveBeenCalledTimes(1);
  });
});
