import tenantRepository from '../api/tenantRepository';
import userRepository from '../api/userRepository';
import type { UserResponse } from '../api/userDTO';
import { clearUserAccess } from '../access/userAccessService';
import { clearAuthenticatedSession } from '../utils/authenticatedSession';
import { getPendingAccountSuspendedLoginURL } from './accountAccessSession';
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
  if (isSigningOut()) {
    // A second click, or a request refused meanwhile. Leaving the page now would
    // abort the call that ends the session.
    return;
  }
  const token = forcedLogout ? null : localStorage.getItem('sessionToken');
  if (!token) {
    leaveSession(navigate, tenantId, forcedLogout);
    return;
  }
  return signOut(token, () => leaveSession(navigate, tenantId, forcedLogout));
};

const leaveSession = (navigate, tenantId, forcedLogout: boolean) => {
  clearAuthenticatedSession();

  const suspendedLoginURL = getPendingAccountSuspendedLoginURL();
  if (suspendedLoginURL) {
    // The API interceptor already initiated this redirect. Replacing with the same URL
    // prevents generic request handlers from overwriting the suspension reason.
    window.location.replace(suspendedLoginURL);
    return;
  }

  const expiredSessionLoginURL = getPendingSessionExpiredLoginURL();
  if (expiredSessionLoginURL) {
    window.location.replace(expiredSessionLoginURL);
    return;
  }

  if (forcedLogout) {
    // if unauthorized user error, redirect to login page using window.location.href to clear the cache and state, and avoid re-rendering
    window.location.href = `/login?t=${tenantId}`;
  } else {
    // redirect to login page
    navigate(`/login?t=${tenantId}`);
  }
};
