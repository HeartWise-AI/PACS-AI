import React from 'react';
import { act, render, type RenderResult } from '@testing-library/react';
import {
  StudyProcessingProvider,
  useStudyProcessing,
  type StudyProcessingContextValue,
} from '@pacs-ai/extension-core/src/studyProcessing/StudyProcessingProvider';
import type { StudyProcessingSnapshotTransport } from './snapshotTransport';
import { studyProcessingSummaryFixtures } from '@pacs-ai/extension-core/src/studyProcessing/fixtures';
import { StudyProcessingRESTError } from '@pacs-ai/extension-core/src/studyProcessing/restRepository';
import type { StudyProcessingRolloutTelemetry } from '@pacs-ai/extension-core/src/studyProcessing/rolloutTelemetry';
import type { StudyProcessingSummary } from '@pacs-ai/extension-core/src/studyProcessing/types';
import { clearAuthenticatedSession } from '@pacs-ai/extension-core/src/utils/authenticatedSession';
import { useVisibleStudyProcessingSnapshot } from './useVisibleStudyProcessingSnapshot';

let contextValue: StudyProcessingContextValue;
let renderer: RenderResult;
let retryVisibleSnapshot: () => void;
const silentTelemetry: StudyProcessingRolloutTelemetry = {
  recordSnapshotFailure: () => undefined,
  recordRunHistoryFailure: () => undefined,
  recordCandidateFallbackActivation: () => undefined,
};

interface HarnessProps {
  enabled: boolean;
  authenticatedIdentity?: string | null;
  fixtureMode?: boolean;
  studyInstanceUIDs: string[];
  telemetry?: StudyProcessingRolloutTelemetry;
  transport: StudyProcessingSnapshotTransport;
}

function Harness({
  enabled,
  authenticatedIdentity,
  fixtureMode = false,
  studyInstanceUIDs,
  telemetry = silentTelemetry,
  transport,
}: HarnessProps) {
  retryVisibleSnapshot = useVisibleStudyProcessingSnapshot({
    enabled,
    authenticatedIdentity,
    fixtureMode,
    studyInstanceUIDs,
    telemetry,
    transport,
  });
  contextValue = useStudyProcessing();
  return null;
}

function providerWithHarness(props: HarnessProps) {
  return React.createElement(StudyProcessingProvider, null, React.createElement(Harness, props));
}

function renderHarness(props: HarnessProps) {
  renderer = render(providerWithHarness(props));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(promiseResolve => {
    resolve = promiseResolve;
  });

  return { promise, resolve };
}

describe('useVisibleStudyProcessingSnapshot', () => {
  afterEach(() => {
    if (renderer) {
      act(() => renderer.unmount());
    }
  });

  test('loads visible summaries into the provider store', async () => {
    const loadVisibleStudySnapshot = jest
      .fn()
      .mockResolvedValue([studyProcessingSummaryFixtures.processing]);
    const transport = { loadVisibleStudySnapshot };

    await act(async () => {
      renderHarness({
        enabled: true,
        studyInstanceUIDs: ['1.2.840.processing'],
        transport,
      });
      await Promise.resolve();
    });

    expect(loadVisibleStudySnapshot).toHaveBeenCalledWith(
      ['1.2.840.processing'],
      expect.any(AbortSignal)
    );
    expect(contextValue.initialSnapshotStatus).toBe('ready');
    expect(
      contextValue.getStudySummary(studyProcessingSummaryFixtures.processing.studyInstanceUID)
    ).toBe(studyProcessingSummaryFixtures.processing);
  });

  test('reports a safe transport failure through the provider store', async () => {
    const telemetry: StudyProcessingRolloutTelemetry = {
      recordSnapshotFailure: jest.fn(),
      recordRunHistoryFailure: jest.fn(),
      recordCandidateFallbackActivation: jest.fn(),
    };
    const error = new Error('Service unavailable.');
    const transport = {
      loadVisibleStudySnapshot: jest.fn().mockRejectedValue(error),
    };

    await act(async () => {
      renderHarness({ enabled: true, studyInstanceUIDs: ['1.2.3'], telemetry, transport });
      await Promise.resolve();
    });

    expect(contextValue.initialSnapshotStatus).toBe('error');
    expect(contextValue.initialSnapshotError).toBe('Service unavailable.');
    expect(contextValue.initialSnapshotRetryable).toBe(true);
    expect(telemetry.recordSnapshotFailure).toHaveBeenCalledWith(error);
  });

  test.each([401, 403])('marks HTTP %i snapshot failures as non-retryable', async status => {
    const transport = {
      loadVisibleStudySnapshot: jest
        .fn()
        .mockRejectedValue(new StudyProcessingRESTError('Authorization failed.', status)),
    };

    await act(async () => {
      renderHarness({ enabled: true, studyInstanceUIDs: ['1.2.3'], transport });
      await Promise.resolve();
    });

    expect(contextValue.initialSnapshotStatus).toBe('error');
    expect(contextValue.initialSnapshotRetryable).toBe(false);
  });

  test.each([400, 404, 500, 503])('keeps HTTP %i snapshot failures retryable', async status => {
    const transport = {
      loadVisibleStudySnapshot: jest
        .fn()
        .mockRejectedValue(new StudyProcessingRESTError('Request failed safely.', status)),
    };

    await act(async () => {
      renderHarness({ enabled: true, studyInstanceUIDs: ['1.2.3'], transport });
      await Promise.resolve();
    });

    expect(contextValue.initialSnapshotStatus).toBe('error');
    expect(contextValue.initialSnapshotRetryable).toBe(true);
  });

  test('retries the same visible studies after a snapshot failure', async () => {
    const loadVisibleStudySnapshot = jest
      .fn()
      .mockRejectedValueOnce(new Error('Service unavailable.'))
      .mockResolvedValueOnce([]);
    const transport = { loadVisibleStudySnapshot };

    await act(async () => {
      renderHarness({ enabled: true, studyInstanceUIDs: ['1.2.3'], transport });
      await Promise.resolve();
    });
    expect(contextValue.initialSnapshotStatus).toBe('error');

    await act(async () => {
      retryVisibleSnapshot();
      await Promise.resolve();
    });

    expect(loadVisibleStudySnapshot).toHaveBeenCalledTimes(2);
    expect(loadVisibleStudySnapshot).toHaveBeenLastCalledWith(['1.2.3'], expect.any(AbortSignal));
    expect(contextValue.initialSnapshotStatus).toBe('ready');
  });

  test('ignores a late snapshot after the visible studies change', async () => {
    const firstPage = deferred<StudyProcessingSummary[]>();
    const secondPage = deferred<StudyProcessingSummary[]>();
    const loadVisibleStudySnapshot = jest
      .fn()
      .mockReturnValueOnce(firstPage.promise)
      .mockReturnValueOnce(secondPage.promise);
    const transport = { loadVisibleStudySnapshot };
    const firstPageSummary = {
      ...studyProcessingSummaryFixtures.processing,
      studyInstanceUID: 'first-page-study',
    };
    const secondPageSummary = {
      ...studyProcessingSummaryFixtures.completed,
      studyInstanceUID: 'second-page-study',
    };

    await act(async () => {
      renderHarness({
        enabled: true,
        studyInstanceUIDs: ['first-page-study'],
        transport,
      });
    });

    await act(async () => {
      renderer.rerender(
        providerWithHarness({
          enabled: true,
          studyInstanceUIDs: ['second-page-study'],
          transport,
        })
      );
      secondPage.resolve([secondPageSummary]);
      await secondPage.promise;
    });

    expect(contextValue.getStudySummary('second-page-study')).toBe(secondPageSummary);

    await act(async () => {
      firstPage.resolve([firstPageSummary]);
      await firstPage.promise;
    });

    expect(loadVisibleStudySnapshot).toHaveBeenNthCalledWith(
      1,
      ['first-page-study'],
      expect.any(AbortSignal)
    );
    expect(loadVisibleStudySnapshot).toHaveBeenNthCalledWith(
      2,
      ['second-page-study'],
      expect.any(AbortSignal)
    );
    expect(contextValue.getStudySummary('first-page-study')).toBeUndefined();
    expect(contextValue.getStudySummary('second-page-study')).toBe(secondPageSummary);
  });

  describe('a request in flight', () => {
    const uids = ['study-of-a'];
    const summary = { ...studyProcessingSummaryFixtures.processing, studyInstanceUID: uids[0] };

    async function start() {
      const answer = deferred<StudyProcessingSummary[]>();
      const load = jest.fn().mockReturnValueOnce(answer.promise).mockResolvedValue([]);
      const props = {
        enabled: true,
        authenticatedIdentity: 'user-a',
        studyInstanceUIDs: uids,
        transport: { loadVisibleStudySnapshot: load },
      };
      await act(async () => renderHarness(props));
      const signal: AbortSignal = load.mock.calls[0][1];
      expect(signal.aborted).toBe(false);
      const rerender = (next: Partial<HarnessProps>) =>
        act(async () => renderer.rerender(providerWithHarness({ ...props, ...next })));
      const settle = () =>
        act(async () => {
          answer.resolve([summary]);
          await answer.promise;
        });
      return { load, signal, rerender, settle };
    }

    test('is dropped on a user change, and the list is not asked for as the next user', async () => {
      const { load, signal, rerender, settle } = await start();
      await rerender({ authenticatedIdentity: 'user-b' });
      expect(signal.aborted).toBe(true);
      await settle();
      expect(contextValue.getStudySummary(uids[0])).toBeUndefined();
      expect(load).toHaveBeenCalledTimes(1);

      await rerender({ authenticatedIdentity: 'user-b', studyInstanceUIDs: ['study-of-b'] });
      expect(load).toHaveBeenCalledTimes(2);
      expect(load.mock.calls[1][0]).toEqual(['study-of-b']);
    });

    test('is dropped when the session is cleared', async () => {
      const { signal, settle } = await start();
      act(() => clearAuthenticatedSession());
      expect(signal.aborted).toBe(true);
      await settle();
      expect(contextValue.getStudySummary(uids[0])).toBeUndefined();
    });

    test('is dropped when the list changes', async () => {
      const { signal, rerender } = await start();
      await rerender({ studyInstanceUIDs: [] });
      expect(signal.aborted).toBe(true);
    });

    test('is dropped when the list is left', async () => {
      const { signal } = await start();
      act(() => renderer.unmount());
      expect(signal.aborted).toBe(true);
    });
  });

  test('does not request protected processing data when access is disabled', async () => {
    const loadVisibleStudySnapshot = jest.fn();

    await act(async () => {
      renderHarness({
        enabled: false,
        studyInstanceUIDs: ['1.2.3'],
        transport: { loadVisibleStudySnapshot },
      });
      await Promise.resolve();
    });

    expect(loadVisibleStudySnapshot).not.toHaveBeenCalled();
    expect(contextValue.initialSnapshotStatus).toBe('idle');
  });

  test('marks fixture mode connected without claiming REST is realtime-connected', async () => {
    const liveTransport = { loadVisibleStudySnapshot: jest.fn().mockResolvedValue([]) };

    await act(async () => {
      renderHarness({ enabled: true, studyInstanceUIDs: [], transport: liveTransport });
      await Promise.resolve();
    });

    expect(contextValue.realtimeConnectionStatus).toBe('disconnected');

    const fixtureTransport = { loadVisibleStudySnapshot: jest.fn().mockResolvedValue([]) };
    await act(async () => {
      renderer.rerender(
        providerWithHarness({
          enabled: true,
          fixtureMode: true,
          studyInstanceUIDs: [],
          transport: fixtureTransport,
        })
      );
      await Promise.resolve();
    });

    expect(contextValue.realtimeConnectionStatus).toBe('connected');
  });
});
