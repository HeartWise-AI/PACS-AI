import React from 'react';
import useAvailableModels from '@pacs-ai/extension-core/src/hooks/useAvailableModels';
import { isProvisional } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import AddModelFeedback from '../AddModelFeedback';
import { isDiagnosticResult } from './procedurePhases';
import { resolveFeedbackModel } from './viewerResultsModel';
import type { ViewerModelResult } from './types';

interface ViewerModelResultFeedbackProps {
  result: ViewerModelResult;
  // Keeps its place out of sight and of reach, with the vote it has read.
  isHidden?: boolean;
}

/**
 * Thumbs up/down for the report shown in the result drawer. The vote is kept
 * per model version and per report (execution), and records the run the user
 * was viewing. Renders nothing when the result's model is unknown.
 */
export default function ViewerModelResultFeedback({
  result,
  isHidden = false,
}: ViewerModelResultFeedbackProps) {
  const { inferenceAvailableModels, retiredModels } = useAvailableModels();
  const model = resolveFeedbackModel(result, [...inferenceAvailableModels, ...retiredModels]);
  const { runId, executionId, studyServiceJobId } = result;
  // Without an execution the feedback API would read or delete a model-wide vote.
  // Contract with api-pacs: feedback is kept for diagnostic reports only. A vote on the job of
  // another procedure phase (post-PCI) is refused with 422 FEEDBACK_PHASE_NOT_SUPPORTED. So the
  // thumbs are not shown on such a report, and no feedback request (read, vote, delete) is sent.
  // Nor on a provisional result: the vote would be on a reading of part of the exam, which the
  // result of the whole exam replaces.
  if (!model || !executionId?.trim() || !isDiagnosticResult(result) || isProvisional(result)) {
    return null;
  }

  return (
    <div
      className="order-last shrink-0 sm:order-none"
      style={isHidden ? { visibility: 'hidden' } : undefined}
      data-testid="viewer-model-result-feedback"
    >
      <AddModelFeedback
        title={result.modelName}
        selectedInferenceModel={model}
        reportRef={{ runId, executionId, studyServiceJobId }}
      />
    </div>
  );
}
