import type { TFunction } from 'i18next';

// What the gateway, the browser or this viewer says in English, by locale key. Another
// message of the server is specific: it is shown as it came.
const KNOWN: Record<string, string> = {
  'The chat service could not answer': 'ChatErrorService',
  'Invalid request payload': 'ChatErrorInvalid',
  'Request input exceeds the configured safety limits': 'ChatErrorTooLong',
  'Request body is too large': 'ChatErrorBodyTooLarge',
  Unauthorized: 'ChatErrorNotAuthorized',
  'Unauthorized access': 'ChatErrorUnauthorized',
  'Forbidden access': 'ChatErrorForbidden',
  'Access verification is temporarily unavailable': 'ChatErrorAccessCheck',
  'Session verification is temporarily unavailable': 'ChatErrorAccessCheck',
  'Please contact technical support': 'ChatErrorSupport',
  'Network Error': 'ChatErrorNetwork',
  'No response content received': 'ChatErrorEmpty',
  'Request failed with error status': 'ChatErrorFailed',
  'Failed to send message': 'ChatErrorFailed',
};

const withoutRetry = (message: string) =>
  message
    .trim()
    .replace(/\s*Please try again\.?$/i, '')
    .replace(/\.$/, '');

/** HTTP status of a failed request; undefined when there was no HTTP answer. */
export function errorStatus(error: any): number | undefined {
  const status = error?.status ?? error?.response?.status;
  return typeof status === 'number' ? status : undefined;
}

/** The reason of a failure in the language of the page, without a final period. */
export function errorReason(error: any, t: TFunction): string {
  const data = error?.response?.data;
  const message = [error?.message, data?.message, data?.error].find(
    value => typeof value === 'string' && value.trim()
  );
  if (!message) {
    return t('ChatErrorUnknown');
  }
  const reason = withoutRetry(message);
  return KNOWN[reason] ? t(KNOWN[reason]) : reason;
}

/** The text of a message that failed, asking to try again unless the server already does. */
export function sendErrorText(error: any, t: TFunction): string {
  const reason = errorReason(error, t);
  return /try again/i.test(reason)
    ? t('ChatErrorPlain', { message: `${reason}.` })
    : t('ChatErrorRetry', { message: reason });
}

/** Why no chat thread could be made; null when there is nothing to say. */
export interface ThreadError {
  // Of the server or the browser; absent when the answer could not be used.
  message?: string;
  status?: number;
  // The chat service is down or restarting, not a refusal.
  unavailable: boolean;
}

export function threadErrorText(error: ThreadError | null, t: TFunction): string {
  if (!error) {
    return '';
  }
  const reason =
    !error.message && error.status !== undefined ? `HTTP ${error.status}` : errorReason(error, t);
  return error.unavailable ? `${t('ChatUnavailable')} (${reason})` : reason;
}
