import React, { useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { Button, Input, Logo, Typography } from '@pacs-ai/ui';
import { getPageToken, storeSession } from '@pacs-ai/extension-core/src/service/pageSession';
import { clearSessionIfStored } from '@pacs-ai/extension-core/src/utils/authenticatedSession';
import userRepository from '@pacs-ai/extension-core/src/api/userRepository';
import tenantRepository from '@pacs-ai/extension-core/src/api/tenantRepository';
import repository from '@pacs-ai/extension-core/src/api/repository';
import { GetAPIInfoResponse } from '@pacs-ai/extension-core/src/api/dto';
import { GetPublicTenantByIDResponse } from '@pacs-ai/extension-core/src/api/tenantDTO';
import { isTenantNotFoundError } from '@pacs-ai/extension-core/src/api/tenantLookupAPIError';
import { FrontendVersionContext } from '@pacs-ai/extension-core/src/frontendVersion';
import { AlertContext } from '../../alerts';
import loginBG from '../../assets/pacs/bg/login-bg.png';
import chevronLeft from '../../assets/pacs/icons/chevron-left-gradient.png';
import eyeOff from '../../assets/pacs/icons/eye-off.png';
import eyeOn from '../../assets/pacs/icons/eye-on.png';
import { Error } from '@pacs-ai/extension-core/src/api/dto';
import { navigateAfterAuth } from '@pacs-ai/extension-core/src/service/userService';
import { consumeAccountSuspendedRedirect } from '@pacs-ai/extension-core/src/service/accountAccessSession';
import {
  consumeSessionExpiredRedirect,
  getSessionExpiredReturnPath,
} from '@pacs-ai/extension-core/src/service/sessionExpirySession';
import { consumePasswordChangedRedirect } from '@pacs-ai/extension-core/src/service/passwordChangeSession';
import TurnstileWidget, { type VerificationStatus } from '../../components/auth/TurnstileWidget';
import type { LoginAPIError } from '@pacs-ai/extension-core/src/api/loginAPIError';
import {
  STORAGE_BLOCKED_MESSAGE,
  isStorageBlocked,
} from '@pacs-ai/extension-core/src/utils/sessionStore';
import {
  formatLoginWait,
  getLoginErrorMessage,
  isLoginRateLimited,
  loginWaitMinutes,
  requiresLoginChallenge,
} from './loginError';
import { createLoginRequest } from './loginRequest';

// Read at render time (webpack substitutes the expression at build time) so a
// build without a site key and tests with one both see the right value.
const getTurnstileSiteKey = () => process.env.APP_PUBLIC_TURNSTILE_SITE_KEY?.trim() || '';

// Without a site key, or when the widget cannot load or complete (internal
// hostnames, workstations that cannot reach Cloudflare), a challenge can never be
// solved: fall back to waiting out the server's failure window instead.
const isChallengeUnusable = (siteKey: string, status: VerificationStatus | null) =>
  !siteKey || status === 'unavailable' || status === 'failed';

type TenantLoadStatus = 'loading' | 'ready' | 'not-found' | 'server-error' | 'unreachable';

// 502/503/504 come from the reverse proxy when the API itself is down or unreachable.
const isUnreachableStatus = (status?: number) =>
  !status || status === 502 || status === 503 || status === 504;

const LoginPage = () => {
  const { t } = useTranslation('Onboarding');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const navigate = useNavigate();
  const showAlert = useContext(AlertContext) as (
    message: string,
    type: 'success' | 'error'
  ) => void;
  const [showLoginForm, setShowLoginForm] = useState(true);
  const [showForgotPasswordForm, setShowForgotPasswordForm] = useState(false);
  const [tenantInfo, setTenantInfo] = useState<Partial<GetPublicTenantByIDResponse>>({});
  const [tenantLoadStatus, setTenantLoadStatus] = useState<TenantLoadStatus>('loading');
  const [tenantLoadAttempt, setTenantLoadAttempt] = useState(0);
  // Redirect to the default tenant at most once per page mount so a missing default can't loop.
  const defaultTenantRedirectedRef = useRef(false);
  const [apiInfo, setAPIInfo] = useState<Partial<GetAPIInfoResponse>>({});
  const [storageBlocked] = useState(isStorageBlocked);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState('');
  const [isSendingVerification, setIsSendingVerification] = useState(false);
  const [verificationCooldown, setVerificationCooldown] = useState(0);
  const [challengeRequired, setChallengeRequired] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [loginCooldown, setLoginCooldown] = useState(0);
  const [turnstileStatus, setTurnstileStatus] = useState<VerificationStatus | null>(null);
  const [showAttemptLimitHint, setShowAttemptLimitHint] = useState(false);
  const isLoggingInRef = useRef(false);
  const loginCooldownUntilRef = useRef(0);
  const loginCooldownActiveRef = useRef(false);
  const challengePromptRef = useRef<HTMLDivElement>(null);
  const cooldownNoticeRef = useRef<HTMLDivElement>(null);
  const turnstileSiteKey = getTurnstileSiteKey();
  const challengeFallback =
    challengeRequired && isChallengeUnusable(turnstileSiteKey, turnstileStatus);
  const location = useLocation();
  const tenantId = new URLSearchParams(location.search).get('t');
  const frontendVersion = useContext(FrontendVersionContext);
  const defaultTenant = process.env.APP_PUBLIC_DEFAULT_TENANT;

  // Set page title
  useEffect(() => {
    document.title = 'Login - PACS AI';
  }, []);

  useEffect(() => {
    const suspendedRedirect = consumeAccountSuspendedRedirect(location.search);
    if (!suspendedRedirect.suspended) {
      return;
    }

    showAlert(
      t('Your account access has been suspended. Contact your workspace administrator.'),
      'error'
    );
    navigate({ pathname: '/login', search: suspendedRedirect.nextSearch }, { replace: true });
  }, [location.search, navigate, showAlert, t]);

  useEffect(() => {
    const expiredRedirect = consumeSessionExpiredRedirect(location.search);
    if (!expiredRedirect.expired) {
      return;
    }

    showAlert(t('Your session expired. Please sign in again.'), 'error');
    navigate({ pathname: '/login', search: expiredRedirect.nextSearch }, { replace: true });
  }, [location.search, navigate, showAlert, t]);

  useEffect(() => {
    const search = consumePasswordChangedRedirect(location.search);
    if (search === null) {
      return;
    }

    showAlert(t('Your password was changed. Please sign in again.'), 'success');
    navigate({ pathname: '/login', search }, { replace: true });
  }, [location.search, navigate, showAlert, t]);

  useEffect(() => {
    let cancelled = false;

    // Only an unknown/missing tenant falls back to the default tenant, and only when that differs
    // from the current one. Transient failures (5xx, proxy errors, network) keep the page and show
    // an inline error with a manual retry instead of reloading.
    const redirectToDefaultTenant = () => {
      if (!defaultTenant || defaultTenant === tenantId || defaultTenantRedirectedRef.current) {
        return false;
      }
      defaultTenantRedirectedRef.current = true;
      navigate(
        { pathname: '/login', search: `?t=${encodeURIComponent(defaultTenant)}` },
        {
          replace: true,
        }
      );
      return true;
    };

    const fetchTenantInfo = async () => {
      setTenantLoadStatus('loading');
      if (!tenantId) {
        if (!redirectToDefaultTenant()) {
          setTenantInfo({});
          setTenantLoadStatus('not-found');
        }
        return;
      }

      try {
        const response = await tenantRepository.GetPublicTenantByID({
          tenantId,
        });
        if (cancelled) {
          return;
        }
        setTenantInfo(response.data || {});
        setTenantLoadStatus('ready');
      } catch (error) {
        if (cancelled) {
          return;
        }
        console.warn('Public tenant lookup failed on login page', error);
        setTenantInfo({});
        if (isTenantNotFoundError(error)) {
          if (!redirectToDefaultTenant()) {
            setTenantLoadStatus('not-found');
          }
          return;
        }
        const status = (error as { status?: number } | undefined)?.status;
        setTenantLoadStatus(isUnreachableStatus(status) ? 'unreachable' : 'server-error');
      }
    };

    void fetchTenantInfo();
    return () => {
      cancelled = true;
    };
  }, [defaultTenant, navigate, tenantId, tenantLoadAttempt]);

  useEffect(() => {
    const fetchAPIInfo = async () => {
      try {
        const response = await repository.GetAPIInfo();
        setAPIInfo(response.data || {});
      } catch (error) {
        console.error(error);
      }
    };
    const getCurrentUser = async () => {
      const token = getPageToken();
      if (!token) {
        return;
      }
      try {
        const response = await userRepository.GetCurrentUser();
        if (response.success) {
          await navigateAfterAuth(navigate, response.data);
        } else {
          clearSessionIfStored(token);
        }
      } catch (error) {
        console.warn('GetCurrentUser failed on login page', error);
      }
    };

    void getCurrentUser();
    void fetchAPIInfo();
  }, [navigate, tenantId]);

  useEffect(() => {
    if (verificationCooldown <= 0) {
      return undefined;
    }

    const interval = window.setInterval(() => {
      setVerificationCooldown(seconds => Math.max(seconds - 1, 0));
    }, 1000);

    return () => window.clearInterval(interval);
  }, [verificationCooldown]);

  useEffect(() => {
    if (loginCooldown <= 0) {
      return undefined;
    }

    const interval = window.setInterval(() => {
      const remainingSeconds = Math.max(
        Math.ceil((loginCooldownUntilRef.current - Date.now()) / 1000),
        0
      );
      setLoginCooldown(remainingSeconds);
      if (remainingSeconds === 0) {
        loginCooldownUntilRef.current = 0;
      }
    }, 1000);

    return () => window.clearInterval(interval);
  }, [loginCooldown]);

  useEffect(() => {
    if (!challengeRequired) {
      setTurnstileStatus(null);
    }
  }, [challengeRequired]);

  useEffect(() => {
    if (challengeFallback) {
      cooldownNoticeRef.current?.focus();
    } else if (challengeRequired) {
      challengePromptRef.current?.focus();
    }
  }, [challengeFallback, challengeRequired]);

  // When the challenge cannot be shown, the server-advertised cooldown is the only
  // gate: once it ends, drop the unusable challenge so the user can sign in again.
  // With a working widget the existing challenge flow is left as is.
  useEffect(() => {
    if (loginCooldown > 0 || !loginCooldownActiveRef.current) {
      return;
    }
    loginCooldownActiveRef.current = false;
    if (challengeFallback) {
      setChallengeRequired(false);
    }
  }, [challengeFallback, loginCooldown]);

  const retryTenantLookup = () => {
    setTenantLoadAttempt(value => value + 1);
  };

  const tenantLoadErrorMessage = () => {
    switch (tenantLoadStatus) {
      case 'unreachable':
        return t("Can't reach the PACS-AI server right now.");
      case 'server-error':
        return t("The PACS-AI server couldn't load this workspace right now.");
      case 'not-found':
        return t('This workspace could not be found. Check the link and try again.');
      default:
        return null;
    }
  };

  const tenantLoadError = () => {
    const message = tenantLoadErrorMessage();
    if (!message) {
      return null;
    }
    return (
      <div
        role="alert"
        className="mb-5 rounded-lg bg-white bg-opacity-10 p-4 text-white"
      >
        <Typography
          variant="body"
          component="p"
          className="text-sm text-white text-opacity-80"
        >
          {message}
        </Typography>
        {tenantId && (
          <Button
            className="mt-3 h-[42px] w-full rounded-lg !px-0"
            onClick={retryTenantLookup}
          >
            {t('Try again')}
          </Button>
        )}
      </div>
    );
  };

  const handleForgotPasswordClick = () => {
    setShowLoginForm(false);
    setShowForgotPasswordForm(true);
  };

  const handleBackToLoginClick = () => {
    setShowLoginForm(true);
    setShowForgotPasswordForm(false);
  };

  const handleCreateAccountClick = () => {
    navigate({ pathname: '/register', search: location.search });
  };

  const resendVerificationEmail = () => {
    const targetEmail = (verificationEmail || email).trim().toLowerCase();
    if (!targetEmail || !tenantId || verificationCooldown > 0) {
      return;
    }

    setIsSendingVerification(true);
    userRepository
      .VerifyEmail({ tenantId, email: targetEmail })
      .then(response => {
        setVerificationEmail(targetEmail);
        setVerificationCooldown(60);
        showAlert(response.message, 'success');
      })
      .catch(error => {
        showAlert(error?.message || 'Unable to send verification email', 'error');
      })
      .finally(() => {
        setIsSendingVerification(false);
      });
  };

  // User login
  const onLogin = async e => {
    e.preventDefault();
    if (
      isLoggingInRef.current ||
      (loginCooldownUntilRef.current > 0 && Date.now() < loginCooldownUntilRef.current)
    ) {
      return;
    }
    if (!tenantId) {
      showAlert(t('Unable to determine the workspace. Reload the page and try again.'), 'error');
      return;
    }
    if (challengeRequired && !challengeFallback && !turnstileToken) {
      showAlert(t('Complete the login verification to continue.'), 'error');
      challengePromptRef.current?.focus();
      return;
    }

    const submittedTurnstileToken =
      challengeRequired && !challengeFallback ? turnstileToken || undefined : undefined;
    isLoggingInRef.current = true;
    setIsLoggingIn(true);

    try {
      // Keep the public tenant context available to suspension redirects and later navigation.
      localStorage.setItem('tenantId', tenantId);
      const response = await userRepository.Login(
        createLoginRequest({
          tenantId,
          email,
          password,
          turnstileToken: submittedTurnstileToken,
        })
      );
      const sessionToken = response.data.sessionToken;
      if (!sessionToken) {
        showAlert(t('Login is temporarily unavailable. Please try again later.'), 'error');
        return;
      }

      storeSession(sessionToken);
      const currentUserResponse = await userRepository.GetCurrentUser().catch(() => null);
      if (!currentUserResponse) {
        clearSessionIfStored(sessionToken);
        showAlert(t('Login is temporarily unavailable. Please try again later.'), 'error');
        return;
      }
      if (!currentUserResponse.success || !currentUserResponse.data) {
        clearSessionIfStored(sessionToken);
        showAlert(t('Login is temporarily unavailable. Please try again later.'), 'error');
        return;
      }
      setPassword('');
      setChallengeRequired(false);
      await navigateAfterAuth(
        navigate,
        currentUserResponse.data,
        getSessionExpiredReturnPath(location.search)
      );
      showAlert(response.message, 'success');
    } catch (failure) {
      const error = (failure || {}) as Partial<LoginAPIError>;
      const challenged = requiresLoginChallenge(error);
      if (challenged) {
        setChallengeRequired(true);
      }
      if (error.retryAfterSeconds && error.retryAfterSeconds > 0) {
        loginCooldownUntilRef.current = Date.now() + error.retryAfterSeconds * 1000;
        loginCooldownActiveRef.current = true;
        setLoginCooldown(error.retryAfterSeconds);
      }
      if (error.errorCode === Error.UNAUTHORIZED_ACCESS) {
        setShowAttemptLimitHint(true);
      }
      if (error.errorCode === Error.FIREBASE_AUTH_EMAIL_NOT_VERIFIED) {
        setVerificationEmail(email.trim().toLowerCase());
      }
      const verificationUnusable =
        challenged &&
        !isLoginRateLimited(error) &&
        error.errorCode !== Error.UNAUTHORIZED_ACCESS &&
        isChallengeUnusable(turnstileSiteKey, turnstileStatus);
      showAlert(
        verificationUnusable
          ? t('Too many failed sign-in attempts. Please wait a few minutes before trying again.')
          : getLoginErrorMessage(error, t),
        'error'
      );
    } finally {
      if (submittedTurnstileToken) {
        setTurnstileToken(null);
        setTurnstileResetKey(value => value + 1);
      }
      isLoggingInRef.current = false;
      setIsLoggingIn(false);
    }
  };

  // User reset password
  const resetPassword = e => {
    e.preventDefault();
    setIsResettingPassword(true);
    userRepository
      .ForgotPassword({ tenantId, email })
      .then(response => {
        setIsResettingPassword(false);
        showAlert(response.message, 'success');
        setShowForgotPasswordForm(false);
        setShowLoginForm(true);
      })
      .catch(error => {
        setIsResettingPassword(false);
        showAlert(error.message, 'error');
      });
  };

  const versionInfo = () => {
    return (
      <div className={`mx-auto mt-4 block flex w-full justify-center gap-3 rounded-lg text-center`}>
        <div className="flex items-center gap-2">
          <Typography
            variant="body"
            className="font-light text-white"
            component="span"
          >
            <span className="opacity-50">{t('Backend')}:</span> {apiInfo.version}
          </Typography>
        </div>
        <div className="flex items-center gap-2">
          <Typography
            variant="body"
            className="font-light text-white"
            component="span"
          >
            <span className="opacity-50">{t('Frontend')}:</span> {frontendVersion}
          </Typography>
        </div>
      </div>
    );
  };

  return (
    <div className="relative mx-0 grid h-screen w-screen grid-cols-12">
      <div className="col-span-12 overflow-y-auto bg-[#151815] p-10 sm:col-span-8 md:col-span-7 xl:col-span-4">
        {showLoginForm && (
          <div className="flex h-full flex-col justify-between">
            <div>
              <Logo class="h-auto w-[200px]" />
              <Typography
                variant="body"
                className="mt-4 min-h-[17px] text-white"
              >
                {tenantInfo.name ? `${tenantInfo.name} (${tenantInfo.id})` : '‎'}
              </Typography>
            </div>
            <div>
              <Typography
                variant="h3"
                className="mt-2 text-white"
              >
                {t('Welcome to PACS AI')}
              </Typography>
              <Typography
                variant="body"
                className="mb-5 text-white text-opacity-70"
              >
                {t('Enter your email and password to sign in.')}
              </Typography>
              {/* Without storage the workspace of the page before is not known: not the link's fault. */}
              {!(storageBlocked && !tenantId) && tenantLoadError()}
              {storageBlocked && (
                <div
                  role="alert"
                  data-testid="login-storage-blocked"
                  className="mb-5 rounded-lg border border-[#F3C988] bg-[#2a2620] p-4 text-sm font-semibold text-[#F3C988]"
                >
                  {t(STORAGE_BLOCKED_MESSAGE)}
                </div>
              )}
              <form onSubmit={onLogin}>
                <label
                  className="sr-only"
                  htmlFor="email"
                >
                  {t('Email address')}
                </label>
                <Input
                  placeholder={t('Email address')}
                  autoFocus
                  autoComplete="email"
                  id="email"
                  className="mb-4 w-full"
                  type="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value.toLowerCase())}
                  onKeyPress={e => e.key === ' ' && e.preventDefault()}
                />
                <label
                  className="sr-only"
                  htmlFor="password"
                >
                  {t('Password')}
                </label>
                <div className="relative mb-4">
                  <Input
                    placeholder={t('Password')}
                    autoComplete="current-password"
                    id="password"
                    className="w-full pr-12"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={showPassword ? t('Hide password') : t('Show password')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-white text-opacity-50 transition hover:text-opacity-90"
                    onClick={() => setShowPassword(value => !value)}
                  >
                    {showPassword ? (
                      <img
                        src={eyeOn}
                        alt="Eye on"
                        className="w-5"
                      />
                    ) : (
                      <img
                        src={eyeOff}
                        alt="Eye off"
                        className="w-5"
                      />
                    )}
                  </button>
                </div>
                <div className="mb-7 flex justify-end">
                  <button
                    type="button"
                    className="text-md rounded-lg bg-transparent p-0 font-medium text-white text-opacity-70 !ring-0"
                    onClick={handleForgotPasswordClick}
                  >
                    {t('Forgot Password')}?
                  </button>
                </div>
                {challengeFallback && (
                  <div
                    ref={cooldownNoticeRef}
                    tabIndex={-1}
                    role="status"
                    aria-live="polite"
                    data-testid="login-cooldown-notice"
                    className="mb-4 rounded-lg border border-[#F3C988] bg-[#2a2620] p-3 outline-none"
                  >
                    <p className="text-sm font-semibold text-[#F3C988]">
                      {t('Too many failed sign-in attempts.')}
                    </p>
                    <p className="mt-1 text-sm text-[#E8ECE6]">
                      {loginCooldown >= 60
                        ? t(
                            'For your security, sign-in is paused. Try again in about {{minutes}} min.',
                            { minutes: loginWaitMinutes(loginCooldown) }
                          )
                        : loginCooldown > 0
                          ? t(
                              'For your security, sign-in is paused. Try again in less than a minute.'
                            )
                          : t(
                              'For your security, sign-in is paused for a few minutes after repeated failed attempts. Wait a few minutes, then try again.'
                            )}
                    </p>
                    <button
                      type="button"
                      className="focus:ring-primary mt-2 rounded bg-transparent p-0 text-sm text-white underline underline-offset-2 focus:outline-none focus:ring-2"
                      onClick={handleForgotPasswordClick}
                    >
                      {t('Forgot your password? Reset it instead of waiting.')}
                    </button>
                  </div>
                )}
                {challengeRequired && turnstileSiteKey && (
                  <div
                    ref={challengePromptRef}
                    tabIndex={-1}
                    hidden={turnstileStatus === 'unavailable'}
                    role="group"
                    aria-labelledby="login-verification-heading"
                    className="focus:ring-primary mb-4 rounded-lg bg-white bg-opacity-5 p-3 outline-none focus:ring-2"
                  >
                    <Typography
                      id="login-verification-heading"
                      variant="body"
                      component="p"
                      className="text-sm text-white text-opacity-80"
                    >
                      {t('Additional verification is required before signing in.')}
                    </Typography>
                    <TurnstileWidget
                      siteKey={turnstileSiteKey}
                      action="login"
                      copy={{
                        ariaLabel: t('Login human verification'),
                        loading: t('Loading login verification…'),
                        failed: t('Login verification failed. Please try again.'),
                        expired: t('Login verification expired. Please complete it again.'),
                        unavailable: t(
                          'Login verification is unavailable. Please try again later.'
                        ),
                        retry: t('Try login verification again'),
                      }}
                      resetKey={turnstileResetKey}
                      onTokenChange={setTurnstileToken}
                      onStatusChange={setTurnstileStatus}
                    />
                  </div>
                )}
                {loginCooldown > 0 && (
                  <p
                    className="mb-4 text-sm font-medium text-[#F3C988]"
                    role="status"
                    aria-live="polite"
                  >
                    {t('Login is temporarily limited. Try again in {{duration}}.', {
                      duration: formatLoginWait(loginCooldown, t),
                    })}
                  </p>
                )}
                {showAttemptLimitHint && !challengeFallback && (
                  <p
                    className="mb-4 text-xs text-white text-opacity-50"
                    data-testid="login-attempt-limit-hint"
                  >
                    {t('For security, the number of sign-in attempts is limited.')}
                  </p>
                )}
                <Button
                  type="submit"
                  disabled={
                    storageBlocked ||
                    isLoggingIn ||
                    loginCooldown > 0 ||
                    (challengeRequired && !challengeFallback && !turnstileToken)
                  }
                  className="h-[51px] w-full rounded-lg !px-0"
                >
                  {isLoggingIn ? t('Signing in…') : t('Login')}
                </Button>
              </form>
              {verificationEmail && (
                <div className="mt-4 rounded-lg bg-white bg-opacity-10 p-4 text-white">
                  <Typography
                    variant="body"
                    className="text-sm text-white text-opacity-80"
                  >
                    {t('Please verify your email before logging in.')}
                  </Typography>
                  <Button
                    disabled={isSendingVerification || verificationCooldown > 0}
                    className="mt-3 h-[42px] w-full rounded-lg !px-0"
                    onClick={resendVerificationEmail}
                  >
                    {verificationCooldown > 0
                      ? t('Resend available in {{seconds}}s', {
                          seconds: verificationCooldown,
                        })
                      : isSendingVerification
                        ? '...'
                        : t('Resend verification email')}
                  </Button>
                </div>
              )}
              {tenantInfo.onboardingEnableRegistration === true && (
                <div className="mt-4 flex w-full justify-center">
                  <p className="text-center text-base">
                    <span className="font-normal text-white text-opacity-70">{t('New here?')}</span>{' '}
                    <button
                      type="button"
                      disabled={isLoggingIn}
                      className="inline rounded-lg bg-transparent p-0 font-bold text-white !ring-0 disabled:opacity-50"
                      onClick={handleCreateAccountClick}
                    >
                      {t('Create an account')}
                    </button>
                  </p>
                </div>
              )}
            </div>
            <div>
              {versionInfo()}
              <Typography
                variant="body"
                className="mt-4 text-center font-light text-white text-opacity-70"
              >
                {t('© 2026 PACS AI. All rights reserved.')}
              </Typography>
            </div>
          </div>
        )}
        {showForgotPasswordForm && (
          <div className="flex h-full flex-col justify-between">
            <div>
              <button
                type="button"
                className="text-md flex items-center rounded-lg bg-transparent p-0 font-medium text-white text-opacity-70 !ring-0"
                onClick={handleBackToLoginClick}
              >
                <img
                  src={chevronLeft}
                  alt="Chevron left"
                  className="w-8"
                />
                <Typography
                  variant="subtitle"
                  className="text-center font-light text-white text-opacity-70"
                >
                  {t('Back to login')}
                </Typography>
              </button>
            </div>
            <div>
              <Typography
                variant="h3"
                className="text-white"
              >
                {t('Forgot Password')}
              </Typography>
              <Typography
                variant="body"
                className="mb-5 text-white text-opacity-70"
              >
                {t('To reset your password, please provide your registered email address.')}
              </Typography>
              <Input
                placeholder={t('Email address')}
                autoFocus
                id="email"
                className="mb-4 w-full"
                type="text"
                onChange={e => setEmail(e.target.value.toLowerCase())}
                onKeyPress={e => e.key === ' ' && e.preventDefault()}
              />

              <Button
                disabled={isResettingPassword}
                className="mt-7 h-[51px] w-full rounded-lg !px-0"
                onClick={resetPassword}
              >
                {isResettingPassword ? '...' : t('Reset Password')}
              </Button>
            </div>
            <div>
              {versionInfo()}
              <Typography
                variant="body"
                className="mt-4 text-center font-light text-white text-opacity-70"
              >
                {t('© 2026 PACS AI. All rights reserved.')}
              </Typography>
            </div>
          </div>
        )}
      </div>
      <div
        style={{
          backgroundImage: `url(${loginBG})`,
          backgroundSize: 'cover',
          backgroundRepeat: 'no-repeat',
        }}
        className="col-span-12 hidden p-10 sm:col-span-4 sm:block md:col-span-5 xl:col-span-8"
      ></div>
    </div>
  );
};

export default LoginPage;
