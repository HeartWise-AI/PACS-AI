import React from 'react';
import { Icons } from '@ohif/ui-next';
import { useTranslation } from 'react-i18next';
import { RUN_STATUS_LABELS, studyRunStatus } from '@pacs-ai/extension-core/src/runStatus';
import type { StudyProcessingSummary } from '@pacs-ai/extension-core/src/studyProcessing/types';
import {
  isProvisional,
  PROVISIONAL_NAMESPACE,
  provisionalSeriesCounts,
  provisionalText,
  provisionalWord,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import { STATUS_TONE_CLASS_NAMES } from './StudyProcessingStatusCell';
import {
  getStudyProcessingActivityPresentation,
  getStudyProcessingStatusPresentation,
  type StudyProcessingStatusTone,
} from './statusPresentation';

export interface StatusWords {
  tone: StudyProcessingStatusTone;
  key: string;
  options: { defaultValue: string; count?: number; total?: number };
}

/**
 * What the label of a study says. A number is said only when the server gave it: without
 * a model plan or a number of series the status word stands alone.
 */
export function statusWords(summary: StudyProcessingSummary): StatusWords {
  const { tone, translationKey, label } = getStudyProcessingStatusPresentation(summary);
  const word: StatusWords = { tone, key: translationKey, options: { defaultValue: label } };
  const { completedModels: completed, expectedModels: total, failedModels: failed } = summary;

  switch (studyRunStatus(summary)) {
    case 'done':
    case 'done_with_skips':
      if (isProvisional(summary)) {
        const series = provisionalSeriesCounts(summary);
        return series
          ? {
              tone: 'partial',
              key: 'StudyLabelProvisionalSeries',
              options: {
                count: series.seriesRead,
                total: series.seriesAnnounced,
                defaultValue: 'Provisional, {{count}} of {{total}} series',
              },
            }
          : {
              tone: 'partial',
              key: 'StudyLabelProvisional',
              options: { defaultValue: 'Provisional' },
            };
      }
      // Without a number: that of this run is not that of the results of the exam.
      return completed > 0
        ? {
            tone,
            key: RUN_STATUS_LABELS.done.key,
            options: { defaultValue: RUN_STATUS_LABELS.done.defaultValue },
          }
        : word;
    case 'running':
      return total > 0
        ? {
            tone,
            key: 'StudyLabelRunning',
            options: {
              count: Math.min(Math.max(completed, 0), total),
              total,
              defaultValue: 'Running, {{count}} of {{total}}',
            },
          }
        : word;
    case 'partial':
    case 'failed':
      return failed > 0 && total > 0
        ? {
            tone: 'failed',
            key: 'StudyLabelFailed',
            options: { count: failed, total, defaultValue: '{{count}} failed of {{total}}' },
          }
        : word;
    default:
      return word;
  }
}

/** The status of a study as one label with words. The rest of what is known is in its title. */
export const StudyProcessingStatusLabel = React.memo(function StudyProcessingStatusLabel({
  summary,
}: {
  summary: StudyProcessingSummary;
}) {
  const { t } = useTranslation('StudyList');
  const { t: tProvisional } = useTranslation(PROVISIONAL_NAMESPACE);
  const { tone, key, options } = statusWords(summary);
  const text = key === 'StudyLabelProvisional' ? provisionalWord(tProvisional) : t(key, options);
  const presentation = getStudyProcessingStatusPresentation(summary);
  const activity = getStudyProcessingActivityPresentation(summary);
  const provisionalLine = provisionalText(tProvisional, summary);
  const classNames = STATUS_TONE_CLASS_NAMES[tone];
  const attention = summary.attentionRequired
    ? t('ProcessingRequiresAttention', { defaultValue: 'Processing requires attention' })
    : null;
  const details = [
    provisionalLine,
    t(presentation.translationKey, { defaultValue: presentation.label }),
    summary.expectedModels > 0
      ? t('ProcessingModelCount', {
          completed: Math.min(Math.max(summary.completedModels, 0), summary.expectedModels),
          expected: summary.expectedModels,
          defaultValue: '{{completed}} of {{expected}} models',
        })
      : t('ProcessingModelPlanPending', { defaultValue: 'Model plan pending' }),
    t(activity.translationKey, {
      runNumber: summary.runNumber,
      activeModels: summary.activeModels,
      defaultValue: activity.label,
    }),
    attention,
  ]
    .filter(Boolean)
    .join('. ');

  return (
    <div
      className="min-w-0"
      title={details}
      data-testid="study-processing-status-label-cell"
    >
      <div className="flex items-center gap-2">
        <span
          className={`inline-flex min-h-[24px] min-w-0 items-center gap-2 rounded-md px-2.5 py-0.5 text-[13px] font-medium ${classNames.badge}`}
          data-testid="study-processing-status-words"
          data-provisional={provisionalLine ? 'true' : undefined}
        >
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${classNames.dot}`}
            aria-hidden="true"
          />
          <span>{text}</span>
        </span>
        {attention && (
          <Icons.StatusWarning
            className="h-4 w-4 shrink-0"
            aria-hidden="true"
          />
        )}
      </div>
      {/* A failure or a run on a provisional result: the label says the first only. */}
      {provisionalLine && !key.startsWith('StudyLabelProvisional') && (
        <div className="mt-0.5 text-[11px] text-[#facc15]">{provisionalLine}</div>
      )}
      <span className="sr-only">{details}</span>
    </div>
  );
});

export default StudyProcessingStatusLabel;
