import React from 'react';
import useAvailableModels from '@pacs-ai/extension-core/src/hooks/useAvailableModels';
import AddModelFeedback from '../AddModelFeedback';
import { feedbackReportRef } from './procedurePhases';
import { resolveFeedbackModel } from './viewerResultsModel';
import type { ViewerModelResult } from './types';

interface ViewerModelResultFeedbackProps {
  result: ViewerModelResult;
}

/**
 * Thumbs up/down for the report shown in the result drawer. The vote is kept
 * per model version and per report (execution), and records the run the user
 * was viewing. Renders nothing when the result's model is unknown.
 */
export default function ViewerModelResultFeedback({ result }: ViewerModelResultFeedbackProps) {
  const { inferenceAvailableModels } = useAvailableModels();
  const model = resolveFeedbackModel(result, inferenceAvailableModels);
  // Without an execution the feedback API would read or delete a model-wide vote. The job of
  // another procedure phase has none: its vote is kept under that job.
  const reportRef = feedbackReportRef(result);
  if (!model || !reportRef) {
    return null;
  }

  return (
    <div
      className="order-last shrink-0 sm:order-none"
      data-testid="viewer-model-result-feedback"
    >
      <AddModelFeedback
        title={result.modelName}
        selectedInferenceModel={model}
        reportRef={reportRef}
      />
    </div>
  );
}
