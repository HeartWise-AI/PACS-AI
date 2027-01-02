import { formatViewerDay } from '@pacs-ai/extension-core/src/utils/viewerDate';

interface OverlayItem {
  id?: string;
  [key: string]: unknown;
}

/**
 * OHIF's overlay items with the study date in the language of the viewer: OHIF's own formatter
 * writes the months in English in every language.
 */
export function withViewerStudyDate(items: OverlayItem[] = []): OverlayItem[] {
  return items.map(item =>
    item.id === 'StudyDate'
      ? {
          ...item,
          contentF: ({ referenceInstance }: { referenceInstance: { StudyDate?: string } }) =>
            formatViewerDay(referenceInstance.StudyDate),
        }
      : item
  );
}
