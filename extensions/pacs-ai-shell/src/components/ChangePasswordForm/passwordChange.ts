import { Error } from '@pacs-ai/extension-core/src/api/dto';
import type { LoginAPIError } from '@pacs-ai/extension-core/src/api/loginAPIError';
import { PASSWORD_CHANGE_NOT_SENT } from '@pacs-ai/extension-core/src/api/userRepository';
import { createPasswordCharacterPatterns } from '../../routes/Register/registrationValidation';
import { formatLoginWait } from '../../routes/Login/loginError';

type Translate = (key: string, values?: Record<string, unknown>) => string;

// The rule of registration and of the backend: any Unicode letter case, punctuation or symbol.
const patterns = createPasswordCharacterPatterns();

/** The API's texts for a session that is over; others have no translation. */
const SESSION_OVER = ['Unauthorized access.', 'Your password was changed. Please sign in again.'];

/** What is wrong with a new password, one message per rule it breaks. */
export const getNewPasswordProblems = (value: string, t: Translate): string[] => {
  if (!value) {
    return [t('New password is required')];
  }
  const rules: [boolean, string][] = [
    [value.length >= 8, 'Minimum 8 characters required'],
    [value.length <= 128, 'Maximum 128 characters allowed'],
    [patterns.uppercase.test(value), 'At least one uppercase letter required'],
    [patterns.lowercase.test(value), 'At least one lowercase letter required'],
    [/\d/.test(value), 'At least one number required'],
    [patterns.special.test(value), 'At least one special character required'],
  ];
  return rules.filter(([met]) => !met).map(([, problem]) => t(problem));
};

/**
 * Whether only a new sign-in helps: the session is over, or too many wrong passwords
 * ask for the verification that the login page has.
 */
export const mustSignInAgain = (failure: unknown): boolean => {
  const error = (failure || {}) as Partial<LoginAPIError>;
  return (
    error.status === 401 ||
    error.errorCode === Error.LOGIN_CHALLENGE_REQUIRED ||
    error.errorCode === Error.TURNSTILE_INVALID
  );
};

/** Says no more than the API's own answer does. */
export const getPasswordChangeErrorMessage = (failure: unknown, t: Translate): string => {
  const error = (failure || {}) as Partial<LoginAPIError>;

  if ((error.errorCode as string) === PASSWORD_CHANGE_NOT_SENT) {
    return t('Password change is temporarily unavailable. Please try again later.');
  }

  if (error.errorCode === Error.LOGIN_RATE_LIMITED || error.status === 429) {
    return error.retryAfterSeconds
      ? t('Too many attempts. Please wait {{duration}} before trying again.', {
          duration: formatLoginWait(error.retryAfterSeconds, t),
        })
      : t('Too many attempts. Please try again later.');
  }

  // Whatever its code: a 401 is about the session, a 403 about the password.
  if (error.status === 401) {
    return t(SESSION_OVER.includes(error.message) ? error.message : 'Please sign in again.');
  }

  switch (error.errorCode) {
    case Error.UNAUTHORIZED_ACCESS:
      return t('Current password is incorrect.');
    case Error.LOGIN_CHALLENGE_REQUIRED:
    case Error.TURNSTILE_INVALID:
      return t('Too many failed attempts. Sign in again to change your password.');
    case Error.FIREBASE_AUTH_ERROR:
    case Error.CLOUDFLARE_API_ERROR:
    case Error.LOGIN_PROTECTION_UNAVAILABLE:
      return t('Password change is temporarily unavailable. Please try again later.');
    default:
      // The server may have changed the password before it failed or the answer was lost.
      return !error.status || error.status >= 500
        ? t(
            'The password change could not be confirmed. If your current password no longer works, use the new one.'
          )
        : t('The password could not be changed. Check the fields and try again.');
  }
};
