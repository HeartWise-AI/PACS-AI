import { procedurePhasesEnabled } from '@pacs-ai/extension-core/src/procedurePhases/flag';
import { DIAGNOSTIC_PHASE } from '../viewerResults/resultPhase';
import type { ViewerModelResult } from '../viewerResults/types';

/**
 * What a run needs to be started again as it was, when the user chose its series and declared
 * its procedure phase; null for every other run (those are rerun on the whole exam).
 */
export function declaredRunOf(
  result: ViewerModelResult | null | undefined
): { seriesInstanceUIDs: string[]; runPhase: string } | null {
  const series = result?.dispatchSeriesInstanceUIDs;
  if (!procedurePhasesEnabled() || !result?.phasePlan?.declared || !series?.length) {
    return null;
  }
  return {
    seriesInstanceUIDs: [...series],
    runPhase: result.runPhase?.trim() || result.phasePlan.phase?.trim() || DIAGNOSTIC_PHASE,
  };
}
