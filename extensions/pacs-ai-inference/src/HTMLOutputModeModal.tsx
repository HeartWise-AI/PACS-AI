import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import closeIcon from './assets/icons/close-inactive.png';
import {
  GetInferenceAvailableModelsResponse,
  PredictInferenceModelHTMLResponse,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';
import type { StudyWriteTarget } from '@pacs-ai/extension-core/src/api/orthancDTO';
import { StoreFileButton } from '@pacs-ai/ui';
import AddModelFeedback, { type FeedbackReportRef } from './AddModelFeedback';
import { decodeBase64HTML, HTML_REPORT_IFRAME_SANDBOX } from './htmlReport';
import { useWriteToStudy } from './writeToStudy/useWriteToStudy';

interface HTMLOutputModeModalProps {
  isOpen: boolean;
  onClose: () => void;
  data: PredictInferenceModelHTMLResponse;
  modelName: string;
  modelVersion: string;
  target?: StudyWriteTarget | null;
  outputMode: string;
  loading: boolean;
  title: string;
  selectedInferenceModel?: GetInferenceAvailableModelsResponse | null;
  // The report shown, so a vote on it is linked to its logged run.
  reportRef?: FeedbackReportRef;
}

const HTMLOutputModeModal: React.FC<HTMLOutputModeModalProps> = ({
  isOpen = false,
  onClose = () => {},
  data = { htmlBase64: '' },
  modelName = '',
  modelVersion = '',
  outputMode = '',
  target = null,
  loading = false,
  title = '',
  selectedInferenceModel = null,
  reportRef,
}) => {
  const [mounted, setMounted] = useState(false);
  const [parsedHTML, setParsedHTML] = useState<string>('');
  const writeToStudy = useWriteToStudy(target?.studyInstanceUID);
  // Only used to size the Write to Study snapshot; the report document itself is
  // in an opaque-origin sandbox and cannot be read from here.
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  useEffect(() => {
    if (data?.htmlBase64) {
      try {
        setParsedHTML(decodeBase64HTML(data.htmlBase64));
      } catch (error) {
        console.error('Error decoding base64 HTML:', error);
        setParsedHTML('');
      }
    } else {
      setParsedHTML(''); // clear content if no data
    }
  }, [data]);

  const handleClose = useCallback(() => {
    if (onClose) {
      onClose();
    }
  }, [onClose]);

  if (!isOpen || !mounted) {
    return null;
  }

  const modalContent = (
    <div
      id="modal"
      className="fixed inset-0 z-[99999] overflow-y-auto"
      aria-labelledby="modal-title"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex min-h-screen items-end justify-center px-4 pt-4 pb-20 text-center sm:block sm:p-0">
        <div
          className="fixed inset-0 bg-gray-900 bg-opacity-50 transition-opacity"
          aria-hidden="true"
        ></div>
        <span
          className="hidden sm:inline-block sm:h-screen sm:align-middle"
          aria-hidden="true"
        >
          &#8203;
        </span>

        <div
          className={`relative inline-block h-[calc(100vh-200px)] w-[60%] transform overflow-hidden rounded-xl bg-[#151815] p-5 text-left align-bottom shadow-xl transition-all sm:my-8 sm:align-middle`}
        >
          {/* close button */}
          <button
            onClick={handleClose}
            className="absolute top-4 right-4 z-[999999999]"
          >
            <img
              src={closeIcon}
              alt="Close icon"
            />
          </button>

          {/* content */}
          <div className="h-full w-full">
            <div className="mb-4 flex flex-col items-center justify-between pr-3 sm:flex-row sm:pr-10">
              <h1 className="text-[18px] font-bold text-white">{title}</h1>
              <div className="flex flex-col items-center gap-4 xl:flex-row">
                {selectedInferenceModel?.modelId?.trim() && (
                  <AddModelFeedback
                    title={title}
                    selectedInferenceModel={selectedInferenceModel}
                    reportRef={reportRef}
                  />
                )}
                <StoreFileButton
                  html={parsedHTML}
                  iframeRef={iframeRef}
                  modelName={modelName}
                  modelVersion={modelVersion}
                  destinations={writeToStudy.destinations}
                  blockedBy={loading || !parsedHTML ? 'loading' : writeToStudy.blockedBy}
                  target={target}
                />
              </div>
            </div>
            <div className="h-[calc(100vh-300px)] space-y-4 overflow-y-auto">
              {loading ? (
                <div className="flex h-[calc(100vh-200px)] items-center justify-center">
                  <div className="h-8 w-8 animate-spin rounded-full border-t-2 border-b-2 border-white"></div>
                </div>
              ) : (
                <iframe
                  ref={iframeRef}
                  srcDoc={parsedHTML}
                  className="h-full w-full bg-white"
                  title="HTML Content"
                  sandbox={HTML_REPORT_IFRAME_SANDBOX}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return mounted ? ReactDOM.createPortal(modalContent, document.body) : null;
};

export default HTMLOutputModeModal;
