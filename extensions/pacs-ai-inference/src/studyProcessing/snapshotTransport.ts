import { createVisibleStudyProcessingFixtureSnapshot } from './fixtureAdapter';
import {
  createStudyProcessingRESTRepository,
  type StudyProcessingRESTRepository,
} from '@pacs-ai/extension-core/src/studyProcessing/restRepository';
import type { StudyProcessingSummary } from '@pacs-ai/extension-core/src/studyProcessing/types';

// Studies per request, one request after the other. The API takes 100, but the
// UIDs travel in the URL: 50 keep it under the usual 8 kB limit of proxies.
const STATUS_REQUEST_SIZE = 50;

export interface StudyProcessingSnapshotTransport {
  loadVisibleStudySnapshot(studyInstanceUIDs: string[]): Promise<StudyProcessingSummary[]>;
}

export function createRESTStudyProcessingSnapshotTransport(
  repository: StudyProcessingRESTRepository = createStudyProcessingRESTRepository()
): StudyProcessingSnapshotTransport {
  return {
    async loadVisibleStudySnapshot(studyInstanceUIDs: string[]): Promise<StudyProcessingSummary[]> {
      if (studyInstanceUIDs.length === 0) {
        return [];
      }

      const summaries: StudyProcessingSummary[] = [];
      for (let start = 0; start < studyInstanceUIDs.length; start += STATUS_REQUEST_SIZE) {
        const requested = studyInstanceUIDs.slice(start, start + STATUS_REQUEST_SIZE);
        const result = await repository.loadWorklistStudyStatuses({
          studyInstanceUIDs: requested,
          limit: requested.length,
          offset: 0,
        });
        summaries.push(...result.summaries);
      }
      return summaries;
    },
  };
}

export function createFixtureStudyProcessingSnapshotTransport(): StudyProcessingSnapshotTransport {
  return {
    async loadVisibleStudySnapshot(studyInstanceUIDs: string[]): Promise<StudyProcessingSummary[]> {
      return createVisibleStudyProcessingFixtureSnapshot(studyInstanceUIDs);
    },
  };
}
