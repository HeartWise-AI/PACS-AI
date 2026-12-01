import React, { useState, useContext } from 'react';
import { createPortal } from 'react-dom';
import Button from '../Button';
import { Icons } from '@ohif/ui-next';
import orthancRepository from '@pacs-ai/extension-core/src/api/orthancRepository';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import useStudyContext from '@pacs-ai/extension-core/src/hooks/useStudyContext';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { useTranslation } from 'react-i18next';
import { addSnapshotPages } from './reportPdfPages';

// No allow-scripts: the report's own script must never run with the viewer's
// origin. allow-same-origin only lets html2canvas read the rendered document.
const SNAPSHOT_FRAME_SANDBOX = 'allow-same-origin';
const SNAPSHOT_FRAME_WIDTH = 1024;
// A report resource that never finishes loading must not leave Write to Study
// spinning: capture whatever has been laid out by then.
const SNAPSHOT_LOAD_TIMEOUT_MS = 10000;

// Lays the report out at the size it is displayed at (falls back to 1024px wide)
// so responsive CSS gives the stored PDF the layout the user saw.
const renderSnapshotFrame = (
  html: string,
  size: { width?: number; height?: number } = {}
): Promise<HTMLIFrameElement> =>
  new Promise(resolve => {
    const width = size.width || SNAPSHOT_FRAME_WIDTH;
    const height = size.height || window.innerHeight;
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', SNAPSHOT_FRAME_SANDBOX);
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = `position:fixed;top:0;left:-${width * 2}px;width:${width}px;height:${height}px;border:0;`;
    const timer = window.setTimeout(() => resolve(frame), SNAPSHOT_LOAD_TIMEOUT_MS);
    frame.addEventListener(
      'load',
      () => {
        window.clearTimeout(timer);
        resolve(frame);
      },
      { once: true }
    );
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });

export type StoreDestination = { modalityId: string; aet: string };

// Why the button is greyed out: still checking, no permission to write, or no
// PACS to write to. null when the user can write.
export type StoreBlockedBy = 'loading' | 'permission' | 'destination' | null;

const BLOCKED_MESSAGES: Record<Exclude<StoreBlockedBy, null>, string> = {
  loading: 'Checking where the result can be written',
  permission: 'You do not have permission to write to the study',
  destination: 'No PACS is set up to receive results for this study',
};

interface StoreFileButtonProps {
  html?: string;
  // A ready file (e.g. a model's own PDF) stored as it is instead of a report snapshot.
  file?: Blob | null;
  // Optional: the displayed report frame, used only for its size. Its document is
  // cross-origin (opaque sandbox) and is never read.
  iframeRef?: React.RefObject<HTMLIFrameElement> | null;
  encodedData?: string;
  modelName?: string;
  modelVersion?: string;
  // Legacy single destination; `destinations` takes precedence.
  modalityId?: string;
  // Where the result can go. With several, the user picks one before confirming.
  destinations?: StoreDestination[] | null;
  blockedBy?: StoreBlockedBy;
  seriesInstanceUIDs?: string;
}

const StoreFileButton = ({
  html = '',
  file = null,
  iframeRef = null,
  modelName = '',
  modelVersion = '',
  modalityId = '',
  destinations = null,
  blockedBy = null,
  seriesInstanceUIDs = '',
}: StoreFileButtonProps) => {
  const { t } = useTranslation('StoreFileButton');
  const [loading, setLoading] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const showAlert = useContext(AlertContext);
  const { patientInfo } = useStudyContext();
  const choices = destinations ?? (modalityId ? [{ modalityId, aet: modalityId }] : []);
  const [chosenModalityId, setChosenModalityId] = useState('');
  const targetModalityId =
    choices.length === 1
      ? choices[0].modalityId
      : choices.some(choice => choice.modalityId === chosenModalityId)
        ? chosenModalityId
        : '';
  const disabledReason = blockedBy
    ? t(BLOCKED_MESSAGES[blockedBy])
    : choices.length === 0
      ? t(BLOCKED_MESSAGES.destination)
      : null;

  // handle close modal
  const handleClose = () => {
    setIsModalOpen(false);
  };

  // handle store
  const handleStore = () => {
    if (disabledReason) {
      return;
    }
    setIsModalOpen(true);
  };

  // Lays the report out off screen and turns it into a PDF (paginated, #222).
  const snapshotPdf = async (): Promise<Blob> => {
    const displayed = iframeRef?.current;
    const snapshotFrame = await renderSnapshotFrame(html, {
      width: displayed?.clientWidth,
      height: displayed?.clientHeight,
    });
    try {
      const iframeDoc = snapshotFrame.contentDocument;
      if (!iframeDoc) {
        throw new Error('Cannot access iframe document');
      }
      const iframeBody = iframeDoc.body;

      const canvas = await html2canvas(iframeBody, {
        scale: 2, // Keep high scale for quality
        useCORS: true,
        logging: true,
        scrollX: 0,
        scrollY: 0,
        windowWidth: iframeBody.scrollWidth,
        windowHeight: iframeBody.scrollHeight,
      });

      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'letter',
      });

      // Full page width, continued on as many pages as the report needs (#222).
      addSnapshotPages(pdf, canvas);
      return pdf.output('blob');
    } finally {
      snapshotFrame.remove();
    }
  };

  // handle confirm
  const handleConfirm = async () => {
    if (!targetModalityId) {
      return;
    }
    setLoading(true);
    try {
      const pdfBlob = file || (await snapshotPdf());

      const searchParams = new URLSearchParams(window.location.search);
      const payload = {
        modalityID: targetModalityId,
        studyInstanceUID: searchParams.get('StudyInstanceUIDs'),
        seriesInstanceUIDs: seriesInstanceUIDs,
        patientID: patientInfo.PatientID,
        patientName: patientInfo.PatientName,
        modelName: modelName,
        modelVersion: modelVersion,
        file: pdfBlob,
      };

      await orthancRepository.StoreStudyCustomSeries(payload);

      showAlert(
        'Successfully stored the AI prediction as a new DICOM file to the study',
        'success'
      );

      // reload the page after 3 seconds to refresh the study list
      setTimeout(() => {
        window.location.reload();
      }, 3000);
    } catch (error) {
      console.error(error);
      showAlert(error.message, 'error');
    } finally {
      handleClose();
      setLoading(false);
    }
  };

  // confirmation modal
  const confirmationModal = (
    <div
      id="modal"
      className="fixed inset-0 z-[99999] flex items-center justify-center bg-gray-900 bg-opacity-90"
      aria-labelledby="modal-title"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative inline-block transform overflow-hidden rounded-xl bg-[#151815] p-5 text-left align-middle shadow-xl transition-all">
        {/* content */}
        <div className="w-full">
          <div className="mb-6">
            <h1 className="mb-1 text-[18px] font-bold text-white">{t('Write to Study')}?</h1>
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
            disabled={loading || !targetModalityId}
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
          onClick={handleStore}
        >
          <Icons.Download className="h-5 w-5" />
          <span>{t('Write to Study')}</span>
        </Button>
      </span>
      {isModalOpen && createPortal(confirmationModal, document.body)}
    </div>
  );
};

export default StoreFileButton;
