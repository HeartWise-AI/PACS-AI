import { clearAuthenticatedSession } from '@pacs-ai/extension-core/src/utils/authenticatedSession';
import type { Message } from '../types';
import {
  questionSubject,
  rememberTurn,
  setQuestionSubject,
  subjectOf,
  turnOf,
} from './turnSubject';

// All numbers are invented.
const subject = { studyInstanceUID: '2.25.1', patientID: 'TEST-A-000001' };

it('forgets the patients when the session is cleared', () => {
  const question = { id: 'q', text: 'Hello', sender: 'user' } as Message;
  const answer = { id: 'a', text: 'Hi', sender: 'assistant', backendMessageId: 'a' } as Message;
  setQuestionSubject('c', subject);
  rememberTurn('a', { subject });
  expect(questionSubject('c')).toEqual(subject);
  expect(turnOf(question, answer)).toEqual({ subject });

  clearAuthenticatedSession();
  expect(questionSubject('c')).toBeNull();
  expect(turnOf(question, answer)).toBeUndefined();
});

it.each([
  ['the display set', { PatientID: ' TEST-A-000001 ', instances: [{ PatientID: 'x' }] }],
  ['its instance', { PatientID: '', instance: { PatientID: 'TEST-A-000001' } }],
  [
    'its first instance',
    { PatientID: ' ', instance: { PatientID: '' }, instances: [{ PatientID: 'TEST-A-000001' }] },
  ],
])('reads the patient number of %s', (_from, displaySet) => {
  const servicesManager = {
    services: {
      displaySetService: {
        getActiveDisplaySets: () => [{ StudyInstanceUID: '2.25.1', ...displaySet }],
      },
    },
  };
  expect(subjectOf(servicesManager, '2.25.1')).toEqual(subject);
});
