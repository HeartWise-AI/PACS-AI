import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import UserConsentPage from './Consent';

// One function for all renders, as react-i18next gives.
const mockT = (key: string) => key;
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockT }),
}));

jest.mock('@pacs-ai/ui', () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  Typography: ({
    children,
    component: Component = 'div',
  }: {
    children?: React.ReactNode;
    component?: React.ElementType;
  }) => <Component>{children}</Component>,
}));

jest.mock('../../../components/TopNavigation', () => () => null);

const mockLogoutUser = jest.fn();
jest.mock('@pacs-ai/extension-core/src/service/userService', () => ({
  logoutUser: (...args) => mockLogoutUser(...args),
}));

const mockGetCurrentUser = jest.fn();
jest.mock('@pacs-ai/extension-core/src/api/userRepository', () => ({
  __esModule: true,
  default: { GetCurrentUser: () => mockGetCurrentUser() },
}));

const mockGetTenantInfo = jest.fn();
jest.mock('@pacs-ai/extension-core/src/api/tenantRepository', () => ({
  __esModule: true,
  default: { GetTenantInfo: () => mockGetTenantInfo() },
}));

const ACCOUNT_EMAIL = 'ada@example.com';
const CONSENT_TEMPLATE = 'https://consent.example/sign?UserName={NAME}&Email={EMAIL}';

function signedInUser(name: string, email = ACCOUNT_EMAIL) {
  mockGetCurrentUser.mockResolvedValue({
    data: { name, email, isConsentSigned: false },
  });
}

function tenantConsentLink(link: string) {
  mockGetTenantInfo.mockResolvedValue({
    data: { onboardingConsentLink: link },
  });
}

async function renderConsentPage(): Promise<string> {
  render(
    <MemoryRouter>
      <UserConsentPage />
    </MemoryRouter>
  );
  await screen.findByRole('heading', { name: 'Informed Consent' });
  return screen.getByTitle('Docusign Consent Form').getAttribute('src') ?? '';
}

function expectBoundToAccount(src: string, name: string, email = ACCOUNT_EMAIL) {
  expect(src).not.toMatch(/\{[A-Za-z0-9_]+\}/);
  const url = new URL(src);
  expect(url.protocol).toBe('https:');
  expect(url.hostname).toBe('consent.example');
  expect(url.pathname).toBe('/sign');
  expect(url.username).toBe('');
  expect(url.password).toBe('');
  expect(url.hash).toBe('');
  expect(url.searchParams.getAll('UserName')).toEqual([name]);
  expect(url.searchParams.getAll('Email')).toEqual([email]);
  expect([...url.searchParams.keys()]).toEqual(['UserName', 'Email']);
}

beforeEach(() => {
  localStorage.setItem('sessionToken', 'session-token');
  localStorage.setItem('tenantId', 'tenant-a');
  mockGetCurrentUser.mockReset();
  mockGetTenantInfo.mockReset();
});

afterEach(() => {
  localStorage.clear();
});

describe('consent link placeholder substitution', () => {
  it('keeps an ampersand, equals sign, and hash in the display name inside the name parameter', async () => {
    const name = 'Ada&Email=other@example.com#drop-account-email';
    signedInUser(name);
    tenantConsentLink(CONSENT_TEMPLATE);

    expectBoundToAccount(await renderConsentPage(), name);
  });

  it('does not treat dollar replacement patterns in the display name as URL syntax', async () => {
    const name = "Ada$'&Email=other@example.com";
    signedInUser(name);
    tenantConsentLink(CONSENT_TEMPLATE);

    expectBoundToAccount(await renderConsentPage(), name);
  });

  it('keeps a name that looks like the email placeholder from consuming the account email', async () => {
    const name = '{EMAIL}';
    signedInUser(name);
    tenantConsentLink(CONSENT_TEMPLATE);

    expectBoundToAccount(await renderConsentPage(), name);
  });

  it('keeps reserved characters in the account email inside the email parameter', async () => {
    const email = 'ada&role=signer@example.com';
    signedInUser('Ada Lovelace', email);
    tenantConsentLink(CONSENT_TEMPLATE);

    expectBoundToAccount(await renderConsentPage(), 'Ada Lovelace', email);
  });

  it('encodes every copy of the name placeholder', async () => {
    const name = 'Ada&Email=other@example.com';
    signedInUser(name);
    tenantConsentLink('https://consent.example/sign?UserName={NAME}&Signer={NAME}&Email={EMAIL}');

    const src = await renderConsentPage();
    if (!src) {
      return;
    }
    expect(src).not.toMatch(/\{[A-Za-z0-9_]+\}/);
    const url = new URL(src);
    expect(url.protocol).toBe('https:');
    expect(url.hostname).toBe('consent.example');
    expect(url.hash).toBe('');
    expect(url.searchParams.getAll('UserName')).toEqual([name]);
    expect(url.searchParams.getAll('Signer')).toEqual([name]);
    expect(url.searchParams.getAll('Email')).toEqual([ACCOUNT_EMAIL]);
    expect([...url.searchParams.keys()]).toEqual(['UserName', 'Signer', 'Email']);
  });

  it.each([
    ['http URL', 'http://consent.example/sign?UserName={NAME}&Email={EMAIL}'],
    ['javascript URL', 'javascript:alert(1)?UserName={NAME}&Email={EMAIL}'],
    ['protocol-relative URL', '//consent.example/sign?UserName={NAME}&Email={EMAIL}'],
    ['data URL', 'data:text/html,{NAME}'],
    [
      'unsubstituted placeholder',
      'https://consent.example/sign?UserName={NAME}&Email={EMAIL}&Role={ROLE}',
    ],
  ])('does not load a consent frame for a %s', async (_label, link) => {
    signedInUser('Ada&Email=other@example.com');
    tenantConsentLink(link);

    expect(await renderConsentPage()).toBe('');
  });
});

describe('when the current user cannot be loaded', () => {
  // What userRepository rejects with: the response body, or a bare function when
  // there was no answer (aborted request, network error).
  const failures: [string, unknown][] = [
    ['an aborted request', () => undefined],
    ['a network error', new Error('Network Error')],
    ['a 500', { success: false, message: 'Internal error', errorCode: 'INTERNAL_SERVER_ERROR' }],
    ['a 503', { success: false, message: 'Session store unavailable' }],
  ];
  const advance = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
  const renderPage = () =>
    render(
      <MemoryRouter>
        <UserConsentPage />
      </MemoryRouter>
    );

  beforeEach(() => {
    jest.useFakeTimers();
    mockLogoutUser.mockReset();
    tenantConsentLink(CONSENT_TEMPLATE);
  });
  afterEach(() => jest.useRealTimers());

  it.each(failures)('keeps the session and asks again after %s', async (_label, failure) => {
    signedInUser('Ada Lovelace');
    mockGetCurrentUser.mockRejectedValueOnce(failure);
    renderPage();

    await advance(0);
    expect(mockLogoutUser).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading')).toBeNull();

    await advance(1000);
    expect(screen.getByRole('heading', { name: 'Informed Consent' })).not.toBeNull();
    expect(mockGetCurrentUser).toHaveBeenCalledTimes(2);
    expect(mockLogoutUser).not.toHaveBeenCalled();
  });

  it('stops asking once unmounted', async () => {
    mockGetCurrentUser.mockRejectedValue(new Error('Network Error'));
    const { unmount } = renderPage();
    await advance(0);

    unmount();
    await advance(120_000);
    expect(mockGetCurrentUser).toHaveBeenCalledTimes(1);
    expect(mockLogoutUser).not.toHaveBeenCalled();
  });

  it.each(['UNAUTHORIZED_ACCESS', 'ACCOUNT_SUSPENDED'])(
    'signs out at once on %s',
    async errorCode => {
      mockGetCurrentUser.mockRejectedValue({ success: false, message: 'Refused', errorCode });
      renderPage();

      await advance(60_000);
      expect(mockLogoutUser).toHaveBeenCalledTimes(1);
      expect(mockLogoutUser).toHaveBeenCalledWith(expect.any(Function), 'tenant-a');
      expect(mockGetCurrentUser).toHaveBeenCalledTimes(1);
    }
  );

  it('leaves a required policy to the redirect of the API client', async () => {
    mockGetCurrentUser.mockRejectedValue({ errorCode: 'POLICY_ACCEPTANCE_REQUIRED' });
    renderPage();

    await advance(60_000);
    expect(mockLogoutUser).not.toHaveBeenCalled();
    expect(mockGetCurrentUser).toHaveBeenCalledTimes(1);
  });
});
