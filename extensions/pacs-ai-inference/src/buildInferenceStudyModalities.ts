// Keep modality keys: both AIModelButton implementations use them to filter models.
// Append exams sharing a modality instead of replacing the previous exam.
// `studies` lists each group's exams as soon as the study list knows them,
// before their images (display sets) load, so the AI menu can show them early.
export interface InferenceStudySummary {
  studyInstanceUID: string;
  date?: string;
  description?: string;
  // Only on the PACS: its images are not in the local store (retrieved on demand).
  onPacs?: boolean;
}

export function buildInferenceStudyModalities(studies: any[]) {
  return studies.reduce(
    (groups, study) => {
      const { modalities, displaySets, studyInstanceUid, date, description, onPacs } = study;
      if (!modalities || !studyInstanceUid) return groups;
      const group = groups[modalities] || { modality: modalities, displaySets: [], studies: [] };
      const known = group.studies.some(item => item.studyInstanceUID === studyInstanceUid);
      groups[modalities] = {
        ...group,
        studies: known
          ? group.studies
          : [
              ...group.studies,
              {
                studyInstanceUID: studyInstanceUid,
                date,
                description,
                ...(onPacs ? { onPacs: true } : {}),
              },
            ],
        displaySets: [
          ...group.displaySets,
          ...(displaySets || []).map(displaySet => ({
            ...displaySet,
            StudyInstanceUID: studyInstanceUid,
            studyDate: date,
            studyDescription: description,
          })),
        ],
      };
      return groups;
    },
    {} as Record<
      string,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- OHIF display sets, as before
      { modality: string; displaySets: any[]; studies: InferenceStudySummary[] }
    >
  );
}

/** Every exam in the groups, in group order, without duplicates. */
export function inferenceStudyUIDs(
  groups: Record<
    string,
    { studies?: InferenceStudySummary[]; displaySets?: Array<{ StudyInstanceUID?: string }> }
  >
): string[] {
  const uids: string[] = [];
  for (const group of Object.values(groups || {})) {
    for (const uid of [
      ...(group.studies || []).map(study => study.studyInstanceUID),
      ...(group.displaySets || []).map(displaySet => displaySet?.StudyInstanceUID),
    ]) {
      if (uid && !uids.includes(uid)) {
        uids.push(uid);
      }
    }
  }
  return uids;
}

interface BrowserTab {
  name: string;
  studies?: Array<{ studyInstanceUid: string; [key: string]: unknown }>;
}

interface PacsStudyItem {
  studyInstanceUid: string;
  date?: string;
  description?: string;
  modalities?: string;
}

/**
 * The exams the AI menu offers: every study of the patient listed in the
 * study browser (primary first), shown in a viewport or not, then the exams
 * that are only on the PACS (flagged onPacs, no display sets).
 */
export function inferenceStudiesForMenu(
  tabs: readonly BrowserTab[],
  activeTabName: string,
  pacsStudies: readonly PacsStudyItem[] = []
): any[] {
  const tabData =
    tabs.find(tab => tab.name === 'all') || tabs.find(tab => tab.name === activeTabName);
  const primaryStudies = tabs.find(tab => tab.name === 'primary')?.studies || [];
  const primaryUIDs = new Set(primaryStudies.map(study => study.studyInstanceUid));
  const otherStudies = (tabData?.studies || []).filter(
    study => !primaryUIDs.has(study.studyInstanceUid)
  );
  const localUIDs = new Set(
    [...primaryStudies, ...otherStudies].map(study => study.studyInstanceUid)
  );
  return [
    ...primaryStudies,
    ...otherStudies,
    ...pacsStudies
      .filter(study => !localUIDs.has(study.studyInstanceUid))
      .map(study => ({ ...study, displaySets: [], onPacs: true })),
  ];
}
