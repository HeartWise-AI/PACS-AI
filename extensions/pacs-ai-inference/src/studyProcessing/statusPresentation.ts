import {
  RUN_STATUS_LABELS,
  studyRunStatus,
  type StudyRunStatus,
} from '@pacs-ai/extension-core/src/runStatus';
import type { StudyProcessingSummary } from '@pacs-ai/extension-core/src/studyProcessing/types';

export type StudyProcessingStatusTone =
  | 'waiting'
  | 'retrieving'
  | 'queued'
  | 'processing'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'cancelled';

export interface StudyProcessingStatusPresentation {
  label: string;
  translationKey: string;
  tone: StudyProcessingStatusTone;
}

export interface StudyProcessingActivityPresentation {
  label: string;
  translationKey: string;
}

const STATUS_TONES: Record<StudyRunStatus, StudyProcessingStatusTone> = {
  waiting: 'waiting',
  retrieving: 'retrieving',
  queued: 'queued',
  running: 'processing',
  done: 'completed',
  done_with_skips: 'completed',
  partial: 'partial',
  skipped: 'partial',
  failed: 'failed',
  cancelled: 'cancelled',
};

/** Label and tone of a run status, the same for a work list row and a run. */
export function getRunStatusPresentation(
  status: StudyRunStatus
): StudyProcessingStatusPresentation {
  const { key, defaultValue } = RUN_STATUS_LABELS[status];
  return { label: defaultValue, translationKey: key, tone: STATUS_TONES[status] };
}

export function getStudyProcessingStatusPresentation(
  summary: StudyProcessingSummary
): StudyProcessingStatusPresentation {
  return getRunStatusPresentation(studyRunStatus(summary));
}

export function getStudyProcessingActivityPresentation(
  summary: StudyProcessingSummary
): StudyProcessingActivityPresentation {
  switch (summary.lifecycle) {
    case 'WAITING':
      return {
        label: 'Waiting for processing to begin',
        translationKey: 'ProcessingActivityWaiting',
      };
    case 'RETRIEVING':
      return {
        label: 'Retrieving study data',
        translationKey: 'ProcessingActivityRetrieving',
      };
    case 'QUEUED':
      return {
        label: 'Waiting for an available worker',
        translationKey: 'ProcessingActivityQueued',
      };
    case 'PROCESSING':
      return {
        label: 'Models are running',
        translationKey: 'ProcessingActivityProcessing',
      };
    case 'TERMINAL':
      return {
        label: summary.runNumber ? `Run #${summary.runNumber} finished` : 'Processing finished',
        translationKey: summary.runNumber
          ? 'ProcessingActivityRunFinished'
          : 'ProcessingActivityFinished',
      };
  }
}

export function getStudyProcessingProgress(summary: StudyProcessingSummary): number {
  if (summary.expectedModels <= 0) {
    return 0;
  }

  const completedModels = Math.min(Math.max(summary.completedModels, 0), summary.expectedModels);
  return Math.round((completedModels / summary.expectedModels) * 100);
}
