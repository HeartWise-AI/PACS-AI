import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Button, Input } from '@pacs-ai/ui';
import userRepository from '@pacs-ai/extension-core/src/api/userRepository';
import { Error } from '@pacs-ai/extension-core/src/api/dto';
import type { LoginAPIError } from '@pacs-ai/extension-core/src/api/loginAPIError';
import { logoutUser } from '@pacs-ai/extension-core/src/service/userService';
import { getNewPasswordProblems, getPasswordChangeErrorMessage } from './passwordChange';

type ChangePasswordFormProps = {
  /**
   * Called once the password is changed; this tab is then on its new session. The
   * form stays disabled until it is done. Not called when the form is gone.
   */
  onChanged: () => void | Promise<void>;
  buttonClassName?: string;
};

/**
 * The fields of a password change, for Settings and for the first sign-in with a
 * password an administrator's invitation e-mailed. The API always asks for the
 * current password. The passwords stay in this form's state: they are not logged.
 */
const ChangePasswordForm = ({ onChanged, buttonClassName }: ChangePasswordFormProps) => {
  const { t } = useTranslation('Settings');
  const navigate = useNavigate();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [problem, setProblem] = useState('');
  const [isChanging, setIsChanging] = useState(false);
  const isChangingRef = useRef(false);
  const currentPasswordRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const signOutTimerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(signOutTimerRef.current);
    };
  }, []);

  const findProblem = (): string => {
    if (!currentPassword) {
      return t('Current password is required');
    }
    const problems = getNewPasswordProblems(newPassword, t);
    if (problems.length) {
      return problems.join(', ');
    }
    return newPassword === confirmNewPassword ? '' : t('Passwords do not match');
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isChangingRef.current) {
      return;
    }
    const found = findProblem();
    setProblem(found);
    if (found) {
      return;
    }

    isChangingRef.current = true;
    setIsChanging(true);
    try {
      await userRepository.UpdatePassword({ currentPassword, newPassword });
    } catch (failure) {
      const error = (failure || {}) as Partial<LoginAPIError>;
      if (!mountedRef.current) {
        return;
      }
      // The session is over; a 403 is only about the password.
      if (error.errorCode === Error.UNAUTHORIZED_ACCESS && error.status === 401) {
        signOutTimerRef.current = setTimeout(() => {
          logoutUser(navigate, localStorage.getItem('tenantId') || '');
        }, 3000);
      }
      isChangingRef.current = false;
      setIsChanging(false);
      setCurrentPassword('');
      setProblem(getPasswordChangeErrorMessage(error, t));
      currentPasswordRef.current?.focus();
      return;
    }
    if (!mountedRef.current) {
      return;
    }
    // The old password no longer works: it must not be sent a second time.
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    try {
      await onChanged();
    } finally {
      isChangingRef.current = false;
      if (mountedRef.current) {
        setIsChanging(false);
      }
    }
  };

  return (
    <form
      onSubmit={changePassword}
      noValidate
    >
      <Input
        ref={currentPasswordRef}
        id="currentPassword"
        placeholder={t('Current Password')}
        aria-label={t('Current Password')}
        autoComplete="current-password"
        className="mb-4 w-full"
        type="password"
        value={currentPassword}
        onChange={e => setCurrentPassword(e.target.value)}
        autoFocus
      />
      <Input
        id="newPassword"
        placeholder={t('New Password')}
        aria-label={t('New Password')}
        autoComplete="new-password"
        className="mb-4 w-full"
        type="password"
        value={newPassword}
        onChange={e => setNewPassword(e.target.value)}
      />
      <Input
        id="confirmNewPassword"
        placeholder={t('Confirm New Password')}
        aria-label={t('Confirm New Password')}
        autoComplete="new-password"
        className="mb-4 w-full"
        type="password"
        value={confirmNewPassword}
        onChange={e => setConfirmNewPassword(e.target.value)}
      />
      {problem && (
        <p
          role="alert"
          className="mb-4 text-sm text-red-400"
        >
          {problem}
        </p>
      )}
      <div className="mt-2 flex w-full justify-end">
        {/* The only button of the form, so it submits it. */}
        <Button
          disabled={isChanging}
          className={buttonClassName}
        >
          {isChanging ? '...' : t('Confirm')}
        </Button>
      </div>
    </form>
  );
};

export default ChangePasswordForm;
