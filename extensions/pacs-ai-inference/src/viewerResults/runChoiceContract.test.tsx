import React from 'react';
import { TextDecoder } from 'util';
import { act, fireEvent, render, screen } from '@testing-library/react';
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

jest.mock('@pacs-ai/ui', () => ({ StoreFileButton: () => null }));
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
    <span data-testid="thumbs">{reportRef.executionId}</span>
  ),
}));
jest.mock('../studyProcessing/useModelExecutionResultViewer', () => ({
  useModelExecutionResultViewer: () => ({
    state: { key: null, selection: null, status: 'idle', result: null, failure: null },
    open: jest.fn(),
    close: jest.fn(),
    retry: jest.fn(),
  }),
}));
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

const ok = (data: unknown) => ({ data: { success: true, data } });

describe.each([false, true])('labelled and chosen runs, phases shown: %s', phases => {
  let context: ViewerModelResultsContextValue;
  // What the server answers, and what holds or fails its next answer.
  let current: Case;
  let hold: Promise<void> | null;
  let down: boolean;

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
        if (!url.includes('/latest-results')) return ok({ labels: [], results: [], reports: [] });
        await hold;
        if (down) throw new Error('timeout');
        expect(url.includes('phases=all')).toBe(phases);
        return ok(answers.cases[current][phases ? 'phases=all' : 'default']);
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
  const shown = () => ({
    undo: !!screen.queryByTestId('viewer-run-choice-undo'),
    chosen: screen.queryAllByTestId('viewer-model-result-run-best').map(badge => badge.textContent),
  });

  beforeEach(() => {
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
    expect(shown().undo).toBe(false);
    expect(shown().chosen).not.toContain('Chosen as best');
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
    expect(shown().undo).toBe(false);
    expect(shown().chosen).not.toContain('Chosen as best');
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
    const changeLabel = async (value: string) => {
      const input = screen.getByTestId('viewer-run-label-input');
      fireEvent.change(input, { target: { value } });
      await act(async () => {
        fireEvent.submit(input);
      });
      await flush();
    };
    const answer = async (read: number, said: Case | null) => {
      reads[read](said);
      await flush();
    };
    const opened = () => {
      const { runPhase, executionId, selectedBy } = context.openedResult!.result;
      return { runPhase, executionId, selectedBy, thumbs: !!screen.queryByTestId('thumbs') };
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
      await changeLabel('one');
      await changeLabel('two');
      expect(reads).toHaveLength(2);
      await answer(1, now);
      expect(opened()).toEqual(as[now]);
      await answer(0, late);
      expect(opened()).toEqual(as[now]);
    });

    test('an older answer that arrives first changes nothing either', async () => {
      await mountAndHold(BEFORE);
      await act(async () => void context.refreshLatestResults());
      await changeLabel('one');
      await changeLabel('two');
      await answer(0, AFTER);
      await answer(1, null);
      expect(opened()).toEqual(as[BEFORE]);
      await answer(2, phases ? AFTER : BEFORE);
      expect(opened()).toEqual(as[phases ? AFTER : BEFORE]);
      // Later reads are used in their order, as before.
      await act(async () => void context.refreshLatestResults());
      await answer(3, BEFORE);
      expect(opened()).toEqual(as[BEFORE]);
    });
  });
});
