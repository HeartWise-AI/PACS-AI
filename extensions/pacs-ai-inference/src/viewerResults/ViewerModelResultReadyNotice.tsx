import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isProvisional,
  provisionalText,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import { phaseName } from './procedurePhases';
import { isDiagnosticResult, resultPhase } from './resultPhase';
import { viewerResultKey } from './viewerResultsModel';
import type { ViewerModelResult } from './types';

export interface ViewerModelResultReadyNoticeProps {
  results: ViewerModelResult[];
  onView: (result: ViewerModelResult) => void;
  onDismiss: (result: ViewerModelResult) => void;
  // 0 keeps the notices until dismissed.
  autoDismissMs?: number;
}

export const RESULT_READY_AUTO_DISMISS_MS = 12_000;

/** Offers to open results of runs started from the viewer once they complete. */
export function ViewerModelResultReadyNotice({
  results,
  onView,
  onDismiss,
  autoDismissMs = RESULT_READY_AUTO_DISMISS_MS,
}: ViewerModelResultReadyNoticeProps) {
  const { t, i18n } = useTranslation('AIModelButton');
  const resultKeys = results.map(viewerResultKey).join('|');

  // A finished run's notice leaves after a while; its result stays in the AI
  // menu and in the running-jobs card ("View result").
  useEffect(() => {
    if (!results.length || !autoDismissMs) {
      return undefined;
    }
    const timer = window.setTimeout(
      () => results.forEach(result => onDismiss(result)),
      autoDismissMs
    );
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the shown results
  }, [resultKeys, autoDismissMs]);

  if (!results.length) {
    return null;
  }

  return (
    <div
      className="fixed bottom-4 right-4 z-[9999] flex w-80 flex-col gap-2"
      role="status"
      aria-live="polite"
    >
      {results.map(result => (
        <div
          key={viewerResultKey(result)}
          className="border-white/15 rounded-lg border bg-[#232823] p-3 text-sm text-white shadow-xl"
          data-testid="viewer-model-result-ready"
        >
          <p>{t('ViewerRunReady', { modelName: result.modelName })}</p>
          {isProvisional(result) && (
            // Never announced as the model's result: it is replaced by the one of the whole exam.
            <p
              className="mt-1 text-xs font-semibold text-[#F5C451]"
              data-testid="viewer-model-result-ready-provisional"
            >
              {provisionalText(t, result)}
            </p>
          )}
          {!isDiagnosticResult(result) && (
            // A reading of another procedure phase is never announced as the model's result.
            <p
              className="mt-1 text-xs font-semibold text-[#F5C451]"
              data-testid="viewer-model-result-ready-phase"
            >
              {`${phaseName(resultPhase(result), result.phasePlan, i18n?.language, t)} · ${t('ViewerPhaseLessReliable')}`}
            </p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              className="rounded-md px-3 py-1 text-xs text-white/80 hover:bg-white/10"
              onClick={() => onDismiss(result)}
            >
              {t('ViewerRunReadyDismiss')}
            </button>
            <button
              type="button"
              className="rounded-md bg-[#C8F03C] px-3 py-1 text-xs font-bold text-[#0B0D0C] hover:bg-[#D6F76A]"
              onClick={() => onView(result)}
              data-testid="viewer-model-result-ready-view"
            >
              {t('ViewerRunReadyView')}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export default ViewerModelResultReadyNotice;
