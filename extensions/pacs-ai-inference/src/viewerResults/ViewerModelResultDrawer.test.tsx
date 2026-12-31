import i18n from 'i18next';
import React from 'react';
import { TextDecoder } from 'util';
import { act, fireEvent, render as rtlRender, type RenderResult } from '@testing-library/react';
import { ViewerModelResultDrawer } from './ViewerModelResultDrawer';
import { ViewerResultsRequestError, type ViewerResultsRepository } from './viewerResultsRepository';
import type { ResultInput, ResultSeriesScope, ViewerModelResult } from './types';

// jsdom does not provide TextDecoder, which the report decoder uses.
Object.assign(globalThis, { TextDecoder: globalThis.TextDecoder ?? TextDecoder });

const mockOpen = jest.fn();
const mockViewerState = {
  key: null,
  selection: null,
  status: 'idle',
  result: null,
  failure: null,
};

jest.mock('@pacs-ai/ui', () => ({
  StoreFileButton: ({ target }) => (
    <button data-testid="test-store">{JSON.stringify(target)}</button>
  ),
}));
jest.mock('../writeToStudy/useWriteToStudy', () => ({
  useWriteToStudy: () => ({
    destinations: [{ modalityId: 'STORE', aet: 'DEST' }],
    blockedBy: null,
  }),
}));

jest.mock('../studyProcessing/useModelExecutionResultViewer', () => ({
  useModelExecutionResultViewer: () => ({
    state: mockViewerState,
    open: mockOpen,
    close: jest.fn(),
    retry: jest.fn(),
  }),
}));

jest.mock('../studyProcessing/modelResults/ModelResultRenderer', () => ({
  ModelResultRenderer: () => <div data-testid="structured-result" />,
}));

jest.mock('./ViewerModelResultFeedback', () => ({
  __esModule: true,
  default: ({ result }: { result: { runId: string | null } }) => (
    <div
      data-testid="viewer-model-result-feedback"
      data-run-id={result.runId ?? ''}
      data-run-phase={(result as { runPhase?: string }).runPhase ?? ''}
    />
  ),
}));

const mockI18n = { language: 'en-US' };
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: mockI18n,
    t: (key: string, options: Record<string, unknown> = {}) => String(options.defaultValue ?? key),
  }),
}));

function result(overrides: Partial<ViewerModelResult> = {}): ViewerModelResult {
  return {
    studyInstanceUID: '1.2.3',
    modelName: 'DeepCORO-JEPA',
    modelVersion: '1.3.0',
    modality: 'angiogram',
    modelId: 'model-1',
    artifactModelId: null,
    containerId: null,
    runId: 'run-1',
    executionId: 'execution-1',
    studyServiceJobId: null,
    completedAt: '2026-11-10T10:00:00Z',
    trigger: 'VIEWER_REQUEST',
    selectedViews: [
      {
        sopInstanceUID: 'sop-1',
        seriesInstanceUID: 'series-1',
        viewLabel: 'LAO cranial',
        order: 0,
        role: 'diagnostic',
        extra: null,
      },
      {
        sopInstanceUID: 'sop-2',
        seriesInstanceUID: null,
        viewLabel: null,
        order: 1,
        role: null,
        extra: null,
      },
    ],
    reportAvailable: true,
    ...overrides,
  };
}

function repository(loadReport: ViewerResultsRepository['loadReport']): ViewerResultsRepository {
  return {
    loadLatestResults: jest.fn(),
    runModel: jest.fn(),
    loadRunStatus: jest.fn(),
    loadReport,
  };
}

const text = (renderer: RenderResult) => renderer.container.innerHTML;
const byTestId = (renderer: RenderResult, id: string) =>
  Array.from(renderer.container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));
// Exactly one matching element.
const oneByTestId = (renderer: RenderResult, id: string) => {
  const found = byTestId(renderer, id);
  expect(found).toHaveLength(1);
  return found[0];
};

describe('ViewerModelResultDrawer', () => {
  let renderer: RenderResult | null = null;
  const onSelectView = jest.fn(() => true);
  const onSelectRun = jest.fn();

  async function render(
    viewerResult: ViewerModelResult,
    repo: ViewerResultsRepository,
    seriesScope?: ResultSeriesScope | null,
    runs?: ViewerModelResult[],
    input?: ResultInput | null
  ) {
    await act(async () => {
      renderer = rtlRender(
        <ViewerModelResultDrawer
          result={viewerResult}
          seriesScope={seriesScope}
          input={input}
          runs={runs}
          onSelectRun={onSelectRun}
          repository={repo}
          onClose={jest.fn()}
          onMinimize={jest.fn()}
          onSelectView={onSelectView}
        />
      );
    });
  }

  beforeEach(() => {
    mockOpen.mockReset();
    onSelectView.mockClear();
    onSelectRun.mockClear();
  });

  afterEach(() => {
    renderer?.unmount();
    renderer = null;
  });

  test('uses the registered run for a PDF even if the report endpoint labels it HTML', async () => {
    URL.createObjectURL = jest.fn(() => 'blob:report');
    URL.revokeObjectURL = jest.fn();
    const load = jest.fn().mockResolvedValue({
      contentType: 'text/html',
      htmlBase64: btoa('%PDF-1.7 synthetic'),
    });
    await render(result(), repository(load));
    expect(oneByTestId(renderer!, 'viewer-model-result-report').getAttribute('src')).toBe(
      'blob:report#navpanes=0&view=Fit'
    );
    expect(JSON.parse(oneByTestId(renderer!, 'test-store').textContent!)).toEqual({
      studyInstanceUID: '1.2.3',
      runId: 'run-1',
      executionId: 'execution-1',
    });
    renderer!.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:report');
  });

  // The result of another phase is its job, with or without the run api-pacs names for it.
  test.each([[{}], [{ phaseRunId: 'run-9' }]])(
    'a post-PCI PDF is viewable through its job and cannot be sent to PACS (%#)',
    async ids => {
      URL.createObjectURL = jest.fn(() => 'blob:post');
      URL.revokeObjectURL = jest.fn();
      const load = jest.fn().mockResolvedValue({ htmlBase64: btoa('%PDF-1.7 synthetic') });
      const postPci = result({
        runId: null,
        executionId: null,
        studyServiceJobId: 'job-post',
        runPhase: 'post_pci',
        ...ids,
      });
      await render(postPci, repository(load));

      expect(load.mock.calls[0][0]).toMatchObject({ studyServiceJobId: 'job-post', runId: null });
      expect(oneByTestId(renderer!, 'viewer-model-result-report').getAttribute('src')).toBe(
        'blob:post#navpanes=0&view=Fit'
      );
      expect(byTestId(renderer!, 'test-store')).toHaveLength(0);
    }
  );

  test('a job-only PDF is viewable but cannot be sent to PACS', async () => {
    URL.createObjectURL = jest.fn(() => 'blob:job');
    URL.revokeObjectURL = jest.fn();
    const load = jest.fn().mockResolvedValue({ htmlBase64: btoa('%PDF-1.7 synthetic') });
    await render(
      result({ runId: null, executionId: null, studyServiceJobId: 'job' }),
      repository(load)
    );
    expect(oneByTestId(renderer!, 'viewer-model-result-report').getAttribute('src')).toBe(
      'blob:job#navpanes=0&view=Fit'
    );
    expect(byTestId(renderer!, 'test-store')).toHaveLength(0);
  });

  test('Escape still closes it after a click on its text or on Try again', async () => {
    const load = jest.fn().mockRejectedValue(new ViewerResultsRequestError('unavailable', 404));
    const onClose = jest.fn();
    const viewerResult = result();
    const repo = repository(load);
    await act(async () => {
      renderer = rtlRender(
        <ViewerModelResultDrawer
          result={viewerResult}
          repository={repo}
          onClose={onClose}
          onMinimize={jest.fn()}
          onSelectView={onSelectView}
        />
      );
    });
    const drawer = oneByTestId(renderer!, 'viewer-model-result-drawer');
    const escape = () => {
      onClose.mockClear();
      expect(drawer.contains(document.activeElement)).toBe(true);
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    };
    // A browser focuses the nearest focusable ancestor of what is clicked.
    (document.activeElement as HTMLElement).blur();
    drawer.querySelector('h2')!.closest<HTMLElement>('[tabindex]')?.focus();
    escape();
    const retry = [...drawer.querySelectorAll('button')].find(button =>
      /try again|retry/i.test(button.textContent ?? '')
    )!;
    retry.focus();
    await act(async () => void fireEvent.click(retry));
    escape();
  });

  // Intl may put a narrow no-break space in a time.
  const inputText = () =>
    byTestId(renderer!, 'viewer-model-result-input').pop()?.textContent?.replace(/\s/g, ' ');

  test('states the input series, study date and acquisition time first', async () => {
    const input: ResultInput = {
      source: 'views',
      series: [
        {
          seriesInstanceUID: 's5',
          seriesNumber: '5',
          description: 'FL - CTO',
          acquiredAt: '2023-01-23 10:20',
        },
      ],
      seriesCount: 1,
      modality: 'XA',
      studyDate: '2023-01-23',
      acquiredFrom: '2023-01-23 10:20',
      acquiredTo: '2023-01-23 10:20',
    };
    await render(result({ reportAvailable: false }), repository(jest.fn()), null, [], input);
    expect(inputText()).toBe(
      'Selected by model: Series 5 – FL - CTO · Study Jan 23, 2023 · Acquired Jan 23, 2023, 10:20 AM'
    );
  });

  test('summarizes several input series with their acquisition time range', async () => {
    const input: ResultInput = {
      source: 'all',
      series: ['2', '7', '9'].map(number => ({
        seriesInstanceUID: `s${number}`,
        seriesNumber: number,
        description: null,
        acquiredAt: null,
      })),
      seriesCount: 3,
      modality: 'XA',
      studyDate: '2023-01-23',
      acquiredFrom: '2023-01-23 10:02',
      acquiredTo: '2023-01-23 10:45',
    };
    await render(result({ reportAvailable: false }), repository(jest.fn()), null, [], input);
    expect(inputText()).toBe(
      'Eligible in viewer: All XA series (3) · Study Jan 23, 2023 · Acquired 10:02 AM–10:45 AM'
    );
    await render(result({ reportAvailable: false }), repository(jest.fn()), null, [], {
      ...input,
      source: 'dispatched',
    });
    expect(inputText()).toBe(
      'Submitted for the run: 3 series: 2, 7, 9 · Study Jan 23, 2023 · Acquired 10:02 AM–10:45 AM'
    );
    const { language } = i18n;
    i18n.language = 'fr';
    try {
      await render(result({ reportAvailable: false }), repository(jest.fn()), null, [], input);
      expect(inputText()).toContain('Study 23 janv. 2023 · Acquired 10:02–10:45');
      // Acquired on another day than the study date.
      await render(result({ reportAvailable: false }), repository(jest.fn()), null, [], {
        ...input,
        studyDate: '2023-01-22',
      });
      expect(inputText()).toContain('Study 22 janv. 2023 · Acquired 23 janv. 2023 10:02–10:45');
    } finally {
      i18n.language = language;
    }
  });

  test('on a narrow screen the header wraps, and its buttons keep their width', async () => {
    await render(result({ reportAvailable: false }), repository(jest.fn()));
    const title = renderer!.container.querySelector('#viewer-model-result-title')!;
    const close = oneByTestId(renderer!, 'viewer-model-result-close');
    const hide = oneByTestId(renderer!, 'viewer-model-result-minimize');
    expect(hide.parentElement).toBe(close.parentElement);
    expect(close.parentElement!.classList).toContain('shrink-0');
    expect(title.closest('header')!.firstElementChild!.classList).toContain('flex-wrap');
    expect(title.parentElement!.parentElement).toBe(title.closest('header')!.firstElementChild);
    expect(title.parentElement!.classList).toContain('basis-48');
  });

  test('omits the input line when the viewer cannot describe the input', async () => {
    await render(result({ reportAvailable: false }), repository(jest.fn()));
    expect(byTestId(renderer!, 'viewer-model-result-input')).toHaveLength(0);
  });

  test('shows the stored HTML report in the sandboxed iframe', async () => {
    const loadReport = jest.fn().mockResolvedValue({
      htmlBase64: btoa('<h1>Report</h1>'),
      contentType: 'text/html',
    });
    await render(result(), repository(loadReport));

    const iframe = oneByTestId(renderer!, 'viewer-model-result-report');
    expect(iframe.tagName).toBe('IFRAME');
    expect(iframe.getAttribute('srcdoc')).toBe('<h1>Report</h1>');
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(mockOpen).not.toHaveBeenCalled();
    expect(text(renderer!)).toContain('Run from viewer');
    expect(oneByTestId(renderer!, 'viewer-model-result-feedback').dataset.runId).toBe('run-1');
    expect(text(renderer!)).toContain('1.3.0');
  });

  test('lists selected views, labels unknown ones and loads a clip on click', async () => {
    await render(result(), repository(jest.fn().mockResolvedValue({ htmlBase64: btoa('x') })));

    const items = byTestId(renderer!, 'viewer-model-result-selected-view');
    expect(items).toHaveLength(2);
    expect(text(renderer!)).toContain('LAO cranial');
    expect(text(renderer!)).toContain('Unknown view');

    act(() => {
      fireEvent.click(items[1]);
    });
    expect(onSelectView).toHaveBeenCalledWith(result().selectedViews![1]);
  });

  test('names the series of each selected view when the viewer knows its number', async () => {
    const input: ResultInput = {
      source: 'views',
      series: [
        { seriesInstanceUID: 'series-1', seriesNumber: '12', description: null, acquiredAt: null },
      ],
      seriesCount: 1,
      modality: 'XA',
      studyDate: null,
      acquiredFrom: null,
      acquiredTo: null,
    };
    await render(
      result(),
      repository(jest.fn().mockResolvedValue({ htmlBase64: btoa('x') })),
      undefined,
      undefined,
      input
    );

    const labels = byTestId(renderer!, 'viewer-model-result-selected-view-label').map(
      label => label.textContent
    );
    // The model report names the same run "Series 12 · LAO cranial"; a view whose series is unknown keeps its label.
    expect(labels).toEqual(['Series 12 · LAO cranial', 'Unknown view']);
  });

  test('says when the run did not record its views', async () => {
    await render(
      result({ selectedViews: null }),
      repository(jest.fn().mockResolvedValue({ htmlBase64: btoa('x') }))
    );

    expect(text(renderer!)).toContain('Views not recorded for this run');
  });

  test('uses the structured result renderer when the model cannot render a report', async () => {
    const loadReport = jest.fn();
    await render(result({ reportAvailable: false }), repository(loadReport));

    expect(loadReport).not.toHaveBeenCalled();
    expect(mockOpen).toHaveBeenCalledWith({
      studyInstanceUID: '1.2.3',
      runId: 'run-1',
      executionId: 'execution-1',
      modelName: 'DeepCORO-JEPA',
      modelVersion: '1.3.0',
      status: 'completed',
    });
  });

  test('falls back to the structured result when the report request fails', async () => {
    const loadReport = jest
      .fn()
      .mockRejectedValue(new ViewerResultsRequestError('x', 404, 'REPORT_NOT_AVAILABLE'));
    await render(result(), repository(loadReport));

    expect(loadReport).toHaveBeenCalled();
    expect(mockOpen).toHaveBeenCalled();
    expect(oneByTestId(renderer!, 'viewer-model-result-report-fallback')).toBeTruthy();
  });

  // A run listed as diagnostic that was reclassified after it ran: api-pacs refuses its report
  // and names the phase on its stored result.
  test.each([
    [{ runPhase: 'post_pci', result: {} }],
    [{ result: { diagnosticSelection: { runPhase: 'post_pci' } } }],
  ])(
    'a run whose stored result says another phase is shown with its warning (%#)',
    async stored => {
      const idle = { ...mockViewerState };
      Object.assign(mockViewerState, {
        status: 'ready',
        selection: { executionId: 'execution-1' },
        result: { runId: 'run-1', executionId: 'execution-1', ...stored },
      });
      try {
        const loadReport = jest
          .fn()
          .mockRejectedValue(new ViewerResultsRequestError('x', 404, 'REPORT_NOT_AVAILABLE'));
        await render(result(), repository(loadReport));

        expect(oneByTestId(renderer!, 'viewer-model-result-phase-warning').textContent).toContain(
          'Reading after PCI: less reliable.'
        );
        // The title names the phase the result says, never "Diagnostic" above that warning.
        expect(oneByTestId(renderer!, 'viewer-model-result-title-phase').textContent).toBe(
          ' · Post-PCI'
        );
        // The vote and the write to the study are the diagnostic report's alone.
        expect(
          oneByTestId(renderer!, 'viewer-model-result-feedback').getAttribute('data-run-phase')
        ).toBe('post_pci');
      } finally {
        Object.assign(mockViewerState, idle);
      }
    }
  );

  test('a diagnostic stored result reveals no phase', async () => {
    const idle = { ...mockViewerState };
    Object.assign(mockViewerState, {
      status: 'ready',
      selection: { executionId: 'execution-1' },
      result: { runId: 'run-1', executionId: 'execution-1', runPhase: 'diagnostic', result: {} },
    });
    try {
      await render(result({ reportAvailable: false }), repository(jest.fn()));

      expect(renderer!.queryByTestId('viewer-model-result-phase-warning')).toBeNull();
      expect(
        oneByTestId(renderer!, 'viewer-model-result-feedback').getAttribute('data-run-phase')
      ).toBe('');
    } finally {
      Object.assign(mockViewerState, idle);
    }
  });

  describe('report retry', () => {
    const networkError = () => new ViewerResultsRequestError('x', null, null, null, true);
    const ok = { htmlBase64: btoa('<h1>Report</h1>'), contentType: 'text/html' };

    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    async function advance(ms: number) {
      await act(async () => {
        jest.advanceTimersByTime(ms);
      });
    }

    test('retries a network error and shows the report, saying "Loading report…" meanwhile', async () => {
      const loadReport = jest
        .fn()
        .mockRejectedValueOnce(networkError())
        .mockRejectedValueOnce(new ViewerResultsRequestError('x', 502))
        .mockResolvedValue(ok);
      await render(result(), repository(loadReport));

      expect(loadReport).toHaveBeenCalledTimes(1);
      expect(oneByTestId(renderer!, 'viewer-model-result-loading').textContent).toBe(
        'Loading report…'
      );
      expect(byTestId(renderer!, 'viewer-model-result-report-fallback')).toHaveLength(0);
      expect(mockOpen).not.toHaveBeenCalled();

      await advance(1000);
      expect(loadReport).toHaveBeenCalledTimes(2);
      expect(oneByTestId(renderer!, 'viewer-model-result-loading').textContent).toBe(
        'Loading report…'
      );

      await advance(2000);
      expect(loadReport).toHaveBeenCalledTimes(3);
      expect(oneByTestId(renderer!, 'viewer-model-result-report').getAttribute('srcdoc')).toBe(
        '<h1>Report</h1>'
      );
      expect(mockOpen).not.toHaveBeenCalled();
    });

    test('falls back to the stored result after 1 s, 2 s and 4 s retries, and Retry loads it again', async () => {
      const loadReport = jest.fn().mockRejectedValue(new ViewerResultsRequestError('x', 503));
      await render(result(), repository(loadReport));

      await advance(1000);
      await advance(2000);
      expect(loadReport).toHaveBeenCalledTimes(3);
      expect(byTestId(renderer!, 'viewer-model-result-report-fallback')).toHaveLength(0);
      await advance(4000);
      expect(loadReport).toHaveBeenCalledTimes(4);
      expect(oneByTestId(renderer!, 'viewer-model-result-report-fallback')).toBeTruthy();
      expect(mockOpen).toHaveBeenCalled();

      loadReport.mockResolvedValue(ok);
      await act(async () => {
        fireEvent.click(oneByTestId(renderer!, 'viewer-model-result-report-retry'));
      });
      expect(loadReport).toHaveBeenCalledTimes(5);
      expect(oneByTestId(renderer!, 'viewer-model-result-report')).toBeTruthy();
      expect(byTestId(renderer!, 'viewer-model-result-report-fallback')).toHaveLength(0);
    });

    test('does not retry when the backend says there is no report', async () => {
      const loadReport = jest
        .fn()
        .mockRejectedValue(new ViewerResultsRequestError('x', 404, 'REPORT_NOT_AVAILABLE'));
      await render(result(), repository(loadReport));
      await advance(10000);

      expect(loadReport).toHaveBeenCalledTimes(1);
      expect(oneByTestId(renderer!, 'viewer-model-result-report-fallback')).toBeTruthy();
    });

    test('stops retrying when the drawer closes', async () => {
      const loadReport = jest.fn().mockRejectedValue(networkError());
      await render(result(), repository(loadReport));
      renderer!.unmount();
      renderer = null;
      await act(async () => {
        jest.advanceTimersByTime(10000);
      });

      expect(loadReport).toHaveBeenCalledTimes(1);
    });

    test('offers Retry when a run without execution ids cannot load its report', async () => {
      const loadReport = jest.fn().mockRejectedValue(networkError());
      await render(
        result({ runId: null, executionId: null, studyServiceJobId: 'job-1' }),
        repository(loadReport)
      );
      await advance(1000);
      await advance(2000);
      await advance(4000);
      expect(loadReport).toHaveBeenCalledTimes(4);
      expect(text(renderer!)).toContain('The report could not be loaded.');

      loadReport.mockResolvedValue(ok);
      await act(async () => {
        fireEvent.click(oneByTestId(renderer!, 'viewer-model-result-report-retry'));
      });
      expect(oneByTestId(renderer!, 'viewer-model-result-report')).toBeTruthy();
    });
  });

  test('labels results without an api-pacs run as legacy automatic', async () => {
    await render(result({ trigger: null, reportAvailable: false }), repository(jest.fn()));

    expect(text(renderer!)).toContain('Automatic (legacy)');
  });

  test('names a run planned for a phase by what it is, not as an old one', async () => {
    const phasePlan = {
      phase: 'diagnostic',
      label: { fr: null, en: null },
      warning: null,
      planned: true,
      reason: 'before_pci',
      sides: { left: null, right: null },
      otherPhases: [],
    };
    await render(
      result({ trigger: null, runId: null, executionId: null, reportAvailable: false, phasePlan }),
      repository(jest.fn())
    );

    expect(text(renderer!)).toContain('Automatic · planned phase');
    expect(text(renderer!)).not.toMatch(/legacy/i);
    expect(renderer!.queryByTestId('viewer-model-result-declared-phase')).toBeNull();
  });

  test.each([
    [false, 'Phase declared by the user: Post-PCI'],
    [true, 'Phase declared by the user: Post-PCI · the series suggested another phase'],
  ])('says the phase the user declared (differs from the series: %s)', async (differs, line) => {
    const phasePlan = {
      phase: 'post_pci',
      label: { fr: 'Post-ICP', en: 'Post-PCI' },
      warning: null,
      planned: true,
      declared: true,
      ...(differs ? { declaredDisagreesWithEvidence: true } : {}),
      reason: 'user_declared',
      sides: { left: null, right: null },
      otherPhases: [],
    };
    await render(
      result({ runPhase: 'post_pci', reportAvailable: false, phasePlan }),
      repository(jest.fn())
    );

    expect(oneByTestId(renderer!, 'viewer-model-result-declared-phase').textContent).toBe(line);
    expect(!!renderer!.queryByTestId('viewer-model-result-declared-differs')).toBe(differs);
  });

  test('explains when a legacy row has neither a report nor execution ids', async () => {
    await render(
      result({
        reportAvailable: false,
        runId: null,
        executionId: null,
        studyServiceJobId: 'job-1',
      }),
      repository(jest.fn())
    );

    expect(oneByTestId(renderer!, 'viewer-model-result-no-details')).toBeTruthy();
    expect(mockOpen).not.toHaveBeenCalled();
  });

  describe('series scope', () => {
    const plain = { reportAvailable: false };
    const scopeNode = () => byTestId(renderer!, 'viewer-model-result-series-scope');
    const flat = (node: Element): string => node.textContent ?? '';

    test('shows nothing when the scope is not known', async () => {
      await render(result(plain), repository(jest.fn()));

      expect(scopeNode()).toHaveLength(0);
      expect(text(renderer!)).not.toContain('All series');
    });

    test('labels a full-study run without an accent', async () => {
      await render(result(plain), repository(jest.fn()), { kind: 'all', series: [] });

      const [scope] = scopeNode();
      expect(flat(scope)).toBe('All series');
      expect(scope.getAttribute('data-series-scope')).toBe('all');
      expect(scope.hasAttribute('tabindex')).toBe(false);
      expect(renderer!.container.innerHTML).not.toContain('border-[#3ef1d1]/60');
    });

    test('marks a subset run and lists its series on hover or focus', async () => {
      await render(result(plain), repository(jest.fn()), {
        kind: 'subset',
        used: 3,
        total: 12,
        series: [
          { seriesInstanceUID: 'series-2', seriesNumber: '2', description: 'LAO cranial' },
          { seriesInstanceUID: 'series-4', seriesNumber: '4', description: null },
          { seriesInstanceUID: 'series-5', seriesNumber: null, description: null },
        ],
      });

      const [scope] = scopeNode();
      expect(scope.getAttribute('data-series-scope')).toBe('subset');
      expect(scope.getAttribute('tabindex')).toBe('0');
      const [badge, list] = Array.from(scope.children);
      expect(flat(badge)).toBe('3 of 12 series');
      expect(badge.className).toContain('border-[#3ef1d1]/60');
      expect(list.className).toContain('hidden');
      expect(list.className).toContain('group-hover:block');
      expect(list.className).toContain('group-focus:block');
      expect(scope.getAttribute('aria-describedby')).toBe(list.id);
      // The series without a number or description is left out.
      expect(flat(list)).toBe('Series sent to this run2 · LAO cranial4');
    });

    test('reports only the count when the total is unknown', async () => {
      await render(result(plain), repository(jest.fn()), { kind: 'count', used: 4, series: [] });

      const [scope] = scopeNode();
      expect(flat(scope)).toBe('4 series');
      expect(renderer!.container.querySelectorAll('[role="tooltip"]')).toHaveLength(0);
    });
  });
  describe('run switcher', () => {
    const autoRun = result({
      runId: 'run-auto',
      executionId: 'execution-auto',
      completedAt: '2026-11-26T08:41:20-05:00',
      trigger: 'AUTO',
      dispatchSeriesInstanceUIDs: null,
      eligibleVideoCount: 4,
      inputVideoCount: 5,
      bestRun: true,
    });
    const rerun = result({
      runId: 'run-viewer',
      executionId: 'execution-viewer',
      completedAt: '2026-11-26T09:16:15-05:00',
      trigger: 'VIEWER_REQUEST',
      dispatchSeriesInstanceUIDs: ['series-1'],
      eligibleVideoCount: 1,
      inputVideoCount: 1,
      bestRun: false,
    });
    const when = (iso: string) =>
      new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    const report = () =>
      jest.fn().mockResolvedValue({ htmlBase64: 'PGI+b2s8L2I+', contentType: 'text/html' });
    const runButtons = () => byTestId(renderer!, 'viewer-model-result-run');

    test('the header over a report page has the version and the date of the run', async () => {
      const { language } = i18n;
      i18n.language = 'fr';
      try {
        await render(
          { ...rerun, modelVersion: '9.8.7', completedAt: '2026-12-25T17:54:11' },
          repository(report())
        );
        expect(oneByTestId(renderer!, 'viewer-model-result-report')).toBeTruthy();
        const header = oneByTestId(renderer!, 'viewer-model-result-drawer').querySelector('header');
        expect(header?.textContent).toContain('v9.8.7');
        expect(header?.textContent).toContain('25 déc. 2026, 17:54');
      } finally {
        i18n.language = language;
      }
    });

    test('lists both runs with date, trigger, series and video counts, and marks the best one', async () => {
      await render(rerun, repository(report()), null, [rerun, autoRun]);

      expect(oneByTestId(renderer!, 'viewer-model-result-runs').textContent).toContain(
        'Runs of this model (2)'
      );
      const [first, second] = runButtons();
      expect(first.textContent).toBe(
        `${when('2026-11-26T09:16:15-05:00')} · Viewer rerun · 1 series · Videos used: 1`
      );
      expect(second.textContent).toBe(
        `${when('2026-11-26T08:41:20-05:00')} · Auto · All series · Videos used: 4 of 5Best run`
      );
      expect(first.getAttribute('aria-checked')).toBe('true');
      expect(first.getAttribute('data-run-best')).toBe('false');
      expect(first.getAttribute('data-run-trigger')).toBe('VIEWER_REQUEST');
      expect(second.getAttribute('aria-checked')).toBe('false');
      expect(second.getAttribute('data-run-best')).toBe('true');
      expect(byTestId(renderer!, 'viewer-model-result-run-best')).toHaveLength(1);
    });

    test.each([
      ['available', 'Show older runs', true],
      ['loading', 'Loading older runs…', false],
      ['error', 'The older runs could not be loaded.Show older runs', true],
      ['partial', 'More runs exist: not all of them are shown.', false],
      ['none', null, false],
      ['loaded', null, false],
    ] as const)('older runs that are not listed (%s)', async (status, shown, hasButton) => {
      const onLoad = jest.fn();
      await act(async () => {
        renderer = rtlRender(
          <ViewerModelResultDrawer
            result={rerun}
            runs={[rerun, autoRun]}
            olderRuns={{ status, onLoad }}
            onSelectRun={onSelectRun}
            repository={repository(report())}
            onClose={jest.fn()}
            onMinimize={jest.fn()}
            onSelectView={onSelectView}
          />
        );
      });
      const [line] = byTestId(renderer!, 'viewer-model-result-older-runs');
      expect(line?.textContent ?? null).toBe(shown);
      const buttons = byTestId(renderer!, 'viewer-model-result-older-runs-load');
      expect(buttons).toHaveLength(hasButton ? 1 : 0);
      if (hasButton) {
        fireEvent.click(buttons[0]);
        expect(onLoad).toHaveBeenCalledTimes(1);
      }
    });

    test('switches to the run the user picks and ignores the one already shown', async () => {
      await render(rerun, repository(report()), null, [rerun, autoRun]);
      const [shown, other] = runButtons();

      act(() => {
        fireEvent.click(shown);
      });
      expect(onSelectRun).not.toHaveBeenCalled();
      act(() => {
        fireEvent.click(other);
      });
      expect(onSelectRun).toHaveBeenCalledWith(autoRun);
    });

    test('asks for the report in the language of the interface, again when it changes', async () => {
      mockI18n.language = 'fr-CA';
      try {
        const loadReport = jest.fn((_result, language) =>
          Promise.resolve({
            htmlBase64: btoa(`<h1>report ${language}</h1>`),
            contentType: 'text/html',
          })
        );
        const repo = repository(loadReport);
        await render(rerun, repo, null, [rerun, autoRun]);
        expect(loadReport.mock.calls).toEqual([[rerun, 'fr']]);
        expect(text(renderer!)).toContain('report fr');

        const again = () =>
          act(async () => {
            renderer!.rerender(
              <ViewerModelResultDrawer
                result={rerun}
                runs={[rerun, autoRun]}
                onSelectRun={onSelectRun}
                repository={repo}
                onClose={jest.fn()}
                onMinimize={jest.fn()}
                onSelectView={onSelectView}
              />
            );
          });
        await again(); // same language: no new request
        expect(loadReport).toHaveBeenCalledTimes(1);

        mockI18n.language = 'en-US';
        await again();
        expect(loadReport.mock.calls.slice(1)).toEqual([[rerun, 'en']]);
        expect(text(renderer!)).toContain('report en');
        expect(text(renderer!)).not.toContain('report fr');
      } finally {
        mockI18n.language = 'en-US';
      }
    });

    test('keeps the report of the current language when the previous one answers late', async () => {
      const answers: Record<string, (report: { htmlBase64: string; contentType: string }) => void> =
        {};
      const loadReport = jest.fn(
        (_result, language: string) =>
          new Promise<{ htmlBase64: string; contentType: string }>(resolve => {
            answers[language] = resolve;
          })
      );
      const answer = (language: string) =>
        act(async () => {
          answers[language]({
            htmlBase64: btoa(`<h1>report ${language}</h1>`),
            contentType: 'text/html',
          });
        });
      const repo = repository(loadReport);
      mockI18n.language = 'fr';
      try {
        await render(rerun, repo, null, [rerun, autoRun]);
        mockI18n.language = 'en-US';
        await act(async () => {
          renderer!.rerender(
            <ViewerModelResultDrawer
              result={rerun}
              runs={[rerun, autoRun]}
              onSelectRun={onSelectRun}
              repository={repo}
              onClose={jest.fn()}
              onMinimize={jest.fn()}
              onSelectView={onSelectView}
            />
          );
        });
        expect(loadReport.mock.calls.map(([, language]) => language)).toEqual(['fr', 'en']);

        await answer('en');
        expect(text(renderer!)).toContain('report en');
        await answer('fr');
        expect(text(renderer!)).toContain('report en');
        expect(text(renderer!)).not.toContain('report fr');
      } finally {
        mockI18n.language = 'en-US';
      }
    });

    test('loads the report and the feedback of the run that is shown', async () => {
      const loadReport = report();
      const repo = repository(loadReport);
      await render(rerun, repo, null, [rerun, autoRun]);
      expect(loadReport).toHaveBeenLastCalledWith(rerun, 'en');
      expect(
        oneByTestId(renderer!, 'viewer-model-result-feedback').getAttribute('data-run-id')
      ).toBe('run-viewer');

      await act(async () => {
        renderer!.rerender(
          <ViewerModelResultDrawer
            result={autoRun}
            runs={[rerun, autoRun]}
            onSelectRun={onSelectRun}
            repository={repo}
            onClose={jest.fn()}
            onMinimize={jest.fn()}
            onSelectView={onSelectView}
          />
        );
      });

      expect(loadReport).toHaveBeenCalledTimes(2);
      expect(loadReport).toHaveBeenLastCalledWith(autoRun, 'en');
      expect(
        oneByTestId(renderer!, 'viewer-model-result-feedback').getAttribute('data-run-id')
      ).toBe('run-auto');
      expect(runButtons().map(button => button.getAttribute('aria-checked'))).toEqual([
        'false',
        'true',
      ]);
    });

    test('does not load the report again when a just-completed run becomes the listed result', async () => {
      const loadReport = report();
      const repo = repository(loadReport);
      const provisional = { ...rerun, studyServiceJobId: null, provisional: true };
      await render(provisional, repo, null, [provisional, autoRun]);

      await act(async () => {
        renderer!.rerender(
          <ViewerModelResultDrawer
            result={{ ...rerun, studyServiceJobId: 'job-viewer' }}
            runs={[rerun, autoRun]}
            repository={repo}
            onClose={jest.fn()}
            onMinimize={jest.fn()}
            onSelectView={onSelectView}
          />
        );
      });

      expect(loadReport).toHaveBeenCalledTimes(1);
    });

    test('shows no switcher for a model with a single run', async () => {
      await render(autoRun, repository(report()), null, [autoRun]);
      expect(byTestId(renderer!, 'viewer-model-result-runs')).toHaveLength(0);
      await render(autoRun, repository(report()));
      expect(byTestId(renderer!, 'viewer-model-result-runs')).toHaveLength(0);
    });
  });
});
