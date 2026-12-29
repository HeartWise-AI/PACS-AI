// Procedure phases of an exam: a model can have one result per phase (diagnostic, post-PCI).
// Everything that reads "the" result of a model reads the diagnostic one: the results of the other
// phases are kept beside it (ViewerModelResult.phaseResults) and are only shown as such.
import { isProvisional } from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import type { PhasePlan, PhaseSide, ViewerModelResult } from './types';
import { DIAGNOSTIC_PHASE, isDiagnosticResult, POST_PCI_PHASE, resultPhase } from './resultPhase';
import { isSameModality } from './viewerResultsModel';

export { DIAGNOSTIC_PHASE, isDiagnosticResult, POST_PCI_PHASE, resultPhase };

type Language = 'en' | 'fr';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function mapSide(value: unknown): PhaseSide | null {
  if (!isRecord(value)) {
    return null;
  }
  const videos =
    typeof value.videos === 'number' && Number.isInteger(value.videos) && value.videos >= 0
      ? value.videos
      : null;
  return videos === null
    ? null
    : {
        videos,
        // Not said: the side is then shown without "treated" or "not treated".
        treated: typeof value.treated === 'boolean' ? value.treated : null,
        reason: text(value.reason),
      };
}

/** The plan a run was made with, reduced to what the viewer reads; null when it is not an object. */
export function mapPhasePlan(value: unknown): PhasePlan | null {
  if (!isRecord(value)) {
    return null;
  }
  const label = isRecord(value.label) ? value.label : {};
  const sides = isRecord(value.sides) ? value.sides : {};
  const others = Array.isArray(value.otherPhases) ? value.otherPhases : [];
  const warning = isRecord(value.warning)
    ? { fr: text(value.warning.fr), en: text(value.warning.en) }
    : text(value.warning);
  return {
    phase: text(value.phase),
    label: { fr: text(label.fr), en: text(label.en) },
    warning,
    planned: typeof value.planned === 'boolean' ? value.planned : null,
    // Said by the flag, or by the reason of the plan.
    ...(value.declared === true || text(value.reason) === 'user_declared'
      ? { declared: true }
      : {}),
    ...(value.declaredDisagreesWithEvidence === true
      ? { declaredDisagreesWithEvidence: true }
      : {}),
    reason: text(value.reason),
    sides: { left: mapSide(sides.left), right: mapSide(sides.right) },
    otherPhases: others.flatMap(other => {
      // An earlier form of the plan names the other phases only.
      if (typeof other === 'string') {
        return text(other) ? [{ phase: other.trim(), planned: null, reason: null }] : [];
      }
      const phase = isRecord(other) ? text(other.phase) : null;
      return phase && isRecord(other)
        ? [
            {
              phase,
              planned: typeof other.planned === 'boolean' ? other.planned : null,
              reason: text(other.reason),
            },
          ]
        : [];
    }),
  };
}

// One model on one exam. The modality is compared as the results name it ("XA" and "angiogram"
// are one), so the phases of a model are never told apart by it.
export function sameModel(left: ViewerModelResult, right: ViewerModelResult): boolean {
  return (
    left.studyInstanceUID === right.studyInstanceUID &&
    left.modelName.trim() === right.modelName.trim() &&
    isSameModality(left.modality, right.modality)
  );
}

function completedTime(result: ViewerModelResult): number {
  const time = result.completedAt ? Date.parse(result.completedAt) : NaN;
  return Number.isNaN(time) ? 0 : time;
}

// Post-PCI right after the diagnostic phase, then any other phase by name.
function phaseOrder(phase: string): string {
  return phase === POST_PCI_PHASE ? '' : phase;
}

// The result with the runs of its own phase only. The phase of a run is the one the repository
// mapper gave it (its own, else the phase of the result it is listed under).
const ofPhase = (result: ViewerModelResult, phase: string): ViewerModelResult =>
  result.runs ? { ...result, runs: result.runs.filter(run => resultPhase(run) === phase) } : result;

/**
 * The results of another phase whose model has no diagnostic result for the exam (the diagnostic
 * phase was skipped), the newest of each model and phase. They are no reader's result of the
 * model: the menu and the drawer show them as what they are, and nothing else reads them.
 */
export function phaseOnlyResults(results: ViewerModelResult[]): ViewerModelResult[] {
  const diagnostic = results.filter(isDiagnosticResult);
  const kept: ViewerModelResult[] = [];
  results
    .filter(result => !isDiagnosticResult(result))
    .filter(result => !diagnostic.some(item => sameModel(item, result)))
    .forEach(result => {
      const phase = resultPhase(result);
      const index = kept.findIndex(item => sameModel(item, result) && resultPhase(item) === phase);
      if (index < 0) {
        kept.push(ofPhase(result, phase));
      } else if (completedTime(result) > completedTime(kept[index])) {
        kept[index] = ofPhase(result, phase);
      }
    });
  return kept;
}

/**
 * The results of an exam as every reader takes them: the diagnostic results only, in the order
 * received. The result of another phase is kept on the diagnostic result of its model
 * (`phaseResults`), and its runs with it. A result of another phase whose model has no
 * diagnostic result is left out (see phaseOnlyResults): nothing may take it for the reading of
 * the exam.
 */
export function groupPhaseResults(results: ViewerModelResult[]): ViewerModelResult[] {
  const others = results.filter(result => !isDiagnosticResult(result));
  if (!others.length) {
    return results.map(result => ofPhase(result, DIAGNOSTIC_PHASE));
  }
  return results.filter(isDiagnosticResult).map(result => {
    const byPhase = new Map<string, ViewerModelResult>();
    others
      .filter(other => sameModel(other, result))
      .forEach(other => {
        const phase = resultPhase(other);
        const kept = byPhase.get(phase);
        if (!kept || completedTime(other) > completedTime(kept)) {
          byPhase.set(phase, ofPhase(other, phase));
        }
      });
    const diagnostic = ofPhase(result, DIAGNOSTIC_PHASE);
    if (!byPhase.size) {
      return diagnostic;
    }
    const phaseResults = [...byPhase.entries()]
      .sort(([left], [right]) => phaseOrder(left).localeCompare(phaseOrder(right)))
      .map(([, other]) => other);
    return { ...diagnostic, phaseResults };
  });
}

// A run of another phase is its study-service job: never an execution, which is the diagnostic
// run's.
function isSameJobOrRun(left: ViewerModelResult, right: ViewerModelResult): boolean {
  return (
    left.studyInstanceUID === right.studyInstanceUID &&
    left.modelName === right.modelName &&
    resultPhase(left) === resultPhase(right) &&
    (left.studyServiceJobId || right.studyServiceJobId
      ? left.studyServiceJobId === right.studyServiceJobId
      : // Without a job (nothing to open): the same result when completed at the same time.
        left.completedAt === right.completedAt)
  );
}

const runsOf = (result: ViewerModelResult) => (result.runs?.length ? result.runs : [result]);

/**
 * The diagnostic result that holds `opened` as the result, or a run, of one of its other phases;
 * null when `opened` is not such a result.
 */
export function findPhaseOwner(
  opened: ViewerModelResult,
  results: ViewerModelResult[]
): { owner: ViewerModelResult; phaseResult: ViewerModelResult } | null {
  if (isDiagnosticResult(opened)) {
    return null;
  }
  for (const owner of results) {
    const phaseResult = owner.phaseResults?.find(
      other => sameModel(other, opened) && runsOf(other).some(run => isSameJobOrRun(run, opened))
    );
    if (phaseResult) {
      return { owner, phaseResult };
    }
  }
  return null;
}

export interface ResultPhaseTab {
  phase: string;
  // What the tab opens: the result of the phase, or the run of it that is open.
  result: ViewerModelResult;
}

/**
 * One tab per phase of the model of `opened`, the diagnostic one first; empty when the model has
 * one phase only. `diagnostic` is the model's diagnostic result (the one that carries
 * `phaseResults`).
 */
export function resultPhaseTabs(
  opened: ViewerModelResult,
  diagnostic: ViewerModelResult | null
): ResultPhaseTab[] {
  if (!diagnostic?.phaseResults?.length) {
    // A phase without a diagnostic result: its own tab, alone.
    return isDiagnosticResult(opened) ? [] : [{ phase: resultPhase(opened), result: opened }];
  }
  const openedPhase = resultPhase(opened);
  return [diagnostic, ...diagnostic.phaseResults].map(result => {
    const phase = resultPhase(result);
    return { phase, result: phase === openedPhase ? opened : result };
  });
}

const PHASE_LABELS: Record<string, Record<Language, string>> = {
  [DIAGNOSTIC_PHASE]: { en: 'Diagnostic', fr: 'Diagnostic' },
  [POST_PCI_PHASE]: { en: 'Post-PCI', fr: 'Post-ICP' },
};

/** The name of a phase: the plan's own, else the viewer's; null for a phase neither names. */
export function phaseLabel(
  phase: string,
  plan: Pick<PhasePlan, 'label'> | null | undefined,
  language: Language
): string | null {
  return plan?.label[language] ?? PHASE_LABELS[phase]?.[language] ?? null;
}

/** The language of the plan's own words for an interface language: French, English, or none. */
export function planLanguageFor(uiLanguage: string | null | undefined): Language | null {
  const language = (uiLanguage || 'en').toLowerCase();
  return language.startsWith('fr') ? 'fr' : language.startsWith('en') ? 'en' : null;
}

/**
 * The listed results of one model for one procedure phase other than the diagnostic one: the
 * result kept beside the model's diagnostic result, or the one of an exam without a diagnostic
 * result.
 */
export function phaseEntries(
  model: Pick<ViewerModelResult, 'studyInstanceUID' | 'modelName'>,
  phase: string,
  results: ViewerModelResult[],
  phaseOnly: ViewerModelResult[]
): ViewerModelResult[] {
  return [...results.flatMap(result => result.phaseResults ?? []), ...phaseOnly].filter(
    entry =>
      entry.studyInstanceUID === model.studyInstanceUID &&
      entry.modelName.trim() === model.modelName.trim() &&
      resultPhase(entry) === phase
  );
}

const PHASE_LABEL_KEYS: Record<string, string> = {
  [DIAGNOSTIC_PHASE]: 'ViewerPhaseDiagnostic',
  [POST_PCI_PHASE]: 'ViewerPhasePostPci',
};

/**
 * The name of a phase in the language of the interface. The plan names its phase in French and
 * in English only: in another language the viewer's own word is used, so one sentence is never
 * in two languages. `uiLanguage` is i18n.language; unknown reads as English, as the reports do.
 */
export function phaseName(
  phase: string,
  plan: Pick<PhasePlan, 'label'> | null | undefined,
  uiLanguage: string | null | undefined,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  const planLanguage = planLanguageFor(uiLanguage);
  const own = planLanguage ? plan?.label[planLanguage] : null;
  if (own) {
    return own;
  }
  const key = PHASE_LABEL_KEYS[phase];
  return key
    ? t(key, { defaultValue: PHASE_LABELS[phase][planLanguage ?? 'en'] })
    : t('ViewerPhaseOther', { defaultValue: 'Other phase' });
}

/**
 * The listed result of `opened`'s model and phase among the results without a diagnostic one
 * (`phaseOnly`); null for a diagnostic result.
 */
export function findPhaseOnlyEntry(
  opened: ViewerModelResult,
  phaseOnly: ViewerModelResult[]
): ViewerModelResult | null {
  if (isDiagnosticResult(opened)) {
    return null;
  }
  const phase = resultPhase(opened);
  return phaseOnly.find(entry => sameModel(entry, opened) && resultPhase(entry) === phase) ?? null;
}

/**
 * The warning sentence the plan carries, when it is one: study-service may send a code
 * ("model_not_validated_after_stenting"), which is never shown. Null: the viewer's own sentence.
 */
export function planWarningText(
  plan: PhasePlan | null | undefined,
  language: Language
): string | null {
  const warning = plan?.warning;
  // A sentence without its language is taken for English: never shown in a French interface,
  // which then has the viewer's own sentence.
  const sentence =
    typeof warning === 'string'
      ? language === 'en'
        ? warning
        : null
      : (warning?.[language] ?? null);
  return sentence && /\s/.test(sentence) ? sentence : null;
}

export const MISSING_PHASE_REASONS = [
  'acquisition_order_unknown',
  'unreadable_videos',
  'no_video_of_treated_side',
  'no_video',
] as const;

/**
 * Why the exam has no report of another phase, from the plan of its diagnostic result: the phase
 * that was skipped and the reason code. Null when nothing was skipped, or when the phase has a
 * result after all (`shownPhases`).
 */
export function missingPhase(
  plan: PhasePlan | null | undefined,
  shownPhases: readonly string[]
): { phase: string; reason: string | null } | null {
  // No diagnostic report at all: said even when the plan does not tell why.
  const noDiagnostic = shownPhases.includes(DIAGNOSTIC_PHASE)
    ? null
    : { phase: DIAGNOSTIC_PHASE, reason: null };
  if (!plan) {
    return noDiagnostic;
  }
  const skipped = plan.otherPhases.find(
    other => other.planned === false && !shownPhases.includes(other.phase)
  );
  if (skipped) {
    return { phase: skipped.phase, reason: skipped.reason };
  }
  // The exam ran as without phases: no phase was planned, the post-PCI one included.
  if (plan.planned === false && plan.reason && !shownPhases.includes(POST_PCI_PHASE)) {
    return { phase: POST_PCI_PHASE, reason: plan.reason };
  }
  return noDiagnostic;
}

// One line of the AI menu under a model that has a result for several phases.
export interface MenuPhaseLine {
  phase: string;
  label: { fr: string | null; en: string | null };
  completedAt: string | null;
  // Only on the line of a provisional result.
  provisional?: true;
}

/**
 * The lines of the AI menu for a model's result, the diagnostic one first, as text (the rows of
 * the menu compare plain values); null when the model has one phase, whose row is as before.
 */
export function menuPhaseLines(latest: ViewerModelResult | null): string | null {
  if (!latest?.phaseResults?.length) {
    return null;
  }
  const lines: MenuPhaseLine[] = [latest, ...latest.phaseResults].map(result => ({
    phase: resultPhase(result),
    label: result.phasePlan?.label ?? { fr: null, en: null },
    completedAt: result.completedAt,
    ...(isProvisional(result) ? { provisional: true as const } : {}),
  }));
  return JSON.stringify(lines);
}
