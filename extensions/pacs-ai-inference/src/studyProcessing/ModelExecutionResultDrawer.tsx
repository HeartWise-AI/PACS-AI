import { otherRunPhaseOfExecutionResult } from '@pacs-ai/extension-core/src/procedurePhases/resultRunPhase';
import {
  PROVISIONAL_NAMESPACE,
  provisionalText,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ModelExecutionResultQueryState } from './executionResultQuery';
import { ModelResultRenderer } from './modelResults/ModelResultRenderer';
import { EchoSrCompactSummary } from './modelResults/EchoSrResult';
import {
  getModelExecutionResultFailurePresentation,
  isEmptyModelExecutionResult,
} from './modelExecutionResultPresentation';
import {
  MEASURED_FIRST_MODELS,
  type MeasuredValuesRepository,
  STRUCTURED_REPORT_MODELS,
  useStudyMeasuredValues,
} from '../viewerResults/useStudyMeasuredValues';
import { formatViewerDate } from '@pacs-ai/extension-core/src/utils/viewerDate';

export interface ModelExecutionResultDrawerProps {
  state: ModelExecutionResultQueryState;
  onClose: () => void;
  onRetry: () => void;
  // Reads the study's measured echo values; given by tests.
  measuredValuesRepository?: MeasuredValuesRepository;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), summary, [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isVisibleInsideClosedDetails(element: HTMLElement, drawer: HTMLElement): boolean {
  let ancestor = element.parentElement;
  while (ancestor && ancestor !== drawer) {
    if (
      ancestor.tagName === 'DETAILS' &&
      !ancestor.hasAttribute('open') &&
      ancestor.firstElementChild !== element
    ) {
      return false;
    }
    ancestor = ancestor.parentElement;
  }
  return true;
}

export function getModelResultDrawerFocusableElements(drawer: HTMLElement): HTMLElement[] {
  return Array.from(drawer.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(element =>
    isVisibleInsideClosedDetails(element, drawer)
  );
}

export function ModelExecutionResultDrawer({
  state,
  onClose,
  onRetry,
  measuredValuesRepository,
}: ModelExecutionResultDrawerProps) {
  const { t } = useTranslation('StudyList');
  const { t: tProvisional } = useTranslation(PROVISIONAL_NAMESPACE);
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const selection = state.selection;
  // Only beside a result that is there: not for one that failed or is refused.
  const {
    measured,
    patientSex,
    retry: retryMeasured,
  } = useStudyMeasuredValues(state.status === 'ready' ? selection : null, measuredValuesRepository);

  useEffect(() => {
    if (selection) {
      closeButtonRef.current?.focus();
    }
  }, [state.key, selection]);

  // A button that was used ("Try again", "Read the measured values again") leaves with its state,
  // and the focus falls to the page: Escape would no longer reach the drawer.
  const isMeasuredLoading = measured === undefined;
  useEffect(() => {
    if (selection && (!document.activeElement || document.activeElement === document.body)) {
      closeButtonRef.current?.focus();
    }
  }, [selection, state.status, isMeasuredLoading]);

  // The focus can also be lost to the page when something else that had it is removed. The keys then
  // reach the page only, where Escape would act on the images and Tab leave the drawer.
  const isOpen = !!selection;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const handleLostKey = (event: KeyboardEvent) => {
      if (event.target !== document.body && event.target !== document.documentElement) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      } else if (event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        closeButtonRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleLostKey, true);
    return () => window.removeEventListener('keydown', handleLostKey, true);
  }, [isOpen]);

  if (!selection) {
    return null;
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }

    if (event.key !== 'Tab' || !drawerRef.current) {
      return;
    }

    const focusableElements = getModelResultDrawerFocusableElements(drawerRef.current);
    if (!focusableElements.length) {
      event.preventDefault();
      return;
    }

    const first = focusableElements[0];
    const last = focusableElements[focusableElements.length - 1];
    const isAtStart =
      document.activeElement === first || document.activeElement === drawerRef.current;
    if (event.shiftKey && isAtStart) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const completedAt = state.result?.completedAt ?? null;
  // Said by the stored result, or by the list the result was opened from: either is enough.
  // The numbers are those of the one that says it.
  const provisionalLine =
    provisionalText(tProvisional, state.status === 'ready' ? state.result : null) ??
    provisionalText(tProvisional, selection);
  const failurePresentation = getModelExecutionResultFailurePresentation(state.failure);
  // An echo report without the measured values would conclude on the AI alone: it waits for them.
  const isLoading = state.status === 'loading' || (state.status === 'ready' && isMeasuredLoading);
  // An empty echo result is a report too: "Not assessed", with the measured values.
  const emptyResult =
    state.status === 'ready' &&
    !MEASURED_FIRST_MODELS.has(selection.modelName) &&
    isEmptyModelExecutionResult(state.result?.result);

  return (
    <div
      className="fixed inset-0 z-[99999] flex bg-black/70"
      role="presentation"
      onMouseDown={event => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      data-testid="model-execution-result-overlay"
    >
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        // A click on its text focuses the drawer, not the page behind it.
        tabIndex={-1}
        aria-labelledby="model-execution-result-title"
        aria-describedby="model-execution-result-context"
        className="border-white/15 ml-auto flex h-full w-full max-w-2xl flex-col border-l bg-[#151815] text-white shadow-2xl focus:outline-none"
        onKeyDown={handleKeyDown}
        data-testid="model-execution-result-drawer"
      >
        <header className="flex items-start gap-4 border-b border-white/10 px-6 py-5">
          <div className="min-w-0 grow">
            <h2
              id="model-execution-result-title"
              className="text-xl font-bold"
            >
              {t('ProcessingModelResultTitle', { defaultValue: 'Model result' })}
            </h2>
            <p
              id="model-execution-result-context"
              className="mt-2 text-sm text-[#c5cbc5]"
            >
              <span className="font-semibold text-white">{selection.modelName}</span>
              {selection.modelVersion && ` · v${selection.modelVersion}`}
              {formatViewerDate(completedAt) && ` · ${formatViewerDate(completedAt)}`}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="rounded-md border border-white/20 px-3 py-2 text-sm font-semibold text-white/80 hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-[#78b7f5]"
            onClick={onClose}
            aria-label={t('ProcessingModelResultClose', { defaultValue: 'Close model result' })}
            data-testid="model-execution-result-close"
          >
            {t('Close', { defaultValue: 'Close' })}
          </button>
        </header>

        <div className="ohif-scrollbar min-h-0 grow overflow-y-auto px-6 py-5">
          {provisionalLine && (
            // Above everything the drawer shows of the result, also while it loads.
            <p
              role="status"
              className="mb-4 rounded-md border border-[#f5b942]/60 bg-[#f5b942]/10 px-3 py-2 text-sm font-semibold text-[#ffd98a]"
              data-testid="model-execution-result-provisional"
            >
              {provisionalLine}
            </p>
          )}
          {isLoading && (
            <div
              role="status"
              aria-live="polite"
              data-testid="model-execution-result-loading"
            >
              <p className="text-sm font-semibold text-[#c5cbc5]">
                {t('ProcessingModelResultLoading', { defaultValue: 'Loading model result…' })}
              </p>
              <div
                className="mt-5 space-y-3"
                aria-hidden="true"
              >
                <div className="h-4 w-2/3 animate-pulse rounded bg-white/10" />
                <div className="h-4 w-full animate-pulse rounded bg-white/10" />
                <div className="h-4 w-5/6 animate-pulse rounded bg-white/10" />
              </div>
            </div>
          )}
          {state.status === 'ready' && !isLoading && !emptyResult && state.result && (
            <>
              {otherRunPhaseOfExecutionResult(state.result) && (
                // A result of another procedure phase is never shown as the model's reading.
                <p
                  role="note"
                  className="mb-4 rounded-md border border-[#F5C451]/40 bg-[#F5C451]/10 px-3 py-2 text-sm text-[#F5C451]"
                  data-testid="model-execution-result-phase"
                >
                  {otherRunPhaseOfExecutionResult(state.result) === 'post_pci'
                    ? t('ProcessingModelResultPostPci', {
                        defaultValue:
                          'Reading after PCI: less reliable. The model was trained on diagnostic angiograms without stents. This result does not replace the diagnostic result.',
                      })
                    : t('ProcessingModelResultOtherPhase', {
                        defaultValue:
                          'Result of another procedure phase: less reliable. It does not replace the diagnostic result.',
                      })}
                </p>
              )}
              {measured &&
                !('notRead' in measured) &&
                !STRUCTURED_REPORT_MODELS.has(selection.modelName) && (
                  <div className="mb-4">
                    <EchoSrCompactSummary payload={measured} />
                  </div>
                )}
              <ModelResultRenderer
                result={state.result}
                measured={measured}
                patientSex={patientSex}
              />
              {measured && 'notRead' in measured && (
                <button
                  type="button"
                  className="mt-4 rounded-md border border-current px-4 py-2 text-xs font-bold hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-[#78b7f5]"
                  onClick={retryMeasured}
                  data-testid="measured-values-retry"
                >
                  {t('EchoSrReadAgain', { defaultValue: 'Read the measured values again' })}
                </button>
              )}
            </>
          )}
          {emptyResult && !isLoading && (
            <div
              className="rounded-lg border border-white/10 bg-white/[0.03] px-5 py-6 text-sm text-[#c5cbc5]"
              role="status"
              data-testid="model-execution-result-empty"
            >
              {t('ProcessingModelResultEmpty', {
                defaultValue: 'This completed model result contains no fields to display.',
              })}
            </div>
          )}
          {state.status === 'error' && (
            <div
              role="alert"
              className="border-[#f87171]/35 rounded-lg border bg-[#482828] px-5 py-4 text-sm text-[#ffb0b0]"
              data-testid={`model-execution-result-error-${state.failure?.kind ?? 'unknown'}`}
            >
              <p>
                {t(failurePresentation.key, {
                  defaultValue: failurePresentation.defaultValue,
                })}
              </p>
              {state.failure?.retryable && (
                <button
                  type="button"
                  className="mt-4 rounded-md border border-current px-4 py-2 text-xs font-bold hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-[#ffb0b0]"
                  onClick={onRetry}
                  data-testid="model-execution-result-retry"
                >
                  {t('ProcessingModelResultRetry', { defaultValue: 'Try again' })}
                </button>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

export default ModelExecutionResultDrawer;
