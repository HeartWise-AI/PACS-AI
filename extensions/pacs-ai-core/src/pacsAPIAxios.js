import axios from 'axios';
import { handleAccountSuspendedError } from './service/accountAccessSession';
import { holdSessionEnd } from './service/passwordChangeSession';
import { handlePolicyAcceptanceRequiredError } from './service/policyAcceptanceSession';
import { checkStoredSession, getRequestToken } from './service/pageSession';
import { isOtherSessionError, markSessionEnded } from './service/requestSession';
import { handleSessionExpiredError, isPublicAuthRequest } from './service/sessionExpirySession';
import { markEndedSessionError } from './service/signOut';

const pacsAPIAxios = () => {
  const apiUrl = process.env.APP_PUBLIC_API_URL;

  const api = axios.create({
    baseURL: apiUrl,
    headers: {
      'Content-Type': 'application/json',
    },
  });

  api.interceptors.request.use(config => {
    const token = getRequestToken();
    if (token === undefined) {
      // The page is being left: nothing more is sent from it.
      const error = { config, response: { status: 401, data: { success: false } } };
      markSessionEnded(error);
      return Promise.reject(error);
    }

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    } else {
      delete config.headers.Authorization;
    }
    // The answer counts for this session only, whatever is stored when it arrives.
    return Object.assign(config, { sentToken: token });
  });

  api.interceptors.response.use(
    response => response,
    error => {
      if (markEndedSessionError(error)) {
        return Promise.reject(error);
      }
      if (isOtherSessionError(error)) {
        markSessionEnded(error);
        checkStoredSession();
        return Promise.reject(error);
      }
      if (holdSessionEnd(error)) {
        return Promise.reject(error);
      }
      handleAccountSuspendedError(error);
      if (!isPublicAuthRequest(error.config?.url)) {
        handlePolicyAcceptanceRequiredError(error);
      }
      handleSessionExpiredError(error);
      return Promise.reject(error);
    }
  );

  return api;
};

export default pacsAPIAxios;
