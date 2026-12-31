import React from 'react';
import { TextDecoder } from 'util';
import { cleanup, act, fireEvent, render, screen } from '@testing-library/react';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import {
  useViewerModelResults,
  ViewerModelResultsProvider,
  type ViewerModelResultsContextValue,
} from './ViewerModelResultsProvider';
import {
  createViewerResultsRepository,
  type ViewerResultsHTTPClient,
} from './viewerResultsRepository';
import type { ViewerModelResult } from './types';
import answers from './__fixtures__/runChoiceAnswers.json';

// The viewer on what api-pacs answers for labelled and chosen runs: the file is made by the test of
// api-pacs (run_choice_contract_test.go), itself from the answers of study-service. Invented data.

Object.assign(globalThis, { TextDecoder: globalThis.TextDecoder ?? TextDecoder });

// The rating and the write to the study open their dialogs in the body of the page, outside the drawer.
const mockDialog = (name: string) =>
  jest
    .requireActual('react-dom')
    .createPortal(<button data-testid={name}>OK</button>, document.body);
jest.mock('@pacs-ai/ui', () => ({
  StoreFileButton: () => <span data-testid="write">{mockDialog('write-dialog')}</span>,
}));
jest.mock('../writeToStudy/useWriteToStudy', () => ({ useWriteToStudy: () => ({}) }));
jest.mock('@pacs-ai/extension-core/src/inferenceProcessing/InferenceProcessingProvider', () => ({
  useOptionalInferenceProcessing: () => ({
    canViewStudyProcessingRunHistory: true,
    canUseStudyProcessingREST: true,
  }),
}));
jest.mock('@pacs-ai/extension-core/src/hooks/useAvailableModels', () => ({
  __esModule: true,
  default: () => ({
    inferenceAvailableModels: [
      { id: 'registration-1', containerId: 'container-1', modelId: 'jepa', name: 'DeepCORO-JEPA' },
    ],
    retiredModels: [],
  }),
}));
jest.mock('../AddModelFeedback', () => ({
  __esModule: true,
  default: ({ reportRef }: { reportRef: { executionId: string } }) => (
    <span>
      <span data-testid="thumbs">{reportRef.executionId}</span>
      {mockDialog('rating-dialog')}
    </span>
  ),
}));
// The stored result of an execution, read when the drawer asks for it: the phase it says, by
// execution (null: diagnostic), or 'loading' for no answer yet. One that is not here cannot be read.
let mockStoredPhases: Record<string, string | null> = {};
let mockStoredReads: string[] = [];
jest.mock('../studyProcessing/useModelExecutionResultViewer', () => {
  const React = jest.requireActual('react');
  const idle = { key: null, selection: null, status: 'idle', result: null, failure: null };
  return {
    useModelExecutionResultViewer: (key: string) => {
      const [state, setState] = React.useState(idle);
      React.useEffect(() => setState(idle), [key]);
      const open = React.useCallback((selection: { executionId: string }) => {
        mockStoredReads.push(selection.executionId);
        const phase = mockStoredPhases[selection.executionId];
        setState(
          phase === undefined
            ? { ...idle, selection, status: 'error' }
            : phase === 'loading'
              ? { ...idle, selection, status: 'loading' }
              : { ...idle, selection, status: 'ready', result: { runPhase: phase ?? undefined } }
        );
      }, []);
      return { state, open, close: jest.fn(), retry: jest.fn() };
    },
  };
});
jest.mock('./useStoredJobResult', () => ({
  useStoredJobResult: () => ({ status: 'idle', result: null, retry: jest.fn() }),
}));
jest.mock('../studyProcessing/modelResults/ModelResultRenderer', () => ({
  ModelResultRenderer: () => null,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string, options: Record<string, unknown> = {}) => String(options.defaultValue ?? key),
  }),
}));

type Case = keyof typeof answers.cases;
const STUDY = answers.study_instance_uid;
const servicesManager = {
  services: {
    displaySetService: {
      getActiveDisplaySets: () => [],
      subscribe: () => ({ unsubscribe() {} }),
      EVENTS: {},
    },
    viewportGridService: { getState: () => ({}) },
    customizationService: { getCustomization: () => null },
  },
} as unknown as AppTypes.ServicesManager;

// Runs of the model by number, as api-pacs lists them, and all of them in its run history.
const range = (from: number, to: number) =>
  Array.from({ length: from - to + 1 }, (_, index) => from - index);
const rawRun = (number: number) => ({
  modelName: 'DeepCORO-JEPA',
  modelVersion: '2.3.0',
  modality: 'angiogram',
  containerId: 'container-1',
  runId: `run-${number}`,
  executionId: `exec-${number}`,
  studyServiceJobId: `job-${number}`,
  completedAt: new Date(2026, 0, 2, number).toISOString(),
  trigger: 'VIEWER_REQUEST',
  reportAvailable: false,
  labels: [],
});
const listed = (runs: ReturnType<typeof rawRun>[]) => ({
  ...runs[0],
  selectedBy: 'rule',
  runs: runs.map((run, index) => ({ ...run, bestRun: index === 0 })),
});
const listOf = (numbers: number[], after: unknown[] = []) => ({
  studyInstanceUID: STUDY,
  results: [listed(numbers.map(rawRun)), ...(after.length ? [listed(after as never)] : [])],
});
const HISTORY = range(11, 1).map(number => {
  const { runId, trigger, ...execution } = rawRun(number);
  return {
    runId,
    trigger,
    studyInstanceUID: STUDY,
    executions: [{ ...execution, status: 'completed' }],
  };
});

const MARK = 'Phase not confirmed';

const ok = (data: unknown) => ({ data: { success: true, data } });

describe.each([false, true])('labelled and chosen runs, phases shown: %s', phases => {
  let context: ViewerModelResultsContextValue;
  // What the server answers, and what holds or fails its next answer.
  let current: Case;
  let hold: Promise<void> | null;
  let down: boolean;
  // Instead of the answer of the case, when a test makes its own.
  let latest: unknown;
  let holdHistory: Promise<void> | null;
  let report: string;

  function Probe() {
    context = useViewerModelResults()!;
    return null;
  }

  const flush = () =>
    act(async () => {
      for (let turn = 0; turn < 10; turn++) await Promise.resolve();
    });

  async function mount(first: Case) {
    current = first;
    hold = null;
    down = false;
    const client = {
      get: jest.fn(async (url: string) => {
        if (url.includes('/runs?')) {
          await holdHistory;
          return ok({ runs: HISTORY, hasMore: false });
        }
        if (url.includes('/report?')) return ok({ htmlBase64: btoa(report) });
        if (!url.includes('/latest-results')) return ok({ labels: [], results: [], reports: [] });
        await hold;
        if (down) throw new Error('timeout');
        expect(url.includes('phases=all')).toBe(phases);
        return ok(latest ?? answers.cases[current][phases ? 'phases=all' : 'default']);
      }),
      post: jest.fn(async () => ok({ labels: [] })),
      put: jest.fn(async (url: string) =>
        ok(url.endsWith('/labels') ? { labels: [{ label: 'POST-PCI' }] } : {})
      ),
      delete: jest.fn(async () => ok({ labels: [] })),
    };
    await act(async () => {
      render(
        <AlertContext.Provider value={jest.fn()}>
          <ViewerModelResultsProvider
            studyInstanceUID={STUDY}
            servicesManager={servicesManager}
            repository={createViewerResultsRepository(client as unknown as ViewerResultsHTTPClient)}
          >
            <Probe />
          </ViewerModelResultsProvider>
        </AlertContext.Provider>
      );
    });
    await flush();
    return client;
  }

  const model = {
    modelId: 'jepa',
    containerId: 'container-1',
    modelName: 'DeepCORO-JEPA',
    version: null,
  };
  const results = () => {
    const latest = context.getLatestResult(model as never, STUDY);
    return [
      ...(latest ? [latest, ...(latest.phaseResults ?? [])] : []),
      ...context.getPhaseOnlyResults(model as never, STUDY),
    ] as ViewerModelResult[];
  };
  const runOf = (jobId: string) =>
    results()
      .flatMap(result => [...(result.runs ?? []), result])
      .find(run => run.studyServiceJobId === jobId)!;
  const open = async (jobId: string) => {
    await act(async () => context.openResult(runOf(jobId)));
    await flush();
  };
  const click = async (testId: string) => {
    await act(async () => {
      fireEvent.click(screen.getByTestId(testId));
    });
    await flush();
  };
  const thumbs = () => screen.queryByTestId('thumbs');
  const title = () => document.getElementById('viewer-model-result-title')!.textContent!;
  const label = async (value: string) => {
    const input = screen.getByTestId('viewer-run-label-input');
    fireEvent.change(input, { target: { value } });
    await act(async () => {
      fireEvent.submit(input);
    });
    await flush();
  };
  const runsShown = () => screen.queryAllByTestId('viewer-model-result-run');
  // Each run was made at the hour of its number.
  const shownRuns = () =>
    runsShown().map(run => {
      const [, hour, half] = /(\d+):00\s*([AP]M)/.exec(run.textContent!)!;
      return `run-${(Number(hour) % 12) + (half === 'PM' ? 12 : 0)}`;
    });
  // The runs the drawer says to be the best one, by whatever rule.
  const bestRuns = () =>
    results()
      .flatMap(result => result.runs ?? [])
      .filter(run => run.bestRun)
      .map(run => run.studyServiceJobId);
  const shown = () => ({
    undo: !!screen.queryByTestId('viewer-run-choice-undo'),
    chosen: screen.queryAllByTestId('viewer-model-result-run-best').map(badge => badge.textContent),
  });

  beforeEach(() => {
    mockStoredPhases = {};
    mockStoredReads = [];
    latest = null;
    holdHistory = null;
    report = '<p>report</p>';
    (window as unknown as { config?: unknown }).config = {
      runChoice: { enabled: true },
      phases: { enabled: phases },
    };
  });
  afterEach(() => {
    delete (window as unknown as { config?: unknown }).config;
  });

  test('a chosen run is marked, a newer one is said, and the choice may be undone', async () => {
    await mount('chosen');
    expect(results()[0].studyServiceJobId).toBe('job-few');
    await open('job-few');
    expect(shown()).toEqual({ undo: true, chosen: ['Chosen as best'] });
    expect(screen.getByTestId('viewer-run-choice-newer')).toBeTruthy();
  });

  test('a run dispatched after the PCI and labelled DIAGNOSTIC has its thumbs', async () => {
    await mount('labelled diagnostic');
    await open('job-relabelled');
    expect(screen.getByTestId('thumbs').textContent).toBe('exec-relabelled');
  });

  test.each(['labelled post-PCI', 'dispatched post-PCI is best'] as Case[])(
    '%s: no run after the PCI among the diagnostic ones',
    async name => {
      await mount(name);
      const diagnostic = context.getLatestResult(model as never, STUDY);
      const before = diagnostic ? (diagnostic.runs ?? [diagnostic]) : [];
      expect(before.map(run => run.studyServiceJobId)).toEqual(
        name === 'labelled post-PCI' ? ['job-diagnostic'] : []
      );
      const after = results().filter(result => result.runPhase === 'post_pci');
      expect(after).toHaveLength(phases ? 1 : 0);
      after
        .flatMap(result => result.runs ?? [])
        .forEach(run => expect(run.runPhase).toBe('post_pci'));
    }
  );

  test('a chosen run moved by a label is not said to be chosen', async () => {
    const client = await mount('choice before a label');
    await open('job-chosen-then-moved');
    expect(shown().undo).toBe(true);
    // The label is put on: the choice ends, and the run leaves the diagnostic ones.
    current = 'choice ended by a label';
    const input = screen.getByTestId('viewer-run-label-input');
    fireEvent.change(input, { target: { value: 'POST-PCI' } });
    await act(async () => {
      fireEvent.submit(input);
    });
    await flush();
    expect(client.post).toHaveBeenCalled();
    // One best run in each phase; with the phases off the run moved is in none, and is not one.
    expect(shown()).toEqual({ undo: false, chosen: phases ? [] : ['Best run'] });
    expect(bestRuns()).toEqual(phases ? ['job-other', 'job-chosen-then-moved'] : ['job-other']);
  });

  test('a choice given to another run while the first one is looked at', async () => {
    await mount('chosen');
    await open('job-many');
    let answer = () => {};
    hold = new Promise<void>(resolve => (answer = resolve));
    current = 'choice replaced';
    await click('viewer-run-choice-choose');
    await open('job-few'); // before the results are read again
    answer();
    await flush();
    expect(shown()).toEqual({ undo: false, chosen: ['Chosen as best'] });
    await open('job-many');
    expect(shown().undo).toBe(true);
  });

  test('when the results cannot be read again, no run is said to be chosen', async () => {
    await mount('chosen');
    await open('job-few');
    down = true;
    await click('viewer-run-choice-undo');
    expect(shown()).toEqual({ undo: false, chosen: [] });
    expect(bestRuns()).toEqual([]);
    // Nor of which phase the run is, until the exam or the stored result has been read since.
    expect(title()).toContain(MARK);
    expect(thumbs()).toBeNull();
    down = false;
    current = 'choice replaced';
    await act(async () => void (await context.refreshLatestResults()));
    await flush();
    expect(shown().chosen).toEqual(['Chosen as best']);
    expect(title()).not.toContain(MARK);
    expect(thumbs()).not.toBeNull();
  });

  test('a choice that is being read again is said of no run', async () => {
    await mount('chosen');
    await open('job-many');
    const rows = shownRuns();
    const panel = screen.getByTestId('viewer-model-result-runs');
    let answer = () => {};
    hold = new Promise<void>(resolve => (answer = resolve));
    current = 'choice replaced';
    await click('viewer-run-choice-choose');
    expect(shown().chosen).toEqual([]);
    expect(thumbs()).toBeNull();
    // Nothing else moves, and nothing is said to be wrong, until the answer.
    expect(shownRuns()).toEqual(rows);
    expect(screen.getByTestId('viewer-model-result-runs')).toBe(panel);
    expect(document.body.textContent).not.toContain(MARK);
    answer();
    await flush();
    expect(shown().chosen).toEqual(['Chosen as best']);
    expect(shownRuns()).toEqual(rows);
    expect(screen.getByTestId('viewer-model-result-runs')).toBe(panel);
    expect(thumbs()).not.toBeNull();
  });

  test('the rows keep their places while the exam is read again after a label', async () => {
    const moved = [13, 12].map(number => ({ ...rawRun(number), runPhase: 'post_pci' }));
    // The best run of its phase comes first, although it is the older one.
    latest = listOf(range(11, 2), [moved[1], moved[0]]);
    await mount('chosen');
    await open('job-11');
    await click('viewer-model-result-older-runs-load');
    const check = async () => {
      const rows = shownRuns();
      const panel = screen.getByTestId('viewer-model-result-runs');
      const tabs = screen.queryByTestId('viewer-model-result-phases');
      let answer = () => {};
      hold = new Promise<void>(resolve => (answer = resolve));
      await label('POST-PCI');
      expect(shownRuns()).toEqual(rows);
      expect(screen.getByTestId('viewer-model-result-runs')).toBe(panel);
      expect(document.body.textContent).not.toContain(MARK);
      // An empty place is left for the tabs, which would say of which phase the run is.
      expect(screen.queryByTestId('viewer-model-result-phases')).toBeNull();
      expect(!!screen.queryByTestId('viewer-model-result-phases-place')).toBe(!!tabs);
      answer();
      await flush();
      expect(!!screen.queryByTestId('viewer-model-result-phases')).toBe(!!tabs);
      expect(screen.queryByTestId('viewer-model-result-phases-place')).toBeNull();
      return rows;
    };
    expect(await check()).toEqual(range(11, 1).map(number => `run-${number}`));
    if (!phases) return;
    await open('job-12');
    expect(await check()).toEqual(['run-12', 'run-13']);
  });

  test('an older run is as any diagnostic one once its stored result has been read', async () => {
    latest = listOf(range(11, 2));
    await mount('chosen');
    await open('job-11');
    await click('viewer-model-result-older-runs-load');
    const older = () => runsShown()[shownRuns().indexOf('run-1')];
    expect(shown().chosen).toEqual(['Best run']);
    mockStoredPhases['exec-1'] = 'loading';
    await act(async () => void fireEvent.click(older()));
    await flush();
    expect(screen.getByTestId('viewer-model-result-loading')).toBeTruthy();
    expect(thumbs()).toBeNull();
    expect(document.body.textContent).not.toContain(MARK);
    await open('job-11');
    mockStoredPhases['exec-1'] = null;
    await act(async () => void fireEvent.click(older()));
    await flush();
    expect(screen.getByTestId('thumbs').textContent).toBe('exec-1');
    expect(screen.queryByTestId('viewer-model-result-loading')).toBeNull();
    expect(document.body.textContent).not.toContain(MARK);
  });

  // Eleven runs of the model, of which the server lists ten; a label then moves the newest one.
  test.each([
    ['diagnostic', null],
    ['post-PCI', 'post_pci'],
    ['unread', undefined],
    ['of no known phase', 'unknown'],
  ] as const)('older runs after a label, stored result: %s', async (_name, stored) => {
    latest = listOf(range(11, 2));
    await mount('chosen');
    await open('job-11');
    await click('viewer-model-result-older-runs-load');
    expect(shownRuns()).toHaveLength(11);

    latest = phases
      ? listOf(range(10, 1), [{ ...rawRun(11), runPhase: 'post_pci', executionId: null }])
      : listOf(range(10, 1));
    await label('POST-PCI');
    if (!phases) {
      // It is in no list any more: what is said of it comes from its own stored result.
      expect(context.openedResult!.result.executionId).toBe('exec-11');
      expect(title()).toContain(MARK);
      expect(thumbs()).toBeNull();
    }
    await open('job-10');
    // What was read of the history before the change is not shown any more.
    expect(shownRuns()).toEqual(range(10, 1).map(number => `run-${number}`));
    if (stored !== undefined) mockStoredPhases['exec-11'] = stored;
    await click('viewer-model-result-older-runs-load');
    const again = context.openedResult && runsShown().find(run => run.textContent?.includes('11:'));
    if (phases) {
      // The exam says that it is of the other phase.
      expect(again).toBeUndefined();
      return;
    }
    // The history does not know the label: the row says nothing of the phase, nor a best run.
    expect(again!.textContent).not.toContain(MARK);
    expect(again!.dataset.runBest).toBe('false');
    await act(async () => void fireEvent.click(again!));
    await flush();
    expect(context.openedResult!.result.executionId).toBe('exec-11');
    expect(!!thumbs()).toBe(stored === null);
    if (stored === undefined || stored === 'unknown') expect(title()).toContain(MARK);
    else expect(title()).not.toContain(MARK);
    runsShown().forEach(run => expect(run.textContent).not.toContain(MARK));
    if (stored === 'post_pci') expect(title()).toContain('Post-PCI');
  });

  test('older runs asked for before a label, answered after it, are not shown', async () => {
    latest = listOf(range(11, 2));
    await mount('chosen');
    await open('job-11');
    let answer = () => {};
    holdHistory = new Promise<void>(resolve => (answer = resolve));
    await click('viewer-model-result-older-runs-load');
    down = true;
    await label('POST-PCI');
    answer();
    await flush();
    expect(shownRuns()).toEqual(range(11, 2).map(number => `run-${number}`));
    // The exam could not be read again: no run is said to be diagnostic, or the best one.
    expect(title()).toContain(MARK);
    runsShown().forEach(run => expect(run.textContent).not.toContain(MARK));
    expect(shown().chosen).toEqual([]);
    expect(screen.getByTestId('viewer-model-result-older-runs-load')).toBeTruthy();
  });

  test.each([
    ['a choice', 'viewer-run-choice-choose'],
    ['a label', null],
  ])('%s: the header keeps its lines while the exam is read again', async (_name, button) => {
    mockStoredPhases = { 'exec-11': null, 'exec-10': null };
    latest = listOf(range(11, 2), [{ ...rawRun(12), runPhase: 'post_pci', executionId: null }]);
    await mount('chosen');
    await open('job-10');
    const header = screen.getByTestId('viewer-model-result-drawer').querySelector('header')!;
    const lines = () => {
      const copy = header.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[style]').forEach(item => item.removeAttribute('style'));
      copy.querySelector('[data-testid="viewer-run-labels"]')!.remove();
      copy
        .querySelectorAll('[data-testid^="viewer-model-result-feedback"]')
        .forEach(item => item.remove());
      return copy.innerHTML;
    };
    const rows = runsShown().map(run => run.textContent!.replace('Best run', ''));
    const before = lines();
    const reads = mockStoredReads.length;
    // The stored result would say at once that the run is of the other phase now.
    mockStoredPhases['exec-10'] = 'post_pci';
    let answer = () => {};
    hold = new Promise<void>(resolve => (answer = resolve));
    await (button ? click(button) : label('POST-PCI'));
    expect(lines()).toBe(before);
    expect(runsShown().map(run => run.textContent!.replace('POST-PCI', ''))).toEqual(rows);
    expect(thumbs()).toBeNull();
    expect(screen.getByTestId('viewer-model-result-feedback-place')).toBeTruthy();
    const phase = screen.queryByTestId('viewer-model-result-title-phase');
    expect(!!phase).toBe(phases);
    if (phase) expect(getComputedStyle(phase).visibility).toBe('hidden');
    // The filter by label is a line above the rows: it comes with the answer.
    expect(screen.queryByTestId('viewer-run-label-filter')).toBeNull();
    // The exam answers first: until then the stored result is not asked for.
    expect(mockStoredReads).toHaveLength(reads);
    answer();
    await flush();
    expect(lines()).toBe(before);
    expect(thumbs()).not.toBeNull();
    expect(screen.queryByTestId('viewer-model-result-feedback-place')).toBeNull();
    expect(mockStoredReads).toHaveLength(reads);
  });

  test('the header keeps its lines while the stored result of a moved run is read', async () => {
    if (phases) return;
    mockStoredPhases['exec-11'] = null;
    latest = listOf([11, 10]);
    await mount('chosen');
    await open('job-11');
    const input = screen.getByTestId('viewer-model-result-drawer').querySelector('header p')!;
    const before = input.textContent;
    latest = listOf([10]);
    mockStoredPhases['exec-11'] = 'loading';
    await label('POST-PCI');
    expect(screen.getByTestId('viewer-model-result-loading')).toBeTruthy();
    expect(input.textContent).toBe(before);
    expect(thumbs()).toBeNull();
    expect(screen.getByTestId('viewer-model-result-feedback-place')).toBeTruthy();
  });

  test('a dialog opened before a label is gone while the exam is read again', async () => {
    const sizes = jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ width: 93, height: 41 } as DOMRect);
    Object.assign(URL, { createObjectURL: () => 'blob:pdf', revokeObjectURL: () => undefined });
    report = '%PDF-1.7';
    mockStoredPhases = { 'exec-11': null };
    const withPDF = (numbers: number[]) => ({
      studyInstanceUID: STUDY,
      results: [listed(numbers.map(number => ({ ...rawRun(number), reportAvailable: true })))],
    });
    latest = withPDF([11, 10]);
    await mount('chosen');
    await open('job-11');
    const controls = ['thumbs', 'rating-dialog', 'write', 'write-dialog'];
    const present = () => controls.filter(name => screen.queryByTestId(name));
    expect(present()).toEqual(controls);
    let answer = () => {};
    hold = new Promise<void>(resolve => (answer = resolve));
    latest = withPDF([10]);
    mockStoredPhases = { 'exec-11': 'loading' };
    await label('POST-PCI');
    expect(present()).toEqual([]);
    const place = (name: string) => screen.queryByTestId(`viewer-model-result-${name}-place`);
    expect(place('feedback')!.style).toMatchObject({ width: '93px', height: '41px' });
    expect(place('write')!.style.height).toBe('41px');
    answer();
    await flush();
    // The exam does not list it: its stored result is being read.
    expect(present()).toEqual([]);
    expect(place('feedback')).not.toBeNull();
    // And cannot be read: nothing is kept for controls that do not come back.
    latest = withPDF([10]);
    mockStoredPhases = {};
    await label('POST-PCI 2');
    expect(title()).toContain(MARK);
    expect(present()).toEqual([]);
    expect(place('feedback')).toBeNull();
    sizes.mockRestore();
  });

  test.each([
    ['an older run', false],
    ['a run seen after a label', true],
  ])(
    '%s that comes back and drops out again has its stored result read again',
    async (_name, labelled) => {
      if (phases) return;
      const refresh = async (numbers: number[]) => {
        latest = listOf(numbers);
        await act(async () => void (await context.refreshLatestResults()));
        await flush();
      };
      mockStoredPhases = { 'exec-11': null };
      latest = listOf([11, 10]);
      await mount('chosen');
      await open('job-11');
      // 1. The exam does not list it: its stored result says that it is a diagnostic one.
      if (labelled) {
        latest = listOf([10]);
        await label('checked');
      } else {
        await refresh([10]);
      }
      expect(mockStoredReads).toHaveLength(2);
      expect(thumbs()).not.toBeNull();
      // 2. The exam lists it again.
      await refresh([11, 10]);
      expect(thumbs()).not.toBeNull();
      // 3. Somebody else says that it is of after the PCI: it drops out again.
      mockStoredPhases = { 'exec-11': 'post_pci' };
      await refresh([10]);
      expect(mockStoredReads).toHaveLength(3);
      expect(title()).toContain('Post-PCI');
      expect(thumbs()).toBeNull();
      // Read once for that: not at each read of the exam.
      await refresh([10]);
      expect(mockStoredReads).toHaveLength(3);
    }
  );

  test('the labels and the list of runs held while the exam is read again are of one model', async () => {
    const cathEF = { modelName: 'CathEF', containerId: 'container-2' };
    const other = (number: number) => ({ ...rawRun(number), ...cathEF });
    const labelled = listed([{ ...rawRun(11), labels: ['Review'] as never[] }, rawRun(10)]);
    const answer = (others: ReturnType<typeof rawRun>[]) => ({
      studyInstanceUID: STUDY,
      results: [labelled, listed(others)],
    });
    const openOther = async (number: number) => {
      const run = context.getLatestResult(
        { ...model, ...cathEF, modelId: 'cathef' } as never,
        STUDY
      )!;
      await act(async () =>
        context.openResult((run.runs ?? [run]).find(r => r.runId === `run-${number}`)!)
      );
      await flush();
    };
    const filter = () => screen.queryByTestId('viewer-run-label-filter');
    for (const others of [[other(21), other(20)], [other(21)]]) {
      latest = answer(others);
      await mount('chosen');
      await open('job-11');
      expect(filter()).not.toBeNull();
      let done = () => {};
      hold = new Promise<void>(resolve => (done = resolve));
      await label('Seen');
      expect(filter()).not.toBeNull();
      await openOther(21);
      expect(filter()).toBeNull();
      expect(runsShown()).toHaveLength(others.length > 1 ? 2 : 0);
      done();
      await flush();
      cleanup();
    }
  });

  test('what is held while the exam is read again is of one phase', async () => {
    if (!phases) return;
    const after = { ...rawRun(21), runPhase: 'post_pci' };
    const labelled = listed([{ ...rawRun(11), labels: ['Review'] as never[] }, rawRun(10)]);
    latest = { studyInstanceUID: STUDY, results: [labelled, listed([after])] };
    await mount('chosen');
    await open('job-11');
    let done = () => {};
    hold = new Promise<void>(resolve => (done = resolve));
    await label('Seen');
    expect(screen.queryByTestId('viewer-run-label-filter')).not.toBeNull();
    await open('job-21');
    expect(screen.queryByTestId('viewer-run-label-filter')).toBeNull();
    expect(runsShown()).toHaveLength(0);
    done();
    await flush();
  });

  test('labels are below the header columns, and the filter is on the line of the title', async () => {
    latest = listed([{ ...rawRun(11), labels: ['Review'] as never[] }, rawRun(10)]);
    latest = { studyInstanceUID: STUDY, results: [latest] };
    await mount('chosen');
    await open('job-11');
    const header = screen.getByTestId('viewer-model-result-drawer').querySelector('header')!;
    expect(screen.getByTestId('viewer-run-labels').parentElement).toBe(header);
    expect(screen.getByTestId('viewer-run-label-filter').parentElement).toBe(
      document.getElementById('viewer-model-result-runs-title')!.parentElement
    );
  });

  // The exam was read before the change: a run that it does not list is marked with the change.
  test.each([
    ['is held', false],
    ['fails', true],
  ])('a label on a run that is not listed, when the read after it %s', async (_name, fails) => {
    if (phases) return;
    mockStoredPhases = { 'exec-11': null };
    latest = listOf([11, 10]);
    await mount('chosen');
    await open('job-11');
    latest = listOf([10]);
    await act(async () => void (await context.refreshLatestResults()));
    await flush();
    expect(thumbs()).not.toBeNull();
    const reads = mockStoredReads.length;
    // React only warns of an endless loop of effects: thrown here, or the test would never end.
    const errors = jest.spyOn(console, 'error').mockImplementation(message => {
      throw new Error(String(message));
    });
    let answer = () => {};
    if (fails) down = true;
    else hold = new Promise<void>(resolve => (answer = resolve));
    mockStoredPhases = { 'exec-11': 'post_pci' };
    await label('POST-PCI');
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    if (!fails) {
      expect(thumbs()).toBeNull();
      expect(mockStoredReads).toHaveLength(reads);
      answer();
      await flush();
    }
    expect(mockStoredReads).toHaveLength(reads + 1);
    expect(title()).toContain('Post-PCI');
    expect(thumbs()).toBeNull();
  });

  test('a run that somebody else made diagnostic again is shown as one', async () => {
    if (phases) return;
    const withPage = (numbers: number[]) => ({
      studyInstanceUID: STUDY,
      results: [
        listed(
          numbers.map(number => ({ ...rawRun(number), reportAvailable: true, selectedViews: [] }))
        ),
      ],
    });
    latest = withPage([11, 10]);
    await mount('chosen');
    await open('job-11');
    expect(mockStoredReads).toEqual([]);
    latest = withPage([10]);
    mockStoredPhases['exec-11'] = 'post_pci';
    await label('POST-PCI');
    expect(title()).toContain('Post-PCI');
    expect(thumbs()).toBeNull();
    latest = withPage([11, 10]);
    await act(async () => void (await context.refreshLatestResults()));
    await flush();
    expect(title()).not.toContain('Post-PCI');
    expect(thumbs()).not.toBeNull();
    // Moved again, its stored result is read again.
    latest = withPage([10]);
    await label('POST-PCI 2');
    expect(title()).toContain('Post-PCI');
    expect(mockStoredReads).toEqual(['exec-11', 'exec-11']);
  });

  // Two changes of the label one after the other: the exam is read again after each.
  describe('an answer that arrives after a newer one', () => {
    const BEFORE: Case = 'choice before a label';
    const AFTER: Case = 'choice ended by a label';
    // Each read of the exam waits here for its answer: a case, or null for a failure.
    let reads: Array<(answer: Case | null) => void>;

    async function mountAndHold(first: Case) {
      const client = await mount(first);
      await open('job-chosen-then-moved');
      reads = [];
      const get = client.get.getMockImplementation()!;
      client.get.mockImplementation(async (url: string) => {
        if (!url.includes('/latest-results')) return get(url);
        const answer = await new Promise<Case | null>(resolve => reads.push(resolve));
        if (!answer) throw new Error('timeout');
        return ok(answers.cases[answer][phases ? 'phases=all' : 'default']);
      });
    }
    const answer = async (read: number, said: Case | null) => {
      reads[read](said);
      await flush();
    };
    const opened = () => {
      const { runPhase, executionId, selectedBy } = context.openedResult!.result;
      return { runPhase, executionId, selectedBy, thumbs: !!thumbs() };
    };
    const as = {
      [BEFORE]: {
        runPhase: phases ? 'diagnostic' : undefined,
        executionId: 'exec-chosen-then-moved',
        selectedBy: 'person',
        thumbs: true,
      },
      [AFTER]: { runPhase: 'post_pci', executionId: null, selectedBy: 'rule', thumbs: false },
    };

    test.each(
      (phases ? [BEFORE, AFTER] : [BEFORE]).flatMap(now =>
        [now === BEFORE ? AFTER : BEFORE, null].map(late => [now, late] as const)
      )
    )('the run stays as "%s" when the older answer is "%s"', async (now, late) => {
      await mountAndHold(now);
      await label('one');
      await label('two');
      expect(reads).toHaveLength(2);
      await answer(1, now);
      expect(opened()).toEqual(as[now]);
      await answer(0, late);
      expect(opened()).toEqual(as[now]);
    });

    test('an older answer that arrives first changes nothing either', async () => {
      await mountAndHold(BEFORE);
      await act(async () => void context.refreshLatestResults());
      await label('one');
      await label('two');
      await answer(0, AFTER);
      await answer(1, null);
      // Until the exam has been read since the last change, nothing is said of the run.
      expect(opened()).toEqual({ ...as[BEFORE], selectedBy: undefined, thumbs: false });
      expect(title()).not.toContain(MARK);
      await answer(2, phases ? AFTER : BEFORE);
      expect(opened()).toEqual(as[phases ? AFTER : BEFORE]);
      // Later reads are used in their order, as before.
      await act(async () => void context.refreshLatestResults());
      await answer(3, BEFORE);
      expect(opened()).toEqual(as[BEFORE]);
    });
  });
});
