import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { chatLanguageFor } from '@pacs-ai/extension-core/src/service/appLanguage';
import {
  DIAGNOSTIC_PHASE,
  MISSING_PHASE_REASONS,
  missingPhase,
  phaseLabel,
  planWarningText,
  resultPhase,
  type ResultPhaseTab,
} from './procedurePhases';
import type { PhasePlan, PhaseSide, ViewerModelResult } from './types';

export const PHASE_PANEL_ID = 'viewer-model-result-phase-panel';
export const phaseTabId = (phase: string) => `viewer-model-result-phase-tab-${phase}`;

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** "Post-PCI" / « Post-ICP »: the name the plan gives the phase, else the viewer's. */
export function usePhaseLabel(): (phase: string, plan?: PhasePlan | null) => string {
  const { t, i18n } = useTranslation('AIModelButton');
  const language = chatLanguageFor(i18n?.language);
  return (phase, plan) =>
    phaseLabel(phase, plan, language) ?? t('ViewerPhaseOther', { defaultValue: 'Other phase' });
}

interface ResultPhaseTabsProps {
  tabs: ResultPhaseTab[];
  selected: string;
  onSelect: (tab: ResultPhaseTab) => void;
}

/** One tab per procedure phase, the diagnostic one first. Arrow keys, Home and End move between them. */
export function ResultPhaseTabs({ tabs, selected, onSelect }: ResultPhaseTabsProps) {
  const { t } = useTranslation('AIModelButton');
  const label = usePhaseLabel();
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  const move = (event: React.KeyboardEvent, index: number) => {
    const last = tabs.length - 1;
    const next =
      event.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) {
      return;
    }
    event.preventDefault();
    buttons.current.get(tabs[next].phase)?.focus();
    if (tabs[next].phase !== selected) {
      onSelect(tabs[next]);
    }
  };

  return (
    <div
      role="tablist"
      aria-label={t('ViewerPhaseTabs', { defaultValue: 'Procedure phase' })}
      className="flex flex-wrap gap-1"
      data-testid="viewer-model-result-phases"
    >
      {tabs.map((tab, index) => {
        const active = tab.phase === selected;
        return (
          <button
            key={tab.phase}
            ref={element => {
              if (element) {
                buttons.current.set(tab.phase, element);
              } else {
                buttons.current.delete(tab.phase);
              }
            }}
            type="button"
            role="tab"
            id={phaseTabId(tab.phase)}
            aria-selected={active}
            aria-controls={PHASE_PANEL_ID}
            tabIndex={active ? 0 : -1}
            className={`rounded-t-md border-b-2 px-3 py-1.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#3ef1d1] ${
              active
                ? 'border-[#3ef1d1] text-white'
                : 'border-transparent text-[#c5cbc5] hover:bg-white/10'
            }`}
            onClick={() => {
              if (!active) {
                onSelect(tab);
              }
            }}
            onKeyDown={event => move(event, index)}
            data-testid="viewer-model-result-phase-tab"
            data-phase={tab.phase}
          >
            {label(tab.phase, tab.result.phasePlan)}
          </button>
        );
      })}
    </div>
  );
}

const MISSING_REASON_TEXT: Record<
  (typeof MISSING_PHASE_REASONS)[number],
  { key: string; text: (phase: string) => string }
> = {
  acquisition_order_unknown: {
    key: 'ViewerPhaseMissingOrderUnknown',
    text: phase => `No ${phase} report: the order of the videos is not known.`,
  },
  unreadable_videos: {
    key: 'ViewerPhaseMissingUnreadable',
    text: phase => `No ${phase} report: some videos could not be classified.`,
  },
  no_video_of_treated_side: {
    key: 'ViewerPhaseMissingTreatedSide',
    text: phase => `No ${phase} report: no video of the treated side after the PCI.`,
  },
  no_video: {
    key: 'ViewerPhaseMissingNoVideo',
    text: phase => `No ${phase} report: no video to read.`,
  },
};

/** Why the exam has no report of another phase (post-PCI), in one line; nothing when it has. */
export function MissingPhaseLine({
  plan,
  shownPhases,
}: {
  plan: PhasePlan | null | undefined;
  shownPhases: readonly string[];
}) {
  const { t } = useTranslation('AIModelButton');
  const label = usePhaseLabel();
  const missing = missingPhase(plan, shownPhases);
  if (!missing) {
    return null;
  }
  // Inside a sentence: "post-PCI", « post-ICP ».
  const name = label(missing.phase);
  const phase = name.charAt(0).toLocaleLowerCase() + name.slice(1);
  const known = MISSING_REASON_TEXT[missing.reason as keyof typeof MISSING_REASON_TEXT];
  return (
    <p
      className="text-xs text-[#c5cbc5]"
      data-testid="viewer-model-result-phase-missing"
      data-reason={known ? missing.reason : 'other'}
    >
      {known
        ? t(known.key, { phase, defaultValue: known.text(phase) })
        : t('ViewerPhaseMissingOther', {
            phase,
            defaultValue: `No ${phase} report for this exam.`,
          })}
    </p>
  );
}

function sideText(t: Translate, name: string, side: PhaseSide): string {
  const treated = side.treated
    ? t('ViewerPhaseSideTreated', { defaultValue: 'treated' })
    : t('ViewerPhaseSideNotTreated', { defaultValue: 'not treated' });
  const videos =
    side.videos === 0
      ? t('ViewerPhaseVideosNone', { defaultValue: 'no video' })
      : side.videos === 1
        ? t('ViewerPhaseVideosOne', { defaultValue: '1 video only' })
        : t('ViewerPhaseVideosMany', {
            videos: side.videos,
            defaultValue: `${side.videos} videos`,
          });
  return t('ViewerPhaseSideLine', {
    side: name,
    treated,
    videos,
    defaultValue: `${name} (${treated}): ${videos}`,
  });
}

/**
 * Shown at the top of the report of a phase that is not the diagnostic one: the one warning of
 * that report, and the videos it was read from, per coronary side.
 */
export function PhaseReportNotice({ result }: { result: ViewerModelResult }) {
  const { t, i18n } = useTranslation('AIModelButton');
  if (resultPhase(result) === DIAGNOSTIC_PHASE) {
    return null;
  }
  const plan = result.phasePlan ?? null;
  const warning =
    planWarningText(plan, chatLanguageFor(i18n?.language)) ??
    t('ViewerPhaseWarning', {
      defaultValue:
        'Reading after PCI: less reliable. The model was trained on diagnostic angiograms without stents. This report does not replace the diagnostic report.',
    });
  const sides: Array<[string, PhaseSide | null]> = [
    [t('ViewerPhaseSideLeft', { defaultValue: 'Left coronary' }), plan?.sides.left ?? null],
    [t('ViewerPhaseSideRight', { defaultValue: 'Right coronary' }), plan?.sides.right ?? null],
  ];
  const known = sides.filter((side): side is [string, PhaseSide] => side[1] !== null);
  return (
    <section
      className="border-b border-white/10 px-5 py-3"
      data-testid="viewer-model-result-phase-notice"
    >
      <p
        role="note"
        className="rounded-md border border-[#f5b942]/60 bg-[#f5b942]/10 px-3 py-2 text-sm text-[#ffd98a]"
        data-testid="viewer-model-result-phase-warning"
      >
        {warning}
      </p>
      {known.length > 0 && (
        <div
          className="mt-3"
          data-testid="viewer-model-result-phase-images"
        >
          <h3 className="text-sm font-semibold">
            {t('ViewerPhaseImagesUsed', { defaultValue: 'Images used' })}
          </h3>
          <ul className="mt-1 text-sm text-[#c5cbc5]">
            {known.map(([name, side]) => (
              <li
                key={name}
                data-testid="viewer-model-result-phase-side"
                data-videos={side.videos}
              >
                {sideText(t, name, side)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
