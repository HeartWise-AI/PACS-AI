import { studyRunRank } from '@pacs-ai/extension-core/src/runStatus';
import type { StudyProcessingSummary } from '@pacs-ai/extension-core/src/studyProcessing/types';
import type { WorklistProcessingSortMetadata, WorklistSortKey } from './sortStudies';

export type ProcessingSortMetadata = ReadonlyMap<string, WorklistProcessingSortMetadata | null>;

/** The columns filled by processing summaries, which are loaded apart from the list. */
export function isProcessingSort(key: WorklistSortKey): boolean {
  return key === 'processingStatus' || key === 'processingUpdated';
}

/**
 * What a processing column sorts by, per study; null for the other columns.
 * Status sorts by the rank of the status shown in the row. `previous` is
 * returned when nothing the sort reads has changed, so a status event that does
 * not move a row does not sort (and render) the list again.
 */
export function processingSortMetadata(
  key: WorklistSortKey,
  studyInstanceUIDs: string[],
  getSummaries: (studyInstanceUIDs: string[]) => Array<StudyProcessingSummary | undefined>,
  previous: ProcessingSortMetadata | null
): ProcessingSortMetadata | null {
  if (!isProcessingSort(key)) {
    return null;
  }
  const summaries = getSummaries(studyInstanceUIDs);
  const next = new Map<string, WorklistProcessingSortMetadata | null>(
    studyInstanceUIDs.map((uid, index) => {
      const summary = summaries[index];
      if (!summary) {
        return [uid, null];
      }
      return [
        uid,
        key === 'processingStatus'
          ? { statusRank: studyRunRank(summary) }
          : { updatedAt: summary.updatedAt },
      ];
    })
  );
  const unchanged =
    previous?.size === next.size &&
    [...next].every(([uid, value]) => {
      const before = previous.get(uid);
      return (
        before !== undefined &&
        before?.statusRank === value?.statusRank &&
        before?.updatedAt === value?.updatedAt
      );
    });
  return unchanged ? previous : next;
}
