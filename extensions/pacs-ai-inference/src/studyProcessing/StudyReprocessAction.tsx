import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isActiveRun } from '@pacs-ai/extension-core/src/runStatus';
import type { StudyProcessingRunHistoryTransport } from '@pacs-ai/extension-core/src/studyProcessing/runHistoryTransport';
import {
  awaitsRequestedRun,
  isReprocessBlocked,
} from '@pacs-ai/extension-core/src/studyProcessing/reprocessReducer';
import { StudyReprocessError } from '@pacs-ai/extension-core/src/studyProcessing/reprocessTransport';
import { useStudyProcessing } from '@pacs-ai/extension-core/src/studyProcessing/StudyProcessingProvider';
import { ReprocessConfirmation } from './ReprocessConfirmation';

export interface StudyReprocessActionProps {
  studyInstanceUID: string;
  authorized: boolean;
  disabled?: boolean;
  refreshVisibleStudySnapshot?: () => Promise<void> | void;
  runHistoryTransport?: StudyProcessingRunHistoryTransport;
  /** Another text and look for the button. */
  label?: string;
  buttonClassName?: string;
}

export function getStudyReprocessErrorPresentation(error: Error | null): {
  key: string;
  defaultValue: string;
} {
  const status = error instanceof StudyReprocessError ? error.status : null;
  const presentationByStatus: Record<number, { key: string; defaultValue: string }> = {
    400: {
      key: 'ProcessingReprocessError400',
      defaultValue: 'The Study Instance UID is invalid.',
    },
    401: {
      key: 'ProcessingReprocessError401',
      defaultValue: 'Please sign in again before reprocessing this study.',
    },
    403: {
      key: 'ProcessingReprocessError403',
      defaultValue: 'You do not have permission to reprocess this study.',
    },
    404: {
      key: 'ProcessingReprocessError404',
      defaultValue: 'No processing candidates were found for this study.',
    },
    409: {
      key: 'ProcessingReprocessError409',
      defaultValue: 'This study already has an active processing run. Its status was refreshed.',
    },
    500: {
      key: 'ProcessingReprocessError500',
      defaultValue: 'The processing service could not create a new run.',
    },
    503: {
      key: 'ProcessingReprocessError503',
      defaultValue: 'The processing service is temporarily unavailable.',
    },
  };

  return (
    (status && presentationByStatus[status]) || {
      key: 'ProcessingReprocessErrorUnavailable',
      defaultValue: 'Unable to reprocess this study. Please try again.',
    }
  );
}

export function StudyReprocessAction({
  studyInstanceUID,
  authorized,
  disabled = false,
  refreshVisibleStudySnapshot,
  runHistoryTransport,
  label,
  buttonClassName,
}: StudyReprocessActionProps) {
  const { t } = useTranslation('StudyList');
  const {
    dismissStudyReprocessResult,
    getStudyReprocessRequestEntry,
    getStudySummary,
    reprocessStudy,
  } = useStudyProcessing();
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  // Until the dialog closes: the request itself is over before the list is refreshed.
  const [confirming, setConfirming] = useState(false);
  const summary = getStudySummary(studyInstanceUID);
  const requestEntry = getStudyReprocessRequestEntry(studyInstanceUID);
  const awaitingRun = awaitsRequestedRun(requestEntry, summary);
  const activeRun = isActiveRun(summary) || awaitingRun;
  const createdRunIsCurrent =
    awaitingRun ||
    (summary?.runNumber === requestEntry.createdRun?.runNumber && isActiveRun(summary));
  const submitting = confirming || requestEntry.status === 'submitting';
  const errorPresentation = getStudyReprocessErrorPresentation(requestEntry.error);

  if (!authorized) {
    return null;
  }

  const actionDisabled = disabled || isReprocessBlocked(requestEntry, summary);
  const openConfirmation = () => {
    dismissStudyReprocessResult(studyInstanceUID);
    setConfirmationOpen(true);
  };
  const confirmReprocess = () => {
    if (submitting) {
      return;
    }
    setConfirming(true);
    void reprocessStudy(studyInstanceUID, refreshVisibleStudySnapshot, runHistoryTransport)
      .catch(() => {
        // The request state owns safe operator feedback; the dialog can close in either outcome.
      })
      .finally(() => {
        setConfirmationOpen(false);
        setConfirming(false);
      });
  };

  return (
    <div className={`flex items-center gap-2 ${label ? '' : 'ml-4'}`}>
      <button
        type="button"
        className={
          buttonClassName ??
          'border-primary text-primary disabled:border-white/15 disabled:text-white/35 rounded-md border px-3 py-1 text-xs font-semibold hover:bg-[#c8f469]/10 disabled:cursor-not-allowed'
        }
        onClick={openConfirmation}
        disabled={actionDisabled}
        aria-label={
          label
            ? undefined
            : t('ProcessingReprocessStudyAriaLabel', { defaultValue: 'Reprocess this study' })
        }
        title={
          activeRun
            ? t('ProcessingReprocessActiveRun', {
                defaultValue: 'This study already has an active processing run.',
              })
            : undefined
        }
        data-testid="study-processing-reprocess-action"
      >
        {submitting
          ? t('ProcessingReprocessSubmitting', { defaultValue: 'Starting…' })
          : (label ?? t('ProcessingReprocessStudy', { defaultValue: 'Reprocess study' }))}
      </button>

      {/* Until that run has ended: the status of the row says the rest. */}
      {requestEntry.status === 'success' && requestEntry.createdRun && createdRunIsCurrent && (
        <span
          className="text-xs font-semibold text-[#5bea8f]"
          role="status"
          data-testid="study-processing-reprocess-success"
        >
          {t('ProcessingReprocessSuccess', {
            runNumber: requestEntry.createdRun.runNumber,
            defaultValue: 'Run #{{runNumber}} was created.',
          })}
        </span>
      )}

      {requestEntry.status === 'error' && (
        <span
          className="max-w-sm text-xs font-semibold text-[#ff9b9b]"
          role="alert"
          data-testid="study-processing-reprocess-error"
        >
          {t(errorPresentation.key, { defaultValue: errorPresentation.defaultValue })}
        </span>
      )}

      {confirmationOpen && (
        <ReprocessConfirmation
          title={t('ProcessingReprocessConfirmTitle', { defaultValue: 'Reprocess this study?' })}
          description={t('ProcessingReprocessConfirmDescription', {
            defaultValue:
              'This creates a new full processing run for every expected model. Existing run history will be preserved.',
          })}
          confirmLabel={
            submitting
              ? t('ProcessingReprocessSubmitting', { defaultValue: 'Starting…' })
              : t('ProcessingReprocessConfirm', { defaultValue: 'Start new full run' })
          }
          submitting={submitting}
          onConfirm={confirmReprocess}
          onDismiss={() => setConfirmationOpen(false)}
          testId="study-processing-reprocess"
        />
      )}
    </div>
  );
}

export default StudyReprocessAction;
