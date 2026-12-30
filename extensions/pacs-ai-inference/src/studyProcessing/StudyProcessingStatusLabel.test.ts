import type { WorklistStudyStatusDTO } from '@pacs-ai/extension-core/src/studyProcessing/restDTO';
import { mapWorklistStudyStatus } from '@pacs-ai/extension-core/src/studyProcessing/restMapper';
import fr from '@pacs-ai/extension-core/src/locales/fr/StudyList.json';
import { statusWords } from './StudyProcessingStatusLabel';

jest.mock('@ohif/ui-next', () => ({ Icons: {} }));

/** A status as the viewer has it from the status route. */
const summary = (changes: Partial<WorklistStudyStatusDTO>) =>
  mapWorklistStudyStatus({
    studyInstanceUID: '1.2.3',
    ingestionStatus: 'RETRIEVED',
    retrievalState: null,
    retrievalError: null,
    runId: 'run-1',
    runNumber: 1,
    trigger: 'AUTO',
    phase: 'TERMINAL',
    outcome: 'SUCCESS',
    attentionRequired: false,
    attentionReasons: [],
    expectedModels: 7,
    pendingModels: 0,
    queuedModels: 0,
    runningModels: 0,
    completedModels: 7,
    failedModels: 0,
    skippedModels: 0,
    cancelledModels: 0,
    activeModels: 0,
    version: 1,
    startedAt: null,
    completedAt: null,
    updatedAt: '2026-12-30T10:00:00Z',
    ...changes,
  });

/** The label as it reads in French; a status word as its key. */
function label(changes: Partial<WorklistStudyStatusDTO>) {
  const { tone, key, options } = statusWords(summary(changes));
  const texts = fr as Record<string, string>;
  const text = texts[`${key}_${(options.count ?? 2) < 2 ? 'one' : 'other'}`] ?? texts[key] ?? key;
  return `${tone}: ${text
    .replace('{{count}}', String(options.count))
    .replace('{{total}}', String(options.total))}`;
}

const running = { phase: 'PROCESSING', outcome: null } as const;
const partly = (seriesRead: number | null, seriesAnnounced: number | null) => ({
  examCoverage: { kind: 'partial', seriesRead, seriesAnnounced, reason: null },
});

test.each<[Partial<WorklistStudyStatusDTO>, string]>([
  [{}, 'completed: RunStatus:done'],
  [
    { completedModels: 1, skippedModels: 6, outcome: 'SUCCESS_WITH_SKIPS' },
    'completed: RunStatus:done',
  ],
  [{ ...running, completedModels: 1, expectedModels: 2 }, 'processing: En cours, 1 sur 2'],
  [{ ...running, completedModels: 0, expectedModels: 0 }, 'processing: RunStatus:running'],
  [partly(8, 14), 'partial: Provisoire, 8 séries sur 14'],
  // The total is not known, or says nothing.
  [partly(8, null), 'partial: StudyLabelProvisional'],
  [partly(8, 8), 'partial: StudyLabelProvisional'],
  [{ completedModels: 6, failedModels: 1, outcome: 'PARTIAL_SUCCESS' }, 'failed: 1 échec sur 7'],
  [{ completedModels: 0, failedModels: 7, outcome: 'FAILED' }, 'failed: 7 échecs sur 7'],
  [{ completedModels: 0, failedModels: 0, outcome: 'FAILED' }, 'failed: RunStatus:failed'],
  [{ phase: null, outcome: null }, 'waiting: RunStatus:waiting'],
])('%j says %s', (changes, words) => {
  expect(label(changes)).toBe(words);
});
