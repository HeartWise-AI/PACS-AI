import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@pacs-ai/ui';
import type { OpenStudyFailure } from '@pacs-ai/extension-inference/src/studyRefresh/openStudyRetrieve';
import {
  pacsRetrieveFailureOf,
  pacsRetrieveFailureText,
  type PacsRetrieveTranslate,
} from '@pacs-ai/extension-inference/src/studyRefresh/pacsRetrieveFailure';
import Modal from '../../components/Modal';
import circularLoading from '../../assets/pacs/icons/circular-loading.png';
import type { RetrievePhase } from './retrievePhase';

// The other two reasons get the shared message of a failed PACS retrieval.
const FAILURE_KEYS: Record<Exclude<OpenStudyFailure, 'retrieveFailed' | 'timedOut'>, string> = {
  noSource: 'OpenStudyNoSource',
  unavailable: 'OpenStudyUnavailable',
};

interface StudyRetrieveModalProps {
  phase: RetrievePhase;
  onCancel: () => void;
  onClose: () => void;
}

/** Shown while a study is retrieved from the hospital PACS, and when that failed. */
export default function StudyRetrieveModal({ phase, onCancel, onClose }: StudyRetrieveModalProps) {
  const { t } = useTranslation('StudyList');
  const contentRef = useRef<HTMLDivElement>(null);

  // Keyboard focus moves into the dialog, off the button that opened it.
  useEffect(() => {
    contentRef.current?.focus();
  }, [phase.status]);

  const retrieveFailure =
    phase.status === 'failed' && (phase.reason === 'retrieveFailed' || phase.reason === 'timedOut')
      ? pacsRetrieveFailureText(
          pacsRetrieveFailureOf(phase.failure, phase.reason === 'timedOut'),
          t as PacsRetrieveTranslate
        )
      : null;

  return (
    <Modal
      isOpen={phase.status !== 'idle'}
      size="w-[400px]"
      isCloseable={false}
      onDismiss={phase.status === 'failed' ? onClose : undefined}
    >
      <div
        ref={contentRef}
        tabIndex={-1}
        className="outline-none"
        data-cy="study-retrieve-modal"
      >
        {phase.status === 'working' && (
          <>
            <div
              role="status"
              className="mb-3"
            >
              <img
                src={circularLoading}
                alt=""
                className="mx-auto w-8 animate-spin"
              />
            </div>
            <h1
              id="modal-title"
              className="mb-4 text-center text-xl text-white"
            >
              {t('OrthancServiceProgress')}
            </h1>
            <div
              className="h-2.5 w-full rounded-full bg-gray-500"
              role="progressbar"
              aria-labelledby="modal-title"
              aria-valuemin={0}
              aria-valuemax={100}
              {...(phase.percent !== null ? { 'aria-valuenow': phase.percent } : {})}
            >
              <div
                className="bg-primary h-2.5 rounded-full"
                style={{ width: `${phase.percent ?? 0}%` }}
              ></div>
            </div>
            <p className="mt-4 text-base text-white">{t('OrthancServiceInfo')}</p>
            <div className="mt-6 flex justify-end">
              <Button
                dataCY="study-retrieve-cancel"
                onClick={onCancel}
              >
                {t('RetrieveStudyCancel')}
              </Button>
            </div>
          </>
        )}
        {phase.status === 'failed' && (
          <>
            <h1
              id="modal-title"
              className="mb-4 text-center text-xl text-white"
            >
              {t('RetrieveStudyFailed')}
            </h1>
            <p
              role="alert"
              className="text-base text-white"
            >
              {retrieveFailure
                ? retrieveFailure.message
                : t(FAILURE_KEYS[phase.reason as keyof typeof FAILURE_KEYS])}
            </p>
            {retrieveFailure?.detail && (
              <p
                className="mt-2 text-xs text-white/60"
                data-cy="study-retrieve-failure-detail"
              >
                {retrieveFailure.detail}
              </p>
            )}
            <div className="mt-6 flex justify-end">
              <Button
                dataCY="study-retrieve-close"
                onClick={onClose}
              >
                {t('RetrieveStudyClose')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
