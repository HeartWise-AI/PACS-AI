/**
 * Whose a turn of the chat is: the exam open in the viewer when it was sent, and its patient.
 * The stored chat does not say it, and the chat box is mounted again with each exam, so it is
 * kept here until the page is reloaded or the session is cleared. After that it is not known, and
 * the chat backend, which keeps the patient of each question, decides alone. Never shown, stored
 * or sent.
 */
import { getActiveDisplaySets } from '@pacs-ai/extension-core/src/ohifCompat/displaySets';
import { onAuthenticatedSessionCleared } from '@pacs-ai/extension-core/src/utils/authenticatedSession';
import type { Message } from '../types';

export interface Subject {
  studyInstanceUID: string;
  /** Empty when it is not known: then nothing is said of the patient's other exams. */
  patientID: string;
}

export interface Turn {
  /** Null when it is not known. */
  subject: Subject | null;
  /** The question card that the message is the reply to. */
  repliesTo?: string;
}

type Relation = 'same' | 'other' | 'unknown';

type AnyDisplaySet = {
  StudyInstanceUID?: string;
  PatientID?: unknown;
  instance?: { PatientID?: unknown };
  instances?: { PatientID?: unknown }[];
};

/** Turns by the stored id of their answer, and the turns that asked a question by its id. */
const turns = new Map<string, Turn>();
const subjects = new Map<string, Subject | null>();

export function subjectOf(servicesManager: any, studyInstanceUID?: string | null): Subject | null {
  if (!studyInstanceUID) {
    return null;
  }
  const patientID = getActiveDisplaySets<AnyDisplaySet>(
    servicesManager?.services?.displaySetService
  )
    .filter(displaySet => displaySet?.StudyInstanceUID === studyInstanceUID)
    .map(({ PatientID, instance, instances }) =>
      [PatientID, instance?.PatientID, instances?.[0]?.PatientID]
        .map(value => String(value ?? '').trim())
        .find(Boolean)
    )
    .find(Boolean);
  return { studyInstanceUID, patientID: patientID ?? '' };
}

/** A Quebec health insurance number: not to be compared with a hospital's number. */
const isHealthNumber = (patientID: string) => /^[A-Z]{4}[ -]?\d{4}[ -]?\d{4}$/i.test(patientID);

const digits = (patientID: string) => patientID.replace(/\D/g, '').replace(/^0+/, '');

/** Whether two turns are of one patient. Numbers that may be one written in two ways are not told apart. */
export function relation(one?: Subject | null, other?: Subject | null): Relation {
  if (!one || !other) {
    return 'unknown';
  }
  if (one.studyInstanceUID === other.studyInstanceUID) {
    return 'same';
  }
  if (!one.patientID || !other.patientID) {
    return 'unknown';
  }
  if (one.patientID.toUpperCase() === other.patientID.toUpperCase()) {
    return 'same';
  }
  return digits(one.patientID) === digits(other.patientID) ||
    isHealthNumber(one.patientID) !== isHealthNumber(other.patientID)
    ? 'unknown'
    : 'other';
}

/** A number typed in the chat, or a record name such as ZZ-TEST, may be another patient's: its turns are then not those of the open exam. */
export const mayNamePatient = (messages: Message[], text: string): boolean =>
  [text, ...messages.filter(({ sender }) => sender === 'user').map(message => message.text)].some(
    typed => /[\d_]|[A-Z]-[A-Z]/.test(typed)
  );

export const questionSubject = (questionId: string): Subject | null =>
  subjects.get(questionId) ?? null;

export const setQuestionSubject = (questionId: string, subject: Subject | null) =>
  subjects.set(questionId, subject);

/** As after a reload of the page. */
export function forgetTurns() {
  turns.clear();
  subjects.clear();
}
onAuthenticatedSessionCleared(forgetTurns);

export const rememberTurn = (answerId: string, turn: Turn) => turns.set(answerId, turn);

/** The turn of a user's message, from the message or from the answer stored for it. */
export const turnOf = (message: Message, answer?: Message): Turn | undefined =>
  message.turn ?? turns.get(answer?.backendMessageId ?? '');
