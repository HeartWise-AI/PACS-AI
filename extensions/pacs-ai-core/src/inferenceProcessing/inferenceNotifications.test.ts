import { studyProcessingSummaryFixtures } from '../studyProcessing/fixtures';
import type { StudyProcessingNotificationTransition } from '../studyProcessing/notificationTransitions';
import {
  addRecentInferenceNotification,
  applyStudyNotificationMetadata,
  getInferenceNotificationLabels,
  mergeStudyNotificationMetadata,
  needsStudyNotificationMetadata,
  createCandidatePollInferenceNotification,
  createStudyEventInferenceNotification,
  getInferenceNotificationPresentation,
  markAllInferenceNotificationsRead,
} from './inferenceNotifications';

const terminalTransition: StudyProcessingNotificationTransition = {
  deduplicationKey: 'study-1:run-1:7:terminal',
  kind: 'terminal',
  summary: {
    ...studyProcessingSummaryFixtures.success,
    studyInstanceUID: 'study-1',
    runId: 'run-1',
  },
};

describe('inference notifications', () => {
  test.each([
    ['SUCCESS', 'RunStatus:done', 'success'],
    ['SUCCESS_WITH_SKIPS', 'RunStatus:done_with_skips', 'success'],
    ['PARTIAL_SUCCESS', 'RunStatus:partial', 'info'],
    ['NO_RESULT', 'RunStatus:skipped', 'info'],
    ['FAILED', 'RunStatus:failed', 'error'],
    ['CANCELLED', 'RunStatus:cancelled', 'info'],
  ] as const)('presents the %s terminal outcome', (outcome, labelKey, tone) => {
    const notification = createStudyEventInferenceNotification(
      {
        ...terminalTransition,
        summary: { ...terminalTransition.summary, outcome },
      },
      undefined,
      1000,
      false
    );

    expect(getInferenceNotificationPresentation(notification)).toEqual(
      expect.objectContaining({ labelKey, tone })
    );
  });

  test.each(['SUCCESS', 'SUCCESS_WITH_SKIPS'] as const)(
    'never announces a provisional result as completed (%s)',
    outcome => {
      const summary = { ...terminalTransition.summary, outcome };
      const provisional = createStudyEventInferenceNotification(
        {
          ...terminalTransition,
          summary: {
            ...summary,
            examCoverage: { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' },
          },
        },
        undefined,
        1000,
        false
      );
      expect(getInferenceNotificationPresentation(provisional)).toEqual({
        labelKey: 'ProcessingProvisional',
        titleKey: 'ProcessingProvisionalExam',
        tone: 'info',
      });

      // The result of the whole exam, and one without coverage, are announced as before.
      const whole = createStudyEventInferenceNotification(
        {
          ...terminalTransition,
          summary: {
            ...summary,
            examCoverage: { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: null },
          },
        },
        undefined,
        1000,
        false
      );
      const before = createStudyEventInferenceNotification(
        { ...terminalTransition, summary },
        undefined,
        1000,
        false
      );
      expect(getInferenceNotificationPresentation(whole).tone).toBe('success');
      expect(getInferenceNotificationPresentation(before).tone).toBe('success');
      expect(before).not.toHaveProperty('examCoverage');
    }
  );

  it('keeps the outcome of a provisional run that failed', () => {
    const failed = createStudyEventInferenceNotification(
      {
        ...terminalTransition,
        summary: {
          ...terminalTransition.summary,
          outcome: 'FAILED',
          examCoverage: { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' },
        },
      },
      undefined,
      1000,
      false
    );
    expect(getInferenceNotificationPresentation(failed).tone).toBe('error');
  });

  test.each(['en-US', 'fr', 'es', 'de', 'ar'])(
    'the words of a provisional notification exist in %s',
    locale => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const words = require(`../locales/${locale}/StudyList.json`);
      expect(words.ProcessingProvisional).toEqual(expect.stringMatching(/\S/));
      expect(words.ProcessingProvisionalExam).toEqual(expect.stringMatching(/\S/));
    }
  );

  it('enriches a study event only from supplied visible-worklist metadata', () => {
    const notification = createStudyEventInferenceNotification(
      terminalTransition,
      {
        studyInstanceUID: 'study-1',
        patientName: 'Visible patient',
        modalitiesInStudy: 'XA',
      },
      1000,
      false
    );

    expect(notification).toEqual(
      expect.objectContaining({
        deduplicationKey: 'study-1:run-1:7:terminal',
        patientName: 'Visible patient',
        modalitiesInStudy: 'XA',
        source: 'study-event',
      })
    );
  });

  it('keeps safe null metadata when the event study is not visible', () => {
    const notification = createStudyEventInferenceNotification(
      terminalTransition,
      undefined,
      1000,
      false
    );

    expect(notification.patientName).toBeNull();
    expect(notification.modalitiesInStudy).toBeNull();
  });

  it('deduplicates by the complete run notification identity and stays bounded', () => {
    const first = createStudyEventInferenceNotification(terminalTransition, undefined, 1000, false);
    const second = createStudyEventInferenceNotification(
      {
        ...terminalTransition,
        deduplicationKey: 'study-2:run-2:3:terminal',
        summary: {
          ...terminalTransition.summary,
          studyInstanceUID: 'study-2',
          runId: 'run-2',
          version: 3,
        },
      },
      undefined,
      2000,
      false
    );

    const withFirst = addRecentInferenceNotification([], first, 1);
    expect(addRecentInferenceNotification(withFirst, first, 1)).toBe(withFirst);
    expect(addRecentInferenceNotification(withFirst, second, 1)).toEqual([second]);
  });

  it('keeps only the most recent bounded notifications and marks them read', () => {
    const notifications = Array.from({ length: 25 }, (_, index) =>
      createStudyEventInferenceNotification(
        {
          ...terminalTransition,
          deduplicationKey: `study-${index}:run-${index}:7:terminal`,
          summary: {
            ...terminalTransition.summary,
            studyInstanceUID: `study-${index}`,
            runId: `run-${index}`,
          },
        },
        undefined,
        index,
        false
      )
    ).reduce(
      (recent, notification) => addRecentInferenceNotification(recent, notification, 20),
      []
    );

    expect(notifications).toHaveLength(20);
    expect(notifications[0].studyInstanceUID).toBe('study-24');
    expect(notifications[19].studyInstanceUID).toBe('study-5');
    expect(markAllInferenceNotificationsRead(notifications).every(item => item.read)).toBe(true);
  });

  it('keeps terminal outcome and attention presentation independent', () => {
    const terminal = createStudyEventInferenceNotification(
      terminalTransition,
      undefined,
      1000,
      false
    );
    const attention = createStudyEventInferenceNotification(
      {
        ...terminalTransition,
        deduplicationKey: 'study-1:run-1:7:attention',
        kind: 'attention',
      },
      undefined,
      1000,
      false
    );

    expect(getInferenceNotificationPresentation(terminal).labelKey).toBe('RunStatus:done');
    expect(getInferenceNotificationPresentation(attention).labelKey).toBe(
      'ProcessingRequiresAttention'
    );
  });

  it.each([
    ['NO_RESULT', 'RunStatus:skipped'],
    ['success_with_skips', 'RunStatus:done_with_skips'],
    // Not known to this viewer: the coarser status is used.
    ['NEW_OUTCOME', 'RunStatus:done'],
    [null, 'RunStatus:done'],
  ])('reads the outcome %s of a polled candidate', (outcome, labelKey) => {
    const notification = createCandidatePollInferenceNotification(
      {
        candidateId: 'candidate-1',
        studyInstanceUID: 'study-1',
        patientId: '',
        modalitiesInStudy: 'XA',
        processingStatus: 'completed',
        processingStatusAt: 1,
        outcome: outcome as never,
      },
      1000,
      false
    );
    expect(getInferenceNotificationPresentation(notification).labelKey).toBe(labelKey);
  });

  it('adapts candidate polling only as a temporary rollback source', () => {
    const notification = createCandidatePollInferenceNotification(
      {
        candidateId: 'candidate-1',
        studyInstanceUID: 'study-1',
        patientId: 'Fallback patient',
        modalitiesInStudy: 'US',
        processingStatus: 'failed',
        processingStatusAt: 100,
      },
      1000,
      false
    );

    expect(notification).toEqual(
      expect.objectContaining({
        source: 'candidate-poll',
        outcome: 'FAILED',
        deduplicationKey: 'candidate:candidate-1:100',
      })
    );
  });

  describe('study metadata resolved from the server', () => {
    const t = (key: string, options: Record<string, unknown> = {}) =>
      [key, ...Object.values(options)].join('|');
    const resolved = {
      accessionNumber: 'SYN-ACC-42',
      modalitiesInStudy: 'US',
      patientId: 'SYN-0001',
      patientName: 'SYNTHETIC^PATIENT',
      studyInstanceUID: 'study-1',
    };
    const unresolved = createStudyEventInferenceNotification(
      terminalTransition,
      undefined,
      1000,
      false
    );

    it('fills the missing labels of the matching notifications in place', () => {
      const other = { ...unresolved, deduplicationKey: 'other', studyInstanceUID: 'study-2' };
      const notifications = [unresolved, other];

      const next = applyStudyNotificationMetadata(notifications, resolved);

      expect(needsStudyNotificationMetadata(unresolved)).toBe(true);
      expect(next[0]).toEqual(
        expect.objectContaining({
          deduplicationKey: unresolved.deduplicationKey,
          patientName: 'SYNTHETIC^PATIENT',
          patientId: 'SYN-0001',
          accessionNumber: 'SYN-ACC-42',
          modalitiesInStudy: 'US',
          read: false,
        })
      );
      expect(needsStudyNotificationMetadata(next[0])).toBe(false);
      expect(next[1]).toBe(other);
      expect(applyStudyNotificationMetadata(next, resolved)).toBe(next);
    });

    it('keeps what the work list already supplied', () => {
      const fromWorklist = { ...unresolved, patientName: 'Visible patient' };

      expect(mergeStudyNotificationMetadata(fromWorklist, resolved)).toEqual(
        expect.objectContaining({ patientName: 'Visible patient', modalitiesInStudy: 'US' })
      );
      expect(mergeStudyNotificationMetadata(fromWorklist, null)).toBe(fromWorklist);
    });

    it('labels a resolved study with its patient and modalities', () => {
      expect(
        getInferenceNotificationLabels(mergeStudyNotificationMetadata(unresolved, resolved), t)
      ).toEqual({ primary: 'SYNTHETIC^PATIENT', secondary: 'US' });
    });

    it('falls back to the MRN when the study has no patient name', () => {
      expect(
        getInferenceNotificationLabels(
          mergeStudyNotificationMetadata(unresolved, { ...resolved, patientName: null }),
          t
        )
      ).toEqual({ primary: 'SYN-0001', secondary: 'US' });
    });

    it('identifies an unresolved study by its accession number', () => {
      expect(
        getInferenceNotificationLabels({ ...unresolved, accessionNumber: 'SYN-ACC-42' }, t)
      ).toEqual({
        primary: 'ProcessingNotificationUnknownStudy',
        secondary: 'ProcessingNotificationAccession|SYN-ACC-42',
      });
    });

    it('identifies an unresolved study by the end of its study UID', () => {
      expect(
        getInferenceNotificationLabels(
          { ...unresolved, studyInstanceUID: '1.2.826.0.1.3680043.8.498.12345678' },
          t
        )
      ).toEqual({
        primary: 'ProcessingNotificationUnknownStudy',
        secondary: 'ProcessingNotificationStudyReference|12345678',
      });
    });

    it('keeps the generic wording only when there is nothing to show', () => {
      expect(getInferenceNotificationLabels({ ...unresolved, studyInstanceUID: '' }, t)).toEqual({
        primary: 'ProcessingNotificationUnknownStudy',
        secondary: 'ProcessingNotificationUnknownModality',
      });
    });
  });
});
