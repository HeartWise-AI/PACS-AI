import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import {
  HANDOFF_STATE_STORAGE_KEY,
  HandoffPage,
  LINK_CODE_STORAGE_KEY,
  createHandoffState,
  handoffStartTarget,
  readFragmentCode,
} from './HandoffPage';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@pacs-ai/ui', () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  Typography: ({
    children,
    variant,
    ...props
  }: React.HTMLAttributes<HTMLElement> & { variant?: string }) => <p {...props}>{children}</p>,
}));

const mockExchange = jest.fn();
const mockLink = jest.fn();
jest.mock('@pacs-ai/extension-core/src/api/handoffRepository', () => ({
  __esModule: true,
  default: {
    Exchange: (...args: unknown[]) => mockExchange(...args),
    Link: (...args: unknown[]) => mockLink(...args),
  },
}));

const mockGetCurrentUser = jest.fn();
jest.mock('@pacs-ai/extension-core/src/api/userRepository', () => ({
  __esModule: true,
  default: { GetCurrentUser: () => mockGetCurrentUser() },
}));

const mockNavigateAfterAuth = jest.fn();
jest.mock('@pacs-ai/extension-core/src/service/userService', () => ({
  navigateAfterAuth: (...args: unknown[]) => mockNavigateAfterAuth(...args),
}));

const CODE = 'A'.repeat(43);
const STATE = 'S'.repeat(43);
const STARTED_HASH = `#code=${CODE}&state=${STATE}`;

/** The state /auth/handoff/start stored in this tab before going to CardioAgent. */
function startedHere() {
  sessionStorage.setItem(HANDOFF_STATE_STORAGE_KEY, STATE);
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function renderPage(mode: 'handoff' | 'link', hash = `#code=${CODE}`) {
  window.history.replaceState(null, '', `/auth/${mode}${hash}`);
  return render(
    <MemoryRouter initialEntries={[`/auth/${mode}`]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <HandoffPage mode={mode} />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

test('reads only a well-formed code from the fragment', () => {
  expect(readFragmentCode(`#code=${CODE}`)).toBe(CODE);
  expect(readFragmentCode('#code=short')).toBeNull();
  expect(readFragmentCode('')).toBeNull();
});

test('handoff exchanges the code, stores the session and continues like a login', async () => {
  mockExchange.mockResolvedValue({
    sessionToken: 's-1',
    tenantId: 't1',
    returnPath: '/viewer?StudyInstanceUIDs=1.2',
  });
  mockGetCurrentUser.mockResolvedValue({ success: true, data: { email: 'doc@example.org' } });
  startedHere();

  renderPage('handoff', STARTED_HASH);

  await waitFor(() => expect(mockNavigateAfterAuth).toHaveBeenCalled());
  expect(mockExchange).toHaveBeenCalledWith(CODE);
  expect(window.location.hash).toBe('');
  expect(localStorage.getItem('sessionToken')).toBe('s-1');
  expect(localStorage.getItem('tenantId')).toBe('t1');
  expect(mockNavigateAfterAuth.mock.calls[0][2]).toBe('/open-study?StudyInstanceUIDs=1.2');
  expect(sessionStorage.getItem(HANDOFF_STATE_STORAGE_KEY)).toBeNull();
});

test('a handoff code without the state this tab stored is never exchanged', async () => {
  localStorage.setItem('sessionToken', 'existing');

  renderPage('handoff');

  expect((await screen.findByRole('alert')).textContent).toContain('not started from this browser');
  expect(mockExchange).not.toHaveBeenCalled();
  expect(localStorage.getItem('sessionToken')).toBe('existing');
});

test('a handoff with a different state is refused and the stored state is spent', async () => {
  sessionStorage.setItem(HANDOFF_STATE_STORAGE_KEY, 'T'.repeat(43));

  renderPage('handoff', STARTED_HASH);

  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(mockExchange).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(HANDOFF_STATE_STORAGE_KEY)).toBeNull();
  expect(localStorage.getItem('sessionToken')).toBeNull();
});

describe('handoff start', () => {
  const previous = process.env.APP_PUBLIC_HANDOFF_ORIGINS;
  afterEach(() => {
    process.env.APP_PUBLIC_HANDOFF_ORIGINS = previous;
  });

  test('adds a fresh stored state to an allowed CardioAgent URL', () => {
    process.env.APP_PUBLIC_HANDOFF_ORIGINS =
      'https://cardio.example.org/, https://other.example.org';

    const target = handoffStartTarget('https://cardio.example.org/pacs-ai/handoff?study=1');

    const url = new URL(target as string);
    expect(url.origin).toBe('https://cardio.example.org');
    expect(url.searchParams.get('study')).toBe('1');
    expect(url.searchParams.get('state')).toBe(sessionStorage.getItem(HANDOFF_STATE_STORAGE_KEY));
    expect(url.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  test('refuses other origins, plain http and missing targets', () => {
    process.env.APP_PUBLIC_HANDOFF_ORIGINS = 'https://cardio.example.org';

    expect(handoffStartTarget('https://evil.example/handoff')).toBeNull();
    expect(handoffStartTarget('https://cardio.example.org.evil.example/')).toBeNull();
    expect(handoffStartTarget('http://cardio.example.org/handoff')).toBeNull();
    expect(handoffStartTarget('javascript:alert(1)')).toBeNull();
    expect(handoffStartTarget(null)).toBeNull();
    expect(sessionStorage.getItem(HANDOFF_STATE_STORAGE_KEY)).toBeNull();
  });

  test('accepts plain http only for an http origin listed exactly', () => {
    process.env.APP_PUBLIC_HANDOFF_ORIGINS = 'https://cardio.example.org, http://10.0.0.5:3000';

    expect(handoffStartTarget('http://10.0.0.5:3000/pacs-ai/handoff')).toMatch(
      /^http:\/\/10\.0\.0\.5:3000\/pacs-ai\/handoff\?state=/
    );
    expect(handoffStartTarget('http://10.0.0.5/pacs-ai/handoff')).toBeNull();
    expect(handoffStartTarget('http://10.0.0.5:3001/pacs-ai/handoff')).toBeNull();
    expect(handoffStartTarget('https://10.0.0.5:3000/pacs-ai/handoff')).toBeNull();
    expect(handoffStartTarget('http://user:pw@10.0.0.5:3000/pacs-ai/handoff')).toBeNull();
  });

  test('refuses every target when no origin is configured', () => {
    delete process.env.APP_PUBLIC_HANDOFF_ORIGINS;

    expect(handoffStartTarget('https://cardio.example.org/handoff')).toBeNull();
  });

  test('creates a different state each time', () => {
    expect(createHandoffState()).not.toBe(createHandoffState());
  });
});

test('handoff refuses an unsafe return path', async () => {
  mockExchange.mockResolvedValue({
    sessionToken: 's-1',
    tenantId: 't1',
    returnPath: '//evil.example',
  });
  mockGetCurrentUser.mockResolvedValue({ success: true, data: {} });
  startedHere();

  renderPage('handoff', STARTED_HASH);

  await waitFor(() => expect(mockNavigateAfterAuth).toHaveBeenCalled());
  expect(mockNavigateAfterAuth.mock.calls[0][2]).toBe('/');
});

test('an expired handoff code shows an error and keeps no session', async () => {
  mockExchange.mockRejectedValue({ response: { status: 401 } });
  startedHere();

  renderPage('handoff', STARTED_HASH);

  expect((await screen.findByRole('alert')).textContent).toContain('expired');
  expect(localStorage.getItem('sessionToken')).toBeNull();
});

describe('when the user cannot be loaded after a handoff', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockExchange.mockResolvedValue({ sessionToken: 's-1', tenantId: 't1', returnPath: '/' });
    startedHere();
  });
  afterEach(() => {
    mockGetCurrentUser.mockReset();
    jest.useRealTimers();
  });
  const advance = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

  test('a passing failure keeps the session and is retried', async () => {
    mockGetCurrentUser
      .mockRejectedValueOnce(() => undefined)
      .mockResolvedValue({ success: true, data: {} });
    renderPage('handoff', STARTED_HASH);

    await advance(0);
    expect(localStorage.getItem('sessionToken')).toBe('s-1');
    expect(screen.queryByRole('alert')).toBeNull();

    await advance(1000);
    expect(mockNavigateAfterAuth).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('sessionToken')).toBe('s-1');
  });

  test('a refused session is dropped at once', async () => {
    mockGetCurrentUser.mockRejectedValue({ errorCode: 'UNAUTHORIZED_ACCESS' });
    renderPage('handoff', STARTED_HASH);

    await advance(0);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(mockGetCurrentUser).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('sessionToken')).toBeNull();
  });
});

test('a handoff without a code never calls the API', async () => {
  renderPage('handoff', '');

  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(mockExchange).not.toHaveBeenCalled();
});

test('link sends a signed-out user to sign in and keeps the code', async () => {
  localStorage.setItem('tenantId', 't1');

  renderPage('link');

  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toContain(
      '/login?t=t1&returnTo=%2Fauth%2Flink'
    )
  );
  expect(sessionStorage.getItem(LINK_CODE_STORAGE_KEY)).toBe(CODE);
  expect(window.location.hash).toBe('');
});

test('link asks a signed-in user to confirm, then links and continues', async () => {
  localStorage.setItem('sessionToken', 'existing');
  mockGetCurrentUser.mockResolvedValue({ success: true, data: { email: 'doc@example.org' } });
  mockLink.mockResolvedValue({ returnPath: '/viewer?StudyInstanceUIDs=1.2' });

  renderPage('link');

  expect((await screen.findByTestId('handoff-link-account')).textContent).toContain(
    'doc@example.org'
  );
  expect(mockLink).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('handoff-link-confirm'));

  await waitFor(() =>
    expect(screen.getByTestId('location').textContent).toContain(
      '/open-study?StudyInstanceUIDs=1.2'
    )
  );
  expect(mockLink).toHaveBeenCalledWith(CODE);
  expect(sessionStorage.getItem(LINK_CODE_STORAGE_KEY)).toBeNull();
});

test('link explains a different email', async () => {
  localStorage.setItem('sessionToken', 'existing');
  mockGetCurrentUser.mockResolvedValue({ success: true, data: { email: 'doc@example.org' } });
  mockLink.mockRejectedValue({ response: { status: 403 } });

  renderPage('link');
  fireEvent.click(await screen.findByTestId('handoff-link-confirm'));

  expect((await screen.findByRole('alert')).textContent).toContain('different email');
});

test('cancelling a link forgets the code', async () => {
  localStorage.setItem('sessionToken', 'existing');
  mockGetCurrentUser.mockResolvedValue({ success: true, data: { email: 'doc@example.org' } });

  renderPage('link');
  fireEvent.click(await screen.findByTestId('handoff-link-cancel'));

  expect(sessionStorage.getItem(LINK_CODE_STORAGE_KEY)).toBeNull();
  expect(mockLink).not.toHaveBeenCalled();
});
