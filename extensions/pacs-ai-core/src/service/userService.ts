import tenantRepository from '../api/tenantRepository';
import userRepository from '../api/userRepository';
import type { UserResponse } from '../api/userDTO';
import { clearUserAccess } from '../access/userAccessService';
import { clearSessionIfStored, dropSessionState } from '../utils/authenticatedSession';
import { storedToken } from '../utils/sessionStore';
import { getPendingAccountSuspendedLoginURL } from './accountAccessSession';
import { leaveTo, page } from './leavePage';
import {
  checkStoredSession,
  getPageToken,
  hasReplacedSession,
  isPageSessionStored,
  leaveForStoredSession,
} from './pageSession';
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
  /** Only for the session the user was loaded for: another tab may have changed it. */
  const go = (url: string) => {
    if (!isPageSessionStored()) {
      return;
    }
    if (hasReplacedSession()) {
      // A full page load drops what this document keeps of the previous user.
      leaveTo(url);
    } else {
      navigate(url, { replace: true });
    }
  };
  // A new sign-in may be a different account: drop the previous user's permissions.
  clearUserAccess();
  // Admin-created users who have not verified their email must set a password first.
  if (!user.isEmailVerified && user.isAdminCreated) {
    go('/change-password');
    return;
  }

  try {
    const policyStatus = await userRepository.GetPolicyStatus();
    if (policyStatus.data.acceptanceRequired) {
      go(getPolicyAcceptanceURL(destination));
      return;
    }
  } catch (error) {
    void error;
    // The policy page provides a safe retry path when status cannot be loaded.
    go(getPolicyAcceptanceURL(destination));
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
      go('/user/consent');
      return;
    }
  }

  go(destination);
};

/**
 * Signs the user out. When they asked for it (`forcedLogout` false), the server
 * session is ended first; a forced logout follows a 401, so there is none left.
 * Always a full page load (`navigate` is not used): nothing of the user stays in memory.
 */
export const logoutUser = (_navigate, tenantId, forcedLogout = true): Promise<void> | void => {
  if (isSigningOut() || page.leaving) {
    // A second click, or a request refused meanwhile. Leaving the page now would
    // abort the call that ends the session.
    return;
  }
  if (forcedLogout) {
    if (storedToken.read() === undefined) {
      // Not known whether the session is over; only the user signs out then.
      return;
    }
  } else {
    // A page of a session that another tab replaced is left, that session is not ended.
    checkStoredSession();
    if (page.leaving) {
      return;
    }
  }
  // Only the session this page works with: a later one belongs to someone signed in since.
  const token = getPageToken();
  if (forcedLogout || !token) {
    leaveSession(token, tenantId);
    return;
  }
  return signOut(token, () => leaveSession(token, tenantId));
};

const leaveSession = (token: string | null, tenantId) => {
  const stored = storedToken.read();
  if (stored && stored !== token) {
    // Another tab has signed in since: that session stays.
    leaveForStoredSession();
    return;
  }
  if (!clearSessionIfStored(token)) {
    // Nothing stored, or a storage that is blocked: the page is left all the same.
    dropSessionState();
  }

  // The interceptor or another tab stored why the session ended. Without a session
  // here, what is stored is about someone else.
  const reasonURL =
    token && (getPendingAccountSuspendedLoginURL() ?? getPendingSessionExpiredLoginURL());
  leaveTo(reasonURL || `/login?t=${encodeURIComponent(tenantId ?? '')}`);
};
