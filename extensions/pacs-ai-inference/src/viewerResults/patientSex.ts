import Api from '@pacs-ai/extension-core/src/pacsAPIAxios';
import { STUDY_NOTIFICATION_QIDO_PATH } from '@pacs-ai/extension-core/src/inferenceProcessing/studyNotificationMetadataRepository';

// DICOM PatientSex of a study from the loaded display sets ('M' / 'F'), for the sex-specific
// cut-offs of the structured echo report; null when unknown or not loaded.
interface DisplaySetLike {
  StudyInstanceUID?: string;
  instance?: { PatientSex?: unknown; StudyInstanceUID?: string } | null;
  instances?: ({ PatientSex?: unknown; StudyInstanceUID?: string } | null | undefined)[];
}

function knownSex(value: unknown): 'M' | 'F' | null {
  const sex = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return sex === 'M' || sex === 'F' ? sex : null;
}

export function patientSexFromDisplaySets(
  displaySets: readonly unknown[],
  studyInstanceUID: string
): string | null {
  for (const raw of displaySets) {
    const displaySet = raw as DisplaySetLike | null;
    if (!displaySet || displaySet.StudyInstanceUID !== studyInstanceUID) {
      continue;
    }
    const candidates = [displaySet.instance, ...(displaySet.instances ?? [])];
    for (const instance of candidates) {
      const sex = knownSex(instance?.PatientSex);
      if (sex) {
        return sex;
      }
    }
  }
  return null;
}

const TAG_STUDY_INSTANCE_UID = '0020000D';
const TAG_PATIENT_SEX = '00100040';

type HTTPGet = (
  url: string,
  config: { headers: Record<string, string>; params: Record<string, string>; timeout: number }
) => Promise<{ data?: unknown }>;

/**
 * The same for a study that is not open, from the local PACS that the viewer opens. Null when it
 * cannot be read: the report then says that no sex-specific limit was applied.
 */
export async function loadStudyPatientSex(
  studyInstanceUID: string,
  get: HTTPGet = (url, config) => Api().get(url, config)
): Promise<string | null> {
  try {
    const { data } = await get(STUDY_NOTIFICATION_QIDO_PATH, {
      headers: { Accept: 'application/dicom+json' },
      params: { StudyInstanceUID: studyInstanceUID, limit: '2', includefield: TAG_PATIENT_SEX },
      timeout: 10_000,
    });
    // A server that ignores the filter would answer with other studies.
    const study = (Array.isArray(data) ? data : []).find(
      candidate => candidate?.[TAG_STUDY_INSTANCE_UID]?.Value?.[0] === studyInstanceUID
    );
    return knownSex(study?.[TAG_PATIENT_SEX]?.Value?.[0]);
  } catch (error: unknown) {
    return null;
  }
}
