import locales from '@pacs-ai/extension-core/src/locales';
import {
  classifyPacsRetrieveFailure,
  pacsRetrieveFailureOf,
  pacsRetrieveFailureOfError,
  pacsRetrieveFailureText,
  pacsRetrieveTechnicalDetail,
  type PacsRetrieveFailure,
  type PacsRetrieveJob,
} from './pacsRetrieveFailure';
import { RetrieveJobsError } from './retrieveJobs';
import {
  arrivedJob,
  expectNoIdentifiers,
  MESSAGE_CASES,
  pacsRetrieveTranslator,
  PARTIAL,
  REFUSED,
  refusedJob,
  TECHNICAL_DETAIL,
  TEST_AET,
  TEST_STUDY_UID,
  TIMED_OUT,
  UNKNOWN,
  UNREACHABLE,
  UNREACHABLE_DETAIL,
  unreachableJob,
} from './pacsRetrieveFailure.testSupport';

const moving = { id: 'job-moving', progress: 40, state: 'Running' };
const pending = { id: 'job-pending', progress: 0, state: 'Pending' };

describe('classifyPacsRetrieveFailure', () => {
  const cases: Array<
    [string, { jobs?: PacsRetrieveJob[] | null; timedOut?: boolean }, PacsRetrieveFailure]
  > = [
    [
      'every job is Failure: the PACS refused',
      { jobs: [refusedJob('a'), refusedJob('b'), refusedJob('c')] },
      REFUSED,
    ],
    [
      'one job, Failure, without error text: not called a refusal',
      { jobs: [{ progress: 20, state: 'Failure' }] },
      { reason: 'unknown', arrived: 0, total: 1, detail: null },
    ],
    [
      'the real text of a refused C-MOVE (DIMSE 0xC000): the PACS refused',
      {
        jobs: [
          {
            progress: 0,
            state: 'Failure',
            errorDescription: 'Error in the network protocol',
            errorDetails:
              'C-MOVE SCU to AET "…" has failed with DIMSE status 0xC000 (unable to process - resource not found ?)',
          },
        ],
      },
      { reason: 'pacsRefused', arrived: 0, total: 1, detail: TECHNICAL_DETAIL },
    ],
    [
      'the real text of a refused connection: the PACS is unreachable',
      {
        jobs: [
          {
            progress: 0,
            state: 'Failure',
            errorDescription: 'Error in the network protocol',
            errorDetails:
              'DicomAssociation - connecting to AET "…": TCP Initialization Error: Connection refused',
          },
        ],
      },
      { reason: 'pacsUnreachable', arrived: 0, total: 1, detail: UNREACHABLE_DETAIL },
    ],
    [
      'every job could not connect',
      { jobs: [unreachableJob('a'), unreachableJob('b'), unreachableJob('c')] },
      UNREACHABLE,
    ],
    [
      'a failure status counts before a connection that did not open',
      { jobs: [unreachableJob('a'), refusedJob('b'), unreachableJob('c')] },
      { ...REFUSED, detail: UNREACHABLE_DETAIL },
    ],
    [
      'a timeout that is not about connecting is not "unreachable"',
      {
        jobs: [
          {
            progress: 0,
            state: 'Failure',
            errorDetails: 'Timeout while writing to the storage area',
          },
        ],
      },
      { reason: 'unknown', arrived: 0, total: 1, detail: null },
    ],
    [
      'an error the server names otherwise is unknown, with its name',
      { jobs: [{ progress: 0, state: 'Failure', errorDescription: 'Not enough memory' }] },
      { reason: 'unknown', arrived: 0, total: 1, detail: 'Not enough memory' },
    ],
    [
      'no route to host',
      {
        jobs: [
          {
            progress: 0,
            state: 'Failure',
            errorDescription: 'Error in the network protocol',
            errorDetails:
              'DicomAssociation - connecting to AET "X": TCP Initialization Error: No route to host',
          },
        ],
      },
      {
        reason: 'pacsUnreachable',
        arrived: 0,
        total: 1,
        detail: 'Error in the network protocol — No route to host',
      },
    ],
    [
      'connecting timed out',
      {
        jobs: [
          {
            progress: 0,
            state: 'Failure',
            errorDescription: 'Error in the network protocol',
            errorDetails: 'DicomAssociation - connecting to AET "X": timed out',
          },
        ],
      },
      {
        reason: 'pacsUnreachable',
        arrived: 0,
        total: 1,
        detail: 'Error in the network protocol — Timeout',
      },
    ],
    [
      'a timeout while connecting',
      {
        jobs: [
          {
            progress: 0,
            state: 'Failure',
            errorDescription: 'Error in the network protocol',
            errorDetails: 'Timeout while connecting to the remote modality',
          },
        ],
      },
      {
        reason: 'pacsUnreachable',
        arrived: 0,
        total: 1,
        detail: 'Error in the network protocol — Timeout',
      },
    ],
    [
      'TCP initialization',
      {
        jobs: [
          {
            progress: 0,
            state: 'Failure',
            errorDescription: 'Error in the network protocol',
            errorDetails: 'TCP Initialization Error',
          },
        ],
      },
      {
        reason: 'pacsUnreachable',
        arrived: 0,
        total: 1,
        detail: 'Error in the network protocol — TCP Initialization Error',
      },
    ],
    [
      'a job that failed at progress 100 did not arrive',
      { jobs: [{ progress: 100, state: 'Failure' }] },
      { reason: 'unknown', arrived: 0, total: 1, detail: null },
    ],
    [
      'a job failed while the others have not arrived yet',
      { jobs: [refusedJob('a'), moving, pending] },
      REFUSED,
    ],
    [
      'mixed: some series arrived, some were refused',
      { jobs: [arrivedJob('a'), refusedJob('b'), arrivedJob('c'), refusedJob('d'), moving] },
      PARTIAL,
    ],
    [
      'a failed job counts before the time limit',
      { jobs: [arrivedJob('a'), refusedJob('b')], timedOut: true },
      { reason: 'partial', arrived: 1, total: 2, detail: TECHNICAL_DETAIL },
    ],
    [
      'took too long, nothing failed',
      { jobs: [moving, pending, pending], timedOut: true },
      TIMED_OUT,
    ],
    [
      'took too long with series arrived',
      { jobs: [arrivedJob(), moving], timedOut: true },
      { reason: 'timedOut', arrived: 1, total: 2, detail: null },
    ],
    ['took too long, jobs never read', { timedOut: true }, { ...TIMED_OUT, total: 0 }],
    ['the request was rejected: no job', {}, UNKNOWN],
    ['no job list', { jobs: null }, UNKNOWN],
    ['an empty job list', { jobs: [] }, UNKNOWN],
    [
      'jobs still moving, none failed',
      { jobs: [moving] },
      { reason: 'unknown', arrived: 0, total: 1, detail: null },
    ],
  ];

  test.each(cases)('%s', (_name, input, expected) => {
    expect(classifyPacsRetrieveFailure(input)).toEqual(expected);
  });

  test('without arguments it is unknown', () => {
    expect(classifyPacsRetrieveFailure()).toEqual(UNKNOWN);
  });
});

describe('pacsRetrieveTechnicalDetail', () => {
  test.each<[string, PacsRetrieveJob, string | null]>([
    ['what Orthanc answers for a refused C-MOVE', refusedJob(), TECHNICAL_DETAIL],
    ['what Orthanc answers for a refused connection', unreachableJob(), UNREACHABLE_DETAIL],
    [
      'the error name alone',
      { errorDescription: 'Error in the network protocol' },
      'Error in the network protocol',
    ],
    [
      'the status alone',
      { errorDetails: 'C-MOVE SCU to AET "X" has failed with DIMSE status 0xA702' },
      'C-MOVE DIMSE 0xA702',
    ],
    [
      'an error name that carries an identifier is dropped',
      { errorDescription: `Unknown resource ${TEST_STUDY_UID}` },
      null,
    ],
    [
      'an error name that names a machine is dropped',
      { errorDescription: `No answer from "${TEST_AET}"` },
      null,
    ],
    ['details that are not text', { errorDetails: { StudyInstanceUID: TEST_STUDY_UID } }, null],
    ['nothing', {}, null],
    ['empty text', { errorDescription: '  ', errorDetails: '' }, null],
  ])('%s', (_name, job, expected) => {
    const detail = pacsRetrieveTechnicalDetail(job);
    expect(detail).toBe(expected);
    expectNoIdentifiers(detail ?? '');
  });
});

describe('the failure an error or an outcome carries', () => {
  test('RetrieveJobsError carries the classified jobs, never the jobs themselves', () => {
    const error = new RetrieveJobsError('failed', [
      refusedJob('a'),
      refusedJob('b'),
      refusedJob('c'),
    ]);
    expect(pacsRetrieveFailureOfError(error)).toEqual(REFUSED);
    expectNoIdentifiers(JSON.stringify(error.failure));
    expectNoIdentifiers(JSON.stringify({ ...error, message: error.message }));
  });

  test.each<[string, unknown, boolean, PacsRetrieveFailure]>([
    [
      'a timed-out wait',
      new RetrieveJobsError('timedOut', null),
      false,
      { ...TIMED_OUT, total: 0 },
    ],
    ['an unreadable progress', new RetrieveJobsError('unavailable'), false, UNKNOWN],
    ['a rejected request', { errorCode: 'ORTHANC_ERROR' }, false, UNKNOWN],
    ['nothing', null, false, UNKNOWN],
    ['an error said to be a timeout', new Error('late'), true, { ...TIMED_OUT, total: 0 }],
  ])('%s', (_name, error, timedOut, expected) => {
    expect(pacsRetrieveFailureOfError(error, timedOut)).toEqual(expected);
  });

  test('an outcome without the jobs goes by its reason', () => {
    expect(pacsRetrieveFailureOf(undefined)).toEqual(UNKNOWN);
    expect(pacsRetrieveFailureOf(null, true)).toEqual({ ...TIMED_OUT, total: 0 });
    expect(pacsRetrieveFailureOf(REFUSED, true)).toBe(REFUSED);
  });
});

describe('pacsRetrieveFailureText', () => {
  test.each(MESSAGE_CASES.filter(([, failure]) => failure))(
    '%s: the whole message, English and French',
    (_name, failure, english, french) => {
      const en = pacsRetrieveFailureText(
        failure as PacsRetrieveFailure,
        pacsRetrieveTranslator('en-US')
      );
      const fr = pacsRetrieveFailureText(
        failure as PacsRetrieveFailure,
        pacsRetrieveTranslator('fr')
      );
      expect(en.message).toBe(english);
      expect(fr.message).toBe(french);
      expect(english.startsWith(en.headline)).toBe(true);
      expect(french.startsWith(fr.headline)).toBe(true);
      // No DICOM word or code in the sentences; the detail is apart.
      for (const text of [en.message, fr.message]) {
        expect(text).not.toMatch(/DIMSE|C-MOVE|0x[0-9A-F]/i);
        expectNoIdentifiers(text);
      }
      expectNoIdentifiers(en.title);
      expectNoIdentifiers(fr.title);
    }
  );

  test('the technical detail is a second line, once', () => {
    const en = pacsRetrieveFailureText(REFUSED, pacsRetrieveTranslator('en-US'));
    expect(en.detail).toBe(`Technical detail: ${TECHNICAL_DETAIL}`);
    expect(en.title).toBe(`${en.message}\n${en.detail}`);
    const fr = pacsRetrieveFailureText(REFUSED, pacsRetrieveTranslator('fr'));
    expect(fr.detail).toBe(`Détail technique : ${TECHNICAL_DETAIL}`);
    const none = pacsRetrieveFailureText(TIMED_OUT, pacsRetrieveTranslator('fr'));
    expect(none.detail).toBeNull();
    expect(none.title).toBe(none.message);
  });

  test.each<[string, PacsRetrieveFailure, string, string]>([
    [
      'refused',
      REFUSED,
      'The PACS refused the transfer. The exam on screen was not updated. Try again later. If it persists, contact the PACS team.',
      "Le PACS a refusé le transfert. L'examen affiché n'a pas été mis à jour. Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.",
    ],
    [
      'unreachable',
      UNREACHABLE,
      'The PACS is not responding. The exam on screen was not updated. Try again later. If it persists, contact the PACS team.',
      "Le PACS ne répond pas. L'examen affiché n'a pas été mis à jour. Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.",
    ],
    [
      'partial',
      PARTIAL,
      'The PACS transferred only 2 of 5 series and refused the others. The exam on screen was not updated. Try again later. If it persists, contact the PACS team.',
      "Le PACS n'a transféré que 2 des 5 séries et a refusé les autres. L'examen affiché n'a pas été mis à jour. Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.",
    ],
  ])('in the viewer the exam is on screen (%s)', (_name, failure, english, french) => {
    const context = { context: 'viewer' as const };
    expect(pacsRetrieveFailureText(failure, pacsRetrieveTranslator('en-US'), context).message).toBe(
      english
    );
    expect(pacsRetrieveFailureText(failure, pacsRetrieveTranslator('fr'), context).message).toBe(
      french
    );
  });

  test('falls back to English when a translation is missing, with the counts filled in', () => {
    const t = (_key: string, options?: Record<string, unknown>) => String(options?.defaultValue);
    for (const [, failure, english] of MESSAGE_CASES) {
      if (failure) {
        expect(pacsRetrieveFailureText(failure, t).message).toBe(english);
      }
    }
    expect(pacsRetrieveFailureText(REFUSED, t).detail).toBe(
      `Technical detail: ${TECHNICAL_DETAIL}`
    );
  });

  test('every language has the strings, with the same placeholders', () => {
    const keysOf = (language: string) =>
      Object.fromEntries(
        Object.entries((locales[language].Common ?? {}) as Record<string, string>).filter(([key]) =>
          key.startsWith('PacsRetrieve')
        )
      );
    const names = (text: string) => (text.match(/{{\w+}}/g) ?? []).sort();
    const english = keysOf('en-US');
    expect(Object.keys(english).sort()).toEqual([
      'PacsRetrieveAdvice',
      'PacsRetrieveDetail',
      'PacsRetrieveNotStored',
      'PacsRetrievePartial',
      'PacsRetrieveRefused',
      'PacsRetrieveResultsKept',
      'PacsRetrieveTimedOut',
      'PacsRetrieveUnknown',
      'PacsRetrieveUnreachable',
      'PacsRetrieveViewerUnchanged',
    ]);
    for (const language of ['fr', 'de', 'es', 'ar', 'test-LNG']) {
      const strings = keysOf(language);
      expect([language, Object.keys(strings).sort()]).toEqual([
        language,
        Object.keys(english).sort(),
      ]);
      for (const [key, text] of Object.entries(strings)) {
        expect(text.trim()).not.toBe('');
        expect([language, key, names(text)]).toEqual([language, key, names(english[key])]);
        expect(text).not.toMatch(/DIMSE|C-MOVE/);
      }
    }
  });
});
