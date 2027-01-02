import type { WorklistSort } from './sortStudies';

export const WORKLIST_VIEW_PREFERENCES_STORAGE_KEY = 'pacs-ai.worklist.view-preferences.v1';

export const WORKLIST_COLUMN_KEYS = [
  'patientName',
  'patientId',
  'studyDate',
  'studyDescription',
  'modalitiesInStudy',
  'accessionNumber',
  'numberOfStudyRelatedSeries',
  'processingStatus',
  'processingUpdated',
] as const;

export type WorklistColumnKey = (typeof WORKLIST_COLUMN_KEYS)[number];
export type WorklistItemsPerPage = 10 | 25 | 50;

export interface WorklistViewPreferences {
  expandedStudyInstanceUID: string | null;
  itemsPerPage: WorklistItemsPerPage;
  /**
   * The user hid the main results (studyListV2). Not a column key: a viewer that does not know
   * a key drops all preferences.
   */
  mainResultHidden?: boolean;
  showMyUploads: boolean;
  sort: WorklistSort;
  visibleColumns: readonly WorklistColumnKey[];
}

export const DEFAULT_WORKLIST_VIEW_PREFERENCES: WorklistViewPreferences = {
  expandedStudyInstanceUID: null,
  itemsPerPage: 10,
  showMyUploads: false,
  sort: { key: 'studyDate', direction: 'desc' },
  visibleColumns: [...WORKLIST_COLUMN_KEYS],
};

interface StoredWorklistViewPreferences {
  version: 1;
  authenticatedIdentity: string;
  preferences: WorklistViewPreferences;
}

type SessionStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function getSessionStorage(storage?: SessionStorage): SessionStorage | null {
  if (storage) {
    return storage;
  }
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const isColumnKey = (value: unknown): value is WorklistColumnKey =>
  typeof value === 'string' && WORKLIST_COLUMN_KEYS.includes(value as WorklistColumnKey);

const isItemsPerPage = (value: unknown): value is WorklistItemsPerPage =>
  value === 10 || value === 25 || value === 50;

function isPreferences(value: unknown): value is WorklistViewPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const preferences = value as Partial<WorklistViewPreferences>;
  const visibleColumns = preferences.visibleColumns;
  return (
    (preferences.expandedStudyInstanceUID === null ||
      typeof preferences.expandedStudyInstanceUID === 'string') &&
    isItemsPerPage(preferences.itemsPerPage) &&
    typeof preferences.showMyUploads === 'boolean' &&
    Boolean(preferences.sort) &&
    typeof preferences.sort?.key === 'string' &&
    WORKLIST_COLUMN_KEYS.includes(preferences.sort.key as WorklistColumnKey) &&
    (preferences.sort?.direction === 'asc' || preferences.sort?.direction === 'desc') &&
    Array.isArray(visibleColumns) &&
    visibleColumns.length > 0 &&
    visibleColumns.every(isColumnKey) &&
    new Set(visibleColumns).size === visibleColumns.length &&
    visibleColumns.includes('patientName')
  );
}

function parseStoredPreferences(value: string): StoredWorklistViewPreferences | null {
  try {
    const parsed = JSON.parse(value) as Partial<StoredWorklistViewPreferences>;
    if (
      parsed.version !== 1 ||
      typeof parsed.authenticatedIdentity !== 'string' ||
      !parsed.authenticatedIdentity ||
      !isPreferences(parsed.preferences)
    ) {
      return null;
    }
    return parsed as StoredWorklistViewPreferences;
  } catch {
    return null;
  }
}

export function saveWorklistViewPreferences(
  authenticatedIdentity: string,
  preferences: WorklistViewPreferences,
  storage?: SessionStorage
): void {
  const sessionStorage = getSessionStorage(storage);
  if (!sessionStorage || !authenticatedIdentity || !isPreferences(preferences)) {
    return;
  }
  try {
    sessionStorage.setItem(
      WORKLIST_VIEW_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ version: 1, authenticatedIdentity, preferences })
    );
  } catch {
    // Worklist remains usable when browser storage is blocked or full.
  }
}

export function loadWorklistViewPreferences(
  authenticatedIdentity: string,
  storage?: SessionStorage
): WorklistViewPreferences | null {
  const sessionStorage = getSessionStorage(storage);
  if (!sessionStorage || !authenticatedIdentity) {
    return null;
  }
  try {
    const raw = sessionStorage.getItem(WORKLIST_VIEW_PREFERENCES_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const stored = parseStoredPreferences(raw);
    if (!stored || stored.authenticatedIdentity !== authenticatedIdentity) {
      sessionStorage.removeItem(WORKLIST_VIEW_PREFERENCES_STORAGE_KEY);
      return null;
    }
    const { mainResultHidden, ...preferences } = stored.preferences;
    return {
      ...preferences,
      ...(mainResultHidden === true ? { mainResultHidden } : {}),
      visibleColumns: [...stored.preferences.visibleColumns],
    };
  } catch {
    return null;
  }
}

export function toggleWorklistColumn(
  visibleColumns: readonly WorklistColumnKey[],
  column: WorklistColumnKey
): WorklistColumnKey[] {
  if (column === 'patientName') {
    return [...visibleColumns];
  }
  if (visibleColumns.includes(column)) {
    return visibleColumns.filter(visibleColumn => visibleColumn !== column);
  }
  return WORKLIST_COLUMN_KEYS.filter(
    availableColumn => visibleColumns.includes(availableColumn) || availableColumn === column
  );
}
