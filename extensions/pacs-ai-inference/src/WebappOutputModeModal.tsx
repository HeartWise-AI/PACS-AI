import React, { useCallback, useEffect, useState } from 'react';
import ReactDOM from 'react-dom';
import closeIcon from './assets/icons/close-inactive.png';
import {
  GetInferenceAvailableModelsResponse,
  PredictInferenceModelWebappResponse,
} from '@pacs-ai/extension-core/src/api/inferenceDTO';
import AddModelFeedback, { type FeedbackReportRef } from './AddModelFeedback';
import { WEBAPP_IFRAME_SANDBOX } from './htmlReport';

interface WebappOutputModeModalProps {
  isOpen: boolean;
  onClose: () => void;
  data: PredictInferenceModelWebappResponse;
  loading: boolean;
  title: string;
  containerName: string;
  selectedInferenceModel?: GetInferenceAvailableModelsResponse | null;
  // The report shown, so a vote on it is linked to its logged run.
  reportRef?: FeedbackReportRef;
}

// Send the model's output to the web app once its page has loaded.
const handleIframeLoad = (iframe: HTMLIFrameElement, data: string) => {
  if (iframe.contentWindow) {
    const message = {
      type: 'data',
      text: data,
    };
    // The frame has an opaque origin (see WEBAPP_IFRAME_SANDBOX), which cannot be
    // named as a target origin, so '*' is the only value that reaches it. Any
    // document in this frame stays sandboxed, and the message is the model's own
    // output, already known to the model that serves the page.
    iframe.contentWindow.postMessage(message, '*');
  }
};

const WebappOutputModeModal: React.FC<WebappOutputModeModalProps> = ({
  isOpen = false,
  onClose = () => {},
  data = {
    webappPath: '',
    webappDataBase64: '',
  },
  loading = false,
  title = '',
  containerName,
  selectedInferenceModel = null,
  reportRef,
}) => {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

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
          className={`relative inline-block h-[calc(100vh-100px)] w-[90%] transform overflow-hidden rounded-xl bg-[#151815] p-5 text-left align-bottom shadow-xl transition-all sm:my-8 sm:align-middle`}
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
              <h1 className="mb-4 text-[18px] font-bold text-white">{title}</h1>
              {selectedInferenceModel?.modelId?.trim() && (
                <AddModelFeedback
                  title={title}
                  selectedInferenceModel={selectedInferenceModel}
                  reportRef={reportRef}
                />
              )}
            </div>
            <div className="h-[calc(100vh-300px)] space-y-4 overflow-y-auto text-white">
              {loading ? (
                <div className="flex h-[calc(100vh-200px)] items-center justify-center">
                  <div className="h-8 w-8 animate-spin rounded-full border-t-2 border-b-2 border-white"></div>
                </div>
              ) : (
                <iframe
                  id="myIframe"
                  src={`${process.env.APP_PUBLIC_API_URL}/proxy/docker-inference/${containerName}${data.webappPath}`}
                  style={{ width: '100%', height: '100vh', border: 'none' }}
                  title="Webapp Content"
                  sandbox={WEBAPP_IFRAME_SANDBOX}
                  onLoad={event => handleIframeLoad(event.currentTarget, data.webappDataBase64)}
                ></iframe>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return mounted ? ReactDOM.createPortal(modalContent, document.body) : null;
};

export default WebappOutputModeModal;
