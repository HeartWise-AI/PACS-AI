// The procedure phase of a result. Kept apart so that the run identity (viewerResultsModel) and
// the phase grouping (procedurePhases) read it the same way.
import type { ViewerModelResult } from './types';

export const DIAGNOSTIC_PHASE = 'diagnostic';
export const POST_PCI_PHASE = 'post_pci';

type Phased = Pick<ViewerModelResult, 'runPhase' | 'phasePlan'>;

/**
 * The phase a result names itself, null when it names none. A result that names another phase
 * anywhere (its run or its plan) is of that phase: nothing that says "post-PCI" is ever read as
 * diagnostic.
 */
export function statedPhase(result: Phased): string | null {
  const stated = [result.runPhase?.trim(), result.phasePlan?.phase?.trim()].filter(
    (phase): phase is string => !!phase
  );
  return stated.find(phase => phase !== DIAGNOSTIC_PHASE) ?? stated[0] ?? null;
}

/** The phase of a result: the diagnostic one when it names none (every result of before). */
export function resultPhase(result: Phased): string {
  return statedPhase(result) ?? DIAGNOSTIC_PHASE;
}

export function isDiagnosticResult(result: Phased): boolean {
  return resultPhase(result) === DIAGNOSTIC_PHASE;
}

/** The phase a raw latest-results entry names, as statedPhase reads a mapped one. */
export function rawStatedPhase(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { runPhase, phasePlan } = value as { runPhase?: unknown; phasePlan?: unknown };
  const planPhase =
    typeof phasePlan === 'object' && phasePlan !== null
      ? (phasePlan as { phase?: unknown }).phase
      : null;
  const stated = [runPhase, planPhase]
    .map(phase => (typeof phase === 'string' ? phase.trim() : ''))
    .filter(Boolean);
  return stated.find(phase => phase !== DIAGNOSTIC_PHASE) ?? stated[0] ?? null;
}
