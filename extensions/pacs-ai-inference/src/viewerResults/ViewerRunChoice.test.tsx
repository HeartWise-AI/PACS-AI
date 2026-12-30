import React from 'react';
import { TextDecoder } from 'util';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ViewerModelResultDrawer } from './ViewerModelResultDrawer';
import {
  createViewerResultsRepository,
  mapViewerModelResult,
  type ViewerResultsHTTPClient,
  type ViewerResultsRepository,
} from './viewerResultsRepository';
import { bestRunWithLabel, describeResultRun } from './viewerResultsModel';
import type { ViewerModelResult } from './types';

Object.assign(globalThis, { TextDecoder: globalThis.TextDecoder ?? TextDecoder });

jest.mock('@pacs-ai/ui', () => ({ StoreFileButton: () => null }));
jest.mock('../studyProcessing/useModelExecutionResultViewer', () => ({
  useModelExecutionResultViewer: () => ({
    state: { key: null, selection: null, status: 'idle', result: null, failure: null },
    open: jest.fn(),
    close: jest.fn(),
    retry: jest.fn(),
  }),
}));
jest.mock('../studyProcessing/modelResults/ModelResultRenderer', () => ({
  ModelResultRenderer: () => null,
}));
jest.mock('./ViewerModelResultFeedback', () => ({ __esModule: true, default: () => null }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string, options: Record<string, unknown> = {}) => String(options.defaultValue ?? key),
  }),
}));

const setConfig = (value: unknown) => {
  (window as unknown as { config?: unknown }).config = value;
};
beforeEach(() => setConfig({ runChoice: { enabled: true } }));
afterEach(() => setConfig(undefined));

function run(overrides: Partial<ViewerModelResult> = {}): ViewerModelResult {
  return {
    studyInstanceUID: '1.2.3',
    modelName: 'DeepCORO-JEPA',
    modelVersion: '2.3.0',
    modality: 'angiogram',
    modelId: null,
    artifactModelId: null,
    containerId: null,
    runId: 'run-few',
    executionId: 'execution-few',
    studyServiceJobId: 'job-few',
    completedAt: '2026-01-01T08:00:00Z',
    trigger: 'AUTO',
    selectedViews: null,
    reportAvailable: false,
    eligibleVideoCount: 2,
    labels: ['DIAGNOSTIC'],
    bestRun: false,
    ...overrides,
  };
}

const few = run();
const many = run({
  runId: 'run-many',
  executionId: 'execution-many',
  studyServiceJobId: 'job-many',
  completedAt: '2026-01-02T08:00:00Z',
  eligibleVideoCount: 6,
  bestRun: true,
  selectedBy: 'rule',
});
const chosenFew = run({
  bestRun: true,
  selectedBy: 'person',
  choice: {
    chosenAt: '2026-01-01T09:00:00Z',
    newerRun: { completedAt: '2026-01-02T08:00:00Z' },
  },
});
const { selectedBy: _rule, ...manyLeft } = { ...many, bestRun: false };

function repository(overrides: Partial<ViewerResultsRepository> = {}): ViewerResultsRepository {
  return {
    loadLatestResults: jest.fn(),
    loadReport: jest.fn(),
    runModel: jest.fn(),
    loadRunStatus: jest.fn(),
    addRunLabel: jest.fn(async () => []),
    removeRunLabel: jest.fn(async () => []),
    replaceRunLabel: jest.fn(async (_run, _label, replaceWith) => [replaceWith]),
    chooseBestRun: jest.fn(async () => undefined),
    undoBestRun: jest.fn(async () => undefined),
    loadRunLabelSuggestions: jest.fn(async () => ['LEFT']),
    ...overrides,
  };
}

function renderDrawer(props: Partial<React.ComponentProps<typeof ViewerModelResultDrawer>> = {}) {
  const repo = props.repository ?? repository();
  const onRunChoiceChanged = jest.fn();
  const onRunLabelsChanged = jest.fn();
  const onClose = jest.fn();
  render(
    <ViewerModelResultDrawer
      result={few}
      runs={[many, few]}
      canEditLabels
      onRunLabelsChanged={onRunLabelsChanged}
      onRunChoiceChanged={onRunChoiceChanged}
      repository={repo}
      onClose={onClose}
      onMinimize={jest.fn()}
      onSelectView={() => true}
      {...props}
    />
  );
  return { repo, onRunChoiceChanged, onRunLabelsChanged, onClose };
}

const click = (testId: string) =>
  act(async () => {
    fireEvent.click(screen.getByTestId(testId));
  });

describe('choosing the best run', () => {
  test('the run shown is chosen, and the results are read again', async () => {
    const { repo, onRunChoiceChanged } = renderDrawer();
    expect(screen.getByTestId('viewer-run-choice-choose').textContent).toBe('Use as best result');
    expect(screen.queryByTestId('viewer-run-choice-newer')).toBeNull();
    await click('viewer-run-choice-choose');
    expect(repo.chooseBestRun).toHaveBeenCalledWith(few);
    expect(onRunChoiceChanged).toHaveBeenCalledWith(few);
  });

  test('the chosen run is marked, a newer one is said, and the choice is undone', async () => {
    const { repo } = renderDrawer({ result: chosenFew, runs: [manyLeft, chosenFew] });
    const mark = screen.getByTestId('viewer-model-result-run-best');
    expect(mark.textContent).toBe('Chosen as best');
    expect(mark.getAttribute('data-run-chosen')).toBe('true');
    expect(screen.getByTestId('viewer-run-choice-newer').textContent).toContain(
      'The chosen run stays the result.'
    );
    await click('viewer-run-choice-undo');
    expect(repo.undoBestRun).toHaveBeenCalledWith(chosenFew);
  });

  test('a chosen provisional run keeps both marks', () => {
    const provisional = {
      ...chosenFew,
      ...mapViewerModelResult(
        { modelName: 'DeepCORO-JEPA', examCoverage: { kind: 'partial', received: 2, total: 6 } },
        '1.2.3'
      ),
      ...chosenFew,
    } as ViewerModelResult;
    renderDrawer({ result: provisional, runs: [manyLeft, provisional] });
    expect(screen.getByTestId('viewer-model-result-run-best')).toBeTruthy();
    expect(screen.getByTestId('viewer-model-result-run-provisional')).toBeTruthy();
    expect(describeResultRun(provisional, [provisional]).best).toBe(true);
  });

  test('a refused choice says so', async () => {
    const { onRunChoiceChanged } = renderDrawer({
      repository: repository({ chooseBestRun: jest.fn(() => Promise.reject(new Error('409'))) }),
    });
    await click('viewer-run-choice-choose');
    expect(screen.getByRole('alert').textContent).toBe('The choice could not be saved.');
    expect(onRunChoiceChanged).not.toHaveBeenCalled();
  });

  test.each([
    ['without the permission', { canEditLabels: false }],
    ['for a run without a job', { result: { ...few, studyServiceJobId: null } }],
  ])('is not offered %s', (_name, props) => {
    renderDrawer(props);
    expect(screen.queryByTestId('viewer-run-choice')).toBeNull();
  });

  test('switched off: nothing is offered, a choice made elsewhere is still marked', () => {
    setConfig(undefined);
    renderDrawer({ result: chosenFew, runs: [manyLeft, chosenFew] });
    expect(screen.getByTestId('viewer-model-result-run-best').textContent).toBe('Chosen as best');
    expect(screen.queryByTestId('viewer-run-choice-undo')).toBeNull();
    expect(screen.queryByTestId('viewer-run-label-replace')).toBeNull();
  });

  test("a label's default run is the chosen one before the count rule", () => {
    expect(bestRunWithLabel([manyLeft, chosenFew], 'DIAGNOSTIC')).toBe(chosenFew);
  });
});

describe('editing a label in place', () => {
  test('replaces the label in one action, the phases offered first', async () => {
    const { repo, onRunLabelsChanged } = renderDrawer({ result: run({ labels: ['RIGHT'] }) });
    await click('viewer-run-label-replace');
    expect(
      Array.from(document.querySelectorAll('datalist option'))
        .map(option => option.getAttribute('value'))
        .slice(0, 4)
    ).toEqual(['DIAGNOSTIC', 'PRE-PCI', 'POST-PCI', 'LEFT']);
    const input = screen.getByTestId('viewer-run-label-replace-input');
    fireEvent.change(input, { target: { value: ' POST-PCI ' } });
    await act(async () => {
      fireEvent.submit(input);
    });
    expect(repo.replaceRunLabel).toHaveBeenCalledWith(expect.anything(), 'RIGHT', 'POST-PCI');
    expect(onRunLabelsChanged).toHaveBeenCalledWith(expect.anything(), ['POST-PCI']);
    expect(screen.queryByTestId('viewer-run-label-replace-input')).toBeNull();
  });

  test('Escape leaves the label and the drawer as they were', async () => {
    const { repo, onClose } = renderDrawer();
    await click('viewer-run-label-replace');
    fireEvent.keyDown(screen.getByTestId('viewer-run-label-replace-input'), { key: 'Escape' });
    expect(screen.getByTestId('viewer-run-label-replace').textContent).toBe('DIAGNOSTIC');
    expect(repo.replaceRunLabel).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('contradicting labels are said', () => {
    renderDrawer({ result: { ...few, labels: ['DIAGNOSTIC', 'POST-PCI'], labelConflict: true } });
    expect(screen.getByTestId('viewer-run-label-conflict')).toBeTruthy();
  });
});

describe('the requests', () => {
  test('are sent to the job of the run', async () => {
    const http = {
      get: jest.fn(),
      post: jest.fn(),
      put: jest.fn(async () => ({
        data: { success: true, data: { labels: [{ label: 'POST-PCI' }] } },
      })),
      delete: jest.fn(async () => ({ data: { success: true, data: {} } })),
    };
    const repo = createViewerResultsRepository(http as unknown as ViewerResultsHTTPClient);
    const path = '/v1/inference/worklist/studies/1.2.3/jobs/job-few';
    await expect(repo.replaceRunLabel!(few, 'DIAGNOSTIC', 'POST-PCI')).resolves.toEqual([
      'POST-PCI',
    ]);
    expect(http.put).toHaveBeenCalledWith(`${path}/labels`, {
      label: 'DIAGNOSTIC',
      replaceWith: 'POST-PCI',
    });
    await repo.chooseBestRun!(few);
    expect(http.put).toHaveBeenLastCalledWith(`${path}/best-run`);
    await repo.undoBestRun!(few);
    expect(http.delete).toHaveBeenCalledWith(`${path}/best-run`);
    await expect(repo.chooseBestRun!({ ...few, studyServiceJobId: null })).rejects.toThrow();
  });

  test('the choice is read from the results; anything else is left out', () => {
    const map = (value: Record<string, unknown>) =>
      mapViewerModelResult({ modelName: 'M', ...value }, '1.2.3')!;
    expect(
      map({
        selectedBy: 'person',
        labelConflict: true,
        choice: { chosenBy: 'user-a', chosenAt: 'T1', newerRun: { jobId: 'j', completedAt: 'T2' } },
      })
    ).toMatchObject({
      selectedBy: 'person',
      labelConflict: true,
      choice: { chosenAt: 'T1', newerRun: { completedAt: 'T2' } },
    });
    for (const value of [{}, { selectedBy: null, choice: null, labelConflict: false }]) {
      const mapped = map(value);
      expect(mapped).not.toHaveProperty('selectedBy');
      expect(mapped).not.toHaveProperty('choice');
      expect(mapped).not.toHaveProperty('labelConflict');
    }
  });
});
