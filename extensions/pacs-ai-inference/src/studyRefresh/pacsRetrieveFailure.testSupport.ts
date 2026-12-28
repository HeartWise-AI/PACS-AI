// Test helpers for the "fetching the exam from the PACS failed" message.
// Invented values only.
import english from '@pacs-ai/extension-core/src/locales/en-US/Common.json';
import french from '@pacs-ai/extension-core/src/locales/fr/Common.json';
import type { PacsRetrieveFailure } from './pacsRetrieveFailure';

export const TEST_STUDY_UID = '1.2.826.0.1.3680043.8.498.999900010001';
export const TEST_PATIENT_NUMBER = '9990001';
// As real ones are: letters and a hyphen, nothing a pattern on digits or quotes stops.
export const TEST_AET = 'NORTHWING-PACS';
export const TEST_HOST = 'pacs-archive.northwing.example';
export const TEST_PERSON = 'Tremblay, Odile';
export const TEST_JOB_ID = '0f6c2b1e-9990-4001-8a11-999900010001';

// The server's own words about a failed job: none of them may be shown or logged.
export const SERVER_WORDS = [
  TEST_STUDY_UID,
  TEST_PATIENT_NUMBER,
  TEST_AET,
  TEST_HOST,
  TEST_PERSON,
  'Tremblay',
  'Odile',
  TEST_JOB_ID,
  'No answer from',
  'Unknown patient',
  'network protocol',
  'resource not found',
  'TCP Initialization',
  'Connection refused',
  'DicomAssociation',
  'C-MOVE',
];

const content = {
  Description: `Retrieve study ${TEST_STUDY_UID} of patient ${TEST_PATIENT_NUMBER} (${TEST_PERSON})`,
  Query: [{ StudyInstanceUID: TEST_STUDY_UID, PatientID: TEST_PATIENT_NUMBER }],
};

/**
 * A retrieval job as /v1/orthanc/jobs returns it when the PACS refuses the
 * transfer, with an error name and details that name a machine and a person.
 */
export function refusedJob(id = TEST_JOB_ID) {
  return {
    id,
    progress: 0,
    state: 'Failure',
    errorCode: 9,
    errorDescription: `No answer from ${TEST_AET} for ${TEST_PERSON}`,
    errorDetails: `C-MOVE SCU to AET ${TEST_AET} at ${TEST_HOST} has failed with DIMSE status 0xC000 (unable to process - resource not found ?) Unknown patient ${TEST_PERSON}`,
    content,
  };
}

/** The same when the PACS node refuses the connection itself. */
export function unreachableJob(id = TEST_JOB_ID) {
  return {
    ...refusedJob(id),
    errorDescription: `Cannot reach ${TEST_HOST}`,
    errorDetails: `DicomAssociation - connecting to AET ${TEST_AET} at ${TEST_HOST}: TCP Initialization Error: Connection refused`,
  };
}

export function arrivedJob(id = 'job-arrived') {
  return { id, progress: 100, state: 'Success' };
}

const NONE = { detail: null, status: null };
export const REFUSED: PacsRetrieveFailure = {
  reason: 'pacsRefused',
  arrived: 0,
  total: 3,
  detail: 'dimseStatus',
  status: '0xC000',
};
export const UNREACHABLE: PacsRetrieveFailure = {
  reason: 'pacsUnreachable',
  arrived: 0,
  total: 3,
  detail: 'noConnection',
  status: null,
};
export const PARTIAL: PacsRetrieveFailure = {
  reason: 'partial',
  arrived: 2,
  total: 5,
  detail: 'dimseStatus',
  status: '0xC000',
};
export const TIMED_OUT: PacsRetrieveFailure = { reason: 'timedOut', arrived: 0, total: 3, ...NONE };
export const UNKNOWN: PacsRetrieveFailure = { reason: 'unknown', arrived: 0, total: 0, ...NONE };

// The technical line: the viewer's own sentences.
export const STATUS_DETAIL_EN = 'Technical detail: the PACS answered with DICOM status 0xC000.';
export const STATUS_DETAIL_FR = 'Détail technique : le PACS a répondu avec le statut DICOM 0xC000.';
export const CONNECTION_DETAIL_EN = 'Technical detail: no network connection to the PACS.';
export const CONNECTION_DETAIL_FR = 'Détail technique : aucune connexion réseau au PACS.';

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
  'Only 2 of 5 series were retrieved from the PACS. AI results already computed remain available. Try again later. If it persists, contact the PACS team.';
export const PARTIAL_FR =
  "Seules 2 des 5 séries ont été récupérées depuis le PACS. Les résultats d'IA déjà calculés restent consultables. Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.";
export const TIMED_OUT_EN =
  'The transfer from the PACS is taking too long. AI results already computed remain available. Try again later. If it persists, contact the PACS team.';
export const TIMED_OUT_FR =
  "Le transfert depuis le PACS prend trop de temps. Les résultats d'IA déjà calculés restent consultables. Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.";
export const UNKNOWN_EN =
  'The exam could not be retrieved from the PACS. AI results already computed remain available. Try again later. If it persists, contact the PACS team.';
export const UNKNOWN_FR =
  "L'examen n'a pas pu être récupéré depuis le PACS. Les résultats d'IA déjà calculés restent consultables. Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.";

/**
 * [name, failure, English, French, English detail, French detail]: every
 * reason, as each call site must show it.
 */
export const MESSAGE_CASES: Array<
  [string, PacsRetrieveFailure | undefined, string, string, string | null, string | null]
> = [
  ['refused', REFUSED, REFUSED_EN, REFUSED_FR, STATUS_DETAIL_EN, STATUS_DETAIL_FR],
  [
    'unreachable',
    UNREACHABLE,
    UNREACHABLE_EN,
    UNREACHABLE_FR,
    CONNECTION_DETAIL_EN,
    CONNECTION_DETAIL_FR,
  ],
  ['partial', PARTIAL, PARTIAL_EN, PARTIAL_FR, STATUS_DETAIL_EN, STATUS_DETAIL_FR],
  ['timed out', TIMED_OUT, TIMED_OUT_EN, TIMED_OUT_FR, null, null],
  ['unknown', UNKNOWN, UNKNOWN_EN, UNKNOWN_FR, null, null],
  ['not said', undefined, UNKNOWN_EN, UNKNOWN_FR, null, null],
];

/**
 * Nothing of the server in what is rendered or logged: text, titles and labels
 * of the whole node, or a string (a state, the calls of a console spy).
 */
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
  for (const words of SERVER_WORDS) {
    expect(rendered).not.toContain(words);
  }
  // No UID-like run, no long number.
  expect(rendered).not.toMatch(/\d+(\.\d+){3,}/);
  expect(rendered).not.toMatch(/\d{5,}/);
}

/** What a console spy was called with, as text. */
export function consoleText(...spies: Array<{ mock: { calls: unknown[][] } }>): string {
  return spies
    .flatMap(spy => spy.mock.calls)
    .flat()
    .map(value =>
      value instanceof Error
        ? `${value.name} ${value.message} ${JSON.stringify({ ...value })}`
        : typeof value === 'string'
          ? value
          : JSON.stringify(value)
    )
    .join('\n');
}
