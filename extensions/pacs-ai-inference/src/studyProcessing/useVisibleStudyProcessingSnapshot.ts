import { useCallback, useEffect, useReducer, useRef } from 'react';
import { StudyProcessingRESTError } from '@pacs-ai/extension-core/src/studyProcessing/restRepository';
import {
  studyProcessingRolloutTelemetry,
  type StudyProcessingRolloutTelemetry,
} from '@pacs-ai/extension-core/src/studyProcessing/rolloutTelemetry';
import { onAuthenticatedSessionCleared } from '@pacs-ai/extension-core/src/utils/authenticatedSession';
import { useStudyProcessing } from '@pacs-ai/extension-core/src/studyProcessing/StudyProcessingProvider';
import type { StudyProcessingSnapshotTransport } from './snapshotTransport';

export interface UseVisibleStudyProcessingSnapshotOptions {
  enabled: boolean;
  /** The signed-in user: a request never outlives them. */
  authenticatedIdentity?: string | null;
  fixtureMode: boolean;
  studyInstanceUIDs: string[];
  transport: StudyProcessingSnapshotTransport;
  telemetry?: StudyProcessingRolloutTelemetry;
}

export function useVisibleStudyProcessingSnapshot({
  enabled,
  authenticatedIdentity = null,
  fixtureMode,
  studyInstanceUIDs,
  transport,
  telemetry = studyProcessingRolloutTelemetry,
}: UseVisibleStudyProcessingSnapshotOptions): () => void {
  const {
    clearStudyProcessingState,
    failInitialSnapshot,
    markConnectionConnected,
    receiveSnapshot,
    startInitialSnapshot,
  } = useStudyProcessing();
  const requestGeneration = useRef(0);
  const previousTransport = useRef(transport);
  // Whose list the UIDs are: the first user they were given for.
  const listOwner = useRef({ studyInstanceUIDs, identity: authenticatedIdentity });
  const [requestVersion, requestRetry] = useReducer(version => version + 1, 0);
  const retry = useCallback(() => requestRetry(), []);

  useEffect(() => {
    if (listOwner.current.studyInstanceUIDs !== studyInstanceUIDs) {
      listOwner.current = { studyInstanceUIDs, identity: authenticatedIdentity };
    } else {
      listOwner.current.identity ??= authenticatedIdentity;
    }
    // After a user change, the previous user's list is not asked for.
    if (!enabled || listOwner.current.identity !== authenticatedIdentity) {
      requestGeneration.current += 1;
      return;
    }

    if (previousTransport.current !== transport) {
      clearStudyProcessingState();
      previousTransport.current = transport;
    }

    const generation = ++requestGeneration.current;
    const controller = new AbortController();
    const drop = () => {
      if (generation === requestGeneration.current) {
        requestGeneration.current += 1;
      }
      controller.abort();
    };
    startInitialSnapshot();

    void transport
      .loadVisibleStudySnapshot(studyInstanceUIDs, controller.signal)
      .then(summaries => {
        if (generation !== requestGeneration.current) {
          return;
        }

        receiveSnapshot(summaries);
        if (fixtureMode) {
          markConnectionConnected();
        }
      })
      .catch((error: unknown) => {
        if (generation !== requestGeneration.current) {
          return;
        }

        const retryable = !(
          error instanceof StudyProcessingRESTError &&
          (error.status === 401 || error.status === 403)
        );
        telemetry.recordSnapshotFailure(error);
        failInitialSnapshot(
          error instanceof Error ? error.message : 'Unable to load processing status.',
          retryable
        );
      });

    const stopListening = onAuthenticatedSessionCleared(drop);
    return () => {
      stopListening();
      drop();
    };
  }, [
    authenticatedIdentity,
    clearStudyProcessingState,
    enabled,
    failInitialSnapshot,
    fixtureMode,
    markConnectionConnected,
    receiveSnapshot,
    requestVersion,
    startInitialSnapshot,
    studyInstanceUIDs,
    telemetry,
    transport,
  ]);

  return retry;
}
