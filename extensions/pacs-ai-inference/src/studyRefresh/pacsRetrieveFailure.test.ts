import locales from '@pacs-ai/extension-core/src/locales';
import {
  classifyPacsRetrieveFailure,
  pacsRetrieveFailureOf,
  pacsRetrieveFailureOfError,
  pacsRetrieveFailureText,
  type PacsRetrieveFailure,
  type PacsRetrieveJob,
} from './pacsRetrieveFailure';
import { RetrieveJobsError } from './retrieveJobs';
import {
  arrivedJob,
  CONNECTION_DETAIL_EN,
  CONNECTION_DETAIL_FR,
  expectNoIdentifiers,
  MESSAGE_CASES,
  pacsRetrieveTranslator,
  PARTIAL,
  REFUSED,
  refusedJob,
  STATUS_DETAIL_EN,
  STATUS_DETAIL_FR,
  TEST_AET,
  TEST_HOST,
  TEST_PERSON,
  TIMED_OUT,
  UNKNOWN,
  UNREACHABLE,
  unreachableJob,
} from './pacsRetrieveFailure.testSupport';

const moving = { id: 'job-moving', progress: 40, state: 'Running' };
const pending = { id: 'job-pending', progress: 0, state: 'Pending' };
const NONE = { detail: null, status: null };
// A failed job with these details (and the error name Orthanc gives them).
const failedWith = (errorDetails: unknown, errorDescription = 'Error in the network protocol') => ({
  progress: 0,
  state: 'Failure',
  errorDescription,
  errorDetails,
});
const one = (reason: PacsRetrieveFailure['reason'], technical: object = NONE) =>
  ({ reason, arrived: 0, total: 1, ...technical }) as PacsRetrieveFailure;
const STATUS = { detail: 'dimseStatus', status: '0xC000' };
const REJECTED = { detail: 'associationRejected', status: null };
const NO_CONNECTION = { detail: 'noConnection', status: null };

describe('classifyPacsRetrieveFailure', () => {
  const cases: Array<
    [string, { jobs?: PacsRetrieveJob[] | null; timedOut?: boolean }, PacsRetrieveFailure]
  > = [
    // The two texts seen on the server.
    [
      'the real text of a refused C-MOVE (DIMSE 0xC000): the PACS refused',
      {
        jobs: [
          failedWith(
            'C-MOVE SCU to AET "…" has failed with DIMSE status 0xC000 (unable to process - resource not found ?)'
          ),
        ],
      },
      one('pacsRefused', STATUS),
    ],
    [
      'the real text of a refused connection: the PACS is unreachable',
      {
        jobs: [
          failedWith(
            'DicomAssociation - connecting to AET "…": TCP Initialization Error: Connection refused'
          ),
        ],
      },
      one('pacsUnreachable', NO_CONNECTION),
    ],
    [
      'every job is Failure with a DIMSE status: the PACS refused',
      { jobs: [refusedJob('a'), refusedJob('b'), refusedJob('c')] },
      REFUSED,
    ],
    [
      'every job could not connect',
      { jobs: [unreachableJob('a'), unreachableJob('b'), unreachableJob('c')] },
      UNREACHABLE,
    ],
    // The PACS answered and rejected the association: a refusal, not silence.
    [
      'an association the PACS rejected is a refusal',
      { jobs: [failedWith('DicomAssociation - connecting to AET "X": DUL Association Rejected')] },
      one('pacsRefused', REJECTED),
    ],
    [
      'no acceptable presentation context is a refusal',
      {
        jobs: [
          failedWith(
            'DicomAssociation - connecting to AET "X": No Acceptable Presentation Context'
          ),
        ],
      },
      one('pacsRefused', REJECTED),
    ],
    [
      'an association error that names no cause is unknown',
      { jobs: [failedWith('DicomAssociation - connecting to AET "X": Peer aborted')] },
      one('unknown'),
    ],
    // Transport errors.
    [
      'no route to host',
      {
        jobs: [
          failedWith(
            'DicomAssociation - connecting to AET "X": TCP Initialization Error: No route to host'
          ),
        ],
      },
      one('pacsUnreachable', NO_CONNECTION),
    ],
    [
      'connecting timed out',
      { jobs: [failedWith('DicomAssociation - connecting to AET "X": timed out')] },
      one('pacsUnreachable', NO_CONNECTION),
    ],
    [
      'a timeout while connecting',
      { jobs: [failedWith('Timeout while connecting to the remote modality')] },
      one('pacsUnreachable', NO_CONNECTION),
    ],
    [
      'TCP initialization',
      { jobs: [failedWith('TCP Initialization Error')] },
      one('pacsUnreachable', NO_CONNECTION),
    ],
    [
      'a host name that does not resolve',
      { jobs: [failedWith('TCP Initialization Error: Name or service not known')] },
      one('pacsUnreachable', NO_CONNECTION),
    ],
    // Not called a refusal.
    [
      'a timeout that is not about connecting is unknown',
      { jobs: [failedWith('Timeout while writing to the storage area', 'Timeout')] },
      one('unknown'),
    ],
    [
      'an error of the local server is unknown, and its name is not kept',
      { jobs: [failedWith(undefined, 'Not enough memory')] },
      one('unknown'),
    ],
    [
      'one job, Failure, without error text',
      { jobs: [{ progress: 20, state: 'Failure' }] },
      one('unknown'),
    ],
    [
      'a job that failed at progress 100 did not arrive',
      { jobs: [{ progress: 100, state: 'Failure' }] },
      one('unknown'),
    ],
    ['details that are not text', { jobs: [failedWith({ Status: '0xC000' })] }, one('unknown')],
    // The status code is kept only in its strict form.
    [
      'a status that is not four hexadecimal digits is not a status',
      { jobs: [failedWith(`C-MOVE has failed with DIMSE status 0x${TEST_AET}`)] },
      one('unknown'),
    ],
    [
      'a longer run after 0x is not a status',
      { jobs: [failedWith('C-MOVE has failed with DIMSE status 0xC0001234')] },
      one('unknown'),
    ],
    [
      'another failure status',
      { jobs: [failedWith('C-MOVE SCU to AET "X" has failed with DIMSE status 0xA702')] },
      one('pacsRefused', { detail: 'dimseStatus', status: '0xA702' }),
    ],
    // Several jobs.
    [
      'a refusal counts before a connection that did not open, with its own detail',
      { jobs: [unreachableJob('a'), refusedJob('b'), unreachableJob('c')] },
      REFUSED,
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
      'some series arrived, then the connection dropped',
      { jobs: [arrivedJob('a'), unreachableJob('b')] },
      { reason: 'partial', arrived: 1, total: 2, ...NO_CONNECTION } as PacsRetrieveFailure,
    ],
    [
      'some series arrived, then the local server failed',
      { jobs: [arrivedJob('a'), failedWith(undefined, 'Not enough memory')] },
      { reason: 'partial', arrived: 1, total: 2, ...NONE },
    ],
    [
      'a failed job counts before the time limit',
      { jobs: [arrivedJob('a'), refusedJob('b')], timedOut: true },
      { reason: 'partial', arrived: 1, total: 2, ...STATUS } as PacsRetrieveFailure,
    ],
    [
      'took too long, nothing failed',
      { jobs: [moving, pending, pending], timedOut: true },
      TIMED_OUT,
    ],
    [
      'took too long with series arrived',
      { jobs: [arrivedJob(), moving], timedOut: true },
      { reason: 'timedOut', arrived: 1, total: 2, ...NONE },
    ],
    ['took too long, jobs never read', { timedOut: true }, { ...TIMED_OUT, total: 0 }],
    ['the request was rejected: no job', {}, UNKNOWN],
    ['no job list', { jobs: null }, UNKNOWN],
    ['an empty job list', { jobs: [] }, UNKNOWN],
    ['jobs still moving, none failed', { jobs: [moving] }, one('unknown')],
  ];

  test.each(cases)('%s', (_name, input, expected) => {
    const failure = classifyPacsRetrieveFailure(input);
    expect(failure).toEqual(expected);
    // Whatever the jobs said, the result holds a reason, counts, a kind of
    // detail from the closed list and at most a status code.
    expect(failure.detail === null || typeof failure.detail === 'string').toBe(true);
    expect(['dimseStatus', 'associationRejected', 'noConnection', null]).toContain(failure.detail);
    expect(failure.status === null || /^0x[0-9A-F]{4}$/.test(failure.status)).toBe(true);
  });

  test('without arguments it is unknown', () => {
    expect(classifyPacsRetrieveFailure()).toEqual(UNKNOWN);
  });
});

describe('nothing the server wrote is kept, shown or logged', () => {
  // Error names and details as a PACS or Orthanc could word them: an AE title
  // of letters, a host name, a person's name; no digit or quote to trip on.
  const hostile: Array<[string, PacsRetrieveJob & { errorDescription?: string }]> = [
    ['an AE title in the error name', failedWith(undefined, `No answer from ${TEST_AET}`)],
    ['a host in the error name', failedWith(undefined, `Cannot reach ${TEST_HOST}`)],
    ['a person in the error name', failedWith(undefined, `Unknown patient ${TEST_PERSON}`)],
    ['all of them in a refusal', refusedJob()],
    ['all of them in a refused connection', unreachableJob()],
    [
      'a person where the status should be',
      failedWith(`C-MOVE to ${TEST_AET} has failed with DIMSE status ${TEST_PERSON}`),
    ],
    [
      'a rejected association that names the machine',
      failedWith(
        `DicomAssociation - connecting to AET ${TEST_AET} (${TEST_HOST}): DUL Association Rejected for ${TEST_PERSON}`
      ),
    ],
  ];

  test.each(hostile)('%s', (_name, job) => {
    const failure = classifyPacsRetrieveFailure({ jobs: [job, arrivedJob('x'), job] });
    expectNoIdentifiers(JSON.stringify(failure));
    for (const language of ['en-US', 'fr'] as const) {
      for (const context of ['notStored', 'viewer'] as const) {
        const text = pacsRetrieveFailureText(failure, pacsRetrieveTranslator(language), {
          context,
        });
        expectNoIdentifiers(Object.values(text).join('\n'));
      }
    }
    const error = new RetrieveJobsError('failed', [job as never]);
    expectNoIdentifiers(`${error.message} ${JSON.stringify({ ...error })}`);
  });

  test('a status that reaches the text in another form is not shown', () => {
    const forged = { ...REFUSED, status: TEST_PERSON } as PacsRetrieveFailure;
    const text = pacsRetrieveFailureText(forged, pacsRetrieveTranslator('en-US'));
    expect(text.detail).toBeNull();
    expectNoIdentifiers(text.title);
    const unknownKind = { ...REFUSED, detail: TEST_AET } as unknown as PacsRetrieveFailure;
    expect(pacsRetrieveFailureText(unknownKind, pacsRetrieveTranslator('en-US')).detail).toBeNull();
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
    '%s: the whole message and the technical line, English and French',
    (_name, failure, english, french, detailEnglish, detailFrench) => {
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
      expect(english.endsWith(en.advice)).toBe(true);
      expect(en.detail).toBe(detailEnglish);
      expect(fr.detail).toBe(detailFrench);
      expect(en.title).toBe(detailEnglish ? `${english}\n${detailEnglish}` : english);
      expect(fr.title).toBe(detailFrench ? `${french}\n${detailFrench}` : french);
      // No DICOM word or code in the sentences; the detail is apart.
      for (const text of [en.message, fr.message]) {
        expect(text).not.toMatch(/DIMSE|DICOM|C-MOVE|0x[0-9A-F]/i);
      }
      expectNoIdentifiers(en.title);
      expectNoIdentifiers(fr.title);
    }
  );

  test('the technical lines', () => {
    const line = (failure: PacsRetrieveFailure, language: 'en-US' | 'fr') =>
      pacsRetrieveFailureText(failure, pacsRetrieveTranslator(language)).detail;
    expect(line(REFUSED, 'en-US')).toBe(STATUS_DETAIL_EN);
    expect(line(REFUSED, 'fr')).toBe(STATUS_DETAIL_FR);
    expect(line(UNREACHABLE, 'en-US')).toBe(CONNECTION_DETAIL_EN);
    expect(line(UNREACHABLE, 'fr')).toBe(CONNECTION_DETAIL_FR);
    const rejected = { ...REFUSED, ...REJECTED } as PacsRetrieveFailure;
    expect(line(rejected, 'en-US')).toBe(
      'Technical detail: the PACS rejected the DICOM association.'
    );
    expect(line(rejected, 'fr')).toBe("Détail technique : le PACS a rejeté l'association DICOM.");
    expect(line(TIMED_OUT, 'fr')).toBeNull();
  });

  test('a partial retrieval does not say that the other series were refused', () => {
    for (const language of ['en-US', 'fr'] as const) {
      const dropped = classifyPacsRetrieveFailure({ jobs: [arrivedJob('a'), unreachableJob('b')] });
      const text = pacsRetrieveFailureText(dropped, pacsRetrieveTranslator(language));
      expect(text.message).not.toMatch(/refus/i);
      expect(text.detail).toBe(language === 'fr' ? CONNECTION_DETAIL_FR : CONNECTION_DETAIL_EN);
      // One arrived, one failed, three still moving: only the count is stated.
      const moving_ = classifyPacsRetrieveFailure({
        jobs: [arrivedJob('a'), refusedJob('b'), moving, pending, pending],
      });
      expect(pacsRetrieveFailureText(moving_, pacsRetrieveTranslator(language)).headline).toBe(
        language === 'fr'
          ? 'Seules 1 des 5 séries ont été récupérées depuis le PACS.'
          : 'Only 1 of 5 series were retrieved from the PACS.'
      );
    }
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
      'Only 2 of 5 series were retrieved from the PACS. The exam on screen was not updated. Try again later. If it persists, contact the PACS team.',
      "Seules 2 des 5 séries ont été récupérées depuis le PACS. L'examen affiché n'a pas été mis à jour. Réessayez plus tard. Si le problème persiste, contactez l'équipe PACS.",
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

  test('falls back to English when a translation is missing, with the values filled in', () => {
    const t = (_key: string, options?: Record<string, unknown>) => String(options?.defaultValue);
    for (const [, failure, english, , detailEnglish] of MESSAGE_CASES) {
      if (failure) {
        expect(pacsRetrieveFailureText(failure, t).message).toBe(english);
        expect(pacsRetrieveFailureText(failure, t).detail).toBe(detailEnglish);
      }
    }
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
      'PacsRetrieveDetailAssociation',
      'PacsRetrieveDetailConnection',
      'PacsRetrieveDetailStatus',
      'PacsRetrieveNotStored',
      'PacsRetrievePartial',
      'PacsRetrieveRefused',
      'PacsRetrieveResultsKept',
      'PacsRetrieveTimedOut',
      'PacsRetrieveUnknown',
      'PacsRetrieveUnreachable',
      'PacsRetrieveViewerUnchanged',
    ]);
    // The only values a sentence takes: the counts and the status code.
    expect(new Set(Object.values(english).flatMap(names))).toEqual(
      new Set(['{{arrived}}', '{{total}}', '{{status}}'])
    );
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
