import { provisionalWord } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  modelRowAllows,
  RUN_STATUS_LABELS,
  type ModelRowSection,
  type ModelRowState,
} from '@pacs-ai/extension-core/src/runStatus';
import playerPlayIcon from '../assets/icons/player-play-gradient.png';
import { formatRunDateTime } from '../viewerResults/viewerResultsModel';
import {
  DIAGNOSTIC_PHASE,
  phaseName,
  planLanguageFor,
  type MenuPhaseLine,
} from '../viewerResults/procedurePhases';
import type { NotShownModel } from '../viewerResults/types';

export const Spinner = ({ size = 10 }: { size?: number }) => (
  <span
    aria-hidden="true"
    className="inline-block shrink-0 animate-spin rounded-full border-2 border-[#6EA8FF] border-t-transparent"
    style={{ width: size, height: size }}
  />
);

const MoonIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    aria-hidden="true"
  >
    <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
  </svg>
);

/** What the row's controls do, by row key. Must keep its identity. */
export interface ModelRowActions {
  viewResult: (rowKey: string) => void;
  viewNewestRun: (rowKey: string) => void;
  // Opens the model's result of another procedure phase (post-PCI).
  viewPhase?: (rowKey: string, phase: string) => void;
  askRerun: (rowKey: string | null) => void;
  confirmRerun: (rowKey: string) => void;
  openSeriesPicker: (rowKey: string) => void;
  chooseSeries: (rowKey: string) => void;
  toggle: (rowKey: string) => void;
  wake: (rowKey: string) => void;
}

/**
 * Plain values only, so React.memo skips a row whose polled data came back
 * the same.
 */
export interface AIModelMenuRowProps {
  rowKey: string;
  state: ModelRowState;
  section: ModelRowSection;
  modelName: string;
  version: string;
  outputMode: string;
  // The model can be sent as a managed run (no series to choose first).
  queueable: boolean;
  // Its container is stopped: Rerun starts it first.
  asleep: boolean;
  checked: boolean;
  confirming: boolean;
  hasLatest: boolean;
  latestCompletedAt: string | null;
  // Series the shown result used, when it did not use them all.
  latestSubset: number | null;
  hasNewer: boolean;
  newerCompletedAt: string | null;
  // The newer run was made while its exam was still arriving: its button says so.
  newerProvisional?: boolean;
  // The model has a result for several procedure phases: one line per phase, the diagnostic
  // one first (menuPhaseLines). Absent or null: one result, shown as before.
  phaseLines?: string | null;
  // What is said of the model's result when it is provisional ("Provisional — exam still
  // arriving (2 of 6 series)"); null for a final result.
  provisional?: string | null;
  // Why the model has no result to show (NotShownModel[]), as text; null when nothing is said.
  notShown?: string | null;
  // The shown result is a run on series the user chose, with a declared phase: Rerun starts
  // it again with the same series and phase.
  rerunsDeclared?: boolean;
  actions: ModelRowActions;
}

// Shown instead of the controls while the state offers none.
const STATE_TEXT: Partial<Record<ModelRowState, string>> = {
  waking: 'AIMenuWaking',
  queued: RUN_STATUS_LABELS.queued.key,
  running: RUN_STATUS_LABELS.running.key,
  idle_stopping: 'AIMenuGoingToSleep',
  unavailable: 'AIMenuUnavailable',
};

function AIModelMenuRow({
  rowKey,
  state,
  section,
  modelName,
  version,
  outputMode,
  queueable,
  asleep,
  checked,
  confirming,
  hasLatest,
  latestCompletedAt,
  latestSubset,
  hasNewer,
  newerCompletedAt,
  newerProvisional = false,
  phaseLines = null,
  provisional = null,
  notShown = null,
  rerunsDeclared = false,
  actions,
}: AIModelMenuRowProps) {
  const { t, i18n } = useTranslation('AIModelButton');
  const phases = useMemo(
    (): MenuPhaseLine[] => (phaseLines ? JSON.parse(phaseLines) : []),
    [phaseLines]
  );
  const phaseText = (line: MenuPhaseLine) =>
    phaseName(line.phase, { label: line.label }, i18n?.language, t);
  // "View result" is on each phase line: its name says which phase it opens, and that the
  // reading after PCI is less reliable.
  const phaseViewName = (line: MenuPhaseLine) =>
    [
      t('ViewerViewResult', { date: formatRunDateTime(line.completedAt) }),
      phaseText(line),
      ...(line.phase !== DIAGNOSTIC_PHASE ? [t('ViewerPhaseLessReliable')] : []),
      ...(line.provisional ? [provisionalWord(t)] : []),
    ].join(' · ');
  const phaseTag = (line: MenuPhaseLine) => (
    <span
      className="shrink-0 rounded border border-white/25 px-1.5 py-0.5 text-[11px] font-semibold text-[#D5DAD4]"
      data-testid="ai-model-phase-tag"
    >
      {phaseText(line)}
    </span>
  );
  const label = `${modelName} (${version}-${outputMode})`;
  const canRun = modelRowAllows(state, 'run');
  const stateText = STATE_TEXT[state];
  // Something is happening that will end by itself.
  const busy = state !== 'unavailable' && state !== 'idle_stopping';
  const title = (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="truncate text-[13px] font-semibold">{t(modelName)}</span>
      <span className="shrink-0 text-[11px] text-[#A9B0A8]">{version}</span>
    </span>
  );
  const lastRunFailed = state === 'failed' && (
    <span
      className="block text-[11px] text-red-400"
      data-testid="ai-menu-last-run-failed"
    >
      {t('AIMenuLastRunFailed')}
    </span>
  );

  const language = planLanguageFor(i18n?.language) ?? 'en';
  const notShownLines = (notShown ? (JSON.parse(notShown) as NotShownModel[]) : []).map(
    ({ modality, runPhase, kind, reason }) => (
      <span
        key={`${modality} ${runPhase}`}
        className="block text-[11px] text-[#A9B0A8]"
        data-testid="ai-menu-not-shown"
      >
        {runPhase !== DIAGNOSTIC_PHASE && `${phaseName(runPhase, null, i18n?.language, t)} · `}
        {t(kind === 'withheld' ? 'AIMenuNotShown' : 'AIMenuNotRun', {
          reason: reason[language] ?? reason.fr ?? reason.en,
        })}
      </span>
    )
  );

  // A run in progress and no stored result yet.
  if (section === 'running') {
    return (
      <li
        className="flex items-center gap-2 rounded-lg bg-[#1F2A3A] px-3 py-2.5"
        data-testid="ai-menu-running-row"
        data-model={label}
        data-state={state}
      >
        <Spinner size={14} />
        {title}
        <span
          className="ml-auto whitespace-nowrap text-xs text-[#B8CCEA]"
          role="status"
        >
          {stateText && t(stateText)}
        </span>
      </li>
    );
  }

  // A model with a result: View (default run), the newest run when it is
  // another one, and Rerun (with confirmation) when the state allows it.
  if (section === 'results') {
    return (
      <li
        className="flex flex-col gap-1.5 rounded-lg bg-[#262C2E] px-3 py-2.5"
        data-testid="ai-model-previous-result"
        data-model={label}
        data-state={state}
      >
        <div className="flex items-center gap-2">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            // A provisional result is not the green tick of a final one.
            stroke={provisional ? '#F5B942' : '#7FD48B'}
            strokeWidth="2.2"
            aria-hidden="true"
            className="shrink-0"
            // Named only when provisional: the mark of a final result is the one of before.
            data-testid={provisional ? 'ai-model-provisional-mark' : undefined}
          >
            <circle
              cx="12"
              cy="12"
              r="9"
            />
            {provisional ? <path d="M12 7v5l3 2" /> : <path d="M8 12l3 3 5-6" />}
          </svg>
          {title}
        </div>
        {provisional && (
          <div
            className="pl-6 text-[11px] font-semibold text-[#F5B942]"
            data-testid="ai-model-provisional"
          >
            {provisional}
          </div>
        )}
        {lastRunFailed && <div className="pl-6">{lastRunFailed}</div>}
        {notShownLines.length > 0 && <div className="pl-6">{notShownLines}</div>}
        {confirming && canRun ? (
          <div className="flex flex-col gap-1 rounded bg-black/20 p-2 text-xs">
            <p>{t('ViewerRerunConfirm')}</p>
            {queueable && (
              <p
                className="text-[#B8C2B5]"
                data-testid="ai-model-rerun-auto-series"
              >
                {t(rerunsDeclared ? 'ViewerRerunSameSeries' : 'ViewerRerunAutoSeries')}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="rounded px-2 py-1 hover:bg-white/10"
                onClick={() => actions.askRerun(null)}
              >
                {t('ViewerRerunCancel')}
              </button>
              {queueable && !asleep && (
                <button
                  type="button"
                  className="rounded px-2 py-1 text-[#C8F03C] hover:bg-white/10"
                  onClick={() => actions.openSeriesPicker(rowKey)}
                  data-testid="ai-model-rerun-choose-series"
                >
                  {t('ViewerRerunChooseSeries')}
                </button>
              )}
              <button
                type="button"
                className="rounded bg-[#C8F03C] px-2 py-1 font-bold text-[#0B0D0C] hover:bg-[#D6F76A]"
                data-testid="ai-model-rerun-confirm"
                onClick={() => actions.confirmRerun(rowKey)}
              >
                {t('ViewerRerunConfirmAction')}
              </button>
            </div>
          </div>
        ) : (
          <div
            className="flex flex-wrap items-center gap-2 pl-6"
            {...(hasLatest && phases.length > 1
              ? { 'data-testid': 'ai-model-phase-line', 'data-phase': phases[0].phase }
              : {})}
          >
            {hasLatest && phases.length > 1 && phaseTag(phases[0])}
            {hasLatest && (
              <button
                type="button"
                className="whitespace-nowrap rounded-md bg-[#C8F03C] px-2.5 py-1 text-xs font-bold text-[#0B0D0C] hover:bg-[#D9FF66]"
                onClick={() => actions.viewResult(rowKey)}
                {...(phases.length > 1 || provisional
                  ? {
                      'aria-label': [
                        phases.length > 1
                          ? phaseViewName({ ...phases[0], provisional: undefined })
                          : t('ViewerViewResult', { date: formatRunDateTime(latestCompletedAt) }),
                        ...(provisional ? [provisional] : []),
                        ...(latestSubset !== null
                          ? [t('ViewerResultSeriesCount', { used: latestSubset })]
                          : []),
                      ].join(' · '),
                    }
                  : {})}
              >
                {t('ViewerViewResult', { date: formatRunDateTime(latestCompletedAt) })}
                {latestSubset !== null && (
                  <span
                    className="font-semibold"
                    data-testid="ai-model-result-subset"
                  >
                    {` · ${t('ViewerResultSeriesCount', { used: latestSubset })}`}
                  </span>
                )}
              </button>
            )}
            {hasNewer && (
              <button
                type="button"
                className="whitespace-nowrap rounded-md bg-white/10 px-2.5 py-1 text-xs hover:bg-white/20"
                onClick={() => actions.viewNewestRun(rowKey)}
                data-testid="ai-model-latest-run"
              >
                {t('ViewerViewLatestRun', { date: formatRunDateTime(newerCompletedAt) })}
                {newerProvisional && (
                  <span
                    className="font-semibold text-[#F5C451]"
                    data-testid="ai-model-latest-run-provisional"
                  >
                    {` · ${provisionalWord(t)}`}
                  </span>
                )}
              </button>
            )}
            {state === 'done' && !hasLatest && (
              <span
                className="py-1 text-xs text-[#B8CCEA]"
                data-testid="ai-menu-result-pending"
              >
                {t('AIMenuResultPending')}
              </span>
            )}
            {canRun ? (
              <button
                type="button"
                className="flex items-center gap-1 whitespace-nowrap rounded-md border border-[#454D4C] px-2.5 py-1 text-xs hover:bg-white/10"
                onClick={() => actions.askRerun(rowKey)}
              >
                {t('ViewerRerun')}
              </button>
            ) : (
              <span
                className="flex items-center gap-1.5 whitespace-nowrap px-1 py-1 text-xs text-[#B8CCEA]"
                role="status"
              >
                {busy && <Spinner />}
                {stateText && t(stateText)}
              </span>
            )}
          </div>
        )}
        {!(confirming && canRun) &&
          hasLatest &&
          phases.slice(1).map(line => (
            <div
              key={line.phase}
              className="flex flex-wrap items-center gap-2 pl-6"
              data-testid="ai-model-phase-line"
              data-phase={line.phase}
            >
              {phaseTag(line)}
              <button
                type="button"
                className="whitespace-nowrap rounded-md bg-[#C8F03C] px-2.5 py-1 text-xs font-bold text-[#0B0D0C] hover:bg-[#D9FF66]"
                onClick={() => actions.viewPhase?.(rowKey, line.phase)}
                aria-label={phaseViewName(line)}
                data-testid="ai-model-phase-view"
              >
                {t('ViewerViewResult', { date: formatRunDateTime(line.completedAt) })}
              </button>
              {line.phase !== DIAGNOSTIC_PHASE && (
                <span
                  className="text-[11px] font-semibold text-[#F5B942]"
                  // Said in the name of the button beside it.
                  aria-hidden="true"
                  data-testid="ai-model-phase-less-reliable"
                >
                  {t('ViewerPhaseLessReliable')}
                </span>
              )}
              {line.provisional && (
                <span
                  className="text-[11px] font-semibold text-[#F5B942]"
                  // Said in the name of the button beside it.
                  aria-hidden="true"
                  data-testid="ai-model-phase-provisional"
                >
                  {provisionalWord(t)}
                </span>
              )}
            </div>
          ))}
      </li>
    );
  }

  // A compatible model without a result: tick it to run with the others, or
  // choose its series first (the series pop-up).
  return (
    <li
      className={`flex min-h-[40px] items-center gap-2.5 rounded-lg px-3 ${
        checked ? 'bg-[#2A3226]' : 'hover:bg-white/5'
      } ${notShown ? 'py-1.5' : ''}`}
      data-testid="ai-menu-runnable"
      data-model={label}
      data-state={state}
    >
      <input
        type="checkbox"
        aria-label={t(modelName)}
        className="h-4 w-4 shrink-0 accent-[#C8F03C] disabled:opacity-30"
        checked={checked}
        disabled={!queueable || !canRun}
        onChange={() => actions.toggle(rowKey)}
      />
      <span className="min-w-0 flex-1">
        {title}
        {lastRunFailed}
        {notShownLines}
        {stateText ? (
          <span
            className="flex items-center gap-1 text-[11px] text-[#B8C4E8]"
            role="status"
            data-testid={`ai-menu-${state}`}
          >
            {busy && <Spinner />}
            {t(stateText)}
          </span>
        ) : state === 'sleeping' ? (
          <span
            className="flex items-center gap-1 text-[11px] text-[#B8C4E8]"
            data-testid="ai-menu-sleeping"
          >
            <MoonIcon />
            {t('AIMenuSleeping')}
            <span className="text-[#8E968D]">· {t('AIMenuSleepingHint')}</span>
          </span>
        ) : (
          !queueable && (
            <span className="block text-[11px] text-[#A9B0A8]">{t('AIMenuNeedsSeries')}</span>
          )
        )}
      </span>
      <span className="shrink-0 text-[10px] text-[#8E968D]">{outputMode}</span>
      {!canRun || state === 'sleeping' ? (
        <button
          type="button"
          className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-[#3D5275] px-2 text-xs text-[#C9D8F2] hover:bg-white/10 disabled:opacity-30"
          disabled={!modelRowAllows(state, 'wake')}
          onClick={() => actions.wake(rowKey)}
          aria-label={`${t('AIMenuWake')} · ${t(modelName)}`}
          data-testid="ai-menu-wake"
        >
          <MoonIcon />
          {t('AIMenuWake')}
        </button>
      ) : (
        <button
          type="button"
          className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-[#454D4C] px-2 text-xs hover:bg-white/10"
          onClick={() => actions.chooseSeries(rowKey)}
          title={t('AIMenuChooseSeries')}
          aria-label={`${t('AIMenuChooseSeries')} · ${t(modelName)}`}
          data-testid="ai-menu-choose-series"
        >
          <img
            src={playerPlayIcon}
            alt=""
            className="w-4"
          />
          {t('AIMenuSeries')}
        </button>
      )}
    </li>
  );
}

export default React.memo(AIModelMenuRow);
