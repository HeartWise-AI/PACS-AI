import tenantRepository from '../api/tenantRepository';
import userRepository from '../api/userRepository';
import type { UserResponse } from '../api/userDTO';
import { clearUserAccess } from '../access/userAccessService';
import { clearAuthenticatedSession } from '../utils/authenticatedSession';
import { getPendingAccountSuspendedLoginURL } from './accountAccessSession';
import { leaveTo, page } from './leavePage';
import { checkStoredSession, getPageToken, leaveForStoredSession } from './pageSession';
import { getPolicyAcceptanceURL } from './policyAcceptanceSession';
import { getPendingSessionExpiredLoginURL } from './sessionExpirySession';
import { isSigningOut, signOut } from './signOut';

/**
 * Resolve where a freshly-authenticated user should land based on their onboarding
 * state, and navigate there.
 *
 * This keeps the onboarding gate in the auth flow rather than relying on a
 * component side-effect (TopNavigation) to redirect after the worklist has already
 * mounted. New users who still need onboarding go straight to the right page
 * instead of flashing through `/` first.
 */
export const navigateAfterAuth = async (navigate, user: UserResponse, destination = '/') => {
  // A new sign-in may be a different account: drop the previous user's permissions.
  clearUserAccess();
  // Admin-created users who have not verified their email must set a password first.
  if (!user.isEmailVerified && user.isAdminCreated) {
    navigate('/change-password', { replace: true });
    return;
  }

  try {
    const policyStatus = await userRepository.GetPolicyStatus();
    if (policyStatus.data.acceptanceRequired) {
      navigate(getPolicyAcceptanceURL(destination), { replace: true });
      return;
    }
  } catch (error) {
    void error;
    // The policy page provides a safe retry path when status cannot be loaded.
    navigate(getPolicyAcceptanceURL(destination), { replace: true });
    return;
  }

  // Users who have not signed consent must complete it before reaching the worklist,
  // unless the tenant has disabled consent onboarding.
  if (!user.isConsentSigned) {
    let consentRequired = true;
    try {
      const tenantResponse = await tenantRepository.GetTenantInfo();
      if (tenantResponse.data.onboardingEnableConsent === false) {
        consentRequired = false;
      }
    } catch (error) {
      void error;
      // if tenant settings cannot be loaded, keep default (redirect) for safety
    }
    if (consentRequired) {
      navigate('/user/consent', { replace: true });
      return;
    }
  }

  navigate(destination, { replace: true });
};

/**
 * Signs the user out. When they asked for it (`forcedLogout` false), the server
 * session is ended first; a forced logout follows a 401, so there is none left.
 */
export const logoutUser = (navigate, tenantId, forcedLogout = true): Promise<void> | void => {
  if (isSigningOut() || page.leaving) {
    // A second click, or a request refused meanwhile. Leaving the page now would
    // abort the call that ends the session.
    return;
  }
  if (!forcedLogout) {
    // A page of a session that another tab replaced is left, that session is not ended.
    checkStoredSession();
    if (page.leaving) {
      return;
    }
  }
  // Only the session this page works with: a later one belongs to someone signed in since.
  const token = getPageToken();
  if (forcedLogout || !token) {
    leaveSession(token, navigate, tenantId, forcedLogout);
    return;
  }
  return signOut(token, () => leaveSession(token, navigate, tenantId, forcedLogout));
};

const leaveSession = (token: string | null, navigate, tenantId, forcedLogout: boolean) => {
  const stored = localStorage.getItem('sessionToken');
  if (stored && stored !== token) {
    // Another tab has signed in since: that session stays.
    leaveForStoredSession();
    return;
  }
  clearAuthenticatedSession();

  // The interceptor or another tab stored why the session ended.
  const loginURL = getPendingAccountSuspendedLoginURL() ?? getPendingSessionExpiredLoginURL();
  if (loginURL) {
    leaveTo(loginURL);
  } else if (forcedLogout) {
    // A full page load clears the cache and state, and avoids re-rendering.
    leaveTo(`/login?t=${tenantId}`);
  } else {
    navigate(`/login?t=${tenantId}`);
  }
};
