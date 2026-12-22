type DatedStudy = {
  studyDate?: string | null;
  studyTime?: string | null;
  patientName?: string | null;
};

export type WorklistSortKey =
  | 'patientName'
  | 'patientId'
  | 'studyDate'
  | 'studyDescription'
  | 'modalitiesInStudy'
  | 'accessionNumber'
  | 'numberOfStudyRelatedSeries'
  | 'processingStatus'
  | 'processingUpdated';

export interface WorklistSort {
  key: WorklistSortKey;
  direction: 'asc' | 'desc';
}

export interface WorklistProcessingSortMetadata {
  // Rank of the status shown in the row (studyRunRank).
  statusRank?: number | null;
  updatedAt?: string | null;
}

type WorklistStudy = DatedStudy & {
  patientId?: string | null;
  studyDescription?: string | null;
  modalitiesInStudy?: string | null;
  accessionNumber?: string | null;
  numberOfStudyRelatedSeries?: number | string | null;
};

const when = (study: DatedStudy): string =>
  `${String(study.studyDate ?? '').trim()}${String(study.studyTime ?? '').trim()}`;

/**
 * Work-list order: most recent study first, by study date then time (DICOM
 * YYYYMMDD and HHMMSS sort as text); studies without a date go last. Ties
 * keep patient-name order so the list is stable.
 */
export function sortStudiesNewestFirst<T extends DatedStudy>(studies: T[] = []): T[] {
  return [...studies].sort((a, b) => {
    const byWhen = when(b).localeCompare(when(a));
    if (byWhen !== 0) {
      return byWhen;
    }
    return String(a.patientName ?? '').localeCompare(String(b.patientName ?? ''));
  });
}

const descendingByDefault = new Set<WorklistSortKey>([
  'studyDate',
  'numberOfStudyRelatedSeries',
  'processingUpdated',
]);

const worklistTextCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

export function nextWorklistSort(current: WorklistSort, key: WorklistSortKey): WorklistSort {
  if (current.key === key) {
    return { key, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { key, direction: descendingByDefault.has(key) ? 'desc' : 'asc' };
}

function sortableValue<T extends WorklistStudy>(
  study: T,
  key: WorklistSortKey,
  getProcessingMetadata?: (study: T) => WorklistProcessingSortMetadata | null | undefined
): string | number | null {
  if (key === 'studyDate') {
    const value = when(study);
    return value || null;
  }
  if (key === 'processingStatus') {
    return getProcessingMetadata?.(study)?.statusRank ?? null;
  }
  if (key === 'processingUpdated') {
    return getProcessingMetadata?.(study)?.updatedAt?.trim() || null;
  }
  const value = study[key];
  if (value === null || value === undefined || String(value).trim() === '') {
    return null;
  }
  return key === 'numberOfStudyRelatedSeries' ? Number(value) : String(value).trim();
}

export function sortWorklistStudies<T extends WorklistStudy>(
  studies: T[] = [],
  sort: WorklistSort,
  getProcessingMetadata?: (study: T) => WorklistProcessingSortMetadata | null | undefined
): T[] {
  return [...studies].sort((a, b) => {
    const left = sortableValue(a, sort.key, getProcessingMetadata);
    const right = sortableValue(b, sort.key, getProcessingMetadata);

    if (left === null || right === null) {
      if (left === right) {
        return when(b).localeCompare(when(a));
      }
      return left === null ? 1 : -1;
    }

    const comparison =
      typeof left === 'number' && typeof right === 'number'
        ? left - right
        : worklistTextCollator.compare(String(left), String(right));
    if (comparison !== 0) {
      return sort.direction === 'asc' ? comparison : -comparison;
    }
    return when(b).localeCompare(when(a));
  });
}
