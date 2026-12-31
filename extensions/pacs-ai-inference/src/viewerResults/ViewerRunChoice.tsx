import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { runChoiceEnabled } from '@pacs-ai/extension-core/src/runChoice/flag';
import type { ViewerResultsRepository } from './viewerResultsRepository';
import { formatRunDateTime, isChosenRun } from './viewerResultsModel';
import type { ViewerModelResult } from './types';

export interface ViewerRunChoiceProps {
  // The run shown in the drawer, and the runs it is listed with.
  run: ViewerModelResult;
  runs: ViewerModelResult[];
  repository: ViewerResultsRepository;
  canChoose: boolean;
  // Called once the choice is stored: the results are to be read again.
  onChanged?: (run: ViewerModelResult) => Promise<void> | void;
}

/**
 * Under the list of runs: makes the run shown the best result of its model, or undoes that, and
 * says that a newer run exists when the chosen one keeps it from being shown first.
 */
export function ViewerRunChoice({
  run,
  runs,
  repository,
  canChoose,
  onChanged,
}: ViewerRunChoiceProps) {
  const { t } = useTranslation('AIModelButton');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const jobRef = useRef(run.studyServiceJobId);
  jobRef.current = run.studyServiceJobId;
  useEffect(() => setFailed(false), [run.studyServiceJobId]);

  const newerRun = runs.find(isChosenRun)?.choice?.newerRun;
  const chosen = isChosenRun(run);
  const change = chosen ? repository.undoBestRun : repository.chooseBestRun;
  const offered = canChoose && runChoiceEnabled() && !!run.studyServiceJobId && !!change;
  if (!offered && !newerRun) {
    return null;
  }

  const apply = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await change!.call(repository, run);
      await onChanged?.(run);
    } catch (_error: unknown) {
      // Another run may be shown by now: the failure is not its own.
      setFailed(jobRef.current === run.studyServiceJobId);
    } finally {
      setBusy(false);
    }
  };

  const newerAt = formatRunDateTime(newerRun?.completedAt);
  return (
    <div
      className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#c5cbc5]"
      data-testid="viewer-run-choice"
    >
      {offered && (
        <button
          type="button"
          className="border-white/15 rounded-md border px-2 py-1 font-semibold hover:bg-white/10 disabled:opacity-50"
          disabled={busy}
          onClick={() => void apply()}
          data-testid={chosen ? 'viewer-run-choice-undo' : 'viewer-run-choice-choose'}
        >
          {chosen
            ? t('ViewerRunChoiceUndo', { defaultValue: 'Undo the choice' })
            : t('ViewerRunChoose', { defaultValue: 'Use as best result' })}
        </button>
      )}
      {newerRun && (
        <span
          role="status"
          data-testid="viewer-run-choice-newer"
        >
          {newerAt
            ? t('ViewerRunChoiceNewerAt', {
                date: newerAt,
                defaultValue: `A newer run exists (${newerAt}). The chosen run stays the result.`,
              })
            : t('ViewerRunChoiceNewer', {
                defaultValue: 'A newer run exists. The chosen run stays the result.',
              })}
        </span>
      )}
      {failed && (
        <span
          role="alert"
          className="basis-full text-[#ffb0b0]"
        >
          {t('ViewerRunChoiceError', { defaultValue: 'The choice could not be saved.' })}
        </span>
      )}
    </div>
  );
}

export default ViewerRunChoice;
