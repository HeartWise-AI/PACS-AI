// Test helpers for the "fetching the exam from the PACS failed" message.
// Invented values only.
import english from '@pacs-ai/extension-core/src/locales/en-US/Common.json';
import french from '@pacs-ai/extension-core/src/locales/fr/Common.json';
import type { PacsRetrieveFailure } from './pacsRetrieveFailure';

export const TEST_STUDY_UID = '1.2.826.0.1.3680043.8.498.999900010001';
export const TEST_PATIENT_NUMBER = '9990001';
export const TEST_AET = 'TESTPACS9990001';
export const TEST_JOB_ID = '0f6c2b1e-9990-4001-8a11-999900010001';

/** A retrieval job as /v1/orthanc/jobs returns it when the PACS refuses the transfer. */
export function refusedJob(id = TEST_JOB_ID) {
  return {
    id,
    progress: 0,
    state: 'Failure',
    errorCode: 9,
    errorDescription: 'Error in the network protocol',
    errorDetails: `C-MOVE SCU to AET "${TEST_AET}" has failed with DIMSE status 0xC000 (unable to process - resource not found ?)`,
    content: {
      Description: `Retrieve study ${TEST_STUDY_UID} of patient ${TEST_PATIENT_NUMBER}`,
      Query: [{ StudyInstanceUID: TEST_STUDY_UID, PatientID: TEST_PATIENT_NUMBER }],
    },
  };
}

/** The same when the PACS node refuses the connection itself. */
export function unreachableJob(id = TEST_JOB_ID) {
  return {
    ...refusedJob(id),
    errorDetails: `DicomAssociation - connecting to AET "${TEST_AET}": TCP Initialization Error: Connection refused`,
  };
}

export function arrivedJob(id = 'job-arrived') {
  return { id, progress: 100, state: 'Success' };
}

export const TECHNICAL_DETAIL = 'Error in the network protocol — C-MOVE DIMSE 0xC000';

export const REFUSED: PacsRetrieveFailure = {
  reason: 'pacsRefused',
  arrived: 0,
  total: 3,
  detail: TECHNICAL_DETAIL,
};
export const UNREACHABLE_DETAIL = 'Error in the network protocol — Connection refused';
export const UNREACHABLE: PacsRetrieveFailure = {
  reason: 'pacsUnreachable',
  arrived: 0,
  total: 3,
  detail: UNREACHABLE_DETAIL,
};
export const PARTIAL: PacsRetrieveFailure = {
  reason: 'partial',
  arrived: 2,
  total: 5,
  detail: TECHNICAL_DETAIL,
};
export const TIMED_OUT: PacsRetrieveFailure = {
  reason: 'timedOut',
  arrived: 0,
  total: 3,
  detail: null,
};
export const UNKNOWN: PacsRetrieveFailure = {
  reason: 'unknown',
  arrived: 0,
  total: 0,
  detail: null,
};

const COMMON = { 'en-US': english, fr: french } as Record<string, Record<string, string>>;

/**
 * A `t` that knows the shared strings ("Common:…") in the language, then the
 * component's own strings, and gives the key back otherwise.
 */
export function pacsRetrieveTranslator(
  language: 'en-US' | 'fr' = 'en-US',
  own: Record<string, string> = {}
) {
  return (key: string, options: Record<string, unknown> = {}): string => {
    const text = key.startsWith('Common:')
      ? COMMON[language][key.slice('Common:'.length)]
      : own[key];
    return (text ?? key).replace(/{{(\w+)}}/g, (match: string, name: string) =>
      name in options ? String(options[name]) : match
    );
  };
}

export const REFUSED_EN =
  "The PACS refused the transfer. This exam's images are not on the local server; AI results already computed remain available. Try again later. If it persists, contact the PACS team.";
export const REFUSED_FR =
  "Le PACS a refusé le transfert. Les images de cet examen ne sont pas sur le serveur local ; les résultats d'IA déjà calculés restent consultables. Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.";
export const UNREACHABLE_EN =
  "The PACS is not responding. This exam's images are not on the local server; AI results already computed remain available. Try again later. If it persists, contact the PACS team.";
export const UNREACHABLE_FR =
  "Le PACS ne répond pas. Les images de cet examen ne sont pas sur le serveur local ; les résultats d'IA déjà calculés restent consultables. Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.";
export const PARTIAL_EN =
  'The PACS transferred only 2 of 5 series and refused the others. AI results already computed remain available. Try again later. If it persists, contact the PACS team.';
export const PARTIAL_FR =
  "Le PACS n'a transféré que 2 des 5 séries et a refusé les autres. Les résultats d'IA déjà calculés restent consultables. Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.";
export const TIMED_OUT_EN =
  'The transfer from the PACS is taking too long. AI results already computed remain available. Try again later. If it persists, contact the PACS team.';
export const TIMED_OUT_FR =
  "Le transfert depuis le PACS prend trop de temps. Les résultats d'IA déjà calculés restent consultables. Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.";
export const UNKNOWN_EN =
  'The exam could not be retrieved from the PACS. AI results already computed remain available. Try again later. If it persists, contact the PACS team.';
export const UNKNOWN_FR =
  "L'examen n'a pas pu être récupéré depuis le PACS. Les résultats d'IA déjà calculés restent consultables. Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.";

/** [name, failure, English, French]: every reason, as each call site must show it. */
export const MESSAGE_CASES: Array<[string, PacsRetrieveFailure | undefined, string, string]> = [
  ['refused', REFUSED, REFUSED_EN, REFUSED_FR],
  ['unreachable', UNREACHABLE, UNREACHABLE_EN, UNREACHABLE_FR],
  ['partial', PARTIAL, PARTIAL_EN, PARTIAL_FR],
  ['timed out', TIMED_OUT, TIMED_OUT_EN, TIMED_OUT_FR],
  ['unknown', UNKNOWN, UNKNOWN_EN, UNKNOWN_FR],
  ['not said', undefined, UNKNOWN_EN, UNKNOWN_FR],
];

/** No identifier in what is rendered: text, titles and labels of the whole node. */
export function expectNoIdentifiers(node: Element | string) {
  const rendered =
    typeof node === 'string'
      ? node
      : [
          node.textContent ?? '',
          ...Array.from(node.querySelectorAll('*')).flatMap(element => [
            element.getAttribute('title') ?? '',
            element.getAttribute('aria-label') ?? '',
          ]),
          node.getAttribute('title') ?? '',
        ].join('\n');
  for (const identifier of [TEST_STUDY_UID, TEST_PATIENT_NUMBER, TEST_AET, TEST_JOB_ID]) {
    expect(rendered).not.toContain(identifier);
  }
  // No UID-like run, no long number.
  expect(rendered).not.toMatch(/\d+(\.\d+){3,}/);
  expect(rendered).not.toMatch(/\d{5,}/);
}
