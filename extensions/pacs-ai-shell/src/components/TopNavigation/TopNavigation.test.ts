import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { UserRole } from '@pacs-ai/extension-core/src/api/userDTO';
import TopNavigation from './TopNavigation';

const mockGetCurrentUser = jest.fn();
const mockGetTenantInfo = jest.fn();
const mockGetAPIInfo = jest.fn();
const mockLogoutUser = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@pacs-ai/extension-core/src/frontendVersion', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  return { FrontendVersionContext: React.createContext('frontend-test') };
});

jest.mock('@pacs-ai/extension-core/src/api/userRepository', () => ({
  __esModule: true,
  default: { GetCurrentUser: (...args) => mockGetCurrentUser(...args) },
}));

jest.mock('@pacs-ai/extension-core/src/api/tenantRepository', () => ({
  __esModule: true,
  default: { GetTenantInfo: (...args) => mockGetTenantInfo(...args) },
}));

jest.mock('@pacs-ai/extension-core/src/api/repository', () => ({
  __esModule: true,
  default: { GetAPIInfo: (...args) => mockGetAPIInfo(...args) },
}));

jest.mock('@pacs-ai/extension-core/src/service/userService', () => ({
  logoutUser: (...args) => mockLogoutUser(...args),
}));

jest.mock('@pacs-ai/extension-inference/src/InferenceNotificationsBell', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  return {
    __esModule: true,
    default: () => React.createElement('button', { 'aria-label': 'Notifications' }),
  };
});

const user = (role: UserRole = UserRole.USER, isConsentSigned = true) => ({
  id: 'user-1',
  tenantId: 'tenant-1',
  role,
  name: 'Ada Clinician',
  isConsentSigned,
});

const LocationProbe = () => {
  const location = useLocation();
  return React.createElement(
    'output',
    { 'data-testid': 'location' },
    `${location.pathname}${location.search}`
  );
};

const renderNavigation = (initialEntry = '/', title = 'Studies') =>
  render(
    React.createElement(
      MemoryRouter,
      { initialEntries: [initialEntry] },
      React.createElement(TopNavigation, { title }),
      React.createElement(LocationProbe)
    )
  );

describe('TopNavigation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('tenantId', 'tenant-1');
    localStorage.setItem('sessionToken', 'session-token');
    mockGetCurrentUser.mockResolvedValue({ data: user() });
    mockGetTenantInfo.mockResolvedValue({
      data: {
        id: 'tenant-1',
        name: 'Cardiology North',
        onboardingEnableConsent: true,
      },
    });
    mockGetAPIInfo.mockResolvedValue({ data: { version: 'backend-test' } });
  });

  afterEach(() => localStorage.clear());

  test('shows stable clinical destinations and identifies the active route', async () => {
    renderNavigation(
      '/viewer?StudyInstanceUIDs=1.2.3&PatientName=Smith&modalitiesInStudy=XA',
      'Viewer'
    );
    await screen.findByText('Ada Clinician');

    const desktopNavigation = screen.getByTestId('desktop-navigation');
    const studies = within(desktopNavigation).getByRole('link', { name: 'Studies' });
    expect(studies.getAttribute('aria-current')).toBe('page');
    expect(studies.getAttribute('href')).toBe('/?modalitiesInStudy=XA');
    const predictions = within(desktopNavigation).getByRole('link', { name: 'AI Predictions' });
    expect(predictions.getAttribute('href')).toBe('/ai-predictions');
    expect(predictions.getAttribute('aria-current')).toBeNull();
    expect(within(desktopNavigation).queryByText('Admin Console')).toBeNull();
  });

  test('preserves the role-gated admin console and its new-tab behavior', async () => {
    mockGetCurrentUser.mockResolvedValue({ data: user(UserRole.ADMIN) });
    renderNavigation('/');

    const adminConsole = await screen.findByRole('link', {
      name: 'Admin Console (Opens in new tab)',
    });
    expect(adminConsole.getAttribute('href')).toBe('/admin/members');
    expect(adminConsole.getAttribute('target')).toBe('_blank');

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    const mobileAdminConsole = within(screen.getByTestId('mobile-navigation-menu')).getByRole(
      'menuitem',
      { name: 'Admin Console (Opens in new tab)' }
    );
    expect(mobileAdminConsole.getAttribute('target')).toBe('_blank');
  });

  test('shows admins every admin destination on admin pages', async () => {
    mockGetCurrentUser.mockResolvedValue({ data: user(UserRole.ADMIN) });
    renderNavigation('/admin/workspace-settings', 'Workspace Settings');
    await screen.findByText('Ada Clinician');

    const desktopNavigation = screen.getByTestId('desktop-navigation');
    expect(await within(desktopNavigation).findByRole('link', { name: 'Members' })).not.toBeNull();
    expect(within(desktopNavigation).getByRole('link', { name: 'Kibana Logs' })).not.toBeNull();
    expect(
      within(desktopNavigation)
        .getByRole('link', { name: 'Workspace Settings' })
        .getAttribute('aria-current')
    ).toBe('page');
    expect(within(desktopNavigation).getByText('Launch PACS AI')).not.toBeNull();
  });

  test('hides admin destinations a plain user cannot open', async () => {
    mockGetCurrentUser.mockResolvedValue({ data: user(UserRole.USER) });
    renderNavigation('/admin/workspace-settings', 'Workspace Settings');
    await screen.findByText('Ada Clinician');

    const desktopNavigation = screen.getByTestId('desktop-navigation');
    await waitFor(() =>
      expect(within(desktopNavigation).queryByRole('link', { name: 'Members' })).toBeNull()
    );
    expect(within(desktopNavigation).getByText('Launch PACS AI')).not.toBeNull();
  });

  test('supports keyboard navigation and predictable Escape focus in the small-screen menu', async () => {
    renderNavigation('/');
    await screen.findByText('Ada Clinician');

    const trigger = screen.getByRole('button', { name: 'Open navigation menu' });
    expect(screen.getByTestId('desktop-navigation').className).toContain('lg:flex');
    expect(trigger.parentElement?.className).toContain('lg:hidden');
    fireEvent.click(trigger);
    const menu = screen.getByTestId('mobile-navigation-menu');
    const studies = within(menu).getByRole('menuitem', { name: 'Studies' });
    const aiModels = within(menu).getByRole('menuitem', { name: 'AI Models' });
    const settings = within(menu).getByRole('menuitem', { name: 'Settings' });

    await waitFor(() => expect(document.activeElement).toBe(studies));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(aiModels);
    fireEvent.keyDown(menu, { key: 'End' });
    expect(document.activeElement).toBe(within(menu).getByRole('menuitem', { name: 'Logout' }));
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(document.activeElement).toBe(studies);
    expect(settings).not.toBeNull();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('mobile-navigation-menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test('keeps account settings, tenant context, versions, and logout together', async () => {
    renderNavigation('/');
    await screen.findByText('Ada Clinician');

    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    const menu = screen.getByTestId('account-menu');
    expect(within(menu).getByText('Cardiology North')).not.toBeNull();
    expect(within(menu).getByText(/Backend: backend-test/)).not.toBeNull();
    expect(within(menu).getByText(/Frontend: frontend-test/)).not.toBeNull();

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Logout' }));
    expect(mockLogoutUser).toHaveBeenCalledWith(expect.any(Function), 'tenant-1', false);
  });

  test('closes an open account menu when focus moves to page content', async () => {
    renderNavigation('/');
    await screen.findByText('Ada Clinician');

    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(screen.getByTestId('account-menu')).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('account-menu')).toBeNull();
  });

  test('dismisses menus on Tab without trapping keyboard focus', async () => {
    renderNavigation('/');
    await screen.findByText('Ada Clinician');

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    const menu = screen.getByTestId('mobile-navigation-menu');
    fireEvent.keyDown(menu, { key: 'Tab' });

    expect(screen.queryByTestId('mobile-navigation-menu')).toBeNull();
  });

  test('preserves consent enforcement on authenticated pages', async () => {
    mockGetCurrentUser.mockResolvedValue({ data: user(UserRole.USER, false) });
    renderNavigation('/');

    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toContain('/user/consent')
    );
  });

  describe('when the current user cannot be loaded', () => {
    // What GetCurrentUser rejects with; the status is null when nothing answered.
    const failures: [string, unknown][] = [
      ['an aborted request or a network error', { status: null }],
      ['a 500', { status: 500, message: 'Internal error', errorCode: 'INTERNAL_SERVER_ERROR' }],
      ['a 503', { status: 503, message: 'Session store unavailable' }],
    ];
    const advance = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    test.each(failures)('keeps the session and asks again after %s', async (_label, failure) => {
      mockGetCurrentUser.mockRejectedValueOnce(failure);
      renderNavigation('/');

      await advance(0);
      expect(mockLogoutUser).not.toHaveBeenCalled();
      expect(screen.getByText('User')).not.toBeNull();

      await advance(2_000);
      expect(mockGetCurrentUser).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Ada Clinician')).not.toBeNull();
      expect(mockLogoutUser).not.toHaveBeenCalled();
    });

    test('signs out when the sixth try fails, after a minute', async () => {
      mockGetCurrentUser.mockRejectedValue({ status: 503 });
      renderNavigation('/');

      await advance(59_999);
      expect(mockGetCurrentUser).toHaveBeenCalledTimes(5);
      expect(mockLogoutUser).not.toHaveBeenCalled();

      await advance(1);
      expect(mockGetCurrentUser).toHaveBeenCalledTimes(6);
      expect(mockLogoutUser).toHaveBeenCalledTimes(1);
    });

    test.each([
      ['UNAUTHORIZED_ACCESS', { status: 401, errorCode: 'UNAUTHORIZED_ACCESS' }],
      ['ACCOUNT_SUSPENDED', { status: 403, errorCode: 'ACCOUNT_SUSPENDED' }],
      ['POLICY_ACCEPTANCE_REQUIRED', { status: 428, errorCode: 'POLICY_ACCEPTANCE_REQUIRED' }],
      ['a 401 without a code', { status: 401 }],
      ['a 403 without a code', { status: 403 }],
    ])('signs out at once on %s', async (_label, error) => {
      mockGetCurrentUser.mockRejectedValue(error);
      renderNavigation('/');

      await advance(60_000);
      expect(mockLogoutUser).toHaveBeenCalledTimes(1);
      expect(mockLogoutUser).toHaveBeenCalledWith(expect.any(Function), 'tenant-1');
      expect(mockGetCurrentUser).toHaveBeenCalledTimes(1);
    });

    test.each([
      ['success false', { success: false }],
      ['empty data', { success: true, data: null }],
    ])('signs out at once on a 200 with %s', async (_label, answer) => {
      mockGetCurrentUser.mockResolvedValue(answer);
      renderNavigation('/');

      await advance(0);
      expect(mockLogoutUser).toHaveBeenCalledTimes(1);
    });

    test('shows nothing of another session that took over between two tries', async () => {
      mockGetCurrentUser.mockRejectedValueOnce({ status: 503 });
      renderNavigation('/');
      await advance(0);

      localStorage.setItem('sessionToken', 'other-token');
      await advance(120_000);
      expect(mockGetCurrentUser).toHaveBeenCalledTimes(1);
      expect(mockLogoutUser).not.toHaveBeenCalled();
      expect(screen.getByText('User')).not.toBeNull();
    });

    test('signs out when the session ended in another tab between two tries', async () => {
      mockGetCurrentUser.mockRejectedValueOnce({ status: 503 });
      renderNavigation('/');
      await advance(0);

      localStorage.removeItem('sessionToken');
      await advance(2_000);
      expect(mockGetCurrentUser).toHaveBeenCalledTimes(1);
      expect(mockLogoutUser).toHaveBeenCalledTimes(1);
    });

    test('stops once unmounted', async () => {
      mockGetCurrentUser.mockRejectedValue({ status: 503 });
      const { unmount } = renderNavigation('/');
      await advance(0);

      unmount();
      await advance(120_000);
      expect(mockGetCurrentUser).toHaveBeenCalledTimes(1);
      expect(mockLogoutUser).not.toHaveBeenCalled();
    });

    test('uses the tenant settings of the try that succeeds for the consent redirect', async () => {
      mockGetCurrentUser
        .mockRejectedValueOnce({ status: null })
        .mockResolvedValue({ data: user(UserRole.USER, false) });
      mockGetTenantInfo
        .mockRejectedValueOnce(new Error('Network Error'))
        .mockResolvedValue({ data: { id: 'tenant-1', onboardingEnableConsent: false } });
      renderNavigation('/');

      await advance(2_000);
      expect(screen.getByText('Ada Clinician')).not.toBeNull();
      expect(screen.getByTestId('location').textContent).toBe('/');
    });
  });
});
