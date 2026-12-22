import {
  ACCOUNT_SUSPENDED_ERROR_CODE,
  consumeAccountSuspendedRedirect,
  getPendingAccountSuspendedLoginURL,
  handleAccountSuspendedError,
} from './accountAccessSession';

/** What the browser stores before the test. */
const store = (values: Record<string, string>) =>
  Object.entries(values).forEach(([key, value]) => localStorage.setItem(key, value));
const stored = () => ({ ...localStorage });

beforeEach(() => localStorage.clear());

describe('suspended account session handling', () => {
  test('removes the session and safely replaces the page with the tenant login', () => {
    store({ tenantId: 'tenant / east', sessionToken: 'secret' });
    const redirect = jest.fn();

    expect(
      handleAccountSuspendedError(
        { response: { data: { errorCode: ACCOUNT_SUSPENDED_ERROR_CODE } } },
        { redirect }
      )
    ).toBe(true);

    expect(stored()).not.toHaveProperty('sessionToken');
    expect(stored()).toHaveProperty('accountSuspendedRedirectPending', 'true');
    expect(redirect).toHaveBeenCalledWith('/login?t=tenant+%2F+east&reason=account_suspended');
  });

  test('keeps later logout handlers on the suspension-aware login URL', () => {
    store({
      tenantId: 'tenant-a',
      accountSuspendedRedirectPending: 'true',
    });

    expect(getPendingAccountSuspendedLoginURL()).toBe('/login?t=tenant-a&reason=account_suspended');
  });

  test('uses a tenant-independent login URL when tenant context is unavailable', () => {
    store({ sessionToken: 'secret' });
    const redirect = jest.fn();

    handleAccountSuspendedError(
      { response: { data: { errorCode: ACCOUNT_SUSPENDED_ERROR_CODE } } },
      { redirect }
    );

    expect(redirect).toHaveBeenCalledWith('/login?reason=account_suspended');
  });

  test('a refused sign-in leaves the page and a stored session alone', () => {
    store({ sessionToken: 'of-another-tab' });
    const redirect = jest.fn();

    expect(
      handleAccountSuspendedError(
        {
          config: { url: '/v1/iam/login' },
          response: { data: { errorCode: ACCOUNT_SUSPENDED_ERROR_CODE } },
        },
        { redirect }
      )
    ).toBe(false);

    expect(stored()).toEqual({ sessionToken: 'of-another-tab' });
    expect(redirect).not.toHaveBeenCalled();
  });

  test('without a session there is no suspension to record', () => {
    const redirect = jest.fn();
    handleAccountSuspendedError(
      { response: { data: { errorCode: ACCOUNT_SUSPENDED_ERROR_CODE } } },
      { redirect }
    );
    expect(stored()).toEqual({});
    expect(redirect).not.toHaveBeenCalled();
  });

  test('leaves unrelated API failures untouched', () => {
    store({ sessionToken: 'keep-me' });
    const redirect = jest.fn();

    expect(
      handleAccountSuspendedError(
        { response: { data: { errorCode: 'UNAUTHORIZED_ACCESS' } } },
        { redirect }
      )
    ).toBe(false);
    expect(stored()).toEqual({ sessionToken: 'keep-me' });
    expect(redirect).not.toHaveBeenCalled();
  });

  test('takes the reason out of the URL, not away from tabs that did not read it yet', () => {
    localStorage.setItem('accountSuspendedRedirectPending', 'true');
    expect(consumeAccountSuspendedRedirect('?t=tenant-a&reason=account_suspended')).toEqual({
      suspended: true,
      nextSearch: '?t=tenant-a',
    });
    expect(consumeAccountSuspendedRedirect('?t=tenant-a')).toEqual({
      suspended: false,
      nextSearch: '?t=tenant-a',
    });
    expect(localStorage.getItem('accountSuspendedRedirectPending')).toBe('true');
    localStorage.clear();
  });
});
