import axios from 'axios';
import pacsAPIAxios from './pacsAPIAxios';
import { handleAccountSuspendedError } from './service/accountAccessSession';
import { handlePolicyAcceptanceRequiredError } from './service/policyAcceptanceSession';
import { handleSessionExpiredError } from './service/sessionExpirySession';
import { storeSession } from './service/pageSession';
import { clearAuthenticatedSession } from './utils/authenticatedSession';

jest.mock('axios');
jest.mock('./service/accountAccessSession', () => ({
  ...jest.requireActual('./service/accountAccessSession'),
  handleAccountSuspendedError: jest.fn(),
}));
jest.mock('./service/policyAcceptanceSession', () => ({
  handlePolicyAcceptanceRequiredError: jest.fn(),
}));
jest.mock('./service/sessionExpirySession', () => ({
  ...jest.requireActual('./service/sessionExpirySession'),
  handleSessionExpiredError: jest.fn(),
}));

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedSuspendedHandler = handleAccountSuspendedError as jest.MockedFunction<
  typeof handleAccountSuspendedError
>;
const mockedPolicyHandler = handlePolicyAcceptanceRequiredError as jest.MockedFunction<
  typeof handlePolicyAcceptanceRequiredError
>;
const mockedSessionExpiredHandler = handleSessionExpiredError as jest.MockedFunction<
  typeof handleSessionExpiredError
>;

describe('PACS API client interceptors', () => {
  const requestInterceptorUse = jest.fn();
  const responseInterceptorUse = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    storeSession('session-token');
    mockedAxios.create.mockReturnValue({
      interceptors: {
        request: { use: requestInterceptorUse },
        response: { use: responseInterceptorUse },
      },
    } as never);
  });

  afterEach(() => {
    localStorage.clear();
  });

  test('keeps the bearer configuration and installs the response interceptor', () => {
    pacsAPIAxios();

    expect(mockedAxios.create).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer session-token',
        }),
      })
    );
    expect(requestInterceptorUse).toHaveBeenCalledTimes(1);
    expect(responseInterceptorUse).toHaveBeenCalledTimes(1);
  });

  test('uses the latest bearer token when a request is sent', () => {
    pacsAPIAxios();
    storeSession('refreshed-session-token');
    const requestHandler = requestInterceptorUse.mock.calls[0][0];

    const config = requestHandler({
      headers: { Authorization: 'Bearer session-token' },
    });

    expect(config.headers.Authorization).toBe('Bearer refreshed-session-token');
  });

  test('does not reuse a bearer token after the session is cleared', () => {
    pacsAPIAxios();
    clearAuthenticatedSession();
    const requestHandler = requestInterceptorUse.mock.calls[0][0];

    const config = requestHandler({
      headers: { Authorization: 'Bearer session-token' },
    });

    expect(config.headers.Authorization).toBeUndefined();
  });

  test('handles suspension before preserving the original rejection', async () => {
    const error = { response: { data: { errorCode: 'ACCOUNT_SUSPENDED' } } };
    pacsAPIAxios();
    const rejectionHandler = responseInterceptorUse.mock.calls[0][1];

    await expect(rejectionHandler(error)).rejects.toBe(error);
    expect(mockedSuspendedHandler).toHaveBeenCalledWith(error);
    expect(mockedPolicyHandler).toHaveBeenCalledWith(error);
    expect(mockedSessionExpiredHandler).toHaveBeenCalledWith(error);
  });
});
