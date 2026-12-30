import i18n from 'i18next';
import {
  countsLine,
  examAwaitsResults,
  examChips,
  examInProgress,
  isProvisionalExecution,
  PROVISIONAL_REFRESH_MS,
  withProvisionalMark,
  failureReason,
  formatDateTime,
  formatElapsed,
  launchedBySummary,
  noResultText,
  readablePersonName,
  shortModelLabel,
  skipReasonLabel,
  STATE_CLASSES,
  stateLabel,
} from './presentation';
import { exam, model, NOW, translate as t, translateFrench as tFrench } from './testSupport';

describe('AI predictions presentation', () => {
  test('short model labels', () => {
    expect(
      [
        'DeepCORO-JEPA',
        'DeepCORO-SYNTAX',
        'DeepCORO_MACE',
        'CathEF-CLIP',
        'DeepRV-CLIP',
        'PanEcho',
        'DeepCORO-SCAD',
      ].map(shortModelLabel)
    ).toEqual(['JEPA', 'SYNTAX', 'MACE', 'CathEF', 'DeepRV', 'PanEcho', 'SCAD']);
  });

  test('one chip per model with its latest state written out', () => {
    const chips = examChips(
      exam({
        models: [
          model(),
          model({ modelName: 'CathEF-CLIP', state: 'waiting' }),
          model({ modelName: 'PanEcho', state: 'running', startedAt: '2026-11-16T09:59:42Z' }),
          model({ modelName: 'DeepRV-CLIP', state: 'failed' }),
          model({ modelName: 'DeepCORO-SYNTAX', state: 'skipped' }),
          model({ modelName: 'DeepCORO-CTO', state: 'cancelled' }),
        ],
      }),
      NOW.getTime(),
      t
    );
    expect(chips.map(chip => chip.text)).toEqual([
      'JEPA ✓',
      'CathEF waiting',
      'PanEcho running 0:18',
      'DeepRV failed',
      'SYNTAX skipped',
      'CTO cancelled',
    ]);
    expect(chips.map(chip => chip.state)).toEqual([
      'completed',
      'waiting',
      'running',
      'failed',
      'skipped',
      'cancelled',
    ]);
    expect(chips[3].label).toBe('DeepRV-CLIP: Failed');
  });

  test('a fully completed exam collapses into one chip', () => {
    const chips = examChips(
      exam({ models: ['A', 'B', 'C'].map(name => model({ modelName: name })) }),
      NOW.getTime(),
      t
    );
    expect(chips).toHaveLength(1);
    expect(chips[0].text).toBe('3 of 3 ✓');
  });

  test('counts line and elapsed time', () => {
    expect(
      countsLine(
        {
          total: 6,
          completed: 4,
          waiting: 1,
          queued: 0,
          running: 0,
          failed: 1,
          skipped: 0,
          cancelled: 0,
        },
        t
      )
    ).toBe('4 completed · 1 waiting · 1 failed');
    expect(formatElapsed('2026-11-16T08:58:05Z', NOW.getTime())).toBe('1:01:55');
    expect(formatElapsed(null, NOW.getTime())).toBeNull();
  });

  test('launched by: automatic with a rerun, a single user, unknown users', () => {
    expect(
      launchedBySummary(
        [
          {
            kind: 'automatic',
            trigger: 'AUTO',
            userId: null,
            name: null,
            you: false,
            runs: 1,
            firstAt: '',
          },
          {
            kind: 'user',
            trigger: 'VIEWER_REQUEST',
            userId: 'u-2',
            name: 'Dr Synthetic',
            you: false,
            runs: 1,
            firstAt: '',
          },
        ],
        t
      )
    ).toEqual({ primary: 'Automatic', detail: '+ Dr Synthetic (1 rerun)' });
    expect(
      launchedBySummary(
        [
          {
            kind: 'user',
            trigger: 'VIEWER_REQUEST',
            userId: 'u-1',
            name: 'Me',
            you: true,
            runs: 2,
            firstAt: '',
          },
        ],
        t
      )
    ).toEqual({ primary: 'You', detail: 'from the viewer' });
    expect(
      launchedBySummary(
        [
          {
            kind: 'automatic',
            trigger: 'AUTO',
            userId: null,
            name: null,
            you: false,
            runs: 1,
            firstAt: '',
          },
          {
            kind: 'user',
            trigger: 'MANUAL_REPROCESS',
            userId: 'u-2',
            name: null,
            you: false,
            runs: 2,
            firstAt: '',
          },
          {
            kind: 'user',
            trigger: 'VIEWER_REQUEST',
            userId: 'u-3',
            name: 'Dr B',
            you: false,
            runs: 1,
            firstAt: '',
          },
        ],
        t
      ).detail
    ).toBe('+ 2 others (3 reruns)');
    expect(launchedBySummary([], t).primary).toBe('—');
  });

  test('no-result text explains the state', () => {
    expect(noResultText(model({ state: 'waiting' }), t)).toBe('Exam still receiving images');
    expect(
      noResultText(
        model({ state: 'skipped', skipReason: { code: 'REQUIRED_SERIES_MISSING', message: null } }),
        t
      )
    ).toBe('No result. The images this model needs are missing');
    expect(noResultText(model({ state: 'failed', errorMessage: 'Container exited' }), t)).toBe(
      'The run failed.'
    );
    expect(noResultText(model({ state: 'failed' }), tFrench)).toBe('L’exécution a échoué.');
  });

  // The texts of api-pacs, study-service and the model containers.
  test.each([
    ['Cancelled by user', 'It was cancelled', 'Elle a été annulée'],
    [
      'Processing exceeded the configured soft time limit of 1800 seconds',
      'It took too long',
      'Elle a pris trop de temps',
    ],
    ['STALE: no result from its worker within the time limit', 'It took too long', null],
    ['timed out (gave up after 4 attempts)', 'It took too long', null],
    [
      'Model container returned HTTP 503: {"detail": "x"} (gave up after 4 attempts)',
      'The model was not available',
      'Le modèle n’était pas disponible',
    ],
    ['Managed inference admission timed out', 'The model was not available', null],
    ["Model 'CathEF' is not configured", 'The model was not available', null],
    ['Model X failed: Models not initialized', 'The model was not available', null],
    ['{"success": false, "errorCode": "MODEL_RESTARTING"}', 'The model was not available', null],
    [
      'Model X failed: No valid DICOM files found',
      'The exam has no video or image that the model can read',
      'L’examen n’a pas de vidéo ou d’image que le modèle peut lire',
    ],
    [
      'ValueError: Unreadable video',
      'The exam has no video or image that the model can read',
      null,
    ],
    [
      "Model 'PanEcho' does not support modality 'angiogram'",
      'The model does not support this input',
      'Le modèle ne prend pas en charge ces données',
    ],
    [
      'Model X failed: CUDA out of memory. Tried to allocate 2.00 GiB',
      'The model ran out of memory',
      'Le modèle a manqué de mémoire',
    ],
    [
      'HTTP 413: {"errorCode": "PAYLOAD_TOO_LARGE"}',
      'The exam is too large for the model',
      'L’examen est trop volumineux pour le modèle',
    ],
    [
      'DICOM fetch failed: http://orthanc.invalid:8042/tools/find',
      'The images of the exam could not be read',
      'Les images de l’examen n’ont pas pu être lues',
    ],
    [
      'The study was not sent to the model in time. Run the model again if the result is still needed.',
      'The exam was not sent to the model',
      'L’examen n’a pas été envoyé au modèle',
    ],
  ])('a known error has its own text: %s', (errorMessage, english, french) => {
    const failed = model({ modelName: 'CardioSyntax', state: 'failed', errorMessage });
    expect(failureReason(failed, t)).toBe(english);
    expect(noResultText(failed, t)).toBe(`The run failed. ${english}`);
    if (french) {
      expect(noResultText(failed, tFrench)).toBe(`L’exécution a échoué. ${french}`);
    }
  });

  // Invented, with what must never reach the screen.
  test.each([
    'Traceback (most recent call last): File "/app/src/run.py", line 88, in execute raise ValueError("/data/1.2.3.4.5/1.dcm")',
    'Model returned HTTP 500: {"detail": "FileNotFoundError: \'/tmp/job_9f8a7c/patient_MRN00000/1.2.3.4.5.dcm\'"}',
    'POST http://model.invalid:8000/predict?study=1.2.3.4.5 (job 00000000-0000-4000-8000-000000000000) returned 418: {"status": "x"}',
    'Model returned HTTP 422: [1, 2, 3]',
    'HTTP 422: [null]',
    'HTTP 422: {"detail": "for SYNTHETIC^PATIENT", "debug": {"message": "at /app/infer.py:91"}}',
    'Authorization: Bearer invented-token',
    'Study was not cancelled by user SYN-1',
    '<img src=x onerror=alert(1)>',
    '{"predictions": {"a": [1, 2]}}',
    'x'.repeat(900),
  ])('any other error says only that the run failed: %s', errorMessage => {
    const failed = model({ state: 'failed', errorMessage });
    expect(noResultText(failed, t)).toBe('The run failed.');
    expect(noResultText(failed, tFrench)).toBe('L’exécution a échoué.');
    expect(failureReason(failed, t)).toBeNull();
  });

  test('a known error in a hostile message shows its own text and nothing of the message', () => {
    const errorMessage =
      'Traceback File "/app/x.py": CUDA out of memory for study 1.2.3.4.5 at http://model.invalid';
    expect(failureReason(model({ state: 'failed', errorMessage }), t)).toBe(
      'The model ran out of memory'
    );
  });

  test('a skipped run shows the text of its code, never the stored message or an unknown code', () => {
    const skipped = (code: string, modelName = 'PanEcho') =>
      model({
        modelName,
        state: 'skipped',
        skipReason: { code, message: 'File "/app/x.py" 1.2.3.4.5' },
      });
    expect(failureReason(skipped('NO_USABLE_DICOM'), t)).toBe('No usable images in the exam');
    const noCoronary = skipped('NO_USABLE_DICOM', 'DeepCORO-JEPA');
    expect(failureReason(noCoronary, t)).toBe(
      'No diagnostic left or right coronary contrast video was identified'
    );
    expect(noResultText(noCoronary, tFrench)).toBe(
      'Aucun résultat. Aucune vidéo diagnostique avec contraste de la coronaire gauche ou droite n’a été identifiée'
    );
    expect(noResultText(skipped('INPUT_QC_FAILED'), tFrench)).toBe(
      'Aucun résultat. La qualité des images est insuffisante pour ce modèle'
    );
    expect(noResultText(skipped('/app/x.py'), t)).toBe('No result.');
  });

  test('DICOM person names are readable', () => {
    expect(readablePersonName('SYNTHETIC^PATIENT^^')).toBe('SYNTHETIC PATIENT');
    expect(readablePersonName(null)).toBeNull();
  });

  test('a stalled model is a grey "never ran" chip, announced as "did not run"', () => {
    const stalledExam = exam({
      active: false,
      models: [
        model(),
        model({ modelName: 'CathEF-CLIP', state: 'stalled', cancellable: true, completedAt: null }),
        model({
          modelName: 'DeepRV-CLIP',
          state: 'expired',
          completedAt: null,
          skipReason: { code: 'EXPIRED_NEVER_RAN', message: null },
        }),
      ],
    });
    const chips = examChips(stalledExam, NOW.getTime(), t);
    expect(chips.map(chip => [chip.state, chip.text, chip.label])).toEqual([
      ['completed', 'JEPA ✓', 'DeepCORO-JEPA: Completed'],
      ['stalled', 'CathEF never ran', 'CathEF-CLIP: did not run'],
      ['expired', 'DeepRV expired', 'DeepRV-CLIP: Expired'],
    ]);
    expect(STATE_CLASSES.stalled).toContain('text-[#D6DAD2]');
    expect(STATE_CLASSES.expired).toContain('text-[#BDBDBD]');
    expect(stateLabel('stalled', t)).toBe('Never ran');
    expect(countsLine(stalledExam.counts, t)).toBe('1 completed · 1 never ran · 1 expired');
    expect(noResultText(stalledExam.models[1], t)).toBe('No result. It never ran.');
    expect(noResultText(stalledExam.models[2], t)).toBe(
      'No result. Closed automatically because it did not complete in time'
    );
    expect(skipReasonLabel('EXPIRED_NEVER_RAN', t)).toBe(
      'Closed automatically because it did not complete in time'
    );
  });

  test('an exam whose only unfinished models are stalled is not in progress', () => {
    const stalled = model({ modelName: 'CathEF-CLIP', state: 'stalled', completedAt: null });
    expect(examInProgress(exam({ models: [model(), stalled] }))).toBe(false);
    // Even if a client trusted an older server that still counted it active.
    expect(examInProgress(exam({ active: true, models: [model(), stalled] }))).toBe(false);
    expect(
      examInProgress(exam({ models: [stalled, model({ modelName: 'PanEcho', state: 'running' })] }))
    ).toBe(true);
    expect(examInProgress(exam({ models: [model({ state: 'queued' })] }))).toBe(true);
  });

  test('dates and times follow the language of the viewer, not of the browser', () => {
    const { language } = i18n;
    i18n.language = 'fr';
    expect(formatDateTime('2026-12-25T17:54:11')).toEqual({ time: '17:54', date: '25/12/2026' });
    expect(formatDateTime('not a date')).toEqual({ time: '—', date: '' });
    i18n.language = language;
  });
});

describe('a provisional result on the AI Predictions page', () => {
  const PARTIAL = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
  const WHOLE = { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: 'complete_exam' };
  // The words of the namespace AIModelButton, as written when a translation is missing.
  const tProvisional = (key: string, options: Record<string, unknown> = {}) =>
    String(options.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_match, name) =>
      String(options[name])
    );

  test('only an execution that has a result can be provisional', () => {
    expect(isProvisionalExecution(model({ examCoverage: PARTIAL }))).toBe(true);
    expect(isProvisionalExecution(model({ examCoverage: WHOLE }))).toBe(false);
    expect(isProvisionalExecution(model())).toBe(false);
    for (const state of [
      'waiting',
      'queued',
      'running',
      'failed',
      'skipped',
      'cancelled',
    ] as const) {
      expect(isProvisionalExecution(model({ state, examCoverage: PARTIAL }))).toBe(false);
    }
  });

  test('its chip says provisional, and the exam never collapses into "N of N"', () => {
    const models = [
      model({ examCoverage: PARTIAL }),
      model({ modelName: 'CathEF-CLIP' }),
      model({ modelName: 'PanEcho', examCoverage: WHOLE }),
    ];
    const chips = examChips(exam({ models }), NOW.getTime(), t, tProvisional);

    expect(chips.map(chip => chip.text)).toEqual(['JEPA provisional', 'CathEF ✓', 'PanEcho ✓']);
    expect(chips.map(chip => chip.provisional ?? false)).toEqual([true, false, false]);
    expect(chips[0].label).toBe('DeepCORO-JEPA: Provisional');

    // The same exam once every result is final: the one chip of before.
    const final = examChips(
      exam({ models: models.map(item => ({ ...item, examCoverage: WHOLE })) }),
      NOW.getTime(),
      t,
      tProvisional
    );
    expect(final.map(chip => chip.text)).toEqual(['3 of 3 ✓']);
    expect(
      examChips(
        exam({ models: models.map(item => ({ ...item, examCoverage: undefined })) }),
        NOW.getTime(),
        t
      ).map(chip => chip.text)
    ).toEqual(['3 of 3 ✓']);
  });

  test('the counts under the chips tell provisional results from completed ones', () => {
    const counts = exam({ models: [model(), model({ modelName: 'CathEF-CLIP' })] }).counts;
    expect(countsLine(counts, t)).toBe('2 completed');
    expect(countsLine(counts, t, { count: 0, word: 'Provisional' })).toBe('2 completed');
    expect(countsLine(counts, t, { count: 1, word: 'Provisional' })).toBe(
      '1 completed · Provisional (1)'
    );
    expect(countsLine(counts, t, { count: 2, word: 'Provisional' })).toBe('Provisional (2)');
  });

  test('a key result says provisional first; a final one is unchanged', () => {
    const provisional = model({ examCoverage: PARTIAL });
    expect(withProvisionalMark(provisional, 'SYNTAX 12', tProvisional)).toBe(
      'Provisional — exam still arriving (4 of 6 series) · SYNTAX 12'
    );
    expect(withProvisionalMark(provisional, null, tProvisional)).toBe(
      'Provisional — exam still arriving (4 of 6 series)'
    );
    expect(
      withProvisionalMark(
        model({ examCoverage: { ...PARTIAL, seriesAnnounced: 4 } }),
        'SYNTAX 12',
        tProvisional
      )
    ).toBe('Provisional — exam still arriving · SYNTAX 12');
    expect(withProvisionalMark(model(), 'SYNTAX 12', tProvisional)).toBe('SYNTAX 12');
    expect(withProvisionalMark(model({ examCoverage: WHOLE }), null, tProvisional)).toBeNull();
  });

  test('the page reads an exam again while a result shown is provisional, for a while', () => {
    const now = NOW.getTime();
    const recent = model({ examCoverage: PARTIAL, completedAt: '2026-11-16T09:55:00Z' });
    const shown = exam({ models: [recent] });
    expect(examInProgress(shown)).toBe(false);
    expect(examAwaitsResults(shown, now)).toBe(true);
    expect(examAwaitsResults(exam({ models: [model({ examCoverage: WHOLE })] }), now)).toBe(false);
    expect(examAwaitsResults(exam({ models: [model()] }), now)).toBe(false);
    // An exam that never completed is not read again for ever.
    expect(
      examAwaitsResults(shown, Date.parse('2026-11-16T09:55:00Z') + PROVISIONAL_REFRESH_MS + 1)
    ).toBe(false);
    expect(examAwaitsResults(exam({ models: [{ ...recent, completedAt: null }] }), now)).toBe(true);
  });
});
