import React, { useState, useContext } from 'react';
import { createPortal } from 'react-dom';
import Button from '../Button';
import { Icons } from '@ohif/ui-next';
import orthancRepository from '@pacs-ai/extension-core/src/api/orthancRepository';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import type { StudyWriteTarget } from '@pacs-ai/extension-core/src/api/orthancDTO';
import { useTranslation } from 'react-i18next';

export type StoreDestination = { modalityId: string; aet: string };

// Why the button is greyed out: still checking, no permission to write, no
// PACS to write to, or a result made while its exam was still arriving (never
// archived: the result of the whole exam replaces it). null when the user can write.
export type StoreBlockedBy = 'loading' | 'permission' | 'destination' | 'provisional' | null;

const BLOCKED_MESSAGES: Record<Exclude<StoreBlockedBy, null>, string> = {
  loading: 'Checking where the result can be written',
  permission: 'You do not have permission to write to the study',
  destination: 'No verified PACS destination for this study',
  provisional:
    'A provisional result cannot be written to the study while the exam is still arriving',
};

interface StoreFileButtonProps {
  target: StudyWriteTarget;
  destinations: StoreDestination[];
  blockedBy: StoreBlockedBy;
}

const StoreFileButton = ({ target, destinations: choices, blockedBy }: StoreFileButtonProps) => {
  const { t } = useTranslation('StoreFileButton');
  const [loading, setLoading] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const showAlert = useContext(AlertContext);
  const [chosenModalityId, setChosenModalityId] = useState('');
  const targetModalityId =
    choices.length === 1
      ? choices[0].modalityId
      : choices.some(choice => choice.modalityId === chosenModalityId)
        ? chosenModalityId
        : '';
  const disabledReason = blockedBy
    ? t(BLOCKED_MESSAGES[blockedBy])
    : !target || choices.length === 0
      ? t(BLOCKED_MESSAGES.destination)
      : null;

  const handleClose = () => {
    setChosenModalityId('');
    setIsModalOpen(false);
  };

  const handleConfirm = async () => {
    if (!target || disabledReason || !targetModalityId || loading) return;
    setLoading(true);
    try {
      await orthancRepository.StoreStudyCustomSeries({ ...target, modalityID: targetModalityId });
      showAlert(
        'Successfully stored the AI prediction as a new DICOM file to the study',
        'success'
      );
    } catch (error) {
      showAlert(error.message || t('Unable to write the report to PACS'), 'error');
    } finally {
      handleClose();
      setLoading(false);
    }
  };

  const confirmationModal = (
    <div
      id="store-report-modal"
      className="fixed inset-0 z-[99999] flex items-center justify-center bg-gray-900 bg-opacity-90"
      aria-labelledby="store-report-title"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative inline-block transform overflow-hidden rounded-xl bg-[#151815] p-5 text-left align-middle shadow-xl transition-all">
        {/* content */}
        <div className="w-full">
          <div className="mb-6">
            <h1
              id="store-report-title"
              className="mb-1 text-[18px] font-bold text-white"
            >
              {t('Write to Study')}?
            </h1>
            <h2 className="text-[14px] text-white">
              {t(
                'Are you sure you want to save the AI prediction as a new DICOM file to the study'
              )}
              ?
            </h2>
          </div>
          {choices.length > 1 && (
            <fieldset
              className="mb-6"
              data-testid="store-file-destinations"
            >
              <legend className="mb-2 text-[14px] font-bold text-white">
                {t('Write to which PACS?')}
              </legend>
              {choices.map(choice => (
                <label
                  key={choice.modalityId}
                  className="flex cursor-pointer items-center gap-2 py-1 text-[14px] text-white"
                >
                  <input
                    type="radio"
                    name="store-file-destination"
                    value={choice.modalityId}
                    checked={targetModalityId === choice.modalityId}
                    onChange={() => setChosenModalityId(choice.modalityId)}
                  />
                  <span>
                    {choice.aet}
                    {choice.aet !== choice.modalityId ? ` (${choice.modalityId})` : ''}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {choices.length === 1 && (
            <p
              className="mb-6 text-[13px] text-gray-300"
              data-testid="store-file-destination"
            >
              {t('Destination')}: {choices[0].aet}
            </p>
          )}
        </div>
        <div className="flex justify-end space-x-4">
          <button
            className="min-w-24 h-10 rounded-lg bg-[#4C504B] text-white"
            onClick={handleClose}
          >
            {t('Cancel')}
          </button>
          <Button
            disabled={loading || !targetModalityId || !!disabledReason}
            className="min-w-24 h-10 rounded-lg"
            onClick={handleConfirm}
          >
            {loading ? '...' : t('Confirm')}
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div>
      {/* The button ignores title; the wrapper explains why it is greyed out. */}
      <span
        className="inline-block"
        title={disabledReason ?? undefined}
        data-testid="store-file-button"
        data-disabled={disabledReason ? 'true' : 'false'}
      >
        <Button
          className={`min-w-24 flex h-10 items-center rounded-lg ${
            disabledReason ? 'cursor-not-allowed opacity-50 grayscale' : ''
          }`}
          disabled={Boolean(disabledReason)}
          onClick={() => setIsModalOpen(true)}
        >
          <Icons.Download className="h-5 w-5" />
          <span>{t('Write to Study')}</span>
        </Button>
      </span>
      {blockedBy === 'provisional' && (
        // Said in full, not only on hover: the user has to know why the report is not archived.
        <p
          role="note"
          className="mt-1 max-w-xs text-xs text-[#ffd98a]"
          data-testid="store-file-provisional"
        >
          {disabledReason}
        </p>
      )}
      {isModalOpen && !disabledReason && createPortal(confirmationModal, document.body)}
    </div>
  );
};

export default StoreFileButton;
