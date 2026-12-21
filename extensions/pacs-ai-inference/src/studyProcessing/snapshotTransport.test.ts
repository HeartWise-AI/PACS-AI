import {
  createFixtureStudyProcessingSnapshotTransport,
  createRESTStudyProcessingSnapshotTransport,
} from './snapshotTransport';
import type { StudyProcessingRESTRepository } from '@pacs-ai/extension-core/src/studyProcessing/restRepository';
import { studyProcessingSummaryFixtures } from '@pacs-ai/extension-core/src/studyProcessing/fixtures';

describe('study processing snapshot transport', () => {
  test('loads one bounded REST snapshot for the visible studies', async () => {
    const loadWorklistStudyStatuses = jest.fn().mockResolvedValue({
      summaries: [studyProcessingSummaryFixtures.processing],
      limit: 2,
      offset: 0,
      hasMore: false,
    });
    const repository = {
      loadWorklistStudyStatuses,
    } as unknown as StudyProcessingRESTRepository;
    const transport = createRESTStudyProcessingSnapshotTransport(repository);

    const summaries = await transport.loadVisibleStudySnapshot(['1.2.3', '4.5.6']);

    expect(summaries).toEqual([studyProcessingSummaryFixtures.processing]);
    expect(loadWorklistStudyStatuses).toHaveBeenCalledWith({
      studyInstanceUIDs: ['1.2.3', '4.5.6'],
      limit: 2,
      offset: 0,
    });
  });

  test('loads a long list in several requests, one after the other', async () => {
    let running = 0;
    const loadWorklistStudyStatuses = jest.fn(async ({ studyInstanceUIDs, limit }) => {
      expect(++running).toBe(1);
      await Promise.resolve();
      running--;
      expect(limit).toBe(studyInstanceUIDs.length);
      return {
        summaries: studyInstanceUIDs.map((studyInstanceUID: string) => ({
          ...studyProcessingSummaryFixtures.success,
          studyInstanceUID,
        })),
      };
    });
    const transport = createRESTStudyProcessingSnapshotTransport({
      loadWorklistStudyStatuses,
    } as unknown as StudyProcessingRESTRepository);
    const uids = Array.from({ length: 120 }, (_, index) => `1.2.${index}`);

    const summaries = await transport.loadVisibleStudySnapshot(uids);
    expect(summaries.map(summary => summary.studyInstanceUID)).toEqual(uids);
    expect(loadWorklistStudyStatuses.mock.calls.map(([request]) => request.limit)).toEqual([
      50, 50, 20,
    ]);
  });

  test('does not make a full-tenant REST request when no studies are visible', async () => {
    const loadWorklistStudyStatuses = jest.fn();
    const repository = {
      loadWorklistStudyStatuses,
    } as unknown as StudyProcessingRESTRepository;
    const transport = createRESTStudyProcessingSnapshotTransport(repository);

    await expect(transport.loadVisibleStudySnapshot([])).resolves.toEqual([]);
    expect(loadWorklistStudyStatuses).not.toHaveBeenCalled();
  });

  test('keeps fixture snapshots behind the same transport contract', async () => {
    const transport = createFixtureStudyProcessingSnapshotTransport();

    const summaries = await transport.loadVisibleStudySnapshot(['fixture-study']);

    expect(summaries).toHaveLength(1);
    expect(summaries[0].studyInstanceUID).toBe('fixture-study');
  });
});
