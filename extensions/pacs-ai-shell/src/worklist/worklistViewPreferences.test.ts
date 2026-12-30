import {
  DEFAULT_WORKLIST_VIEW_PREFERENCES,
  loadWorklistViewPreferences,
  saveWorklistViewPreferences,
  toggleWorklistColumn,
  WORKLIST_VIEW_PREFERENCES_STORAGE_KEY,
} from './worklistViewPreferences';

describe('worklist view preferences', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('restores display state for the same authenticated identity', () => {
    const preferences = {
      ...DEFAULT_WORKLIST_VIEW_PREFERENCES,
      expandedStudyInstanceUID: 'study-a',
      itemsPerPage: 25 as const,
      sort: { key: 'patientName' as const, direction: 'asc' as const },
      visibleColumns: ['patientName', 'studyDate', 'processingStatus'] as const,
    };

    saveWorklistViewPreferences('tenant-a:user-a', preferences);

    expect(loadWorklistViewPreferences('tenant-a:user-a')).toEqual(preferences);
  });

  it('does not expose preferences across authenticated identities', () => {
    saveWorklistViewPreferences('tenant-a:user-a', DEFAULT_WORKLIST_VIEW_PREFERENCES);

    expect(loadWorklistViewPreferences('tenant-b:user-b')).toBeNull();
    expect(sessionStorage.getItem(WORKLIST_VIEW_PREFERENCES_STORAGE_KEY)).toBeNull();
  });

  it('keeps the hidden main results beside the columns, and nothing else in their place', () => {
    const preferences = { ...DEFAULT_WORKLIST_VIEW_PREFERENCES, mainResultHidden: true };
    saveWorklistViewPreferences('tenant-a:user-a', preferences);
    expect(loadWorklistViewPreferences('tenant-a:user-a')).toEqual(preferences);

    saveWorklistViewPreferences('tenant-a:user-a', {
      ...preferences,
      mainResultHidden: 'yes' as unknown as boolean,
    });
    expect(loadWorklistViewPreferences('tenant-a:user-a')).toEqual(
      DEFAULT_WORKLIST_VIEW_PREFERENCES
    );
  });

  it('rejects malformed preferences', () => {
    sessionStorage.setItem(
      WORKLIST_VIEW_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        authenticatedIdentity: 'tenant-a:user-a',
        preferences: {
          ...DEFAULT_WORKLIST_VIEW_PREFERENCES,
          itemsPerPage: 500,
        },
      })
    );

    expect(loadWorklistViewPreferences('tenant-a:user-a')).toBeNull();
    expect(sessionStorage.getItem(WORKLIST_VIEW_PREFERENCES_STORAGE_KEY)).toBeNull();
  });

  it('keeps the patient column visible while toggling optional columns', () => {
    expect(toggleWorklistColumn(['patientName', 'studyDate'], 'patientName')).toEqual([
      'patientName',
      'studyDate',
    ]);
    expect(toggleWorklistColumn(['patientName', 'studyDate'], 'studyDate')).toEqual([
      'patientName',
    ]);
    expect(toggleWorklistColumn(['patientName'], 'studyDate')).toEqual([
      'patientName',
      'studyDate',
    ]);
  });
});
