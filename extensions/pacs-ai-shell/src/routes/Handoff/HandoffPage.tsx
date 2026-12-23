import React, { useEffect, useRef, useState } from 'react';
import { toStudyOpenPath } from '@pacs-ai/extension-core/src/utils/viewerUrl';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Button, Typography } from '@pacs-ai/ui';
import handoffRepository from '@pacs-ai/extension-core/src/api/handoffRepository';
import { storeSession } from '@pacs-ai/extension-core/src/service/pageSession';
import { clearSessionIfStored } from '@pacs-ai/extension-core/src/utils/authenticatedSession';
import userRepository from '@pacs-ai/extension-core/src/api/userRepository';
import { navigateAfterAuth } from '@pacs-ai/extension-core/src/service/userService';
import { isSafeReturnPath } from '@pacs-ai/extension-core/src/service/policyAcceptanceSession';
import {
  STORAGE_BLOCKED_MESSAGE,
  isStorageBlocked,
  storedToken,
} from '@pacs-ai/extension-core/src/utils/sessionStore';

/**
 * Sign-in handoff from CardioAgent (CA-268).
 *
 * /auth/handoff/start?to=…  remembers a random state in this tab's
 *                       sessionStorage, then sends the tab to CardioAgent's
 *                       handoff URL (`to`, which must be on an allowed origin)
 *                       with `state=…` added.
 * /auth/handoff#code=…&state=…  trades the one-time code for a normal PACS-AI
 *                       session, then continues like a password login. The
 *                       code is only exchanged when `state` matches the one this
 *                       tab stored: a code this browser did not ask for (login
 *                       CSRF) must not replace or create a session.
 * /auth/link#code=…     links the CardioAgent account to the signed-in PACS-AI
 *                       user after they confirm (sign-in first if needed).
 *
 * The code arrives in the fragment, which browsers never send to a server,
 * and is removed from the address bar before any request.
 */

export type HandoffMode = 'handoff' | 'link';

export const LINK_CODE_STORAGE_KEY = 'pacsAiHandoffLinkCode';
export const HANDOFF_STATE_STORAGE_KEY = 'pacsAiHandoffState';
const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const readFragmentCode = (hash: string): string | null => {
  const code = new URLSearchParams(hash.replace(/^#/, '')).get('code');
  return code && CODE_PATTERN.test(code) ? code : null;
};

export const readFragmentState = (hash: string): string | null => {
  const state = new URLSearchParams(hash.replace(/^#/, '')).get('state');
  return state && CODE_PATTERN.test(state) ? state : null;
};

const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/** Creates the tab-bound state a handoff must echo back, and stores it. */
export const createHandoffState = (): string => {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  const state = toBase64Url(bytes);
  sessionStorage.setItem(HANDOFF_STATE_STORAGE_KEY, state);
  return state;
};

/** Reads and forgets the stored state; true only when it matches `state`. */
export const consumeHandoffState = (state: string | null): boolean => {
  const expected = sessionStorage.getItem(HANDOFF_STATE_STORAGE_KEY);
  sessionStorage.removeItem(HANDOFF_STATE_STORAGE_KEY);
  return !!state && !!expected && state === expected;
};

/** Origins allowed as `/auth/handoff/start?to=` targets (APP_PUBLIC_HANDOFF_ORIGINS, comma-separated). */
const allowedHandoffOrigins = (): string[] =>
  (process.env.APP_PUBLIC_HANDOFF_ORIGINS || '')
    .split(',')
    .map(origin => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);

/**
 * Builds the CardioAgent URL a handoff starts at, with this tab's state added,
 * or null when `to` is not on an allowed origin. The origin must match a listed
 * one exactly, scheme and port included, so plain http is accepted only for an
 * http origin that is listed as such (e.g. an internal CardioAgent on :3000).
 */
export const handoffStartTarget = (to: string | null): string | null => {
  if (!to) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(to);
  } catch {
    return null;
  }
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    !allowedHandoffOrigins().includes(url.origin)
  ) {
    return null;
  }
  url.searchParams.set('state', createHandoffState());
  return url.toString();
};

const stripFragment = () => {
  if (window.location.hash) {
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search
    );
  }
};

// A study link (`/viewer?StudyInstanceUIDs=…`) goes through /open-study, which
// retrieves the study from the PACS when the local store no longer has it.
const safePath = (path?: string) => (path && isSafeReturnPath(path) ? toStudyOpenPath(path) : '/');

type Status = 'working' | 'confirm' | 'error';

interface HandoffPageProps {
  mode: HandoffMode;
}

export const HandoffPage = ({ mode }: HandoffPageProps) => {
  const { t } = useTranslation('Onboarding');
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status>('working');
  const [message, setMessage] = useState('');
  const [accountEmail, setAccountEmail] = useState('');
  const [isLinking, setIsLinking] = useState(false);
  const [storageBlocked] = useState(isStorageBlocked);
  const started = useRef(false);

  const fail = (text: string) => {
    setMessage(text);
    setStatus('error');
  };

  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    document.title = 'Signing in - PACS AI';
    const fragmentCode = readFragmentCode(window.location.hash);
    const fragmentState = readFragmentState(window.location.hash);
    stripFragment();

    if (storageBlocked) {
      fail(t(STORAGE_BLOCKED_MESSAGE));
      return;
    }
    if (mode === 'handoff') {
      if (!fragmentCode) {
        fail(t('This sign-in link is not valid. Open PACS-AI again from CardioAgent.'));
        return;
      }
      // Only a handoff this tab started may sign in: otherwise anyone could send
      // a link that signs the visitor in to (or swaps them onto) another account.
      if (!consumeHandoffState(fragmentState)) {
        fail(
          t(
            'This sign-in link was not started from this browser. Open PACS-AI again from CardioAgent.'
          )
        );
        return;
      }
      (async () => {
        try {
          const session = await handoffRepository.Exchange(fragmentCode);
          localStorage.setItem('tenantId', session.tenantId);
          storeSession(session.sessionToken);
          const current = await userRepository.GetCurrentUser().catch(() => null);
          if (!current?.success || !current.data) {
            clearSessionIfStored(session.sessionToken);
            fail(t('Sign-in is temporarily unavailable. Please try again later.'));
            return;
          }
          await navigateAfterAuth(navigate, current.data, safePath(session.returnPath));
        } catch (error) {
          void error;
          fail(
            t(
              'This sign-in link has expired or was already used. Open PACS-AI again from CardioAgent.'
            )
          );
        }
      })();
      return;
    }

    // Link: keep the code across the sign-in page.
    if (fragmentCode) {
      sessionStorage.setItem(LINK_CODE_STORAGE_KEY, fragmentCode);
    }
    if (!sessionStorage.getItem(LINK_CODE_STORAGE_KEY)) {
      fail(t('This link is not valid. Open PACS-AI again from CardioAgent.'));
      return;
    }
    if (storedToken.read() === null) {
      const search = new URLSearchParams();
      const tenantId = localStorage.getItem('tenantId') || process.env.APP_PUBLIC_DEFAULT_TENANT;
      if (tenantId) {
        search.set('t', tenantId);
      }
      search.set('returnTo', '/auth/link');
      navigate(`/login?${search.toString()}`, { replace: true });
      return;
    }
    (async () => {
      const current = await userRepository.GetCurrentUser().catch(() => null);
      if (!current?.success || !current.data) {
        // The session interceptor sends an expired session back to sign-in.
        fail(t('Sign in to PACS-AI to link your account.'));
        return;
      }
      setAccountEmail(current.data.email || '');
      setStatus('confirm');
    })();
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const link = async () => {
    const code = sessionStorage.getItem(LINK_CODE_STORAGE_KEY);
    if (!code) {
      fail(t('This link is not valid. Open PACS-AI again from CardioAgent.'));
      return;
    }
    setIsLinking(true);
    try {
      const result = await handoffRepository.Link(code);
      sessionStorage.removeItem(LINK_CODE_STORAGE_KEY);
      navigate(safePath(result.returnPath), { replace: true });
    } catch (error) {
      sessionStorage.removeItem(LINK_CODE_STORAGE_KEY);
      const status = (error as { response?: { status?: number } })?.response?.status;
      fail(
        status === 403
          ? t(
              'Your CardioAgent account uses a different email than this PACS-AI account, so they cannot be linked.'
            )
          : t('This link has expired or was already used. Open PACS-AI again from CardioAgent.')
      );
    } finally {
      setIsLinking(false);
    }
  };

  const cancel = () => {
    sessionStorage.removeItem(LINK_CODE_STORAGE_KEY);
    navigate('/', { replace: true });
  };

  return (
    <div className="flex h-screen w-full items-center justify-center bg-black text-white">
      <div
        className="max-w-md space-y-4 p-6 text-center"
        data-testid="handoff-page"
      >
        {status === 'working' && (
          <Typography
            variant="h6"
            role="status"
          >
            {t('Signing in to PACS-AI…')}
          </Typography>
        )}
        {status === 'confirm' && (
          <>
            <Typography variant="h6">{t('Link your CardioAgent account')}</Typography>
            <Typography
              variant="body"
              data-testid="handoff-link-account"
            >
              {t(
                'After linking, "Open in PACS-AI" in CardioAgent signs you in to this PACS-AI account:'
              )}{' '}
              <strong>{accountEmail}</strong>
            </Typography>
            <div className="flex justify-center gap-3">
              <Button
                onClick={link}
                disabled={isLinking}
                data-testid="handoff-link-confirm"
              >
                {t('Link accounts')}
              </Button>
              <Button
                onClick={cancel}
                disabled={isLinking}
                data-testid="handoff-link-cancel"
              >
                {t('Cancel')}
              </Button>
            </div>
          </>
        )}
        {status === 'error' && (
          <>
            <Typography
              variant="body"
              role="alert"
            >
              {message}
            </Typography>
            <Button onClick={() => navigate(storageBlocked ? '/login' : '/', { replace: true })}>
              {t('Go to PACS-AI')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
};

/** /auth/handoff/start?to=…: stores this tab's state and goes to CardioAgent. */
export const HandoffStart = () => {
  const { t } = useTranslation('Onboarding');
  const navigate = useNavigate();
  const [storageBlocked] = useState(isStorageBlocked);
  const [target] = useState(() =>
    storageBlocked
      ? null
      : handoffStartTarget(new URLSearchParams(window.location.search).get('to'))
  );

  useEffect(() => {
    if (target) {
      window.location.replace(target);
    }
  }, [target]);

  return (
    <div className="flex h-screen w-full items-center justify-center bg-black text-white">
      <div
        className="max-w-md space-y-4 p-6 text-center"
        data-testid="handoff-page"
      >
        {target ? (
          <Typography
            variant="h6"
            role="status"
          >
            {t('Signing in to PACS-AI…')}
          </Typography>
        ) : (
          <>
            <Typography
              variant="body"
              role="alert"
            >
              {storageBlocked
                ? t(STORAGE_BLOCKED_MESSAGE)
                : t('This sign-in link is not valid. Open PACS-AI again from CardioAgent.')}
            </Typography>
            <Button onClick={() => navigate(storageBlocked ? '/login' : '/', { replace: true })}>
              {t('Go to PACS-AI')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
};

export const HandoffSignIn = () => <HandoffPage mode="handoff" />;
export const HandoffLink = () => <HandoffPage mode="link" />;
