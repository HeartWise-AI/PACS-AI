import React, { useContext, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Typography } from '@pacs-ai/ui';
import userRepository from '@pacs-ai/extension-core/src/api/userRepository';
import loginBG from '../../assets/pacs/bg/login-bg.png';
import { AlertContext } from '../../alerts';
import ChangePasswordForm from '../../components/ChangePasswordForm';
import { navigateAfterAuth } from '@pacs-ai/extension-core/src/service/userService';

const ChangePasswordPage = () => {
  const { t } = useTranslation('Settings');
  const { t: tOnboarding } = useTranslation('Onboarding');
  const showAlert = useContext(AlertContext);
  const navigate = useNavigate();

  useEffect(() => {
    const fetchCurrentUser = async () => {
      try {
        const response = await userRepository.GetCurrentUser();

        // already verified? leave the change-password page and continue onboarding/worklist
        if (response.data.isEmailVerified) {
          navigateAfterAuth(navigate, response.data);
        }
      } catch (error) {
        console.error(error);
      }
    };

    fetchCurrentUser();
  }, [userRepository]);

  // The change also verifies the e-mail address: go on to the next onboarding step.
  const handleChanged = async () => {
    showAlert(
      t('Your password has been changed. Your other sessions have been signed out.'),
      'success'
    );
    try {
      const response = await userRepository.GetCurrentUser();
      await navigateAfterAuth(navigate, response.data);
    } catch (error) {
      void error;
      navigate(`/`);
    }
  };

  return (
    <div className="relative mx-0 grid h-screen w-screen grid-cols-12">
      <div className="col-span-12 bg-[#151815] p-10 sm:col-span-8 md:col-span-5 xl:col-span-4">
        <div className="flex h-full flex-col justify-between">
          <div></div>
          <div>
            <Typography
              variant="h3"
              className="mt-2 text-white"
            >
              {t('Change Password')}
            </Typography>
            <Typography
              variant="body"
              className="mb-5 text-white text-opacity-70"
            >
              {t(
                'Enter the password you were sent by e-mail as your current password, then choose a new one.'
              )}
            </Typography>
            <ChangePasswordForm
              buttonClassName="h-[51px] w-full rounded-lg !px-0"
              onChanged={handleChanged}
            />
          </div>
          <div>
            <Typography
              variant="body"
              className="text-center font-light text-white text-opacity-70"
            >
              {tOnboarding('© 2026 PACS AI. All rights reserved.')}
            </Typography>
          </div>
        </div>
      </div>
      <div
        style={{
          backgroundImage: `url(${loginBG})`,
          backgroundSize: 'cover',
          backgroundRepeat: 'no-repeat',
        }}
        className="col-span-12 p-10 sm:col-span-4 md:col-span-7 xl:col-span-8"
      ></div>
    </div>
  );
};

export default ChangePasswordPage;
