import React from 'react';
import { TextDecoder } from 'util';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { ViewerModelResultDrawer } from './ViewerModelResultDrawer';
import type { ViewerResultsRepository } from './viewerResultsRepository';
import type { ViewerModelResult } from './types';
import {
  storedDeepCoroSyntaxV604,
  storedDeepCoroSyntaxV620,
} from '../studyProcessing/modelResults/deepCoroSyntaxFixtures';

Object.assign(globalThis, { TextDecoder: globalThis.TextDecoder ?? TextDecoder });

const mockOpen = jest.fn();
let mockState: Record<string, unknown>;
jest.mock('../studyProcessing/useModelExecutionResultViewer', () => ({
  useModelExecutionResultViewer: () => ({
    state: mockState,
    open: mockOpen,
    close: jest.fn(),
    retry: jest.fn(),
  }),
}));
jest.mock('@pacs-ai/ui', () => ({ StoreFileButton: () => null }));
jest.mock('./ViewerModelResultFeedback', () => ({ __esModule: true, default: () => null }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string, options: Record<string, unknown> = {}) => String(options.defaultValue ?? key),
  }),
}));

const REPORT = 'viewer-model-result-report';
const CARD = 'deepcoro-syntax-call';
const LOADING = 'viewer-model-result-loading';
const flagged = storedDeepCoroSyntaxV604(22.9, 'Low (1-22)', 1);

const execution = (modelVersion: string, result: unknown) => ({
  runId: 'run-1',
  executionId: 'execution-1',
  studyInstanceUID: '1.2.3',
  modelName: 'DeepCORO-SYNTAX',
  modelVersion,
  status: 'completed',
  completedAt: '2026-11-10T10:00:00Z',
  result,
});

function viewerResult(overrides: Partial<ViewerModelResult>): ViewerModelResult {
  return {
    studyInstanceUID: '1.2.3',
    modelName: 'DeepCORO-SYNTAX',
    modelVersion: '6.0.6',
    modality: 'angiogram',
    modelId: 'model-1',
    artifactModelId: null,
    containerId: null,
    runId: 'run-1',
    executionId: 'execution-1',
    studyServiceJobId: null,
    completedAt: '2026-11-10T10:00:00Z',
    trigger: 'AUTO',
    selectedViews: null,
    reportAvailable: true,
    ...overrides,
  };
}

// As the repository gives it: a job has no run and no execution.
const jobResult = (modelVersion: string, result: unknown) => ({
  ...execution(modelVersion, result),
  runId: '',
  executionId: '',
});

async function show(
  overrides: Partial<ViewerModelResult>,
  repository: Partial<ViewerResultsRepository> = {}
) {
  const repo = {
    loadReport: jest.fn().mockResolvedValue({ htmlBase64: btoa('<p>22.9 Low (1-22)</p>') }),
    ...repository,
  } as unknown as ViewerResultsRepository;
  let shown!: ReturnType<typeof render>;
  await act(async () => {
    shown = render(
      <ViewerModelResultDrawer
        result={viewerResult(overrides)}
        repository={repo}
        onClose={jest.fn()}
        onMinimize={jest.fn()}
        onSelectView={() => true}
      />
    );
  });
  return [REPORT, CARD, LOADING].filter(id => shown.queryByTestId(id));
}

describe('ViewerModelResultDrawer with DeepCORO-SYNTAX', () => {
  beforeEach(() => {
    mockOpen.mockReset();
    mockState = {
      key: null,
      selection: { executionId: 'execution-1' },
      status: 'idle',
      result: null,
      failure: null,
    };
  });

  test('replaces the page of an earlier result flagged under 23, which calls it low', async () => {
    mockState = { ...mockState, status: 'ready', result: execution('6.0.6', flagged) };
    expect(await show({})).toEqual([CARD]);
    expect(mockOpen).toHaveBeenCalledTimes(1);
  });

  test('does not show that page while the stored result is read', async () => {
    mockState = { ...mockState, status: 'loading' };
    expect(await show({})).toEqual([LOADING]);
  });

  test.each([
    [
      'another result',
      {
        status: 'ready',
        result: execution('6.0.6', storedDeepCoroSyntaxV604(12, 'Low (1-22)', 1)),
      },
    ],
  ])('keeps the page of %s', async (_name, state) => {
    mockState = { ...mockState, ...state };
    expect(await show({})).toEqual([REPORT]);
  });

  test('does not show the page when the stored result cannot be read, but the error', async () => {
    mockState = { ...mockState, status: 'error', failure: { kind: 'unknown', retryable: true } };
    expect(await show({})).toEqual([]);
    expect(document.body.textContent).toContain('The model result could not be displayed.');
    expect(document.body.textContent).toContain('Try again');
  });

  test.each([500, 404])('does the same for a job when the gateway answers %s', async status => {
    const loadJobResult = jest.fn().mockRejectedValue({ status });
    const job = { runId: null, executionId: null, studyServiceJobId: 'job-1' };
    expect(await show(job, { loadJobResult })).toEqual([]);
    expect(document.body.textContent).toContain('The report could not be loaded.');
    fireEvent.click(document.querySelector('[data-testid="viewer-model-result-report-retry"]')!);
    await waitFor(() => expect(loadJobResult).toHaveBeenCalledTimes(2));
  });

  // 200, but nothing in it that can be read as a result that the page may call low.
  const unreadable: [string, unknown][] = [
    ['nothing', null],
    ['an empty result', {}],
    ['no predictions', { predictions: {} }],
    [
      'no score',
      { predictions: { ...flagged.predictions, syntax: { value: null, band: 'Low (1-22)' } } },
    ],
    ['no screening result', { predictions: { syntax: { value: 12, band: 'Low (1-22)' } } }],
  ];
  const JOB = { runId: null, executionId: null, studyServiceJobId: 'job-1' };

  test.each(unreadable)(
    'does not show the page when the stored result holds %s',
    async (_n, stored) => {
      mockState = { ...mockState, status: 'ready', result: execution('6.0.6', stored) };
      expect(await show({})).toEqual([CARD]);
      expect(document.body.textContent).toContain('SYNTAX result: could not be read');
    }
  );

  test.each(unreadable)(
    'does the same for a job whose stored result holds %s',
    async (_n, stored) => {
      const loadJobResult = jest.fn().mockResolvedValue(jobResult('6.0.6', stored));
      expect(await show(JOB, { loadJobResult })).toEqual([CARD]);
      expect(document.body.textContent).toContain('SYNTAX result: could not be read');
    }
  );

  test.each(['6.3.0', '7.0.0', null])(
    'does not show the page of version %s, nor read it as an earlier one',
    async modelVersion => {
      const result = { ...execution('', flagged), modelVersion };
      mockState = { ...mockState, status: 'ready', result };
      expect(await show({ modelVersion })).toEqual([CARD]);
      expect(document.body.textContent).toContain('version not supported by this viewer');
    }
  );

  test('does not judge a page by the result of the run shown before', async () => {
    const selection = { executionId: 'execution-0' };
    mockState = { ...mockState, selection, status: 'ready', result: execution('6.0.6', flagged) };
    expect(await show({})).toEqual([LOADING]);
  });

  describe('6.2.x', () => {
    const PAGE = 'viewer-model-result-model-page';
    const VERSION = { modelVersion: '6.2.0' };
    const html = '<p>modelSum 20.0, cut-offs 16.18 and 26.38</p>';
    const loadReport = () => jest.fn().mockResolvedValue({ htmlBase64: btoa(html) });
    const stored = storedDeepCoroSyntaxV620['20.0'];
    const contradicted = {
      ...stored,
      predictions: { ...stored.predictions, screening: { call: 'negative' } },
    };
    const page = () => document.querySelector<HTMLDetailsElement>(`[data-testid="${PAGE}"]`);
    // The text outside every closed section; the page itself is a document of its own.
    const openText = () => {
      const copy = document.body.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('details:not([open]) > :not(summary)').forEach(item => item.remove());
      return copy.innerHTML;
    };
    // The same stored result, of a run or of a job without one.
    const showStored = (kind: string, result: unknown, repository = {}) => {
      if (kind === 'run') {
        mockState = { ...mockState, status: 'ready', result: execution('6.2.0', result) };
        return show(VERSION, { loadReport: loadReport(), ...repository });
      }
      const loadJobResult = jest.fn().mockResolvedValue(jobResult('6.2.0', result));
      return show(
        { ...JOB, ...VERSION },
        { loadReport: loadReport(), loadJobResult, ...repository }
      );
    };

    test.each(['run', 'job'])(
      'leads with the card, the page in a closed section: %s',
      async kind => {
        expect(await showStored(kind, stored)).toEqual([REPORT, CARD]);
        expect(page()?.open).toBe(false);
        expect(page()?.querySelector('summary')?.textContent).toBe("Model's page");
        expect(page()?.querySelector('iframe')?.getAttribute('srcdoc')).toBe(html);
        expect(document.querySelectorAll('iframe')).toHaveLength(1);
        expect(openText()).toContain('SYNTAX score 23 or more');
        expect(openText()).not.toMatch(/modelSum|16\.18|26\.38|20\.0/);
        fireEvent.click(page()!.querySelector('summary')!);
        expect(page()?.open).toBe(true);
      }
    );

    test.each([
      ['run', 'contradicts itself', contradicted],
      ['job', 'contradicts itself', contradicted],
      ['run', 'is empty', {}],
      ['job', 'is empty', {}],
    ])('shows no page when the stored result of a %s %s', async (kind, _name, result) => {
      expect(await showStored(kind, result)).toEqual([CARD]);
      expect(page()).toBeNull();
      expect(document.body.textContent).toContain('SYNTAX result: could not be read');
    });

    test('shows no page while the stored result is read, nor when it cannot be loaded', async () => {
      mockState = { ...mockState, status: 'loading' };
      expect(await show(VERSION)).toEqual([LOADING]);
      mockState = { ...mockState, status: 'error', failure: { kind: 'unknown', retryable: true } };
      document.body.innerHTML = '';
      expect(await show(VERSION)).toEqual([]);
      expect(document.body.textContent).toContain('The model result could not be displayed.');
    });

    test('shows the card before its page is loaded', async () => {
      const pending = jest.fn(() => new Promise<never>(() => undefined));
      expect(await showStored('run', stored, { loadReport: pending })).toEqual([CARD]);
      expect(page()?.textContent).toContain('Loading report…');
    });

    test('keeps the card when its page fails, and asks for the page again', async () => {
      const failing = jest.fn().mockRejectedValue({ status: 404 });
      expect(await showStored('run', stored, { loadReport: failing })).toEqual([CARD]);
      expect(openText()).not.toContain('The report could not be');
      expect(page()?.textContent).toContain('The report could not be loaded.');
      const before = failing.mock.calls.length;
      fireEvent.click(page()!.querySelector('button')!);
      await waitFor(() => expect(failing.mock.calls.length).toBeGreaterThan(before));
    });
  });

  test('shows the card of 6.2.0 when it has no page', async () => {
    const result = execution('6.2.0', storedDeepCoroSyntaxV620['20.0']);
    mockState = { ...mockState, status: 'ready', result };
    expect(await show({ modelVersion: '6.2.0', reportAvailable: false })).toEqual([CARD]);
    expect(document.querySelector('[data-testid="viewer-model-result-model-page"]')).toBeNull();
  });

  test.each([
    [flagged, [CARD]],
    [storedDeepCoroSyntaxV604(12, 'Low (1-22)', 1), [REPORT]],
  ])('does the same for a job without an api-pacs run %#', async (stored, expected) => {
    const loadJobResult = jest.fn().mockResolvedValue(jobResult('6.0.6', stored));
    expect(await show(JOB, { loadJobResult })).toEqual(expected);
  });

  test.each([
    ['job-low', 'job-flagged'],
    ['job-flagged', 'job-low'],
  ])('never shows %s under the header of %s', async (first, second) => {
    const pages: Record<string, string> = { 'job-low': '12.0 Low', 'job-flagged': '22.9 Low' };
    const results: Record<string, unknown> = {
      'job-low': storedDeepCoroSyntaxV604(12, 'Low (1-22)', 1),
      'job-flagged': flagged,
    };
    const id = (run: ViewerModelResult) => String(run.studyServiceJobId);
    const repository = {
      loadReport: jest.fn(async run => ({ htmlBase64: btoa(pages[id(run)]) })),
      loadJobResult: jest.fn(async run => jobResult('6.0.6', results[id(run)])),
    } as unknown as ViewerResultsRepository;
    // What is on screen at every commit, before any effect of the new run.
    const commits: string[][] = [];
    const Shown = ({ job }: { job: string }) => {
      const root = React.useRef<HTMLDivElement>(null);
      React.useLayoutEffect(() => {
        const page = root.current?.querySelector(`[data-testid="${REPORT}"]`);
        const card = root.current?.querySelector(`[data-testid="${CARD}"]`);
        commits.push([job, page?.getAttribute('srcdoc') ?? '', card ? 'card' : '']);
      });
      return (
        <div ref={root}>
          <ViewerModelResultDrawer
            result={viewerResult({ ...JOB, studyServiceJobId: job })}
            repository={repository}
            onClose={jest.fn()}
            onMinimize={jest.fn()}
            onSelectView={() => true}
          />
        </div>
      );
    };
    let shown!: ReturnType<typeof render>;
    await act(async () => {
      shown = render(<Shown job={first} />);
    });
    const has = (testId: string) => shown.queryByTestId(testId) !== null;
    expect([has(REPORT), has(CARD)]).toEqual([first === 'job-low', first === 'job-flagged']);
    await act(async () => {
      shown.rerender(<Shown job={second} />);
    });
    expect(commits.filter(([job]) => job === second)[0]).toEqual([second, '', '']);
    expect([has(REPORT), has(CARD)]).toEqual([second === 'job-low', second === 'job-flagged']);
  });
});
