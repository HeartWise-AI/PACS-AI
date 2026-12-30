import React from 'react';
import { act, fireEvent, render, screen, type RenderResult } from '@testing-library/react';
import {
  modelExecutionFixtures,
  studyProcessingRunHistoryFixture,
  studyProcessingSummaryFixtures,
} from '@pacs-ai/extension-core/src/studyProcessing/fixtures';
import {
  StudyProcessingProvider,
  type StudyProcessingContextValue,
  useStudyProcessing,
} from '@pacs-ai/extension-core/src/studyProcessing/StudyProcessingProvider';
import { StudyProcessingRunHistoryPanel } from './StudyProcessingRunHistoryPanel';
import {
  RunHistoryUnavailableError,
  type RunHistoryTransportResponse,
  type StudyProcessingRunHistoryTransport,
} from '@pacs-ai/extension-core/src/studyProcessing/runHistoryTransport';
import type { ModelExecutionResultSelection } from './executionResultQuery';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) => {
      let translation = String(options.defaultValue ?? key);

      Object.entries(options).forEach(([name, value]) => {
        translation = translation.replace(`{{${name}}}`, String(value));
      });

      return translation;
    },
  }),
}));

let renderer: RenderResult | null;
let contextValue: StudyProcessingContextValue;

function getRenderedText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? '';
  }

  return Array.from(node.childNodes, getRenderedText).join(' ');
}

function PanelWithContext({
  studyInstanceUID,
  transport,
  onSelectExecutionResult,
}: {
  studyInstanceUID: string;
  transport: StudyProcessingRunHistoryTransport;
  onSelectExecutionResult?: (
    selection: ModelExecutionResultSelection,
    trigger: HTMLButtonElement
  ) => void;
}) {
  contextValue = useStudyProcessing();
  return (
    <StudyProcessingRunHistoryPanel
      studyInstanceUID={studyInstanceUID}
      runHistoryTransport={transport}
      onSelectExecutionResult={onSelectExecutionResult}
    />
  );
}

function renderPanel(
  transport: StudyProcessingRunHistoryTransport,
  studyInstanceUID = 'study-a',
  providerTransport = transport,
  onSelectExecutionResult?: (
    selection: ModelExecutionResultSelection,
    trigger: HTMLButtonElement
  ) => void
) {
  renderer = render(
    <StudyProcessingProvider runHistoryTransport={providerTransport}>
      <PanelWithContext
        studyInstanceUID={studyInstanceUID}
        transport={transport}
        onSelectExecutionResult={onSelectExecutionResult}
      />
    </StudyProcessingProvider>
  );
}

function showEarlierRuns() {
  fireEvent.click(screen.getByTestId('study-processing-earlier-runs-toggle'));
}

describe('StudyProcessingRunHistoryPanel', () => {
  beforeEach(() => {
    renderer = null;
  });

  afterEach(() => {
    if (renderer) {
      renderer.unmount();
    }
  });

  test('loads history only for the mounted study', async () => {
    const loadRunHistory = jest.fn(async (studyInstanceUID: string) => ({
      history: {
        ...studyProcessingRunHistoryFixture,
        studyInstanceUID,
      },
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, 'requested-study');
    });

    expect(loadRunHistory).toHaveBeenCalledTimes(1);
    expect(loadRunHistory).toHaveBeenCalledWith('requested-study');
  });

  test('does not load history while the study details remain collapsed', async () => {
    const loadRunHistory = jest.fn(async () => ({
      history: studyProcessingRunHistoryFixture,
      partial: false,
    }));

    const renderStudyDetails = (expanded: boolean) => (
      <StudyProcessingProvider runHistoryTransport={{ loadRunHistory }}>
        {expanded ? (
          <StudyProcessingRunHistoryPanel studyInstanceUID="collapsed-study" />
        ) : (
          <React.Fragment />
        )}
      </StudyProcessingProvider>
    );

    act(() => {
      renderer = render(renderStudyDetails(false));
    });

    expect(loadRunHistory).not.toHaveBeenCalled();

    await act(async () => {
      renderer?.rerender(renderStudyDetails(true));
    });

    expect(loadRunHistory).toHaveBeenCalledTimes(1);
    expect(loadRunHistory).toHaveBeenCalledWith('collapsed-study');
  });

  test('refreshes cached run details from the panel transport when SSE reports completion', async () => {
    const cachedRun = {
      ...studyProcessingRunHistoryFixture.runs[0],
      phase: 'PROCESSING' as const,
      outcome: null,
      version: 12,
      completedAt: null,
      runningModels: 1,
      completedModels: 1,
      failedModels: 0,
      activeModels: 1,
      modelExecutions: [
        {
          ...modelExecutionFixtures.completed,
          status: 'running' as const,
          completedAt: null,
        },
      ],
    };
    const completedRun = {
      ...studyProcessingRunHistoryFixture.runs[0],
      outcome: 'SUCCESS' as const,
      version: 13,
      completedModels: 3,
      failedModels: 0,
      attentionRequired: false,
      attentionReasons: [],
      modelExecutions: studyProcessingRunHistoryFixture.runs[0].modelExecutions.map(execution => ({
        ...execution,
        status: 'completed' as const,
        error: null,
      })),
    };
    const cachedHistory = {
      ...studyProcessingRunHistoryFixture,
      runs: [cachedRun, ...studyProcessingRunHistoryFixture.runs.slice(1)],
    };
    const completedHistory = {
      ...studyProcessingRunHistoryFixture,
      runs: [completedRun, ...studyProcessingRunHistoryFixture.runs.slice(1)],
    };
    const panelLoadRunHistory = jest
      .fn()
      .mockResolvedValueOnce({ history: cachedHistory, partial: false })
      .mockResolvedValueOnce({ history: completedHistory, partial: false });
    const providerLoadRunHistory = jest.fn(() => {
      throw new Error('The provider default transport must not be used by the expanded panel.');
    });

    await act(async () => {
      renderPanel({ loadRunHistory: panelLoadRunHistory }, cachedHistory.studyInstanceUID, {
        loadRunHistory: providerLoadRunHistory,
      });
    });

    act(() => {
      contextValue.receiveSnapshot([
        {
          ...studyProcessingSummaryFixtures.partialSuccess,
          lifecycle: 'PROCESSING',
          phase: 'PROCESSING',
          outcome: null,
          version: 12,
          completedAt: null,
        },
      ]);
    });

    await act(async () => {
      contextValue.applyStatusUpdate({
        ...studyProcessingSummaryFixtures.partialSuccess,
        outcome: 'SUCCESS',
        version: 13,
      });
    });

    expect(panelLoadRunHistory).toHaveBeenCalledTimes(2);
    expect(providerLoadRunHistory).not.toHaveBeenCalled();
    expect(getRenderedText(renderer!.container)).toContain('Completed');

    await act(async () => {
      contextValue.applyStatusUpdate({
        ...studyProcessingSummaryFixtures.partialSuccess,
        outcome: 'SUCCESS',
        version: 13,
      });
      contextValue.applyStatusUpdate({
        ...studyProcessingSummaryFixtures.partialSuccess,
        version: 12,
      });
    });

    expect(panelLoadRunHistory).toHaveBeenCalledTimes(2);
  });

  test('fetches and displays a newly announced run for an expanded study', async () => {
    const newRun = {
      ...studyProcessingRunHistoryFixture.runs[0],
      id: 'run-manual-4',
      runNumber: 4,
      phase: 'QUEUED' as const,
      outcome: null,
      version: 1,
      completedAt: null,
      modelExecutions: [],
    };
    const refreshedHistory = {
      ...studyProcessingRunHistoryFixture,
      runs: [newRun, ...studyProcessingRunHistoryFixture.runs],
    };
    const loadRunHistory = jest
      .fn()
      .mockResolvedValueOnce({ history: studyProcessingRunHistoryFixture, partial: false })
      .mockResolvedValueOnce({ history: refreshedHistory, partial: false });

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });
    act(() => {
      contextValue.receiveSnapshot([studyProcessingSummaryFixtures.partialSuccess]);
    });

    await act(async () => {
      contextValue.applyStatusUpdate({
        ...studyProcessingSummaryFixtures.partialSuccess,
        runId: newRun.id,
        runNumber: newRun.runNumber,
        lifecycle: 'QUEUED',
        phase: 'QUEUED',
        outcome: null,
        version: newRun.version,
        completedAt: null,
      });
    });

    expect(loadRunHistory).toHaveBeenCalledTimes(2);
    expect(
      screen.getByTestId(`study-processing-run-toggle-${newRun.id}`).getAttribute('aria-expanded')
    ).toBe('true');
    showEarlierRuns();
    expect(renderer?.container.querySelectorAll('article')).toHaveLength(
      refreshedHistory.runs.length
    );
  });

  test('coalesces rapid SSE versions into one trailing authoritative refresh', async () => {
    let resolveFirstRefresh!: (response: RunHistoryTransportResponse) => void;
    const version13History = {
      ...studyProcessingRunHistoryFixture,
      runs: studyProcessingRunHistoryFixture.runs.map((run, index) =>
        index === 0 ? { ...run, version: 13 } : run
      ),
    };
    const version15History = {
      ...studyProcessingRunHistoryFixture,
      runs: studyProcessingRunHistoryFixture.runs.map((run, index) =>
        index === 0 ? { ...run, version: 15 } : run
      ),
    };
    const loadRunHistory = jest
      .fn()
      .mockResolvedValueOnce({ history: studyProcessingRunHistoryFixture, partial: false })
      .mockImplementationOnce(
        () =>
          new Promise<RunHistoryTransportResponse>(resolve => {
            resolveFirstRefresh = resolve;
          })
      )
      .mockResolvedValueOnce({ history: version15History, partial: false });

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });
    act(() => {
      contextValue.receiveSnapshot([studyProcessingSummaryFixtures.partialSuccess]);
    });

    await act(async () => {
      contextValue.applyStatusUpdate({
        ...studyProcessingSummaryFixtures.partialSuccess,
        version: 13,
      });
    });
    expect(loadRunHistory).toHaveBeenCalledTimes(2);

    await act(async () => {
      contextValue.applyStatusUpdate({
        ...studyProcessingSummaryFixtures.partialSuccess,
        version: 14,
      });
      contextValue.applyStatusUpdate({
        ...studyProcessingSummaryFixtures.partialSuccess,
        version: 15,
      });
    });
    expect(loadRunHistory).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveFirstRefresh({ history: version13History, partial: false });
    });

    expect(loadRunHistory).toHaveBeenCalledTimes(3);
    expect(contextValue.getRunHistoryEntry(version15History.studyInstanceUID).history).toEqual(
      version15History
    );
  });

  test('ignores an automatic refresh response that arrives after auth state is cleared', async () => {
    let resolveRefresh!: (response: RunHistoryTransportResponse) => void;
    const loadRunHistory = jest
      .fn()
      .mockResolvedValueOnce({ history: studyProcessingRunHistoryFixture, partial: false })
      .mockImplementationOnce(
        () =>
          new Promise<RunHistoryTransportResponse>(resolve => {
            resolveRefresh = resolve;
          })
      );

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });
    act(() => {
      contextValue.receiveSnapshot([studyProcessingSummaryFixtures.partialSuccess]);
    });
    await act(async () => {
      contextValue.applyStatusUpdate({
        ...studyProcessingSummaryFixtures.partialSuccess,
        version: 13,
      });
    });
    expect(loadRunHistory).toHaveBeenCalledTimes(2);

    act(() => {
      contextValue.clearStudyProcessingState();
    });
    await act(async () => {
      resolveRefresh({ history: studyProcessingRunHistoryFixture, partial: false });
    });

    expect(
      contextValue.getRunHistoryEntry(studyProcessingRunHistoryFixture.studyInstanceUID)
    ).toMatchObject({ status: 'idle', history: null });
  });

  test('shows a loading state while the first request is pending', () => {
    const loadRunHistory = jest.fn(() => new Promise<RunHistoryTransportResponse>(() => undefined));

    act(() => {
      renderPanel({ loadRunHistory });
    });

    expect(screen.getByTestId('study-processing-run-history-loading')).toBeDefined();
  });

  test('shows partial history without hiding the available runs', async () => {
    const loadRunHistory = jest.fn(async () => ({
      history: studyProcessingRunHistoryFixture,
      partial: true,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });

    expect(screen.getByTestId('study-processing-run-history-partial')).toBeDefined();
    showEarlierRuns();
    expect(renderer?.container.querySelectorAll('article')).toHaveLength(
      studyProcessingRunHistoryFixture.runs.length
    );
  });

  test('shows an empty state when the selected study has no runs', async () => {
    const loadRunHistory = jest.fn(async () => ({
      history: { studyInstanceUID: 'empty-study', runs: [] },
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, 'empty-study');
    });

    expect(getRenderedText(renderer!.container)).toContain('No processing runs yet.');
  });

  test('shows an unavailable state with a retry action', async () => {
    const loadRunHistory = jest.fn(async () => {
      throw new RunHistoryUnavailableError('Service unavailable.');
    });

    await act(async () => {
      renderPanel({ loadRunHistory }, 'unavailable-study');
    });

    expect(screen.getByTestId('study-processing-run-history-error')).toBeDefined();
    expect(screen.getByTestId('study-processing-run-history-retry')).toBeDefined();
    expect(getRenderedText(renderer!.container)).toContain(
      'Processing run history is currently unavailable.'
    );
  });

  test('does not offer retry for an authentication or permission failure', async () => {
    const loadRunHistory = jest.fn(async () => {
      throw new RunHistoryUnavailableError('Authentication is required.', false);
    });

    await act(async () => {
      renderPanel({ loadRunHistory }, 'unauthorized-study');
    });

    expect(screen.getByTestId('study-processing-run-history-error')).toBeDefined();
    expect(screen.queryAllByTestId('study-processing-run-history-retry')).toHaveLength(0);
  });

  test('keeps cached runs visible while an explicit refresh is pending', async () => {
    let resolveRefresh!: (response: RunHistoryTransportResponse) => void;
    const loadRunHistory = jest
      .fn()
      .mockResolvedValueOnce({
        history: studyProcessingRunHistoryFixture,
        partial: false,
      })
      .mockImplementationOnce(
        () =>
          new Promise<RunHistoryTransportResponse>(resolve => {
            resolveRefresh = resolve;
          })
      );

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });

    showEarlierRuns();
    fireEvent.click(screen.getByTestId('study-processing-run-history-refresh'));

    expect(renderer?.container.querySelectorAll('article')).toHaveLength(
      studyProcessingRunHistoryFixture.runs.length
    );
    expect(getRenderedText(renderer!.container)).toContain('Refreshing…');

    await act(async () => {
      resolveRefresh({
        history: studyProcessingRunHistoryFixture,
        partial: false,
      });
    });
  });

  test('retries a failed initial request', async () => {
    const loadRunHistory = jest
      .fn()
      .mockRejectedValueOnce(new Error('Temporary failure.'))
      .mockResolvedValueOnce({
        history: studyProcessingRunHistoryFixture,
        partial: false,
      });

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });

    const retryButton = screen.getByTestId('study-processing-run-history-retry');

    await act(async () => {
      fireEvent.click(retryButton);
    });

    expect(loadRunHistory).toHaveBeenCalledTimes(2);
    showEarlierRuns();
    expect(renderer?.container.querySelectorAll('article')).toHaveLength(
      studyProcessingRunHistoryFixture.runs.length
    );
  });

  test('shows only the latest run until earlier runs are requested', async () => {
    const loadRunHistory = jest.fn(async () => ({
      history: studyProcessingRunHistoryFixture,
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });

    const earlierRunCount = studyProcessingRunHistoryFixture.runs.length - 1;
    const earlierRunsToggle = screen.getByTestId('study-processing-earlier-runs-toggle');

    expect(renderer?.container.querySelectorAll('article')).toHaveLength(1);
    expect(earlierRunsToggle.getAttribute('aria-expanded')).toBe('false');
    expect(getRenderedText(earlierRunsToggle)).toContain(`Earlier runs (${earlierRunCount})`);

    fireEvent.click(earlierRunsToggle);

    expect(earlierRunsToggle.getAttribute('aria-expanded')).toBe('true');
    expect(renderer?.container.querySelectorAll('article')).toHaveLength(
      studyProcessingRunHistoryFixture.runs.length
    );

    fireEvent.click(earlierRunsToggle);

    expect(renderer?.container.querySelectorAll('article')).toHaveLength(1);
  });

  const PARTIAL = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };

  test('says under a completed model that its result is provisional, until the whole exam ran', async () => {
    const [newest, ...others] = studyProcessingRunHistoryFixture.runs;
    const [model, ...rest] = newest.modelExecutions;
    const marked = {
      ...newest,
      modelExecutions: [{ ...model, examCoverage: PARTIAL }, ...rest],
    };
    const loadRunHistory = jest
      .fn()
      .mockResolvedValueOnce({
        history: { ...studyProcessingRunHistoryFixture, runs: [marked, ...others] },
        partial: false,
      })
      .mockResolvedValue({
        // The whole exam ran: the execution listed now says so.
        history: {
          ...studyProcessingRunHistoryFixture,
          runs: [
            {
              ...newest,
              modelExecutions: [
                {
                  ...model,
                  examCoverage: { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: null },
                },
                ...rest,
              ],
            },
            ...others,
          ],
        },
        partial: false,
      });

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });

    expect(screen.getByTestId(`study-processing-provisional-${model.id}`).textContent).toBe(
      'Provisional — exam still arriving (4 of 6 series)'
    );
    expect(screen.queryAllByTestId(/^study-processing-provisional-/)).toHaveLength(1);
    // Not the green "Completed" of a final result.
    const status = screen.getByTestId(`study-processing-execution-status-${model.id}`);
    expect(status.textContent).toBe('● Provisional');
    expect(status.className).not.toContain('4ade80');
    const [, other] = marked.modelExecutions;
    expect(screen.getByTestId(`study-processing-execution-status-${other.id}`).textContent).toBe(
      '● Completed'
    );

    // The history read again says "whole", and no mark is shown.
    await act(async () => {
      fireEvent.click(screen.getByTestId('study-processing-run-history-refresh'));
    });

    expect(loadRunHistory).toHaveBeenCalledTimes(2);
    expect(screen.queryAllByTestId(/^study-processing-provisional-/)).toHaveLength(0);
    expect(screen.getByTestId(`study-processing-execution-status-${model.id}`).textContent).toBe(
      '● Completed'
    );
  });

  test('the header of a run with a provisional result never says "Completed", folded or not', async () => {
    const [newest, ...others] = studyProcessingRunHistoryFixture.runs;
    const [model] = newest.modelExecutions;
    // As api-pacs lists it: a run of its own, one model, ended well.
    const run = (id: string, runNumber: number, examCoverage: object) => ({
      ...newest,
      id,
      runNumber,
      outcome: 'SUCCESS' as const,
      attentionRequired: false,
      attentionReasons: [],
      expectedModels: 1,
      completedModels: 1,
      failedModels: 0,
      modelExecutions: [{ ...model, id: `execution-${id}`, examCoverage }],
    });
    const loadRunHistory = jest.fn(async () => ({
      history: {
        ...studyProcessingRunHistoryFixture,
        runs: [
          run('run-whole', newest.runNumber + 2, {
            kind: 'whole',
            seriesRead: 6,
            seriesAnnounced: 6,
            reason: 'complete_exam',
          }),
          // An earlier run: its models are folded away, and its header still says it.
          run('partial-exam-1', newest.runNumber + 1, {
            kind: 'partial',
            seriesRead: 4,
            seriesAnnounced: 6,
            reason: 'early',
          }),
          ...others,
        ],
      },
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });

    showEarlierRuns();
    const header = screen.getByTestId('study-processing-run-status-partial-exam-1');
    expect(header.textContent).toBe('Provisional');
    expect(header.className).not.toContain('5bea8f');
    expect(header.className).toContain('f8d84a');
    expect(
      screen.getByTestId('study-processing-run-toggle-partial-exam-1').getAttribute('aria-expanded')
    ).toBe('false');
    const whole = screen.getByTestId('study-processing-run-status-run-whole');
    expect(whole.textContent).toBe('Completed');
    expect(whole.className).toContain('5bea8f');
  });

  test('marks an execution by itself: two executions of one model in a run are told apart', async () => {
    const [newest, ...others] = studyProcessingRunHistoryFixture.runs;
    const [model] = newest.modelExecutions;
    const provisional = { ...model, id: 'execution-early', examCoverage: PARTIAL };
    const whole = {
      ...model,
      id: 'execution-whole',
      examCoverage: { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: null },
    };
    const before = { ...model, id: 'execution-before-the-rule' };
    const unknown = {
      ...model,
      id: 'execution-unknown',
      examCoverage: { kind: 'partial', seriesRead: null, seriesAnnounced: null, reason: 'unknown' },
    };
    const loadRunHistory = jest.fn(async () => ({
      history: {
        ...studyProcessingRunHistoryFixture,
        runs: [{ ...newest, modelExecutions: [provisional, whole, before, unknown] }, ...others],
      },
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });

    expect(screen.getByTestId('study-processing-provisional-execution-early')).toBeTruthy();
    expect(screen.queryByTestId('study-processing-provisional-execution-whole')).toBeNull();
    expect(
      screen.queryByTestId('study-processing-provisional-execution-before-the-rule')
    ).toBeNull();
    // Without usable numbers the result is still said provisional, without them.
    expect(screen.getByTestId('study-processing-provisional-execution-unknown').textContent).toBe(
      'Provisional — exam still arriving'
    );
  });

  test.each(['pending', 'queued', 'running', 'failed', 'skipped', 'cancelled'] as const)(
    'does not mark a %s execution: only an execution that has a result can be provisional',
    async status => {
      const [newest, ...others] = studyProcessingRunHistoryFixture.runs;
      const [model, ...rest] = newest.modelExecutions;
      const loadRunHistory = jest.fn(async () => ({
        history: {
          ...studyProcessingRunHistoryFixture,
          runs: [
            { ...newest, modelExecutions: [{ ...model, status, examCoverage: PARTIAL }, ...rest] },
            ...others,
          ],
        },
        partial: false,
      }));

      await act(async () => {
        renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
      });

      expect(screen.queryAllByTestId(/^study-processing-provisional-/)).toHaveLength(0);
      expect(
        screen.getByTestId(`study-processing-execution-status-${model.id}`).textContent
      ).not.toContain('Provisional');
    }
  );

  test('opens the newest run by default and toggles runs independently', async () => {
    const loadRunHistory = jest.fn(async () => ({
      history: studyProcessingRunHistoryFixture,
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });

    showEarlierRuns();

    const newestRun = studyProcessingRunHistoryFixture.runs[0];
    const historicalRun = studyProcessingRunHistoryFixture.runs[1];
    const newestToggle = screen.getByTestId(`study-processing-run-toggle-${newestRun.id}`);
    const historicalToggle = screen.getByTestId(`study-processing-run-toggle-${historicalRun.id}`);

    expect(newestToggle.getAttribute('aria-expanded')).toBe('true');
    expect(historicalToggle.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(historicalToggle);

    expect(
      screen
        .getByTestId(`study-processing-run-toggle-${newestRun.id}`)
        .getAttribute('aria-expanded')
    ).toBe('true');
    expect(
      screen
        .getByTestId(`study-processing-run-toggle-${historicalRun.id}`)
        .getAttribute('aria-expanded')
    ).toBe('true');

    fireEvent.click(screen.getByTestId(`study-processing-run-toggle-${newestRun.id}`));

    expect(
      screen
        .getByTestId(`study-processing-run-toggle-${newestRun.id}`)
        .getAttribute('aria-expanded')
    ).toBe('false');
    expect(
      screen
        .getByTestId(`study-processing-run-toggle-${historicalRun.id}`)
        .getAttribute('aria-expanded')
    ).toBe('true');
  });

  test('contains expanded run history without widening the worklist', async () => {
    const loadRunHistory = jest.fn(async () => ({
      history: studyProcessingRunHistoryFixture,
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });

    const activeRun = studyProcessingRunHistoryFixture.runs[0];
    const panel = screen.getByRole('region', { name: 'Processing run history' });
    const toggle = screen.getByTestId(`study-processing-run-toggle-${activeRun.id}`);
    const details = screen.getByTestId(`study-processing-run-details-${activeRun.id}`);

    expect(panel.className).toContain('min-w-0');
    expect(panel.className).toContain('max-w-full');
    expect(panel.className).toContain('overflow-hidden');
    expect(toggle.className).toContain('flex-wrap');
    expect(details.className).toContain('min-w-0');
    expect(details.className).toContain('max-w-full');
    expect(details.className).toContain('overflow-x-auto');
  });

  test('orders runs newest first even when the transport response is unordered', async () => {
    const unorderedHistory = {
      ...studyProcessingRunHistoryFixture,
      runs: [...studyProcessingRunHistoryFixture.runs].reverse(),
    };
    const loadRunHistory = jest.fn(async () => ({
      history: unorderedHistory,
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, unorderedHistory.studyInstanceUID);
    });

    showEarlierRuns();

    const runToggles = Array.from(
      renderer!.container.querySelectorAll('[data-testid^="study-processing-run-toggle-"]')
    );

    expect(runToggles.map(toggle => toggle.getAttribute('data-testid'))).toEqual(
      studyProcessingRunHistoryFixture.runs.map(run => `study-processing-run-toggle-${run.id}`)
    );
  });

  test('explains that legacy model history cannot be reconstructed', async () => {
    const loadRunHistory = jest.fn(async () => ({
      history: studyProcessingRunHistoryFixture,
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });

    const legacyRun = studyProcessingRunHistoryFixture.runs.find(
      run => run.trigger === 'LEGACY_IMPORT'
    );
    if (!legacyRun) {
      throw new Error('Legacy run fixture is required for this test.');
    }

    showEarlierRuns();
    fireEvent.click(screen.getByTestId(`study-processing-run-toggle-${legacyRun.id}`));

    expect(screen.getByTestId('study-processing-legacy-history-message')).toBeDefined();
    expect(legacyRun.modelExecutions).toEqual([]);
  });

  test('shows an available legacy execution snapshot without implying complete history', async () => {
    const legacyExecution = {
      ...modelExecutionFixtures.completed,
      id: 'legacy-snapshot-execution',
      modelName: 'LegacySnapshotModel',
    };
    const historyWithLegacySnapshot = {
      ...studyProcessingRunHistoryFixture,
      runs: studyProcessingRunHistoryFixture.runs.map(run =>
        run.trigger === 'LEGACY_IMPORT' ? { ...run, modelExecutions: [legacyExecution] } : run
      ),
    };
    const legacyRun = historyWithLegacySnapshot.runs.find(run => run.trigger === 'LEGACY_IMPORT');
    if (!legacyRun) {
      throw new Error('Legacy run fixture is required for this test.');
    }
    const loadRunHistory = jest.fn(async () => ({
      history: historyWithLegacySnapshot,
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, historyWithLegacySnapshot.studyInstanceUID);
    });

    showEarlierRuns();
    fireEvent.click(screen.getByTestId(`study-processing-run-toggle-${legacyRun.id}`));

    const legacyMessage = screen.getByTestId('study-processing-legacy-history-message');
    expect(getRenderedText(legacyMessage!)).toContain('available execution snapshot');
    expect(getRenderedText(renderer!.container)).toContain('LegacySnapshotModel');
  });

  test('shows readable attention reasons and safe structured errors', async () => {
    const loadRunHistory = jest.fn(async () => ({
      history: studyProcessingRunHistoryFixture,
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, studyProcessingRunHistoryFixture.studyInstanceUID);
    });

    const activeRun = studyProcessingRunHistoryFixture.runs[0];
    const attention = screen.getByTestId(`study-processing-run-attention-${activeRun.id}`);
    const error = screen.getByTestId(
      `study-processing-model-error-${modelExecutionFixtures.failed.id}`
    );
    const renderedAttention = attention ? getRenderedText(attention) : '';
    const renderedError = error ? getRenderedText(error) : '';

    expect(renderedAttention).toContain('Processing state reconciliation failed');
    expect(renderedError).toContain('Model execution failed');
    expect(renderedError).toContain('MODEL_EXECUTION_FAILED');
    expect(renderedError).not.toContain(modelExecutionFixtures.failed.error?.message);
  });

  test('shows the text of a skip code and the code, not the stored message', async () => {
    const skippedRun = {
      ...studyProcessingRunHistoryFixture.runs[0],
      id: 'run-with-skipped-model',
      studyInstanceUID: 'study-with-skipped-model',
      attentionRequired: false,
      attentionReasons: [],
      expectedModels: 1,
      completedModels: 0,
      failedModels: 0,
      skippedModels: 1,
      modelExecutions: [modelExecutionFixtures.skipped],
    };
    const loadRunHistory = jest.fn(async () => ({
      history: {
        studyInstanceUID: 'study-with-skipped-model',
        runs: [skippedRun],
      },
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, 'study-with-skipped-model');
    });

    const skip = screen.getByTestId(
      `study-processing-model-skip-${modelExecutionFixtures.skipped.id}`
    );
    const renderedSkip = skip ? getRenderedText(skip) : '';

    expect(renderedSkip).toContain('The model does not apply to this exam');
    expect(renderedSkip).not.toContain('The model is not applicable to this study.');
    expect(renderedSkip).toContain('MODEL_NOT_APPLICABLE');
  });

  test('offers an accessible result action only for a completed execution with stable identity', async () => {
    const statuses = [
      'pending',
      'queued',
      'running',
      'completed',
      'failed',
      'skipped',
      'cancelled',
    ] as const;
    const run = {
      ...studyProcessingRunHistoryFixture.runs[0],
      id: 'result-action-run',
      studyInstanceUID: 'result-action-study',
      modelExecutions: [
        ...statuses.map(status => ({
          ...modelExecutionFixtures.completed,
          id: `execution-${status}`,
          modelName: `Model ${status}`,
          status,
          error: status === 'failed' ? modelExecutionFixtures.failed.error : null,
          skipReason: status === 'skipped' ? modelExecutionFixtures.skipped.skipReason : null,
        })),
        {
          ...modelExecutionFixtures.completed,
          id: '   ',
          modelName: 'Completed without identity',
        },
      ],
    };
    const loadRunHistory = jest.fn(async () => ({
      history: { studyInstanceUID: run.studyInstanceUID, runs: [run] },
      partial: false,
    }));
    const onSelectExecutionResult = jest.fn();

    await act(async () => {
      renderPanel(
        { loadRunHistory },
        run.studyInstanceUID,
        { loadRunHistory },
        onSelectExecutionResult
      );
    });

    const actions = Array.from(
      renderer!.container.querySelectorAll('[data-testid^="study-processing-view-result-"]')
    );
    expect(actions).toHaveLength(1);
    expect(actions[0].getAttribute('type')).toBe('button');
    expect(actions[0].getAttribute('aria-label')).toBe('View result for Model completed');

    fireEvent.click(actions[0]);

    expect(onSelectExecutionResult).toHaveBeenCalledWith(
      {
        studyInstanceUID: run.studyInstanceUID,
        runId: run.id,
        executionId: 'execution-completed',
        modelName: 'Model completed',
        modelVersion: modelExecutionFixtures.completed.modelVersion,
        status: 'completed',
      },
      actions[0]
    );
  });

  test.each([
    ['PanEcho', 'NO_USABLE_DICOM', 'No usable images in the exam · Skip reason : NO_USABLE_DICOM'],
    [
      'DeepCORO-JEPA',
      'NO_USABLE_DICOM',
      'No diagnostic left or right coronary contrast video was identified · Skip reason : NO_USABLE_DICOM',
    ],
    [
      'PanEcho',
      'FUTURE_BACKEND_SKIP_REASON',
      'Model was skipped · Skip reason : FUTURE_BACKEND_SKIP_REASON',
    ],
    ['PanEcho', 'File "/app/x.py" 1.2.3.4.5', 'Model was skipped'],
    [
      'PanEcho',
      ' no_usable_dicom ',
      'No usable images in the exam · Skip reason : NO_USABLE_DICOM',
    ],
    ['PanEcho', 'NO_2D_CLIPS', 'Model was skipped · Skip reason : NO_2D_CLIPS'],
    ['PanEcho', null, 'Model was skipped'],
  ])(
    'shows the text of a skip code, never what is stored: %s %s',
    async (modelName, code, text) => {
      const futureSkippedExecution = {
        ...modelExecutionFixtures.skipped,
        id: 'future-skipped-execution',
        modelName,
        skipReason: code && {
          code,
          message: 'SYNTHETIC^PATIENT File "/app/x.py" 1.2.3.4.5, 7 series',
        },
      };
      const skippedRun = {
        ...studyProcessingRunHistoryFixture.runs[0],
        id: 'run-with-future-skip-reason',
        studyInstanceUID: 'study-with-future-skip-reason',
        expectedModels: 1,
        completedModels: 0,
        failedModels: 0,
        skippedModels: 1,
        modelExecutions: [futureSkippedExecution],
      };
      const loadRunHistory = jest.fn(async () => ({
        history: {
          studyInstanceUID: skippedRun.studyInstanceUID,
          runs: [skippedRun],
        },
        partial: false,
      }));

      await act(async () => {
        renderPanel({ loadRunHistory }, skippedRun.studyInstanceUID);
      });

      const skip = screen.getByTestId(`study-processing-model-skip-${futureSkippedExecution.id}`);
      const renderedSkip = skip ? getRenderedText(skip) : '';

      expect(renderedSkip.replace(/\s+/g, ' ').trim()).toBe(text);
      // The cell cuts a long text.
      expect(skip.closest('td')!.title).toBe(text.replace(' : ', ': '));
    }
  );

  test('prints no stored text of a warning or an error, only what its code says', async () => {
    const stored = 'SYNTHETIC^PATIENT /app/x.py 1.2.3.4.5';
    const run = {
      ...studyProcessingRunHistoryFixture.runs[0],
      id: 'run-with-stored-text',
      attentionRequired: true,
      attentionReasons: [
        { code: 'FUTURE_REASON', message: stored },
        { code: stored, message: stored },
        { code: ' queue_stale ', message: stored },
      ],
      modelExecutions: [
        [stored, 'free-text'],
        [' cuda_oom_2 ', 'code'],
      ].map(([code, id]) => ({
        ...modelExecutionFixtures.failed,
        id,
        error: { code, message: stored },
      })),
    };
    const loadRunHistory = jest.fn(async () => ({
      history: { studyInstanceUID: run.studyInstanceUID, runs: [run] } as never,
      partial: false,
    }));
    await act(async () => {
      renderPanel({ loadRunHistory }, run.studyInstanceUID);
    });
    const text = (id: string) => screen.getByTestId(id).textContent!.replace(/\s+/g, ' ').trim();
    expect(
      [
        ...screen.getByTestId(`study-processing-run-attention-${run.id}`).querySelectorAll('li'),
      ].map(item => item.textContent)
    ).toEqual([
      'Reason not known to this viewer',
      'Reason not known to this viewer',
      'A model has remained queued too long',
    ]);
    expect(text('study-processing-model-error-free-text')).toBe('Model execution failed');
    expect(text('study-processing-model-error-code')).toBe(
      'Model execution failed · Error code: CUDA_OOM_2'
    );
    expect(renderer!.container.innerHTML).not.toMatch(/SYNTHETIC|app\/x\.py|1\.2\.3\.4\.5/);
  });

  test('renders every supported model execution status in mixed history', async () => {
    const statuses = [
      'pending',
      'queued',
      'running',
      'completed',
      'failed',
      'skipped',
      'cancelled',
    ] as const;
    const mixedRun = {
      ...studyProcessingRunHistoryFixture.runs[0],
      id: 'mixed-outcome-run',
      studyInstanceUID: 'mixed-outcome-study',
      expectedModels: statuses.length,
      modelExecutions: statuses.map(status => ({
        ...modelExecutionFixtures.completed,
        id: `execution-${status}`,
        status,
        error: status === 'failed' ? modelExecutionFixtures.failed.error : null,
        skipReason: status === 'skipped' ? modelExecutionFixtures.skipped.skipReason : null,
      })),
    };
    const loadRunHistory = jest.fn(async () => ({
      history: {
        studyInstanceUID: mixedRun.studyInstanceUID,
        runs: [mixedRun],
      },
      partial: false,
    }));

    await act(async () => {
      renderPanel({ loadRunHistory }, mixedRun.studyInstanceUID);
    });

    const renderedPanel = getRenderedText(renderer!.container);
    ['Queued', 'Running', 'Completed', 'Failed', 'Skipped', 'Cancelled'].forEach(label =>
      expect(renderedPanel).toContain(label)
    );
  });
});
