import { studyProcessingSummaryFixtures as fixtures } from '@pacs-ai/extension-core/src/studyProcessing/fixtures';
import type { StudyProcessingSummary } from '@pacs-ai/extension-core/src/studyProcessing/types';
import { processingSortMetadata } from './processingSort';
import { sortWorklistStudies } from './sortStudies';

const names = Object.keys(fixtures) as Array<keyof typeof fixtures>;
const studies = names.map(name => ({ studyInstanceUID: name, studyDate: '20261201' }));
const uids = names as string[];
const read =
  (summaries: Record<string, StudyProcessingSummary>) =>
  (wanted: string[]): Array<StudyProcessingSummary | undefined> =>
    wanted.map(uid => summaries[uid]);

function sorted(direction: 'asc' | 'desc', summaries = fixtures as never) {
  const metadata = processingSortMetadata('processingStatus', uids, read(summaries), null);
  return sortWorklistStudies(studies, { key: 'processingStatus', direction }, study =>
    metadata?.get(study.studyInstanceUID)
  ).map(study => study.studyInstanceUID);
}

const ORDER = [
  'waiting',
  'retrieving',
  'queued',
  'processing',
  'failed',
  'cancelled',
  'noResult',
  'partialSuccess',
  'successWithSkips',
  'success',
];

describe('sorting the Status column', () => {
  it('sorts by the status shown, not by the phase of the run', () => {
    expect(sorted('asc')).toEqual(ORDER);
    expect(sorted('desc')).toEqual([...ORDER].reverse());
  });

  it('uses the rank of the backend when it sends one', () => {
    expect(
      sorted('asc', { ...fixtures, success: { ...fixtures.success, outcomeRank: 1 } } as never)
    ).toEqual(['waiting', 'success', ...ORDER.slice(1, -1)]);
  });

  it('keeps its result while nothing it sorts by has changed', () => {
    const first = processingSortMetadata('processingStatus', uids, read(fixtures), null);
    const progressed = {
      ...fixtures,
      processing: { ...fixtures.processing, completedModels: 2, updatedAt: '2026-12-21T00:00:00Z' },
    };
    expect(processingSortMetadata('processingStatus', uids, read(progressed), first)).toBe(first);
    const ended = { ...fixtures, processing: fixtures.failed };
    expect(processingSortMetadata('processingStatus', uids, read(ended), first)).not.toBe(first);
    expect(processingSortMetadata('processingUpdated', uids, read(progressed), first)).not.toBe(
      first
    );
  });

  it('is not computed for the other columns', () => {
    const summaries = jest.fn();
    expect(processingSortMetadata('patientName', uids, summaries, null)).toBeNull();
    expect(summaries).not.toHaveBeenCalled();
  });
});
