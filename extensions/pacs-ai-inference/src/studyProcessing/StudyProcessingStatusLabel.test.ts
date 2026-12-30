import { studyProcessingSummaryFixtures as fixtures } from '@pacs-ai/extension-core/src/studyProcessing/fixtures';
import type { StudyProcessingSummary } from '@pacs-ai/extension-core/src/studyProcessing/types';
import fr from '@pacs-ai/extension-core/src/locales/fr/StudyList.json';
import { statusWords } from './StudyProcessingStatusLabel';

jest.mock('@ohif/ui-next', () => ({ Icons: {} }));

const summary = (changes: Record<string, unknown>) =>
  ({
    ...fixtures[0],
    lifecycle: 'TERMINAL',
    phase: 'TERMINAL',
    outcome: 'SUCCESS',
    expectedModels: 7,
    completedModels: 7,
    failedModels: 0,
    skippedModels: 0,
    cancelledModels: 0,
    cancelledAt: null,
    examCoverage: undefined,
    ...changes,
  }) as StudyProcessingSummary;

/** The label as it reads in French; a status word as its key. */
function label(changes: Record<string, unknown>) {
  const { tone, key, options } = statusWords(summary(changes));
  const texts = fr as Record<string, string>;
  const text = texts[`${key}_${(options.count ?? 2) < 2 ? 'one' : 'other'}`] ?? texts[key] ?? key;
  return `${tone}: ${text
    .replace('{{count}}', String(options.count))
    .replace('{{total}}', String(options.total))}`;
}

const running = { phase: 'PROCESSING', outcome: null, lifecycle: 'PROCESSING' };
const partly = (seriesRead: number | null, seriesAnnounced: number | null) => ({
  examCoverage: { kind: 'partial', seriesRead, seriesAnnounced, reason: null },
});

test.each([
  [{}, 'completed: 7 résultats'],
  [
    { completedModels: 1, skippedModels: 6, outcome: 'SUCCESS_WITH_SKIPS' },
    'completed: 1 résultat',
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
  [{ phase: null, outcome: null, lifecycle: 'WAITING' }, 'waiting: RunStatus:waiting'],
])('%j says %s', (changes, words) => {
  expect(label(changes)).toBe(words);
});
