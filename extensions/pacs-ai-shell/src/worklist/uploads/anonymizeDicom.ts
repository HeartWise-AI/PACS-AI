import dcmjs from 'dcmjs';
import { randomUid } from './imageToDicom';

/**
 * De-identifies a DICOM file in the browser before it is uploaded, in the spirit
 * of the DICOM PS3.15 Basic Application Level Confidentiality Profile:
 *
 * - the patient becomes "ANONYMOUS^UPLOAD" with a random ID (one per original
 *   patient in the batch, so a patient's studies stay together);
 * - every person name (PN) is emptied, at every level of the file;
 * - identifying attributes (IDs, accession number, birth date, addresses,
 *   institution, physicians, device serials, free-text comments…) are removed;
 * - private tags are removed;
 * - every instance UID (study, series, SOP, frame of reference and their
 *   references) is replaced by a new random 2.25 UID, the same old UID always
 *   mapping to the same new one within a batch, so the study's files still
 *   belong together;
 * - PatientIdentityRemoved = YES and the method are recorded.
 *
 * Kept for the models: modality, dates and times, age, sex, size, weight,
 * acquisition parameters and pixel data. Text burned into the pixels (frequent on
 * ultrasound and angiography) is NOT removed.
 */

type Element = { vr: string; Value?: unknown[]; InlineBinary?: string; BulkDataURI?: string };
type Dict = Record<string, Element>;

/** Attributes removed outright (tag → keyword, keyword only for reading). */
export const REMOVED_TAGS: Record<string, string> = {
  '00080050': 'AccessionNumber',
  '00080051': 'IssuerOfAccessionNumberSequence',
  '00080080': 'InstitutionName',
  '00080081': 'InstitutionAddress',
  '00080082': 'InstitutionCodeSequence',
  '00080092': 'ReferringPhysicianAddress',
  '00080094': 'ReferringPhysicianTelephoneNumbers',
  '00080096': 'ReferringPhysicianIdentificationSequence',
  '00081010': 'StationName',
  '00081040': 'InstitutionalDepartmentName',
  '00081048': 'PhysiciansOfRecord',
  '00081049': 'PhysiciansOfRecordIdentificationSequence',
  '00081050': 'PerformingPhysicianName',
  '00081052': 'PerformingPhysicianIdentificationSequence',
  '00081060': 'NameOfPhysiciansReadingStudy',
  '00081062': 'PhysiciansReadingStudyIdentificationSequence',
  '00081070': 'OperatorsName',
  '00081072': 'OperatorIdentificationSequence',
  '00081080': 'AdmittingDiagnosesDescription',
  '00081084': 'AdmittingDiagnosesCodeSequence',
  '00081120': 'ReferencedPatientSequence',
  '00082111': 'DerivationDescription',
  '00100021': 'IssuerOfPatientID',
  '00100024': 'IssuerOfPatientIDQualifiersSequence',
  '00100030': 'PatientBirthDate',
  '00100032': 'PatientBirthTime',
  '00100050': 'PatientInsurancePlanCodeSequence',
  '00100101': 'PatientPrimaryLanguageCodeSequence',
  '00101000': 'OtherPatientIDs',
  '00101001': 'OtherPatientNames',
  '00101002': 'OtherPatientIDsSequence',
  '00101005': 'PatientBirthName',
  '00101040': 'PatientAddress',
  '00101050': 'InsurancePlanIdentification',
  '00101060': 'PatientMotherBirthName',
  '00101080': 'MilitaryRank',
  '00101081': 'BranchOfService',
  '00101090': 'MedicalRecordLocator',
  '00102000': 'MedicalAlerts',
  '00102110': 'Allergies',
  '00102150': 'CountryOfResidence',
  '00102152': 'RegionOfResidence',
  '00102154': 'PatientTelephoneNumbers',
  '00102155': 'PatientTelecomInformation',
  '00102160': 'EthnicGroup',
  '00102180': 'Occupation',
  '001021B0': 'AdditionalPatientHistory',
  '001021F0': 'PatientReligiousPreference',
  '00104000': 'PatientComments',
  '00181000': 'DeviceSerialNumber',
  '00181002': 'DeviceUID',
  '00181004': 'PlateID',
  '00181005': 'GeneratorID',
  '00181007': 'CassetteID',
  '00181008': 'GantryID',
  '00181030': 'ProtocolName',
  '00181400': 'AcquisitionDeviceProcessingDescription',
  '00184000': 'AcquisitionComments',
  '0018700A': 'DetectorID',
  '00200010': 'StudyID',
  '00204000': 'ImageComments',
  '00321032': 'RequestingPhysician',
  '00321033': 'RequestingService',
  '00321060': 'RequestedProcedureDescription',
  '00324000': 'StudyComments',
  '00380010': 'AdmissionID',
  '00380300': 'CurrentPatientLocation',
  '00380400': 'PatientInstitutionResidence',
  '00380500': 'PatientState',
  '00384000': 'VisitComments',
  '00400001': 'ScheduledStationAETitle',
  '00400006': 'ScheduledPerformingPhysicianName',
  '00400010': 'ScheduledStationName',
  '00400011': 'ScheduledProcedureStepLocation',
  '00400241': 'PerformedStationAETitle',
  '00400242': 'PerformedStationName',
  '00400243': 'PerformedLocation',
  '00400253': 'PerformedProcedureStepID',
  '00400254': 'PerformedProcedureStepDescription',
  '00400275': 'RequestAttributesSequence',
  '00400280': 'CommentsOnThePerformedProcedureStep',
  '00401001': 'RequestedProcedureID',
  '00401002': 'ReasonForTheRequestedProcedure',
  '00401400': 'RequestedProcedureComments',
  '00402001': 'ReasonForTheImagingServiceRequest',
  '00402008': 'OrderEnteredBy',
  '00402009': 'OrderEntererLocation',
  '00402010': 'OrderCallbackPhoneNumber',
  '00402016': 'PlacerOrderNumberImagingServiceRequest',
  '00402017': 'FillerOrderNumberImagingServiceRequest',
  '00402400': 'ImagingServiceRequestComments',
  '0040A027': 'VerifyingOrganization',
  '0040A073': 'VerifyingObserverSequence',
  '0040A078': 'AuthorObserverSequence',
  '0040A07A': 'ParticipantSequence',
  '0040A07C': 'CustodialOrganizationSequence',
  '00880140': 'StorageMediaFileSetUID',
  '00880200': 'IconImageSequence',
  '40084000': 'ResultsComments',
  FFFAFFFA: 'DigitalSignaturesSequence',
  FFFCFFFC: 'DataSetTrailingPadding',
};

const MODALITY = '00080060';
const PATIENT_NAME = '00100010';
const STUDY_INSTANCE_UID = '0020000D';
const PATIENT_ID = '00100020';
const PATIENT_IDENTITY_REMOVED = '00120062';
const DEIDENTIFICATION_METHOD = '00120063';
const STANDARD_UID_ROOT = '1.2.840.10008.';
// Overlays may hold burned-in text drawn by the modality.
const isOverlay = (tag: string) => /^60[0-9A-F]{2}/.test(tag);
const isPrivate = (tag: string) => parseInt(tag.slice(0, 4), 16) % 2 === 1;

/** Old → new values shared by the files of one upload batch. */
export interface AnonymizationSession {
  uids: Map<string, string>;
  patientIds: Map<string, string>;
}

export function newAnonymizationSession(): AnonymizationSession {
  return { uids: new Map(), patientIds: new Map() };
}

function newUid(session: AnonymizationSession, uid: string): string {
  const old = uid.replace(/\0/g, '').trim();
  if (!old || old.startsWith(STANDARD_UID_ROOT)) {
    return old; // SOP classes, transfer syntaxes, coding schemes: not instances
  }
  let mapped = session.uids.get(old);
  if (!mapped) {
    mapped = randomUid();
    session.uids.set(old, mapped);
  }
  return mapped;
}

function newPatientId(session: AnonymizationSession, patientId: string): string {
  const key = patientId.trim();
  let mapped = session.patientIds.get(key);
  if (!mapped) {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(6));
    mapped = `UPLOAD-${Array.from(bytes, b => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()}`;
    session.patientIds.set(key, mapped);
  }
  return mapped;
}

function cleanDict(dict: Dict, session: AnonymizationSession): void {
  for (const tag of Object.keys(dict)) {
    const upper = tag.toUpperCase();
    const element = dict[tag];
    if (isPrivate(upper) || upper in REMOVED_TAGS || (isOverlay(upper) && upper.endsWith('3000'))) {
      delete dict[tag];
      continue;
    }
    if (element.vr === 'PN' && upper !== PATIENT_NAME) {
      element.Value = [];
      continue;
    }
    if (element.vr === 'UI' && Array.isArray(element.Value)) {
      element.Value = element.Value.map(value =>
        typeof value === 'string' ? newUid(session, value) : value
      );
      continue;
    }
    if (element.vr === 'SQ' && Array.isArray(element.Value)) {
      for (const item of element.Value) {
        if (item && typeof item === 'object') {
          cleanDict(item as Dict, session);
        }
      }
    }
  }
}

/**
 * The de-identified copy of a DICOM Part 10 file. Throws when the file cannot be
 * read; the caller then does not upload it.
 */
export function anonymizeDicom(
  buffer: ArrayBuffer,
  session: AnonymizationSession,
  options: { modality?: string; studyInstanceUID?: string; patientID?: string } = {}
): ArrayBuffer {
  const dicomDict = dcmjs.data.DicomMessage.readFile(buffer, { ignoreErrors: true });
  const dict = dicomDict.dict as Dict;
  const meta = dicomDict.meta as Dict;
  if (options.modality) {
    dict[MODALITY] = { vr: 'CS', Value: [options.modality] };
  }
  // Re-uploading into an existing upload: the file joins that study, and any
  // reference to its original study UID follows.
  const target = options.studyInstanceUID?.trim();
  if (target) {
    const original = String(dict[STUDY_INSTANCE_UID]?.Value?.[0] ?? '')
      .replace(/\0/g, '')
      .trim();
    if (original) {
      session.uids.set(original, target);
    }
  }

  const originalPatientId = String(dict[PATIENT_ID]?.Value?.[0] ?? '');
  cleanDict(dict, session);
  dict[PATIENT_NAME] = { vr: 'PN', Value: [{ Alphabetic: 'ANONYMOUS^UPLOAD' }] };
  const forcedPatientId = options.patientID?.trim();
  dict[PATIENT_ID] = {
    vr: 'LO',
    Value: [forcedPatientId || newPatientId(session, originalPatientId)],
  };
  if (target) {
    dict[STUDY_INSTANCE_UID] = { vr: 'UI', Value: [target] };
  }
  dict[PATIENT_IDENTITY_REMOVED] = { vr: 'CS', Value: ['YES'] };
  dict[DEIDENTIFICATION_METHOD] = {
    vr: 'LO',
    Value: ['PACS-AI upload: basic profile, new UIDs, private tags removed'],
  };

  // The file meta repeats the SOP instance UID.
  const sopInstance = meta['00020003'];
  if (sopInstance?.Value?.[0]) {
    sopInstance.Value = [newUid(session, String(sopInstance.Value[0]))];
  }
  delete meta['00020016']; // SourceApplicationEntityTitle
  return dicomDict.write();
}

/**
 * The file with its exam type (Modality) replaced and nothing else changed,
 * for a type the user chose when uploading without anonymization. Throws when
 * the file cannot be read.
 */
export function withDicomModality(buffer: ArrayBuffer, modality: string): ArrayBuffer {
  const dicomDict = dcmjs.data.DicomMessage.readFile(buffer, { ignoreErrors: true });
  (dicomDict.dict as Dict)[MODALITY] = { vr: 'CS', Value: [modality] };
  return dicomDict.write();
}
