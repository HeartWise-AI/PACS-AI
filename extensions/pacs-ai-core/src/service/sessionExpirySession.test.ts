import {
  consumeSessionExpiredRedirect,
  getPendingSessionExpiredLoginURL,
  getSessionExpiredReturnPath,
  handleSessionExpiredError,
  isPublicAuthRequest,
} from './sessionExpirySession';

/** What the browser stores before the test. */
const store = (values: Record<string, string>) =>
  Object.entries(values).forEach(([key, value]) => localStorage.setItem(key, value));
const stored = () => ({ ...localStorage });

beforeEach(() => localStorage.clear());

const expiredError = (url = '/v1/orchestrator/threads/thread-1/chat') => ({
  config: { url },
  response: { status: 401, data: { errorCode: 'UNAUTHORIZED_ACCESS' } },
});

describe('expired session handling', () => {
  test('clears the session and redirects to tenant login with a safe return path', () => {
    store({ tenantId: 'tenant / east', sessionToken: 'expired-token' });
    const redirect = jest.fn();

    expect(
      handleSessionExpiredError(expiredError(), {
        redirect,
        location: {
          pathname: '/viewer',
          search: '?StudyInstanceUIDs=1.2.3',
          hash: '#measurements',
        },
      })
    ).toBe(true);

    expect(stored()).not.toHaveProperty('sessionToken');
    expect(stored()).toHaveProperty('sessionExpiredRedirectPending', 'true');
    expect(stored()).toHaveProperty(
      'sessionExpiredReturnTo',
      '/viewer?StudyInstanceUIDs=1.2.3#measurements'
    );
    expect(redirect).toHaveBeenCalledWith(
      '/login?t=tenant+%2F+east&reason=session_expired&returnTo=%2Fviewer%3FStudyInstanceUIDs%3D1.2.3%23measurements'
    );
  });

  test('deduplicates concurrent unauthorized responses', () => {
    store({
      tenantId: 'tenant-a',
      sessionExpiredRedirectPending: 'true',
    });
    const redirect = jest.fn();

    expect(handleSessionExpiredError(expiredError(), { redirect })).toBe(true);
    expect(redirect).not.toHaveBeenCalled();
  });

  test('a redirect left pending by an earlier session does not hide the end of this one', () => {
    store({
      tenantId: 'tenant-a',
      sessionToken: 'expired-token',
      sessionExpiredRedirectPending: 'true',
    });
    const redirect = jest.fn();

    expect(handleSessionExpiredError(expiredError(), { redirect })).toBe(true);
    expect(stored()).not.toHaveProperty('sessionToken');
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  test('ignores unauthorized responses without an authenticated session', () => {
    store({ tenantId: 'tenant-a' });
    const redirect = jest.fn();

    expect(handleSessionExpiredError(expiredError(), { redirect })).toBe(false);
    expect(redirect).not.toHaveBeenCalled();
  });

  test.each([
    '/v1/iam/login',
    '/v1/iam/forgot-password',
    'https://demo.pacsai.co/v1/tenant/public?tenantId=tenant-a',
  ])('does not treat public endpoint %s as an expired session', url => {
    store({ sessionToken: 'existing-token' });
    const redirect = jest.fn();

    expect(handleSessionExpiredError(expiredError(url), { redirect })).toBe(false);
    expect(stored()).toEqual({ sessionToken: 'existing-token' });
    expect(redirect).not.toHaveBeenCalled();
    expect(isPublicAuthRequest(url)).toBe(true);
  });

  test('requires both HTTP 401 and the unauthorized error code', () => {
    store({ sessionToken: 'keep-me' });
    const redirect = jest.fn();

    expect(
      handleSessionExpiredError(
        {
          config: { url: '/v1/orchestrator/threads' },
          response: { status: 403, data: { errorCode: 'UNAUTHORIZED_ACCESS' } },
        },
        { redirect }
      )
    ).toBe(false);
    expect(
      handleSessionExpiredError(
        {
          config: { url: '/v1/orchestrator/threads' },
          response: { status: 401, data: { errorCode: 'ACCOUNT_SUSPENDED' } },
        },
        { redirect }
      )
    ).toBe(false);
  });

  test('preserves the pending expired-session redirect for downstream logout handlers', () => {
    store({
      tenantId: 'tenant-a',
      sessionExpiredRedirectPending: 'true',
      sessionExpiredReturnTo: '/viewer?study=1',
    });

    expect(getPendingSessionExpiredLoginURL()).toBe(
      '/login?t=tenant-a&reason=session_expired&returnTo=%2Fviewer%3Fstudy%3D1'
    );
  });

  test('consumes the reason of the URL and validates the post-login destination', () => {
    localStorage.setItem('sessionExpiredRedirectPending', 'true');

    expect(
      consumeSessionExpiredRedirect(
        '?t=tenant-a&reason=session_expired&returnTo=%2Fviewer%3Fstudy%3D1'
      )
    ).toEqual({
      expired: true,
      nextSearch: '?t=tenant-a&returnTo=%2Fviewer%3Fstudy%3D1',
      returnTo: '/viewer?study=1',
    });
    // A tab that was frozen meanwhile still reads why the session ended.
    expect(localStorage.getItem('sessionExpiredRedirectPending')).toBe('true');
    localStorage.clear();
    expect(getSessionExpiredReturnPath('?returnTo=https%3A%2F%2Fevil.example')).toBe('/');
    expect(getSessionExpiredReturnPath('?returnTo=%2F%2Fevil.example')).toBe('/');
  });
});
