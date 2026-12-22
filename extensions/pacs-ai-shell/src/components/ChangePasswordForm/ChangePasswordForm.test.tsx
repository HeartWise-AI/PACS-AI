import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import axios from 'axios';
import english from '@pacs-ai/extension-core/src/locales/en-US/Settings.json';
import englishOnboarding from '@pacs-ai/extension-core/src/locales/en-US/Onboarding.json';
import french from '@pacs-ai/extension-core/src/locales/fr/Settings.json';
import frenchOnboarding from '@pacs-ai/extension-core/src/locales/fr/Onboarding.json';
import { AlertContext } from '../../alerts';
import ChangePasswordPage from '../../routes/ChangePassword/ChangePassword';
import { getRegistrationValidationMessage } from '../../routes/Register/registrationValidation';
import SettingsPage from '../../routes/Settings/Settings';
import { getNewPasswordProblems } from './passwordChange';

/** The real pages, form and API client; only the server's answers are made up. */
let mockTexts: Record<string, string> = english;
const mockMissing: string[] = [];
const mockTextsOf = (namespace: string): Record<string, string> => {
  if (namespace === 'Onboarding') {
    return mockTexts === english ? englishOnboarding : frenchOnboarding;
  }
  return namespace === 'Settings' ? mockTexts : {};
};
const mockTranslate =
  (namespace: string) =>
  (key: string, values: Record<string, unknown> = {}) => {
    const texts = mockTextsOf(namespace);
    if (!(key in texts)) {
      mockMissing.push(`${namespace}:${key}`);
    }
    return Object.entries(values).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      texts[key] ?? key
    );
  };
// One function for a namespace, as react-i18next gives.
const mockTranslations: Record<string, ReturnType<typeof mockTranslate>> = {};
jest.mock('react-i18next', () => ({
  useTranslation: (namespace = 'none') => ({
    t: (mockTranslations[namespace] = mockTranslations[namespace] ?? mockTranslate(namespace)),
  }),
}));
// The test Babel setup cannot compile all of ui-next.
jest.mock('@ohif/ui-next', () => ({
  cn: (...names: unknown[]) => names.filter(Boolean).join(' '),
}));
jest.mock('../TopNavigation', () => () => null);
jest.mock('../../routes/Settings/ViewerTourPreference', () => () => null);
jest.mock('../../routes/Settings/AutomaticRunNotificationsPreference', () => () => null);

/** Not in the installed jest types. */
type Timers = { advanceTimersByTimeAsync: (ms: number) => Promise<void> };

const CURRENT = 'Synthetic-current-1';
const NEXT = 'Synthetic-next-2!';
const OLD_TOKEN = 'synthetic-token-old';
const NEW_TOKEN = 'synthetic-token-new';

type Answer = { status: number; data: object; headers?: Record<string, string> };
const refusal = (
  status: number,
  errorCode: string,
  message = 'From the API',
  retryAfter?: string
) => ({
  status,
  data: { success: false, message, errorCode, data: {} },
  headers: retryAfter ? { 'retry-after': retryAfter } : {},
});
const CHANGED: Answer = {
  status: 200,
  data: { success: true, message: 'From the API', data: { sessionToken: NEW_TOKEN } },
};

const adapterBefore = axios.defaults.adapter;
const showAlert = jest.fn();
let consoles: jest.SpyInstance[];
let answer: Answer | null;
let changes: { body: unknown; token: string }[];
let verified: boolean;
/** Held back until this is done, when set. */
let changeGate: Promise<void> | null;
let userGate: Promise<void> | null;

beforeEach(() => {
  mockTexts = english;
  mockMissing.length = 0;
  localStorage.clear();
  localStorage.setItem('tenantId', 'tenant');
  localStorage.setItem('sessionToken', OLD_TOKEN);
  showAlert.mockClear();
  answer = CHANGED;
  changes = [];
  verified = false;
  changeGate = null;
  userGate = null;
  consoles = (['log', 'info', 'warn', 'error', 'debug'] as const).map(name =>
    jest.spyOn(console, name).mockImplementation(() => undefined)
  );
  axios.defaults.adapter = async config => {
    const reply = ({ status, data, headers = {} }: Answer) => {
      const response = { status, statusText: '', headers, config, data };
      return status < 300 ? response : Promise.reject({ config, response });
    };
    if (config.url === '/v1/user/password/update') {
      changes.push({
        body: JSON.parse(config.data),
        token: String(config.headers.get('Authorization')),
      });
      await changeGate;
      if (!answer) {
        return Promise.reject({ config, code: 'ERR_NETWORK' });
      }
      verified = verified || answer.status === 200;
      return reply(answer);
    }
    if (config.url === '/v1/user/me' && verified) {
      await userGate;
    }
    const data = config.url?.includes('polic')
      ? { acceptanceRequired: false }
      : {
          name: 'Synthetic User',
          isAdminCreated: true,
          isEmailVerified: verified,
          isConsentSigned: true,
        };
    return reply({ status: 200, data: { success: true, data } });
  };
});

afterEach(() => {
  const logged = JSON.stringify(consoles.map(spy => spy.mock.calls.map(call => call.map(String))));
  consoles.forEach(spy => spy.mockRestore());
  axios.defaults.adapter = adapterBefore;
  jest.useRealTimers();
  expect(logged).not.toContain(CURRENT);
  expect(logged).not.toContain(NEXT);
  expect(mockMissing).toEqual([]);
});

const field = (name: string) => screen.getByLabelText(mockTexts[name]) as HTMLInputElement;
const fill = (current: string, next: string, confirmation = next) => {
  fireEvent.change(field('Current Password'), { target: { value: current } });
  fireEvent.change(field('New Password'), { target: { value: next } });
  fireEvent.change(field('Confirm New Password'), { target: { value: confirmation } });
};
const confirm = () => fireEvent.click(screen.getByRole('button', { name: mockTexts.Confirm }));

const show = async (path: string) => {
  const page = render(
    <AlertContext.Provider value={showAlert}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/change-password"
            element={<ChangePasswordPage />}
          />
          <Route
            path="/settings"
            element={<SettingsPage />}
          />
          <Route
            path="/"
            element={<div>worklist</div>}
          />
        </Routes>
      </MemoryRouter>
    </AlertContext.Provider>
  );
  await act(async () => undefined);
  if (path === '/settings') {
    fireEvent.click(screen.getByRole('button', { name: mockTexts['Change Password'] }));
  }
  return page;
};
const gate = () => {
  let open: () => void;
  const promise = new Promise<void>(resolve => {
    open = resolve;
  });
  return { promise, open };
};

describe.each([
  ['Settings', '/settings'],
  ['the first sign-in page', '/change-password'],
])('changing the password from %s', (_name, path) => {
  test('sends both passwords and stays signed in on the new session', async () => {
    await show(path);
    expect(field('Current Password').type).toBe('password');
    fill(CURRENT, NEXT);
    confirm();
    // Enter in a field while the first request runs.
    fireEvent.submit(field('New Password').form);
    await waitFor(() => expect(showAlert).toHaveBeenCalledTimes(1));

    expect(changes).toEqual([
      { body: { currentPassword: CURRENT, newPassword: NEXT }, token: `Bearer ${OLD_TOKEN}` },
    ]);
    expect(showAlert).toHaveBeenCalledWith(
      'Your password has been changed. Your other sessions have been signed out.',
      'success'
    );
    expect(localStorage.getItem('sessionToken')).toBe(NEW_TOKEN);
    await waitFor(() => expect(screen.queryByLabelText('Current Password')).toBeNull());
    // The first sign-in goes on to the work list; Settings stays open.
    expect(!!screen.queryByText('worklist')).toBe(path === '/change-password');
  });

  test('a wrong current password is said so, and nobody is signed out', async () => {
    answer = refusal(403, 'UNAUTHORIZED_ACCESS', 'Current password is incorrect.');
    await show(path);
    jest.useFakeTimers();
    fill(CURRENT, NEXT);
    confirm();
    await act(() => (jest as unknown as Timers).advanceTimersByTimeAsync(10_000));

    expect(screen.getByRole('alert').textContent).toBe('Current password is incorrect.');
    expect(localStorage.getItem('sessionToken')).toBe(OLD_TOKEN);
    expect(field('Current Password').value).toBe('');
    expect(field('New Password').value).toBe(NEXT);

    answer = CHANGED;
    fill(CURRENT, NEXT);
    confirm();
    await act(() => (jest as unknown as Timers).advanceTimersByTimeAsync(0));
    expect(changes).toHaveLength(2);
    expect(localStorage.getItem('sessionToken')).toBe(NEW_TOKEN);
  });

  test.each([
    ['', NEXT, NEXT, 'Current password is required'],
    [CURRENT, '', '', 'New password is required'],
    [
      CURRENT,
      'abc',
      'abc',
      'Minimum 8 characters required, At least one uppercase letter required, At least one number required, At least one special character required',
    ],
    [CURRENT, NEXT, `${NEXT}x`, 'Passwords do not match'],
  ])('sends nothing while the fields are not right (%#)', async (current, next, again, text) => {
    await show(path);
    fill(current, next, again);
    confirm();
    expect(screen.getByRole('alert').textContent).toBe(text);
    expect(changes).toHaveLength(0);
  });
});

test.each<[string, Answer | null, string, string]>([
  [
    'a cooldown with its wait',
    refusal(429, 'LOGIN_RATE_LIMITED', 'x', '90'),
    'Too many attempts. Please wait 1 min 30 s before trying again.',
    'Trop de tentatives. Attendez 1 min 30 s avant de réessayer.',
  ],
  [
    'a cooldown without one',
    refusal(429, 'LOGIN_RATE_LIMITED'),
    'Too many attempts. Please try again later.',
    'Trop de tentatives. Réessayez plus tard.',
  ],
  [
    'a lockout',
    refusal(403, 'LOGIN_CHALLENGE_REQUIRED'),
    'Too many failed attempts. Sign in again to change your password.',
    'Trop de tentatives infructueuses. Reconnectez-vous pour changer votre mot de passe.',
  ],
  [
    'an outage of the sign-in service',
    refusal(503, 'FIREBASE_AUTH_ERROR'),
    'Password change is temporarily unavailable. Please try again later.',
    'Le changement de mot de passe est temporairement indisponible. Réessayez plus tard.',
  ],
  [
    'an error after the change may have been made',
    refusal(500, 'DATABASE_ERROR'),
    'The password change could not be confirmed. If your current password no longer works, use the new one.',
    'Le changement de mot de passe n’a pas pu être confirmé. Si votre mot de passe actuel ne fonctionne plus, utilisez le nouveau.',
  ],
  [
    'no answer',
    null,
    'The password change could not be confirmed. If your current password no longer works, use the new one.',
    'Le changement de mot de passe n’a pas pu être confirmé. Si votre mot de passe actuel ne fonctionne plus, utilisez le nouveau.',
  ],
  [
    'a refused field',
    refusal(400, 'INVALID_PAYLOAD'),
    'The password could not be changed. Check the fields and try again.',
    'Le mot de passe n’a pas pu être changé. Vérifiez les champs et réessayez.',
  ],
  [
    'a wrong password',
    refusal(403, 'UNAUTHORIZED_ACCESS'),
    'Current password is incorrect.',
    'Le mot de passe actuel est incorrect.',
  ],
])('says %s in English and French, and keeps the session', async (_name, given, en, fr) => {
  for (const [texts, text] of [
    [english, en],
    [french, fr],
  ] as [Record<string, string>, string][]) {
    mockTexts = texts;
    answer = given;
    await show('/change-password');
    fill(CURRENT, NEXT);
    confirm();
    expect((await screen.findByRole('alert')).textContent).toBe(text);
    expect(localStorage.getItem('sessionToken')).toBe(OLD_TOKEN);
    document.body.innerHTML = '';
  }
});

test('when the session was revoked during the change, the user signs in again', async () => {
  answer = refusal(401, 'UNAUTHORIZED_ACCESS', 'Your password was changed. Please sign in again.');
  mockTexts = french;
  await show('/change-password');
  fill(CURRENT, NEXT);
  confirm();
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Votre mot de passe a été changé. Veuillez vous reconnecter.'
  );
  expect(localStorage.getItem('sessionToken')).toBeNull();
  expect(localStorage.getItem('sessionExpiredRedirectPending')).toBe('true');
});

test('nothing happens when the page is left before the answer', async () => {
  const change = gate();
  changeGate = change.promise;
  const page = await show('/change-password');
  fill(CURRENT, NEXT);
  confirm();
  page.unmount();
  change.open();
  await waitFor(() => expect(localStorage.getItem('sessionToken')).toBe(NEW_TOKEN));
  await act(async () => undefined);
  expect(showAlert).not.toHaveBeenCalled();
});

test('the old password is not sent again while the next page loads', async () => {
  const user = gate();
  userGate = user.promise;
  await show('/change-password');
  fill(CURRENT, NEXT);
  confirm();
  await waitFor(() => expect(showAlert).toHaveBeenCalledTimes(1));

  expect(field('Current Password').value).toBe('');
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
  fill(CURRENT, NEXT);
  fireEvent.submit(field('New Password').form);
  user.open();
  await waitFor(() => expect(screen.queryByText('worklist')).not.toBeNull());
  expect(changes).toHaveLength(1);
});

test('the sign-out after a revoked session is dropped with the page', async () => {
  answer = refusal(401, 'UNAUTHORIZED_ACCESS');
  const page = await show('/change-password');
  jest.useFakeTimers();
  fill(CURRENT, NEXT);
  confirm();
  await act(() => (jest as unknown as Timers).advanceTimersByTimeAsync(0));
  page.unmount();
  // The user has signed in again.
  localStorage.setItem('sessionToken', 'synthetic-token-later');
  await (jest as unknown as Timers).advanceTimersByTimeAsync(10_000);
  expect(localStorage.getItem('sessionToken')).toBe('synthetic-token-later');
});

test.each([
  ['signed out', null],
  ['signed in again', 'synthetic-token-other'],
])('the new session is not stored when the user %s meanwhile', async (_name, token) => {
  const change = gate();
  changeGate = change.promise;
  await show('/settings');
  fill(CURRENT, NEXT);
  confirm();
  await waitFor(() => expect(changes).toHaveLength(1));
  if (token) {
    localStorage.setItem('sessionToken', token);
  } else {
    localStorage.removeItem('sessionToken');
  }
  change.open();
  await waitFor(() => expect(showAlert).toHaveBeenCalledTimes(1));
  expect(localStorage.getItem('sessionToken')).toBe(token);
});

test('a full storage does not hide that the password was changed', async () => {
  await show('/settings');
  fill(CURRENT, NEXT);
  const full = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  confirm();
  await waitFor(() => expect(showAlert).toHaveBeenCalledTimes(1));
  full.mockRestore();
  expect(changes).toHaveLength(1);
  expect(showAlert.mock.calls[0][1]).toBe('success');
});

test('with a blocked storage nothing is sent, and the form does not say otherwise', async () => {
  await show('/change-password');
  fill(CURRENT, NEXT);
  const blocked = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  confirm();
  const text = (await screen.findByRole('alert')).textContent;
  blocked.mockRestore();
  expect(text).toBe('Password change is temporarily unavailable. Please try again later.');
  expect(changes).toHaveLength(0);
});

test('accepts every letter, punctuation mark and symbol that registration accepts', () => {
  const t = (key: string) => key;
  for (const special of '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~€«') {
    const password = `Synthetic1${special}`;
    expect([special, getNewPasswordProblems(password, t)]).toEqual([special, []]);
    expect(
      getRegistrationValidationMessage({
        email: 'synthetic@example.org',
        firstName: 'Synthetic',
        lastName: 'User',
        licenseNo: '',
        specialty: 'none',
        password,
        confirmPassword: password,
      })
    ).toBeNull();
  }
  expect(getNewPasswordProblems('Éàéàéàé-1', t)).toEqual([]);
  expect(getNewPasswordProblems('Synthetic 1', t)).toEqual([
    'At least one special character required',
  ]);
});

test('every text of the form exists in both languages', () => {
  const added = Object.keys(french).filter(key => !(key in english));
  const missing = Object.keys(english).filter(key => !(key in french));
  expect([added, missing]).toEqual([[], []]);
});
