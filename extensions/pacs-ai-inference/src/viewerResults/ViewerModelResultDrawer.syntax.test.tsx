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

  test('does not judge a page by the result of the run shown before', async () => {
    const selection = { executionId: 'execution-0' };
    mockState = { ...mockState, selection, status: 'ready', result: execution('6.0.6', flagged) };
    expect(await show({})).toEqual([LOADING]);
  });

  test('keeps the page of 6.2.0 without waiting for the stored result', async () => {
    mockState = { ...mockState, status: 'loading' };
    expect(await show({ modelVersion: '6.2.0' })).toEqual([REPORT]);
  });

  test('shows the card of 6.2.0 when it has no page', async () => {
    const result = execution('6.2.0', storedDeepCoroSyntaxV620['20.0']);
    mockState = { ...mockState, status: 'ready', result };
    expect(await show({ modelVersion: '6.2.0', reportAvailable: false })).toEqual([CARD]);
  });

  test.each([
    [flagged, [CARD]],
    [storedDeepCoroSyntaxV604(12, 'Low (1-22)', 1), [REPORT]],
  ])('does the same for a job without an api-pacs run %#', async (stored, expected) => {
    const loadJobResult = jest.fn().mockResolvedValue(execution('6.0.6', stored));
    const job = { runId: null, executionId: null, studyServiceJobId: 'job-1' };
    expect(await show(job, { loadJobResult })).toEqual(expected);
  });
});
